// supabase/migrations/*.sql 을 인메모리 Postgres(PGlite)에 적용하고
// 계정 간 격리, 공유·코멘트·그룹 권한, 순위 계산, 탈퇴를 실제 SQL로 검증한다.
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { accruedMileage, mileageValue } from '../../src/domain/calc';
import { addDays, todayIn } from '../../src/domain/dates';
import { emptySnapshot, type Snapshot } from '../../src/domain/types';

const MIGRATIONS = fileURLToPath(new URL('../migrations/', import.meta.url));
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const today = todayIn('Asia/Seoul');
let db: PGlite;

/** 로그인 사용자 uid 로 한 트랜잭션 실행 (Supabase의 authenticated 역할 + JWT sub 흉내) */
async function as<T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.exec('set local role authenticated');
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
    return tx.query<T>(sql, params);
  });
}
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  (await as<T>(uid, sql, params)).rows[0];

const goalSql = (start: string, end: string, type = 'cut', budget = 2000) => `
  insert into goals (name, link_start, stats_start, end_date, target_kg, kcal_budget, weight_base_date, base_weight_tenths, daily_delta_tenths, goal_type, path_mode)
  values ('목표', '${start}', '${start}', '${end}', 70, ${budget}, '${start}', 730, -1, '${type}', 'reach_target') returning id`;

