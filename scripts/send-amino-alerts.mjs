// 아미노풀 알림 발송 (GitHub Actions에서 5분마다 실행: node --experimental-strip-types)
// 남은 단백질이 5g이 되는 시각(alertAt)이 지났고 아직 비지 않았으면 한 번 알린다.
// 필요 환경변수: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
// service role 키는 RLS를 우회하므로 GitHub Secrets에만 둔다.
import * as webpush from 'web-push';
import { aminoPoolAt, intakeTime } from '../src/domain/aminoPool.ts';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.log('알림 설정(Secrets)이 없어 건너뜁니다.');
  process.exit(0);
}
webpush.setVapidDetails(VAPID_SUBJECT || 'mailto:admin@example.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` };
async function api(path, init = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
}
const inList = (ids) => `(${ids.map((i) => `"${i}"`).join(',')})`;

export const TITLE = '단백질 보충 간격을 확인할 시간이에요';
export const BODY = '설정한 추정 기준에 가까워져 약 30분 뒤 아미노풀 추정치가 비어요.';

const now = new Date();
// 알림을 켜 둔 사람 중 푸시 구독이 있는 사람
const subs = await api('push_subscriptions?select=endpoint,p256dh,auth_secret,user_id');
const userIds = [...new Set(subs.map((s) => s.user_id))];
if (!userIds.length) { console.log('구독자 없음'); process.exit(0); }
const profiles = await api(`profiles?select=user_id,amino_notify,amino_alert_sent_for&amino_notify=is.true&user_id=in.${inList(userIds)}`);
if (!profiles.length) { console.log('알림 켠 사람 없음'); process.exit(0); }

// 100g이 다 빠지는 데 10시간 → 최근 24시간 기록이면 충분
const since = new Date(now.getTime() - 24 * 3600e3).toISOString();
const foods = await api(`foods?select=user_id,protein_g,eaten_at,created_at,daily_logs(local_date)&or=(created_at.gte.${encodeURIComponent(since)},eaten_at.gte.${encodeURIComponent(since)})&user_id=in.${inList(profiles.map((p) => p.user_id))}`);

let sent = 0, removed = 0;
for (const p of profiles) {
  const intakes = foods
    .filter((f) => f.user_id === p.user_id && Number(f.protein_g) > 0)
    .map((f) => ({ at: f.eaten_at ?? intakeTime(f.created_at, f.daily_logs?.local_date ?? ''), proteinG: Number(f.protein_g) })) // 먹은 시각이 있으면 그대로
    .filter((i) => i.at);
  const st = aminoPoolAt(intakes, now);
  if (!st.alertAt || !st.emptyAt) continue;
  const alertAt = new Date(st.alertAt), emptyAt = new Date(st.emptyAt);
  if (now < alertAt || now >= emptyAt) continue; // 아직 5g 전이거나 이미 비었음
  if (p.amino_alert_sent_for && new Date(p.amino_alert_sent_for).getTime() === alertAt.getTime()) continue; // 이미 보냄

  const left = Math.max(1, Math.round((emptyAt - now) / 60000));
  const payload = JSON.stringify({
    title: TITLE,
    body: left >= 25 ? BODY : `설정한 추정 기준에 가까워져 약 ${left}분 뒤 아미노풀 추정치가 비어요.`,
    url: '/', tag: 'amino-pool',
  });
  for (const s of subs.filter((x) => x.user_id === p.user_id)) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_secret } }, payload, { TTL: 1800, urgency: 'high' });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) {
        await api(`push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: 'DELETE' });
        removed++;
      } else console.error('발송 실패', e.statusCode ?? e.message);
    }
  }
  await api(`profiles?user_id=eq.${p.user_id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ amino_alert_sent_for: alertAt.toISOString() }),
  });
}
console.log(`아미노풀 알림 보냄 ${sent}건 · 만료 구독 정리 ${removed}건`);
