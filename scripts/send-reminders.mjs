// 기록 알림 발송 (GitHub Actions에서 매시간 실행)
// 필요 환경변수: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT(mailto:...)
// service role 키는 RLS를 우회하므로 GitHub Secrets에만 두고 절대 앱(VITE_*)에 넣지 않는다.
import * as webpush from 'web-push';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.log('알림 설정(Secrets)이 없어 건너뜁니다.');
  process.exit(0);
}
webpush.setVapidDetails(VAPID_SUBJECT || 'mailto:admin@example.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` };
async function get(path) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
}
async function del(path) {
  await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method: 'DELETE', headers });
}
const inList = (ids) => `(${ids.map((i) => `"${i}"`).join(',')})`;

function localNow(tz, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

const profiles = await get('profiles?select=user_id,time_zone,reminder_weight_hour,reminder_food_hour&or=(reminder_weight_hour.not.is.null,reminder_food_hour.not.is.null)');
const due = [];
for (const p of profiles) {
  let now;
  try { now = localNow(p.time_zone); } catch { continue; }
  const kinds = [];
  if (p.reminder_weight_hour === now.hour) kinds.push('weight');
  if (p.reminder_food_hour === now.hour) kinds.push('food');
  if (kinds.length) due.push({ userId: p.user_id, date: now.date, kinds });
}
console.log(`알림 대상 후보 ${due.length}명`);
if (!due.length) process.exit(0);

const ids = due.map((d) => d.userId);
const [subs, dailies] = await Promise.all([
  get(`push_subscriptions?select=endpoint,p256dh,auth_secret,user_id&user_id=in.${inList(ids)}`),
  get(`daily_logs?select=id,user_id,local_date,measured_kg&user_id=in.${inList(ids)}&local_date=in.${inList([...new Set(due.map((d) => d.date))])}`),
]);
const dailyIds = dailies.map((d) => d.id);
const foods = dailyIds.length ? await get(`foods?select=daily_id&daily_id=in.${inList(dailyIds)}`) : [];
const withFood = new Set(foods.map((f) => f.daily_id));

let sent = 0, removed = 0;
for (const d of due) {
  const day = dailies.find((x) => x.user_id === d.userId && x.local_date === d.date);
  const missing = d.kinds.filter((k) => (k === 'weight' ? day?.measured_kg == null : !day || !withFood.has(day.id)));
  if (!missing.length) continue;
  const body = missing.length === 2 ? '오늘 체중과 식단을 아직 기록하지 않았어요.'
    : missing[0] === 'weight' ? '오늘 체중을 아직 기록하지 않았어요.' : '오늘 먹은 음식을 아직 기록하지 않았어요.';
  const payload = JSON.stringify({ title: '보디빌딩 기록 알림', body, url: `/daily/${d.date}`, tag: `reminder-${d.date}` });
  for (const s of subs.filter((x) => x.user_id === d.userId)) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_secret } }, payload, { TTL: 3600 });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) {
        await del(`push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`);
        removed++;
      } else console.error('발송 실패', e.statusCode ?? e.message);
    }
  }
}
console.log(`보냄 ${sent}건 · 만료 구독 정리 ${removed}건`);