beforeAll(async () => {
  db = new PGlite({ extensions: { btree_gist } });
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role authenticated;
    create role anon;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
  `);
  for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(MIGRATIONS + f, 'utf8'));
  }
  await db.exec(`insert into auth.users values ('${A}'), ('${B}'), ('${C}')`);
}, 60_000);

describe('온보딩과 날짜 창', () => {
  it('프로필·목표·날짜 창 생성, 재실행 시 중복 없음', async () => {
    await as(A, `insert into profiles (display_name, time_zone) values ('에이', 'Asia/Seoul')`);
    await as(A, goalSql(addDays(today, -10), addDays(today, 20)));
    expect((await one<{ n: number }>(A, `select ensure_days($1, $2) n`, [addDays(today, -10), addDays(today, 10)])).n).toBe(21);
    expect((await one<{ n: number }>(A, `select ensure_daily_window() n`)).n).toBe(0);
  });
  it('날짜 창은 프로필 시간대의 오늘부터', async () => {
    await as(C, `insert into profiles (display_name, time_zone) values ('씨', 'America/Los_Angeles')`);
    expect((await one<{ n: number }>(C, `select ensure_daily_window() n`)).n).toBe(11);
    const r = await one<{ min: string }>(C, `select min(local_date)::text as min from daily_logs`);
    expect(r.min).toBe(todayIn('America/Los_Angeles'));
  });
  it('잘못된 시간대는 거부', async () => {
    await expect(as(B, `insert into profiles (time_zone) values ('Mars/Base')`)).rejects.toThrow(/invalid time zone/);
  });
  it('제목·목표 체중은 저장하지 않는다 (예외값만)', async () => {
    const r = await one<{ t: string | null; w: number | null }>(A, `select title_override t, target_override_tenths w from daily_logs limit 1`);
    expect(r).toEqual({ t: null, w: null });
  });
});

describe('하루 메모 · 신체 치수 (0003)', () => {
  it('저장되고, 범위를 벗어난 값은 거부', async () => {
    const r = await one<{ memo: string; condition: number; sleep_h: string; waist_cm: string }>(A,
      `update daily_logs set memo = '잘 잠', condition = 4, sleep_h = 7.5, waist_cm = 81.2 where local_date = $1
       returning memo, condition, sleep_h::text, waist_cm::text`, [today]);
    expect(r).toEqual({ memo: '잘 잠', condition: 4, sleep_h: '7.5', waist_cm: '81.2' });
    await expect(as(A, `update daily_logs set condition = 6 where local_date = $1`, [today])).rejects.toThrow(/check/);
    await expect(as(A, `update daily_logs set waist_cm = 0 where local_date = $1`, [today])).rejects.toThrow(/check/);
  });
});

describe('운동 부위 세부 항목 (0004)', () => {
  it('세부 부위와 완전휴식을 기록할 수 있다', async () => {
    const d = await one<{ id: string }>(A, `select id from daily_logs where local_date = $1`, [addDays(today, 9)]);
    for (const code of ['upper_chest', 'quads', 'glutes', 'rest']) {
      await as(A, `insert into daily_muscles (daily_id, muscle_code) values ($1, $2)`, [d.id, code]);
    }
    const r = await one<{ n: number }>(A, `select count(*)::int n from daily_muscles where daily_id = $1`, [d.id]);
    expect(r.n).toBe(4);
    expect((await one<{ label: string }>(A, `select label from muscles where code = 'front_delt'`)).label).toBe('전면어깨');
    await expect(as(A, `insert into daily_muscles (daily_id, muscle_code) values ($1, 'nope')`, [d.id])).rejects.toThrow(/foreign key/);
  });
});

describe('계정 간 격리', () => {
  it('B는 A의 기록을 보거나 바꿀 수 없다', async () => {
    await as(B, `insert into profiles (display_name) values ('비')`);
    await as(B, goalSql(addDays(today, -10), addDays(today, 20), 'bulk', 3000));
    await as(B, `select ensure_days($1, $2)`, [addDays(today, -10), today]);
    const dA = await one<{ id: string; week_id: string }>(A, `select id, week_id from daily_logs where local_date = $1`, [today]);
    await as(A, `insert into foods (id, daily_id, name, kcal, protein_g) values (gen_random_uuid(), $1, '닭가슴살', 200, 20)`, [dA.id]);

    expect((await one<{ c: number }>(B, `select count(*)::int c from daily_logs where user_id = $1`, [A])).c).toBe(0);
    expect((await one<{ c: number }>(B, `select count(*)::int c from foods where user_id = $1`, [A])).c).toBe(0);
    expect((await one<{ c: number }>(B, `select count(*)::int c from profiles`)).c).toBe(1);
    await expect(as(B, `insert into foods (id, daily_id, name, kcal, protein_g) values (gen_random_uuid(), $1, 'x', 1, 1)`, [dA.id])).rejects.toThrow(/row-level security/);
    expect((await as(B, `update foods set name = 'hacked' where user_id = $1`, [A])).affectedRows).toBe(0);
    expect((await as(B, `delete from daily_logs where user_id = $1`, [A])).affectedRows).toBe(0);
    await expect(as(B, `update daily_logs set week_id = $1 where user_id = $2`, [dA.week_id, B])).rejects.toThrow(/row-level security/);
    await expect(as(B, `insert into goals (user_id, name, link_start, stats_start, end_date, target_kg, weight_base_date, base_weight_tenths) values ($1, 'x', '2030-01-01', '2030-01-01', '2030-02-01', 70, '2030-01-01', 700)`, [A])).rejects.toThrow(/row-level security/);
  });
  it('같은 사람의 목표 기간은 겹칠 수 없다', async () => {
    await expect(as(A, goalSql(addDays(today, 5), addDays(today, 40)))).rejects.toThrow(/exclusion constraint/);
  });
});

describe('기록 공유와 코멘트', () => {
  let token = '';
  it('초대 확인·수락 후 읽기만 가능', async () => {
    token = (await one<{ token: string }>(A, `insert into share_invites (can_comment) values (true) returning token`)).token;
    expect(await one(B, `select * from peek_share_invite($1)`, [token])).toEqual({ owner_name: '에이', can_comment: true, expired: false, is_self: false });
    expect((await one<{ o: string }>(B, `select accept_share_invite($1) o`, [token])).o).toBe(A);

    expect((await one<{ c: number }>(B, `select count(*)::int c from daily_logs where user_id = $1`, [A])).c).toBeGreaterThan(0);
    expect((await one<{ c: number }>(B, `select count(*)::int c from foods where user_id = $1`, [A])).c).toBe(1);
    expect((await one<{ c: number }>(C, `select count(*)::int c from daily_logs where user_id = $1`, [A])).c).toBe(0);
    expect((await as(B, `update daily_logs set cardio_kcal = 999 where user_id = $1`, [A])).affectedRows).toBe(0);
    expect((await as(B, `delete from foods where user_id = $1`, [A])).affectedRows).toBe(0);
  });
  it('초대는 한 번만, 본인·만료 초대는 거부', async () => {
    await expect(as(C, `select accept_share_invite($1)`, [token])).rejects.toThrow(/invite_not_found/);
    const self = (await one<{ token: string }>(A, `insert into share_invites default values returning token`)).token;
    await expect(as(A, `select accept_share_invite($1)`, [self])).rejects.toThrow(/invite_self/);
    const old = (await one<{ token: string }>(A, `insert into share_invites (expires_at) values (now() - interval '1 day') returning token`)).token;
    await expect(as(C, `select accept_share_invite($1)`, [old])).rejects.toThrow(/invite_expired/);
  });
  it('공유 대상은 바꿀 수 없고, 코멘트 권한만 바꿀 수 있다', async () => {
    await expect(as(A, `update shares set viewer_id = $1 where viewer_id = $2`, [C, B])).rejects.toThrow(/permission denied/);
    const peers = (await as<{ display_name: string; i_share: boolean; can_comment_on_me: boolean }>(A, `select * from my_peers()`)).rows;
    expect(peers).toMatchObject([{ display_name: '비', i_share: true, can_comment_on_me: true }]);
  });
  it('코멘트: 권한 있는 사람만 쓰고, 이름은 서버가 채운다', async () => {
    const c = await one<{ id: string; author_name: string }>(B, `insert into comments (owner_id, local_date, body, author_name) values ($1, $2, '단백질 좋아요', '사칭') returning id, author_name`, [A, today]);
    expect(c.author_name).toBe('비');
    await as(A, `update shares set can_comment = false where viewer_id = $1`, [B]);
    await expect(as(B, `insert into comments (owner_id, local_date, body) values ($1, $2, '또')`, [A, today])).rejects.toThrow(/row-level security/);
    await as(A, `insert into comments (owner_id, local_date, body) values ($1, $2, '감사합니다')`, [A, today]);
    expect((await one<{ c: number }>(B, `select count(*)::int c from comments where owner_id = $1`, [A])).c).toBe(2);
    expect((await one<{ c: number }>(C, `select count(*)::int c from comments`)).c).toBe(0);
    expect((await as(A, `delete from comments where id = $1`, [c.id])).affectedRows).toBe(1); // 기록 주인은 남의 코멘트도 지울 수 있다
  });
  it('공유를 끊으면 바로 못 본다', async () => {
    await as(B, `delete from shares where owner_id = $1`, [A]); // 받은 사람이 그만 보기
    expect((await one<{ c: number }>(B, `select count(*)::int c from daily_logs where user_id = $1`, [A])).c).toBe(0);
  });
});

describe('그룹 챌린지', () => {
  let gid = '';
  let code = '';
  it('만들기·참여, 비회원은 볼 수 없다', async () => {
    gid = (await one<{ id: string }>(A, `select create_group('헬스 친구') id`)).id;
    code = (await one<{ invite_code: string }>(A, `select invite_code from groups where id = $1`, [gid])).invite_code;
    expect(await one(B, `select name, member_count, already_member from peek_group($1)`, [code])).toEqual({ name: '헬스 친구', member_count: 1, already_member: false });
    expect((await one<{ id: string }>(B, `select join_group($1) id`, [code])).id).toBe(gid);
    expect((await one<{ c: number }>(B, `select count(*)::int c from group_members where group_id = $1`, [gid])).c).toBe(2);
    expect((await one<{ c: number }>(C, `select count(*)::int c from groups`)).c).toBe(0);
    await expect(as(C, `select * from group_leaderboard($1, $2, $3)`, [gid, today, today])).rejects.toThrow(/not_a_member/);
    expect((await as(B, `update groups set name = '해킹' where id = $1`, [gid])).affectedRows).toBe(0);
    await expect(as(A, `update groups set owner_id = $1 where id = $2`, [B, gid])).rejects.toThrow(/permission denied/);
  });
  it('순위 마일리지는 앱 계산과 같다', async () => {
    // A(감량, 2000kcal)와 B(증량, 3000kcal)의 지난 3일 기록
    for (const [uid, kcals] of [[A, [1800, 2300, 1500]], [B, [3200, 2800, 3500]]] as const) {
      for (let i = 0; i < 3; i++) {
        const date = addDays(today, -1 - i);
        const d = await one<{ id: string }>(uid, `select id from daily_logs where local_date = $1`, [date]);
        await as(uid, `insert into foods (id, daily_id, name, kcal, protein_g) values (gen_random_uuid(), $1, '식사', $2, 10)`, [d.id, kcals[i]]);
        await as(uid, `update daily_logs set cardio_kcal = $2, measured_kg = 70 where id = $1`, [d.id, i * 100]);
        if (i === 0) await as(uid, `insert into daily_muscles (daily_id, muscle_code) values ($1, 'chest')`, [d.id]);
      }
    }
    const from = addDays(today, -10), to = addDays(today, 20);
    const board = (await as<{ user_id: string; food_days: number; workout_days: number; weigh_days: number; cardio_kcal: string; mileage: string }>(
      B, `select * from group_leaderboard($1, $2, $3)`, [gid, from, to])).rows;

    for (const uid of [A, B]) {
      const snap = await snapshotOf(uid);
      const g = snap.goals[0];
      const row = board.find((r) => r.user_id === uid)!;
      expect(Number(row.mileage)).toBe(accruedMileage(snap, g, to, today));
      expect(row.food_days).toBe(uid === A ? 4 : 3);
      expect(row.workout_days).toBe(1);
      expect(row.weigh_days).toBe(3);
      expect(Number(row.cardio_kcal)).toBe(300);
    }
    // 손 계산: A = (2000-1800+0)+(2000-2300+100)+(2000-1500+200)+(2000-200) = 2500, B = (3200-0-3000)+(2800-100-3000)+(3500-200-3000) = 200
    expect(Number(board.find((r) => r.user_id === A)!.mileage)).toBe(2500);
    expect(Number(board.find((r) => r.user_id === B)!.mileage)).toBe(mileageValue('bulk', 3000, 3200, 0) + mileageValue('bulk', 3000, 2800, 100) + mileageValue('bulk', 3000, 3500, 200));
  });
  it('방장은 내보낼 수 있고, 멤버는 나갈 수 있다', async () => {
    expect((await as(A, `delete from group_members where group_id = $1 and user_id = $2`, [gid, B])).affectedRows).toBe(1);
    await as(B, `select join_group($1)`, [code]);
    expect((await as(B, `delete from group_members where group_id = $1 and user_id = $2`, [gid, B])).affectedRows).toBe(1);
    await as(B, `select join_group($1)`, [code]);
  });
});

describe('알림 구독·오류 기록', () => {
  it('같은 브라우저를 다른 계정이 구독하면 소유자가 바뀐다', async () => {
    await as(B, `select save_push_subscription('https://push.example/1', 'p', 'a', 'ua')`);
    await as(A, `select save_push_subscription('https://push.example/1', 'p2', 'a2', 'ua')`);
    expect((await one<{ c: number }>(B, `select count(*)::int c from push_subscriptions`)).c).toBe(0);
    expect((await one<{ c: number }>(A, `select count(*)::int c from push_subscriptions`)).c).toBe(1);
  });
  it('오류 기록은 쓰기만 가능', async () => {
    await as(A, `insert into client_errors (message) values ('TypeError: x')`);
    await expect(as(A, `select * from client_errors`)).rejects.toThrow(/permission denied/);
  });
});

describe('회원 탈퇴', () => {
  it('B 탈퇴: B의 모든 데이터 삭제, A는 그대로', async () => {
    expect((await one<{ r: string }>(B, `select delete_my_account() r`)).r).toBe('deleted');
    const left = await db.query<{ c: number }>(`
      select (select count(*) from daily_logs where user_id = $1) + (select count(*) from foods where user_id = $1)
           + (select count(*) from goals where user_id = $1) + (select count(*) from group_members where user_id = $1)
           + (select count(*) from profiles where user_id = $1) + (select count(*) from auth.users where id = $1) as c`, [B]);
    expect(Number(left.rows[0].c)).toBe(0);
    expect((await one<{ c: number }>(A, `select count(*)::int c from foods`)).c).toBeGreaterThan(0);
    expect((await one<{ c: number }>(A, `select count(*)::int c from group_members`)).c).toBe(1);
  });
  it('A 탈퇴: 방장이던 그룹도 삭제', async () => {
    expect((await one<{ r: string }>(A, `select delete_my_account() r`)).r).toBe('deleted');
    expect(Number((await db.query<{ c: number }>(`select count(*) c from groups`)).rows[0].c)).toBe(0);
  });
});

/** DB 행을 앱 Snapshot 형태로 (순위 검증용) */
async function snapshotOf(uid: string): Promise<Snapshot> {
  const q = async <T>(sql: string) => (await db.query<T>(sql, [uid])).rows;
  const s = emptySnapshot();
  s.goals = (await q<Record<string, string | number>>(`select * from goals where user_id = $1`)).map((g) => ({
    id: String(g.id), name: String(g.name), linkStart: iso(g.link_start), statsStart: iso(g.stats_start), endDate: iso(g.end_date),
    targetKg: Number(g.target_kg), kcalBudget: Number(g.kcal_budget), weightBaseDate: iso(g.weight_base_date),
    baseWeightTenths: Number(g.base_weight_tenths), dailyDeltaTenths: Number(g.daily_delta_tenths),
    goalType: g.goal_type as 'cut', pathMode: g.path_mode as 'reach_target', memo: '', version: 1,
  }));
  s.dailies = (await q<Record<string, string | number | null>>(`select * from daily_logs where user_id = $1`)).map((d) => ({
    id: String(d.id), localDate: iso(d.local_date), weekId: String(d.week_id), titleOverride: null, targetOverrideTenths: null,
    measuredKg: d.measured_kg == null ? null : Number(d.measured_kg), cardioKcal: Number(d.cardio_kcal),
    legacyKcal: null, legacyProteinG: null, version: 1,
  }));
  s.foods = (await q<Record<string, string | number>>(`select * from foods where user_id = $1`)).map((f) => ({
    id: String(f.id), dailyId: String(f.daily_id), name: String(f.name), kcal: Number(f.kcal), proteinG: Number(f.protein_g),
    createdAt: String(f.created_at), updatedAt: '', version: 1,
  }));
  return s;
}
function iso(v: unknown): string {
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}
