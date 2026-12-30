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
const ROLLBACK_0007 = fileURLToPath(new URL('../rollback/0007_report_and_block.rollback.sql', import.meta.url));
const ROLLBACK_0008 = fileURLToPath(new URL('../rollback/0008_machine_photos.rollback.sql', import.meta.url));
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const E = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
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
async function asAnon<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.exec('set local role anon');
    await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
    return tx.query<T>(sql, params);
  });
}
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  (await as<T>(uid, sql, params)).rows[0];

const goalSql = (start: string, end: string, type = 'cut', budget = 2000) => `
  insert into goals (name, link_start, stats_start, end_date, target_kg, kcal_budget, weight_base_date, base_weight_tenths, daily_delta_tenths, goal_type, path_mode)
  values ('목표', '${start}', '${start}', '${end}', 70, ${budget}, '${start}', 730, -1, '${type}', 'reach_target') returning id`;

async function createMockSupabaseDb() {
  const instance = new PGlite({ extensions: { btree_gist } });
  await instance.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role authenticated;
    create role anon;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;

    create schema if not exists storage;
    create table if not exists storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table if not exists storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text not null references storage.buckets(id),
      name text not null,
      owner uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (bucket_id, name)
    );
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, anon;
    grant select on storage.buckets to authenticated;
    grant select, insert, update, delete on storage.objects to authenticated, anon;
  `);
  return instance;
}

beforeAll(async () => {
  db = await createMockSupabaseDb();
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
  it('같은 브라우저를 다른 계정이 구독하면 키가 같을 때만 소유자가 바뀐다', async () => {
    await as(B, `select save_push_subscription('https://push.example/1', 'p', 'a', 'ua')`);
    await expect(as(A, `select save_push_subscription('https://push.example/1', 'p2', 'a2', 'ua')`))
      .rejects.toThrow(/push_subscription_conflict/);
    expect((await one<{ c: number }>(B, `select count(*)::int c from push_subscriptions`)).c).toBe(1);
    expect((await one<{ c: number }>(A, `select count(*)::int c from push_subscriptions`)).c).toBe(0);

    await as(A, `select save_push_subscription('https://push.example/1', 'p', 'a', 'ua')`);
    expect((await one<{ c: number }>(B, `select count(*)::int c from push_subscriptions`)).c).toBe(0);
    expect((await one<{ c: number }>(A, `select count(*)::int c from push_subscriptions`)).c).toBe(1);
  });
  it('오류 기록은 쓰기만 가능', async () => {
    await as(A, `insert into client_errors (message) values ('TypeError: x')`);
    await expect(as(A, `select * from client_errors`)).rejects.toThrow(/permission denied/);
  });
});

describe('댓글 신고 · 사용자 차단 (0007)', () => {
  let cB = '';
  let cB2 = '';
  let cC = '';
  let gid = '';
  const from = addDays(today, -10);
  const to = addDays(today, 20);

  it('댓글 신고는 본인만 조회 가능하고, 피신고자·제3자·중복·본인댓글은 거부된다', async () => {
    const tokB = (await one<{ token: string }>(A, `insert into share_invites (can_comment) values (true) returning token`)).token;
    await as(B, `select accept_share_invite($1)`, [tokB]);

    cB = (await one<{ id: string }>(B,
      `insert into comments (owner_id, local_date, body) values ($1, $2, '좋은 식단이네요') returning id`, [A, today])).id;

    // 공유받지 않은 C는 볼 수 없는 댓글 신고 불가
    await expect(as(C, `select report_comment($1, 'spam')`, [cB])).rejects.toThrow(/comment_not_found/);
    // 본인 댓글 신고 불가
    await expect(as(B, `select report_comment($1, 'spam')`, [cB])).rejects.toThrow(/cannot_report_self/);
    // 잘못된 사유 거부
    await expect(as(A, `select report_comment($1, 'unknown')`, [cB])).rejects.toThrow(/invalid_reason/);

    // C도 A의 기록을 공유받아 댓글 작성
    const tokC = (await one<{ token: string }>(A, `insert into share_invites (can_comment) values (true) returning token`)).token;
    await as(C, `select accept_share_invite($1)`, [tokC]);
    cC = (await one<{ id: string }>(C,
      `insert into comments (owner_id, local_date, body) values ($1, $2, '멋져요') returning id`, [A, today])).id;

    // A가 B의 댓글 신고
    const rid = (await one<{ id: string }>(A,
      `select report_comment($1, 'harassment', '  욕설 테스트  ') id`, [cB])).id;
    expect(rid).toBeTruthy();
    // 중복 신고 거부
    await expect(as(A, `select report_comment($1, 'spam')`, [cB])).rejects.toThrow(/already_reported/);

    // 신고 본인(A)만 조회 가능, 피신고자(B)·제3자(C)는 조회 불가
    const rowsA = (await as<{ id: string; reason: string; detail: string; comment_excerpt: string; reported_user_id: string }>(
      A, `select id, reason, detail, comment_excerpt, reported_user_id from comment_reports`)).rows;
    expect(rowsA).toEqual([{ id: rid, reason: 'harassment', detail: '욕설 테스트', comment_excerpt: '좋은 식단이네요', reported_user_id: B }]);
    expect((await one<{ c: number }>(B, `select count(*)::int c from comment_reports`)).c).toBe(0);
    expect((await one<{ c: number }>(C, `select count(*)::int c from comment_reports`)).c).toBe(0);

    // 직접 insert/update/delete 모두 거부
    await expect(as(B, `insert into comment_reports (comment_owner_id, reported_user_id, reason) values ($1, $2, 'spam')`, [A, C])).rejects.toThrow(/permission denied/);
    await expect(as(A, `update comment_reports set detail = 'x' where id = $1`, [rid])).rejects.toThrow(/permission denied/);
    await expect(as(A, `delete from comment_reports where id = $1`, [rid])).rejects.toThrow(/permission denied/);

    // 댓글이 삭제되어도 신고 기록과 발췌(comment_excerpt)는 남는다
    await as(A, `delete from comments where id = $1`, [cB]);
    const afterDel = await one<{ comment_id: string | null; comment_excerpt: string }>(
      A, `select comment_id, comment_excerpt from comment_reports where id = $1`, [rid]);
    expect(afterDel).toEqual({ comment_id: null, comment_excerpt: '좋은 식단이네요' });
  });

  it('차단 시 즉시 공유 해제, 제3자 공유 댓글 상호 숨김, 남 대신 차단·해제 불가', async () => {
    await expect(as(B, `select block_user($1)`, [B])).rejects.toThrow(/cannot_block_self/);
    await expect(as(B, `select block_user($1)`, ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'])).rejects.toThrow(/user_not_found/);

    // B <-> C 양방향 공유 설정 + A의 공유 기록에 B도 댓글 추가
    const tokBC = (await one<{ token: string }>(B, `insert into share_invites (can_comment) values (true) returning token`)).token;
    await as(C, `select accept_share_invite($1)`, [tokBC]);
    const tokCB = (await one<{ token: string }>(C, `insert into share_invites (can_comment) values (true) returning token`)).token;
    await as(B, `select accept_share_invite($1)`, [tokCB]);
    cB2 = (await one<{ id: string }>(B,
      `insert into comments (owner_id, local_date, body) values ($1, $2, 'B의 두 번째 댓글') returning id`, [A, today])).id;

    // B가 C를 차단
    await as(B, `select block_user($1)`, [C]);

    // 양방향 shares 즉시 해제
    expect((await one<{ c: number }>(B, `select count(*)::int c from shares where owner_id = $1 or viewer_id = $1`, [C])).c).toBe(0);
    expect((await one<{ c: number }>(C, `select count(*)::int c from shares where owner_id = $1 or viewer_id = $1`, [B])).c).toBe(0);

    // 제3자(A)의 공유 기록 위에서도 B와 C는 서로의 댓글을 볼 수 없음 (A는 둘 다 볼 수 있음)
    const bOnA = (await as<{ id: string }>(B, `select id from comments where owner_id = $1`, [A])).rows.map((r) => r.id);
    const cOnA = (await as<{ id: string }>(C, `select id from comments where owner_id = $1`, [A])).rows.map((r) => r.id);
    const aOnA = (await as<{ id: string }>(A, `select id from comments where owner_id = $1`, [A])).rows.map((r) => r.id);
    expect(bOnA).toContain(cB2);
    expect(bOnA).not.toContain(cC);
    expect(cOnA).toContain(cC);
    expect(cOnA).not.toContain(cB2);
    expect(aOnA).toContain(cB2);
    expect(aOnA).toContain(cC);

    // 차단 목록은 본인만 조회, 남 대신 차단/해제/조회 불가
    expect((await as<{ blocked_id: string; display_name: string }>(B, `select blocked_id, display_name from my_blocks()`)).rows)
      .toMatchObject([{ blocked_id: C, display_name: '씨' }]);
    expect((await as(C, `select * from my_blocks()`)).rows).toEqual([]);
    expect((await one<{ c: number }>(C, `select count(*)::int c from user_blocks`)).c).toBe(0);
    expect((await one<{ b: boolean }>(A, `select is_blocked_between($1, $2) b`, [B, C])).b).toBe(false); // 제3자 엿보기 불가
    await expect(as(C, `insert into user_blocks (blocker_id, blocked_id) values ($1, $2)`, [B, A])).rejects.toThrow(/row-level security/);
    expect((await as(C, `delete from user_blocks where blocker_id = $1`, [B])).affectedRows).toBe(0);
    await as(C, `select unblock_user($1)`, [C]); // 아무 효과 없음
    await as(A, `select unblock_user($1)`, [C]); // B가 건 차단을 A가 풀 수 없음
    expect((await as(B, `select * from my_blocks()`)).rows).toHaveLength(1);
  });

  it('차단 시 초대 링크 거부(미소비)·댓글 작성 차단·그룹 이름 마스킹, 해제 시 복원', async () => {
    gid = (await one<{ id: string }>(A, `select id from groups limit 1`)).id;
    const invToken = (await one<{ token: string }>(A, `insert into share_invites (can_comment) values (true) returning token`)).token;

    // B가 A를 차단
    await as(B, `select block_user($1)`, [A]);

    // A->B 공유 해제 & 서로의 기록/댓글 조회 및 작성 불가
    expect((await one<{ c: number }>(B, `select count(*)::int c from daily_logs where user_id = $1`, [A])).c).toBe(0);
    expect((await one<{ c: number }>(B, `select count(*)::int c from comments where owner_id = $1`, [A])).c).toBe(0);
    expect((await one<{ c: number }>(A, `select count(*)::int c from comments where owner_id = $1 and author_id = $2`, [A, B])).c).toBe(0);
    await expect(as(B, `insert into comments (owner_id, local_date, body) values ($1, $2, '차단중')`, [A, today])).rejects.toThrow(/row-level security/);
    await expect(as(A, `insert into comments (owner_id, local_date, body) values ($1, $2, '차단중')`, [B, today])).rejects.toThrow(/row-level security/);

    // 초대 링크 조회 빈 결과, 수락 시 blocked_user 오류 + 토큰 미소비
    expect((await as(B, `select * from peek_share_invite($1)`, [invToken])).rows).toEqual([]);
    await expect(as(B, `select accept_share_invite($1)`, [invToken])).rejects.toThrow(/blocked_user/);

    // 방장(A)을 차단한 B는 그룹에서 나가게 되며, 방장(A)이 일반 멤버(B)를 차단하면 목록·순위에서 이름이 가려진다 (0013 반영)
    await expect(as(B, `select * from group_member_list($1)`, [gid])).rejects.toThrow(/not_a_member/);
    await as(B, `select unblock_user($1)`, [A]);
    const groupCode = (await one<{ invite_code: string }>(A, `select invite_code from groups where id = $1`, [gid])).invite_code;
    await as(B, `select join_group($1)`, [groupCode]);

    await as(A, `select block_user($1)`, [B]);
    const membersAsA = (await as<{ user_id: string; display_name: string }>(A, `select user_id, display_name from group_member_list($1)`, [gid])).rows;
    const boardAsA = (await as<{ user_id: string; display_name: string }>(A, `select user_id, display_name from group_leaderboard($1, $2, $3)`, [gid, from, to])).rows;
    expect(membersAsA.find((r) => r.user_id === B)?.display_name).toBe('차단한 사용자');
    expect(boardAsA.find((r) => r.user_id === B)?.display_name).toBe('차단한 사용자');

    // 차단 해제 후 그룹 이름·초대 링크·댓글 기능 복원
    await as(A, `select unblock_user($1)`, [B]);
    const membersAfter = (await as<{ user_id: string; display_name: string }>(A, `select user_id, display_name from group_member_list($1)`, [gid])).rows;
    const boardAfter = (await as<{ user_id: string; display_name: string }>(A, `select user_id, display_name from group_leaderboard($1, $2, $3)`, [gid, from, to])).rows;
    expect(membersAfter.find((r) => r.user_id === B)?.display_name).toBe('비');
    expect(boardAfter.find((r) => r.user_id === B)?.display_name).toBe('비');

    // 소비되지 않았던 초대 토큰이 정상 동작
    expect(await one(B, `select * from peek_share_invite($1)`, [invToken])).toEqual({
      owner_name: '에이', can_comment: true, expired: false, is_self: false,
    });
    expect((await one<{ o: string }>(B, `select accept_share_invite($1) o`, [invToken])).o).toBe(A);
    expect((await one<{ c: number }>(B, `select count(*)::int c from comments where id = $1`, [cB2])).c).toBe(1);
    const cB3 = (await one<{ id: string }>(B,
      `insert into comments (owner_id, local_date, body) values ($1, $2, '해제 후 댓글') returning id`, [A, today])).id;
    expect(cB3).toBeTruthy();

    // B가 C의 댓글도 하나 신고해 두어 탈퇴 시 정리 검증에 사용
    await as(B, `select unblock_user($1)`, [C]);
    await as(B, `select report_comment($1, 'other', '정리 테스트')`, [cC]);
    await as(B, `select block_user($1)`, [C]);
  });

  it('비로그인(anon 역할 및 sub="")은 모든 테이블과 새 RPC가 거부된다', async () => {
    for (const tbl of ['comment_reports', 'user_blocks', 'comments', 'daily_logs', 'profiles', 'shares', 'groups']) {
      await expect(asAnon(`select * from public.${tbl}`)).rejects.toThrow(/permission denied/);
    }
    await expect(asAnon(`select public.report_comment($1, 'spam')`, [cC])).rejects.toThrow(/permission denied/);
    await expect(asAnon(`select public.is_blocked_between($1, $2)`, [A, B])).rejects.toThrow(/permission denied/);
    await expect(asAnon(`select public.block_user($1)`, [A])).rejects.toThrow(/permission denied/);
    await expect(asAnon(`select public.unblock_user($1)`, [A])).rejects.toThrow(/permission denied/);
    await expect(asAnon(`select * from public.my_blocks()`)).rejects.toThrow(/permission denied/);

    // authenticated 역할이지만 JWT sub가 빈 문자열('')인 경우
    await expect(as('', `select public.report_comment($1, 'spam')`, [cC])).rejects.toThrow(/not authenticated/);
    await expect(as('', `select public.block_user($1)`, [A])).rejects.toThrow(/not authenticated/);
    await expect(as('', `select public.unblock_user($1)`, [A])).rejects.toThrow(/not authenticated/);
    await expect(as('', `select * from public.my_blocks()`)).rejects.toThrow(/not authenticated/);
    await expect(as('', `select public.delete_my_account()`)).rejects.toThrow(/not authenticated/);
    expect((await one<{ c: number }>('', `select count(*)::int c from public.comment_reports`)).c).toBe(0);
    expect((await one<{ c: number }>('', `select count(*)::int c from public.user_blocks`)).c).toBe(0);
  });
});

describe('머신 사진 접근 권한 (0008)', () => {
  it('비공개 버킷 설정과 12개 브랜드 기본값(false)이 시드된다', async () => {
    const bucket = await db.query<{
      id: string; name: string; public: boolean; file_size_limit: string; allowed_mime_types: string[];
    }>(`select id, name, public, file_size_limit::text, allowed_mime_types from storage.buckets where id = 'machine-photos'`);
    expect(bucket.rows).toEqual([{
      id: 'machine-photos',
      name: 'machine-photos',
      public: false,
      file_size_limit: '1048576',
      allowed_mime_types: ['image/webp'],
    }]);

    const brands = (await as<{ brand_id: string; approved: boolean }>(
      B, `select brand_id, approved from public.machine_photo_brands order by brand_id`)).rows;
    expect(brands).toHaveLength(12);
    expect(brands.every((b) => b.approved === false)).toBe(true);
    expect(brands.map((b) => b.brand_id)).toEqual([
      'arsenal', 'cybex', 'drax', 'gym80', 'hammer', 'lifefitness',
      'matrix', 'nautilus', 'newtech', 'panatta', 'precor', 'technogym',
    ]);
  });

  it('뷰어 명단(A, C)은 자기 행만 보고 모든 머신 사진을 읽고, 미명단(B)은 승인 브랜드만 읽는다', async () => {
    await db.exec(`
      insert into public.machine_photo_viewers (user_id) values ('${A}'), ('${C}') on conflict do nothing;
      insert into storage.buckets (id, name, public) values ('other-bucket', 'other-bucket', false) on conflict do nothing;
      insert into storage.objects (bucket_id, name) values
        ('machine-photos', 'hammer/hammer.hack-squat.webp'),
        ('machine-photos', 'lifefitness/lifefitness.leg-press.webp'),
        ('machine-photos', 'root-only.webp'),
        ('machine-photos', '/leading-slash.webp'),
        ('other-bucket', 'hammer/other.webp')
      on conflict do nothing;
    `);

    // 뷰어 명단은 본인 행만 조회 가능 (A는 C의 행을 볼 수 없고, B는 0행)
    expect((await as<{ user_id: string }>(A, `select user_id from public.machine_photo_viewers`)).rows).toEqual([{ user_id: A }]);
    expect((await as<{ user_id: string }>(C, `select user_id from public.machine_photo_viewers`)).rows).toEqual([{ user_id: C }]);
    expect((await as<{ user_id: string }>(B, `select user_id from public.machine_photo_viewers`)).rows).toEqual([]);

    // 모두 approved=false일 때: 뷰어(A)는 정상 경로 2건 모두 읽고, 비뷰어(B)는 0건
    const aFiles = (await as<{ name: string }>(
      A, `select name from storage.objects where bucket_id = 'machine-photos' order by name`)).rows.map((r) => r.name);
    expect(aFiles).toEqual(['hammer/hammer.hack-squat.webp', 'lifefitness/lifefitness.leg-press.webp']);
    expect((await as(B, `select name from storage.objects where bucket_id = 'machine-photos'`)).rows).toEqual([]);
    expect((await as('', `select name from storage.objects where bucket_id = 'machine-photos'`)).rows).toEqual([]);

    // lifefitness 브랜드만 approved=true로 변경 후: B는 lifefitness 파일만 읽을 수 있음
    await db.exec(`update public.machine_photo_brands set approved = true where brand_id = 'lifefitness'`);
    const bFiles = (await as<{ name: string }>(
      B, `select name from storage.objects where bucket_id = 'machine-photos' order by name`)).rows.map((r) => r.name);
    expect(bFiles).toEqual(['lifefitness/lifefitness.leg-press.webp']);
  });

  it('비로그인(anon)과 로그인(A, B) 모두 명단·브랜드·저장함 쓰기가 차단된다', async () => {
    // anon: machine_photo_viewers / machine_photo_brands 조회 및 쓰기 차단
    await expect(asAnon(`select * from public.machine_photo_viewers`)).rejects.toThrow(/permission denied/);
    await expect(asAnon(`select * from public.machine_photo_brands`)).rejects.toThrow(/permission denied/);
    await expect(asAnon(`insert into public.machine_photo_viewers (user_id) values ($1)`, [B])).rejects.toThrow(/permission denied/);
    await expect(asAnon(`update public.machine_photo_brands set approved = true where brand_id = 'hammer'`)).rejects.toThrow(/permission denied/);

    // anon: storage.objects(machine-photos) 조회 0건 및 쓰기 차단
    expect((await asAnon(`select name from storage.objects where bucket_id = 'machine-photos'`)).rows).toEqual([]);
    await expect(asAnon(`insert into storage.objects (bucket_id, name) values ('machine-photos', 'lifefitness/x.webp')`)).rejects.toThrow(/row-level security/);
    expect((await asAnon(`update storage.objects set name = 'x/y.webp' where bucket_id = 'machine-photos'`)).affectedRows).toBe(0);
    expect((await asAnon(`delete from storage.objects where bucket_id = 'machine-photos'`)).affectedRows).toBe(0);

    // A(뷰어), B(비뷰어): machine_photo_viewers / machine_photo_brands 직접 쓰기 거부
    for (const uid of [A, B]) {
      await expect(as(uid, `insert into public.machine_photo_viewers (user_id) values ($1)`, [B])).rejects.toThrow(/permission denied/);
      await expect(as(uid, `update public.machine_photo_viewers set user_id = $1`, [uid])).rejects.toThrow(/permission denied/);
      await expect(as(uid, `delete from public.machine_photo_viewers where user_id = $1`, [A])).rejects.toThrow(/permission denied/);
      await expect(as(uid, `insert into public.machine_photo_brands (brand_id, approved) values ('newbrand', true)`)).rejects.toThrow(/permission denied/);
      await expect(as(uid, `update public.machine_photo_brands set approved = true where brand_id = 'hammer'`)).rejects.toThrow(/permission denied/);
      await expect(as(uid, `delete from public.machine_photo_brands where brand_id = 'hammer'`)).rejects.toThrow(/permission denied/);

      // storage.objects 쓰기 정책 없음 -> insert/update/delete 모두 차단
      await expect(as(uid, `insert into storage.objects (bucket_id, name) values ('machine-photos', 'hammer/upload.webp')`)).rejects.toThrow(/row-level security/);
      expect((await as(uid, `update storage.objects set name = 'hammer/hacked.webp' where bucket_id = 'machine-photos'`)).affectedRows).toBe(0);
      expect((await as(uid, `delete from storage.objects where bucket_id = 'machine-photos'`)).affectedRows).toBe(0);
    }
  });

  it('delete_my_account() 호출 시 machine_photo_viewers 행까지 삭제된다', async () => {
    await db.exec(`
      insert into auth.users (id) values ('${E}');
      insert into public.machine_photo_viewers (user_id) values ('${E}');
    `);
    expect((await as<{ name: string }>(
      E, `select name from storage.objects where bucket_id = 'machine-photos' order by name`)).rows).toHaveLength(2);

    expect((await one<{ r: string }>(E, `select delete_my_account() r`)).r).toBe('deleted');
    const leftViewer = await db.query<{ c: number }>(
      `select count(*)::int c from public.machine_photo_viewers where user_id = $1`, [E]);
    expect(leftViewer.rows[0].c).toBe(0);
    // 다른 뷰어(A, C)는 유지됨
    const remaining = await db.query<{ c: number }>(`select count(*)::int c from public.machine_photo_viewers`);
    expect(remaining.rows[0].c).toBe(2);
  });
});

describe('회원 탈퇴', () => {
  it('B 탈퇴: B의 모든 데이터(신고·차단 포함) 삭제, A는 그대로', async () => {
    expect((await one<{ r: string }>(B, `select delete_my_account() r`)).r).toBe('deleted');
    const left = await db.query<{ c: number }>(`
      select (select count(*) from daily_logs where user_id = $1) + (select count(*) from foods where user_id = $1)
           + (select count(*) from goals where user_id = $1) + (select count(*) from group_members where user_id = $1)
           + (select count(*) from profiles where user_id = $1)
           + (select count(*) from comment_reports where reporter_id = $1 or reported_user_id = $1 or comment_owner_id = $1)
           + (select count(*) from user_blocks where blocker_id = $1 or blocked_id = $1)
           + (select count(*) from auth.users where id = $1) as c`, [B]);
    expect(Number(left.rows[0].c)).toBe(0);
    expect((await one<{ c: number }>(A, `select count(*)::int c from foods`)).c).toBeGreaterThan(0);
    expect((await one<{ c: number }>(A, `select count(*)::int c from group_members`)).c).toBe(1);
  });
  it('A 탈퇴: 방장이던 그룹·신고·뷰어 명단 기록도 삭제', async () => {
    expect((await one<{ r: string }>(A, `select delete_my_account() r`)).r).toBe('deleted');
    expect(Number((await db.query<{ c: number }>(`select count(*) c from groups`)).rows[0].c)).toBe(0);
    expect(Number((await db.query<{ c: number }>(`select count(*) c from comment_reports`)).rows[0].c)).toBe(0);
    expect(Number((await db.query<{ c: number }>(`select count(*) c from public.machine_photo_viewers where user_id = $1`, [A])).rows[0].c)).toBe(0);
  });
});

describe('마이그레이션 0007 멱등성 및 되돌리기 검증', () => {
  it('0007 두 번 실행해도 오류 없고, rollback 실행 후 0002·0004 상태로 복원된다', async () => {
    const db2 = await createMockSupabaseDb();
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      await db2.exec(readFileSync(MIGRATIONS + f, 'utf8'));
    }
    // 0007 두 번째 실행 (멱등성)
    await db2.exec(readFileSync(MIGRATIONS + '0007_report_and_block.sql', 'utf8'));

    const hasAfter = await db2.query<{ cr: string | null; ub: string | null; fn: string | null }>(`
      select to_regclass('public.comment_reports')::text cr,
             to_regclass('public.user_blocks')::text ub,
             to_regprocedure('public.report_comment(uuid,text,text)')::text fn`);
    expect(hasAfter.rows[0].cr).toBe('comment_reports');
    expect(hasAfter.rows[0].ub).toBe('user_blocks');
    expect(hasAfter.rows[0].fn).toBeTruthy();

    // rollback 실행 (2회 실행도 안전해야 함)
    const rollbackSql = readFileSync(ROLLBACK_0007, 'utf8');
    await db2.exec(rollbackSql);
    await db2.exec(rollbackSql);

    const afterRollback = await db2.query<{
      cr: string | null; ub: string | null;
      f1: string | null; f2: string | null; f3: string | null; f4: string | null; f5: string | null;
    }>(`
      select to_regclass('public.comment_reports')::text cr,
             to_regclass('public.user_blocks')::text ub,
             to_regprocedure('public.report_comment(uuid,text,text)')::text f1,
             to_regprocedure('public.block_user(uuid)')::text f2,
             to_regprocedure('public.unblock_user(uuid)')::text f3,
             to_regprocedure('public.my_blocks()')::text f4,
             to_regprocedure('public.is_blocked_between(uuid,uuid)')::text f5`);
    expect(afterRollback.rows[0]).toEqual({ cr: null, ub: null, f1: null, f2: null, f3: null, f4: null, f5: null });

    // rollback 후 0004 group_leaderboard('rest' 제외) 및 0002 comments 동작 확인
    await db2.exec(`insert into auth.users values ('${A}')`);
    const glDef = await db2.query<{ src: string }>(`
      select prosrc src from pg_proc where oid = to_regprocedure('public.group_leaderboard(uuid,date,date)')`);
    expect(glDef.rows[0].src).toContain(`muscle_code <> 'rest'`);

    // rollback 후 0007 재적용도 안전함
    await db2.exec(readFileSync(MIGRATIONS + '0007_report_and_block.sql', 'utf8'));
    const reapplied = await db2.query<{ cr: string | null }>(`select to_regclass('public.comment_reports')::text cr`);
    expect(reapplied.rows[0].cr).toBe('comment_reports');
    await db2.close();
  }, 60_000);
});

describe('마이그레이션 0008 멱등성 및 되돌리기 검증', () => {
  it('0008 두 번 실행해도 오류 없고, rollback 2회 실행 후 0007 상태 복원 및 재적용이 가능하다', async () => {
    const db3 = await createMockSupabaseDb();
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      await db3.exec(readFileSync(MIGRATIONS + f, 'utf8'));
    }

    // 0008 두 번째 실행 (멱등성)
    await db3.exec(readFileSync(MIGRATIONS + '0008_machine_photos.sql', 'utf8'));
    const afterIdempotent = await db3.query<{
      mv: string | null; mb: string | null; brand_cnt: number; bucket_cnt: number; policy_cnt: number;
    }>(`
      select to_regclass('public.machine_photo_viewers')::text mv,
             to_regclass('public.machine_photo_brands')::text mb,
             (select count(*)::int from public.machine_photo_brands) brand_cnt,
             (select count(*)::int from storage.buckets where id = 'machine-photos') bucket_cnt,
             (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'machine_photos_select_authenticated') policy_cnt
    `);
    expect(afterIdempotent.rows[0]).toEqual({
      mv: 'machine_photo_viewers',
      mb: 'machine_photo_brands',
      brand_cnt: 12,
      bucket_cnt: 1,
      policy_cnt: 1,
    });

    // 객체와 뷰어 행이 있는 상태에서 rollback 2회 실행
    await db3.exec(`
      insert into auth.users (id) values ('${A}');
      insert into public.machine_photo_viewers (user_id) values ('${A}');
      insert into storage.objects (bucket_id, name) values ('machine-photos', 'hammer/hammer.hack-squat.webp');
    `);
    const rollbackSql = readFileSync(ROLLBACK_0008, 'utf8');
    await db3.exec(rollbackSql);
    await db3.exec(rollbackSql);

    const afterRollback = await db3.query<{
      mv: string | null; mb: string | null; bucket_cnt: number; obj_cnt: number; policy_cnt: number;
    }>(`
      select to_regclass('public.machine_photo_viewers')::text mv,
             to_regclass('public.machine_photo_brands')::text mb,
             (select count(*)::int from storage.buckets where id = 'machine-photos') bucket_cnt,
             (select count(*)::int from storage.objects where bucket_id = 'machine-photos') obj_cnt,
             (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'machine_photos_select_authenticated') policy_cnt
    `);
    expect(afterRollback.rows[0]).toEqual({
      mv: null,
      mb: null,
      bucket_cnt: 0,
      obj_cnt: 0,
      policy_cnt: 0,
    });

    // delete_my_account()가 0007 상태로 복원되었는지 확인
    const delSrcRollback = await db3.query<{ src: string }>(
      `select prosrc src from pg_proc where oid = to_regprocedure('public.delete_my_account()')`);
    expect(delSrcRollback.rows[0].src).toContain('comment_reports');
    expect(delSrcRollback.rows[0].src).toContain('user_blocks');
    expect(delSrcRollback.rows[0].src).not.toContain('machine_photo_viewers');

    // rollback 후 0008 재적용 검증
    await db3.exec(readFileSync(MIGRATIONS + '0008_machine_photos.sql', 'utf8'));
    const reapplied = await db3.query<{
      mv: string | null; mb: string | null; brand_cnt: number; bucket_cnt: number; policy_cnt: number; src: string;
    }>(`
      select to_regclass('public.machine_photo_viewers')::text mv,
             to_regclass('public.machine_photo_brands')::text mb,
             (select count(*)::int from public.machine_photo_brands) brand_cnt,
             (select count(*)::int from storage.buckets where id = 'machine-photos') bucket_cnt,
             (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'machine_photos_select_authenticated') policy_cnt,
             (select prosrc from pg_proc where oid = to_regprocedure('public.delete_my_account()')) src
    `);
    expect(reapplied.rows[0].mv).toBe('machine_photo_viewers');
    expect(reapplied.rows[0].mb).toBe('machine_photo_brands');
    expect(reapplied.rows[0].brand_cnt).toBe(12);
    expect(reapplied.rows[0].bucket_cnt).toBe(1);
    expect(reapplied.rows[0].policy_cnt).toBe(1);
    expect(reapplied.rows[0].src).toContain('machine_photo_viewers');
    await db3.close();
  }, 60_000);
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
