import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migrationsDir = new URL('../migrations/', import.meta.url);
const migration0012 = readFileSync(new URL('0012_hardening.sql', migrationsDir), 'utf8');
const rollback0012 = readFileSync(new URL('./fixtures/0012_hardening.rollback.sql', import.meta.url), 'utf8');

const OWNER = '20000000-0000-4000-8000-000000000001';
const MEMBER = '20000000-0000-4000-8000-000000000002';
const OUTSIDER = '20000000-0000-4000-8000-000000000003';
const VIEWER = '20000000-0000-4000-8000-000000000004';
const LEAVING = '20000000-0000-4000-8000-000000000005';
const IDEMPOTENT_USER = '20000000-0000-4000-8000-000000000006';

let db: PGlite;
let previousDeleteDef: string;

async function as<T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.exec(uid !== null ? 'set local role authenticated' : 'set local role anon');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? '']);
    return tx.query<T>(sql, params);
  });
}

async function deleteDefinition() {
  const { rows } = await db.query<{ def: string }>(
    "select pg_get_functiondef('public.delete_my_account()'::regprocedure) as def",
  );
  return rows[0].def;
}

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

    create schema storage;
    create table storage.buckets (
      id text primary key, name text not null, public boolean not null default false,
      file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (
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

  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql') && f < '0012').sort()) {
    await db.exec(readFileSync(new URL(file, migrationsDir), 'utf8'));
  }

  previousDeleteDef = await deleteDefinition();

  // 넓은 기본 권한이 있는 환경에서도 0012가 새 표·함수 권한을 좁히는지 검증한다.
  await db.exec(`
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  await db.exec(migration0012);

  await db.query(
    'insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5), ($6)',
    [OWNER, MEMBER, OUTSIDER, VIEWER, LEAVING, IDEMPOTENT_USER],
  );
  await as(OWNER, "insert into public.profiles (display_name, time_zone, privacy_accepted_at, reminder_weight_hour) values ('방장', 'Asia/Seoul', now(), 8)");
  await as(MEMBER, "insert into public.profiles (display_name, time_zone) values ('회원', 'Asia/Seoul')");
  await as(OUTSIDER, "insert into public.profiles (display_name, time_zone) values ('외부인', 'America/New_York')");
  await as(VIEWER, "insert into public.profiles (display_name, time_zone) values ('뷰어', 'Europe/London')");
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe('푸시 구독 저장 강화 (save_push_subscription)', () => {
  it('https:// 와 2,048자 이하만 허용하고 잘못된 URL·빈 키·미인증·anon은 거부한다', async () => {
    const minValid = 'https://a';
    const maxValid = 'https://' + 'x'.repeat(2040);
    expect(maxValid.length).toBe(2048);

    await as(OWNER, 'select public.save_push_subscription($1, $2, $3, $4)', [minValid, 'k1', 's1', 'ua']);
    await as(OWNER, 'select public.save_push_subscription($1, $2, $3, $4)', [maxValid, 'k2', 's2', 'ua']);

    const tooLong = 'https://' + 'x'.repeat(2041);
    expect(tooLong.length).toBe(2049);

    for (const badEndpoint of [null, '', 'https://', 'http://push.example/1', 'HTTPS://push.example/1', tooLong]) {
      await expect(as(OWNER, 'select public.save_push_subscription($1, $2, $3, $4)', [badEndpoint, 'k', 's', 'ua']))
        .rejects.toThrow(/invalid_push_endpoint/);
    }

    for (const [p256, authSec] of [[null, 's'], ['', 's'], ['k', null], ['k', '']]) {
      await expect(as(OWNER, 'select public.save_push_subscription($1, $2, $3, $4)', ['https://push.example/bad', p256, authSec, 'ua']))
        .rejects.toThrow(/invalid_push_keys/);
    }

    await expect(as(null, 'select public.save_push_subscription($1, $2, $3, $4)', ['https://push.example/anon', 'k', 's', 'ua']))
      .rejects.toMatchObject({ code: '42501' });
    await expect(as('', 'select public.save_push_subscription($1, $2, $3, $4)', ['https://push.example/empty', 'k', 's', 'ua']))
      .rejects.toThrow(/not authenticated/);
  });

  it('본인 갱신은 허용하고, 타인 endpoint는 두 키가 모두 같을 때만 소유권을 이전한다', async () => {
    const endpoint = 'https://push.example/shared-device';
    const longUa = 'U'.repeat(500);

    await as(OWNER, 'select public.save_push_subscription($1, $2, $3, $4)', [endpoint, 'p-old', 'a-old', 'ua1']);
    await as(OWNER, 'select public.save_push_subscription($1, $2, $3, $4)', [endpoint, 'p-new', 'a-new', longUa]);

    const ownRow = (await as<{ p256dh: string; auth_secret: string; user_agent: string }>(
      OWNER,
      'select p256dh, auth_secret, user_agent from public.push_subscriptions where endpoint = $1',
      [endpoint],
    )).rows[0];
    expect(ownRow).toEqual({
      p256dh: 'p-new',
      auth_secret: 'a-new',
      user_agent: 'U'.repeat(400),
    });

    // 둘 다 다르거나 한쪽 키만 달라도 탈취 거부
    for (const [p256, authSec] of [['other-p', 'other-a'], ['other-p', 'a-new'], ['p-new', 'other-a']]) {
      await expect(as(OUTSIDER, 'select public.save_push_subscription($1, $2, $3, $4)', [endpoint, p256, authSec, 'ua-x']))
        .rejects.toThrow(/push_subscription_conflict/);
    }
    expect((await as<{ c: number }>(OWNER, 'select count(*)::int c from public.push_subscriptions where endpoint = $1', [endpoint])).rows[0].c).toBe(1);
    expect((await as<{ c: number }>(OUTSIDER, 'select count(*)::int c from public.push_subscriptions where endpoint = $1', [endpoint])).rows[0].c).toBe(0);

    // 같은 p256dh + auth_secret이면 소유권 이전 성공
    await as(OUTSIDER, 'select public.save_push_subscription($1, $2, $3, $4)', [endpoint, 'p-new', 'a-new', 'ua-transfer']);
    expect((await as<{ c: number }>(OWNER, 'select count(*)::int c from public.push_subscriptions where endpoint = $1', [endpoint])).rows[0].c).toBe(0);
    expect((await as<{ user_agent: string }>(OUTSIDER, 'select user_agent from public.push_subscriptions where endpoint = $1', [endpoint])).rows)
      .toEqual([{ user_agent: 'ua-transfer' }]);
  });
});

describe('그룹 초대 차단 은닉 · 실패 제한 (peek_group / join_group / group_invite_attempts)', () => {
  let gid = '';
  let code = '';

  beforeAll(async () => {
    gid = (await as<{ id: string }>(OWNER, "select public.create_group('보안 테스트 그룹') id")).rows[0].id;
    code = (await as<{ invite_code: string }>(OWNER, 'select invite_code from public.groups where id = $1', [gid])).rows[0].invite_code;
    await as(MEMBER, 'select public.join_group($1)', [code]);
  });

  it('peek_group은 volatile 함수이며 anon·미인증 호출이 차단된다', async () => {
    const { rows } = await db.query<{ provolatile: string }>(
      "select provolatile from pg_proc where oid = to_regprocedure('public.peek_group(text)')",
    );
    expect(rows[0].provolatile).toBe('v');

    await expect(as(null, 'select * from public.peek_group($1)', [code])).rejects.toMatchObject({ code: '42501' });
    await expect(as(null, 'select public.join_group($1)', [code])).rejects.toMatchObject({ code: '42501' });
    await expect(as('', 'select * from public.peek_group($1)', [code])).rejects.toThrow(/not authenticated/);
    await expect(as('', 'select public.join_group($1)', [code])).rejects.toThrow(/not authenticated/);
  });

  it('비회원일 때 방장과 서로 차단하면 틀린 코드와 완전히 같은 응답을 주고, 이미 가입한 회원은 차단과 무관하게 기존 동작을 유지한다', async () => {
    const invalidPeek = (await as(OUTSIDER, "select * from public.peek_group('nonexistent0')")).rows;
    const invalidJoin = (await as<{ id: string | null }>(OUTSIDER, "select public.join_group('nonexistent0') id")).rows[0];
    expect(invalidPeek).toEqual([]);
    expect(invalidJoin).toEqual({ id: null });

    // 방장이 외부인 차단
    await as(OWNER, 'select public.block_user($1)', [OUTSIDER]);
    expect((await as(OUTSIDER, 'select * from public.peek_group($1)', [code])).rows).toEqual(invalidPeek);
    expect((await as<{ id: string | null }>(OUTSIDER, 'select public.join_group($1) id', [code])).rows[0]).toEqual(invalidJoin);
    await as(OWNER, 'select public.unblock_user($1)', [OUTSIDER]);

    // 외부인이 방장 차단
    await as(OUTSIDER, 'select public.block_user($1)', [OWNER]);
    expect((await as(OUTSIDER, 'select * from public.peek_group($1)', [code])).rows).toEqual(invalidPeek);
    expect((await as<{ id: string | null }>(OUTSIDER, 'select public.join_group($1) id', [code])).rows[0]).toEqual(invalidJoin);
    await as(OUTSIDER, 'select public.unblock_user($1)', [OWNER]);

    // 이미 들어온 회원은 서로 차단해도 기존처럼 그룹 정보 및 group_id를 받는다
    await as(OWNER, 'select public.block_user($1)', [MEMBER]);
    expect((await as(MEMBER, 'select * from public.peek_group($1)', [code])).rows).toEqual([
      { group_id: gid, name: '보안 테스트 그룹', member_count: 2, already_member: true },
    ]);
    expect((await as<{ id: string }>(MEMBER, 'select public.join_group($1) id', [code])).rows[0]).toEqual({ id: gid });
    await as(OWNER, 'select public.unblock_user($1)', [MEMBER]);

    await as(MEMBER, 'select public.block_user($1)', [OWNER]);
    expect((await as(MEMBER, 'select * from public.peek_group($1)', [code])).rows).toEqual([
      { group_id: gid, name: '보안 테스트 그룹', member_count: 2, already_member: true },
    ]);
    expect((await as<{ id: string }>(MEMBER, 'select public.join_group($1) id', [code])).rows[0]).toEqual({ id: gid });
    await as(MEMBER, 'select public.unblock_user($1)', [OWNER]);
  });

  it('group_invite_attempts 표는 RLS+무정책이며 authenticated·anon 직접 조회/쓰기가 모두 불가하다', async () => {
    const { rows: [rls] } = await db.query<{ rls: boolean; policies: number }>(`
      select
        (select relrowsecurity from pg_class where oid = 'public.group_invite_attempts'::regclass) as rls,
        (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'group_invite_attempts') as policies
    `);
    expect(rls).toEqual({ rls: true, policies: 0 });

    for (const role of ['anon', 'authenticated']) {
      const { rows: [priv] } = await db.query<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }>(`
        select
          has_table_privilege($1, 'public.group_invite_attempts', 'select') as sel,
          has_table_privilege($1, 'public.group_invite_attempts', 'insert') as ins,
          has_table_privilege($1, 'public.group_invite_attempts', 'update') as upd,
          has_table_privilege($1, 'public.group_invite_attempts', 'delete') as del
      `, [role]);
      expect(priv).toEqual({ sel: false, ins: false, upd: false, del: false });
    }

    for (const uid of [null, OUTSIDER]) {
      await expect(as(uid, 'select * from public.group_invite_attempts')).rejects.toMatchObject({ code: '42501' });
      await expect(as(uid, 'insert into public.group_invite_attempts (user_id) values ($1)', [OUTSIDER])).rejects.toMatchObject({ code: '42501' });
      await expect(as(uid, 'update public.group_invite_attempts set attempted_at = now()')).rejects.toMatchObject({ code: '42501' });
      await expect(as(uid, 'delete from public.group_invite_attempts')).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('10분 내 20회 실패 시 21회째 올바른 코드까지 차단되고, 10분 경과 후 다시 허용된다', async () => {
    // 앞선 테스트에서 OUTSIDER는 이미 6회 실패(잘못된 코드 2 + 차단 상태 4) 기록이 누적되어 있음 -> 20회까지 채운다
    const beforeCount = (await db.query<{ c: number }>(
      'select count(*)::int c from public.group_invite_attempts where user_id = $1',
      [OUTSIDER],
    )).rows[0].c;
    expect(beforeCount).toBe(6);

    for (let i = beforeCount; i < 20; i++) {
      if (i % 2 === 0) {
        expect((await as(OUTSIDER, 'select * from public.peek_group($1)', ['bad-code-' + i])).rows).toEqual([]);
      } else {
        expect((await as<{ id: string | null }>(OUTSIDER, 'select public.join_group($1) id', ['bad-code-' + i])).rows[0]).toEqual({ id: null });
      }
    }

    const at20 = (await db.query<{ c: number }>(
      'select count(*)::int c from public.group_invite_attempts where user_id = $1',
      [OUTSIDER],
    )).rows[0].c;
    expect(at20).toBe(20);

    // 21회째는 올바른 초대 코드여도 group_rate_limited로 차단된다
    await expect(as(OUTSIDER, 'select * from public.peek_group($1)', [code])).rejects.toThrow(/group_rate_limited/);
    await expect(as(OUTSIDER, 'select public.join_group($1)', [code])).rejects.toThrow(/group_rate_limited/);

    // 다른 사용자는 제한되지 않는다
    expect((await as(VIEWER, 'select * from public.peek_group($1)', [code])).rows).toEqual([
      { group_id: gid, name: '보안 테스트 그룹', member_count: 2, already_member: false },
    ]);

    // 10분 경과 시뮬레이션 후 다시 허용된다
    await db.query(
      "update public.group_invite_attempts set attempted_at = now() - interval '10 minutes 1 second' where user_id = $1",
      [OUTSIDER],
    );
    expect((await as(OUTSIDER, 'select * from public.peek_group($1)', [code])).rows).toEqual([
      { group_id: gid, name: '보안 테스트 그룹', member_count: 2, already_member: false },
    ]);

    // 새 실패가 들어오면 10분이 지난 오래된 행은 정리되어 1건만 남는다
    expect((await as(OUTSIDER, "select * from public.peek_group('bad-after-10m')")).rows).toEqual([]);
    const afterCleanup = (await db.query<{ c: number }>(
      'select count(*)::int c from public.group_invite_attempts where user_id = $1',
      [OUTSIDER],
    )).rows[0].c;
    expect(afterCleanup).toBe(1);

    // 올바른 코드로 정상 가입 완료
    expect((await as<{ id: string }>(OUTSIDER, 'select public.join_group($1) id', [code])).rows[0]).toEqual({ id: gid });
  });

  it('회원 탈퇴 시 insufficient_privilege 환경 포함 group_invite_attempts 행이 함께 삭제된다', async () => {
    await as(LEAVING, "select * from public.peek_group('missing-code-1')");
    await as(LEAVING, "select public.join_group('missing-code-2')");
    expect((await db.query<{ c: number }>(
      'select count(*)::int c from public.group_invite_attempts where user_id = $1',
      [LEAVING],
    )).rows[0].c).toBe(2);

    await db.exec(`
      create function auth.deny_delete_hardening() returns trigger language plpgsql as $$
      begin raise insufficient_privilege; end $$;
      create trigger deny_delete_hardening before delete on auth.users
        for each row execute function auth.deny_delete_hardening();
    `);
    try {
      expect((await as<{ r: string }>(LEAVING, 'select public.delete_my_account() r')).rows[0]).toEqual({ r: 'data_deleted' });
      expect((await db.query<{ c: number }>(
        'select count(*)::int c from public.group_invite_attempts where user_id = $1',
        [LEAVING],
      )).rows[0].c).toBe(0);
      // 다른 사용자 실패 기록은 유지됨
      expect((await db.query<{ c: number }>(
        'select count(*)::int c from public.group_invite_attempts where user_id = $1',
        [OUTSIDER],
      )).rows[0].c).toBe(1);
    } finally {
      await db.exec('drop trigger deny_delete_hardening on auth.users; drop function auth.deny_delete_hardening();');
    }

    await as(LEAVING, "select public.join_group('missing-code-3')");
    expect((await as<{ r: string }>(LEAVING, 'select public.delete_my_account() r')).rows[0]).toEqual({ r: 'deleted' });
    expect((await db.query<{ c: number }>(
      'select count(*)::int c from public.group_invite_attempts where user_id = $1',
      [LEAVING],
    )).rows[0].c).toBe(0);
  });
});

describe('공유 프로필 최소 열람 (shared_profile)', () => {
  it('can_view일 때만 display_name과 time_zone만 반환하고 비공유·차단·본인·미인증·anon은 거부한다', async () => {
    // 공유 전: VIEWER, 본인(OWNER), 미인증은 0행
    expect((await as(VIEWER, 'select * from public.shared_profile($1)', [OWNER])).rows).toEqual([]);
    expect((await as(OWNER, 'select * from public.shared_profile($1)', [OWNER])).rows).toEqual([]);
    expect((await as('', 'select * from public.shared_profile($1)', [OWNER])).rows).toEqual([]);
    await expect(as(null, 'select * from public.shared_profile($1)', [OWNER])).rejects.toMatchObject({ code: '42501' });

    // 공유 수락 후: display_name, time_zone 2개 컬럼만 반환
    const token = (await as<{ token: string }>(OWNER, 'insert into public.share_invites (can_comment) values (false) returning token')).rows[0].token;
    await as(VIEWER, 'select public.accept_share_invite($1)', [token]);
    const res = await as(VIEWER, 'select * from public.shared_profile($1)', [OWNER]);
    expect(res.rows).toEqual([{ display_name: '방장', time_zone: 'Asia/Seoul' }]);
    expect(Object.keys(res.rows[0])).toEqual(['display_name', 'time_zone']);

    // 본인은 여전히 0행
    expect((await as(OWNER, 'select * from public.shared_profile($1)', [OWNER])).rows).toEqual([]);

    // 차단 시 0행
    await as(OWNER, 'select public.block_user($1)', [VIEWER]);
    expect((await as(VIEWER, 'select * from public.shared_profile($1)', [OWNER])).rows).toEqual([]);
    await as(OWNER, 'select public.unblock_user($1)', [VIEWER]);

    // 기존 profiles의 shared_read 정책은 유지된다
    const { rows: [pol] } = await db.query<{ cnt: number }>(
      "select count(*)::int cnt from pg_policies where schemaname = 'public' and tablename = 'profiles' and policyname = 'shared_read'",
    );
    expect(pol.cnt).toBe(1);
  });
});

describe('0012 멱등성 · 되돌리기(2회) · 재적용 검증', () => {
  it('0012 두 번 실행해도 데이터 보존, rollback 2회 실행 시 0011 복원, 재적용 후 정상 동작한다', async () => {
    await as(IDEMPOTENT_USER, "select public.save_push_subscription('https://push.example/keep', 'kp', 'ka', 'ua')");
    await as(IDEMPOTENT_USER, "select * from public.peek_group('missing-idemp')");

    // 0012 2회차 실행 (멱등성)
    await db.exec(migration0012);
    expect((await as<{ c: number }>(IDEMPOTENT_USER, "select count(*)::int c from public.push_subscriptions where endpoint = 'https://push.example/keep'")).rows[0].c).toBe(1);
    expect((await db.query<{ c: number }>('select count(*)::int c from public.group_invite_attempts where user_id = $1', [IDEMPOTENT_USER])).rows[0].c).toBe(1);

    // rollback 2회 실행
    await db.exec(rollback0012);
    await db.exec(rollback0012);

    const { rows: [afterRollback] } = await db.query<{
      attempts_tbl: string | null;
      shared_fn: string | null;
      peek_vol: string;
    }>(`
      select
        to_regclass('public.group_invite_attempts')::text as attempts_tbl,
        to_regprocedure('public.shared_profile(uuid)')::text as shared_fn,
        (select provolatile from pg_proc where oid = to_regprocedure('public.peek_group(text)')) as peek_vol
    `);
    expect(afterRollback).toEqual({ attempts_tbl: null, shared_fn: null, peek_vol: 's' });
    expect(await deleteDefinition()).toBe(previousDeleteDef);

    // 0002 동작으로 복원 확인 (join_group 미존재 코드 시 group_not_found, save_push_subscription 키 달라도 이전, anon 차단 유지)
    await expect(as(IDEMPOTENT_USER, "select public.join_group('missing-after-rb')")).rejects.toThrow(/group_not_found/);
    await as(OWNER, "select public.save_push_subscription('https://push.example/keep', 'other-p', 'other-a', 'ua')");
    expect((await as<{ c: number }>(OWNER, "select count(*)::int c from public.push_subscriptions where endpoint = 'https://push.example/keep'")).rows[0].c).toBe(1);
    await expect(as(null, 'select public.delete_my_account()')).rejects.toMatchObject({ code: '42501' });

    // 0012 재적용
    await db.exec(migration0012);
    expect((await db.query<{ rel: string | null }>("select to_regclass('public.group_invite_attempts')::text rel")).rows[0].rel)
      .toBe('group_invite_attempts');
    expect((await db.query<{ fn: string | null }>("select to_regprocedure('public.shared_profile(uuid)')::text fn")).rows[0].fn)
      .toBeTruthy();
    await expect(as(IDEMPOTENT_USER, "select public.save_push_subscription('https://push.example/keep', 'diff-p', 'diff-a', 'ua')"))
      .rejects.toThrow(/push_subscription_conflict/);
    expect((await as<{ id: string | null }>(IDEMPOTENT_USER, "select public.join_group('missing-reapplied') id")).rows[0])
      .toEqual({ id: null });
  });
});
