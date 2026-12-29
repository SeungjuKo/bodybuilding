import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migrations = new URL('../migrations/', import.meta.url);
const migration = readFileSync(new URL('0009_gyms.sql', migrations), 'utf8');
const rollback = readFileSync(new URL('./fixtures/0009_gyms.rollback.sql', import.meta.url), 'utf8');
const owner = '10000000-0000-4000-8000-000000000001';
const member = '10000000-0000-4000-8000-000000000002';
const outsider = '10000000-0000-4000-8000-000000000003';
const leaving = '10000000-0000-4000-8000-000000000004';
let db: PGlite;

async function as<T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.exec(uid ? 'set local role authenticated' : 'set local role anon');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? '']);
    return tx.query<T>(sql, params);
  });
}

async function makeGym(uid: string, name = '가상 헬스장') {
  const { rows: [gym] } = await as<{ id: string }>(uid, 'select create_gym($1) id', [name]);
  const { rows: [{ code }] } = await as<{ code: string }>(uid, 'select gym_invite_code($1) code', [gym.id]);
  return { ...gym, code };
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
      id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets(id),
      name text not null, owner uuid, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(), unique (bucket_id, name)
    );
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, anon;
    grant select on storage.buckets to authenticated;
    grant select, insert, update, delete on storage.objects to authenticated, anon;
  `);
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql') && !f.startsWith('0009')).sort()) {
    await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await db.exec(`
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  await db.exec(migration);
  await db.query('insert into auth.users values ($1), ($2), ($3), ($4)', [owner, member, outsider, leaving]);
}, 60_000);

afterAll(async () => { await db?.close(); });

describe('헬스장 권한과 데이터', () => {
  it('주인·구성원·비구성원·비로그인의 세 테이블 읽기와 쓰기를 제한한다', async () => {
    const { id, code } = await makeGym(owner);
    await as(member, 'select join_gym($1)', [code]);
    await db.query("insert into profiles (user_id, display_name) values ($1, '가상 회원')", [member]);
    await db.query("insert into exercises (user_id, name, muscle_group, load_basis) values ($1, '가상 운동', 'chest', 'total')", [member]);
    const { rows: [machine] } = await as<{ id: string }>(owner,
      "insert into gym_machines (gym_id, name) values ($1, '가상 기구') returning id", [id]);

    for (const uid of [owner, member, outsider]) {
      const visible = uid !== outsider;
      expect((await as(uid, 'select id from gyms where id = $1', [id])).rows).toEqual(visible ? [{ id }] : []);
      expect((await as(uid, 'select id from gym_machines where gym_id = $1', [id])).rows)
        .toEqual(visible ? [machine] : []);
      expect((await as(uid, 'select user_id from gym_members where gym_id = $1', [id])).rows)
        .toEqual(visible ? [{ user_id: uid }] : []);
      await expect(as(uid, "insert into gyms (name) values ('직접 입력')")).rejects.toThrow(/permission denied/);
      await expect(as(uid, 'insert into gym_members (gym_id, user_id) values ($1, $2)', [id, uid]))
        .rejects.toThrow(/permission denied/);
      await expect(as(uid, 'update gym_members set joined_at = now() where gym_id = $1', [id]))
        .rejects.toThrow(/permission denied/);
      if (uid === owner) continue;
      expect((await as(uid, "update gyms set name = '바뀐 이름' where id = $1", [id])).affectedRows).toBe(0);
      expect((await as(uid, 'delete from gyms where id = $1', [id])).affectedRows).toBe(0);
      await expect(as(uid, "insert into gym_machines (gym_id, name) values ($1, '다른 기구')", [id]))
        .rejects.toThrow(/row-level security/);
      expect((await as(uid, "update gym_machines set name = '바뀐 기구' where id = $1", [machine.id])).affectedRows).toBe(0);
      expect((await as(uid, 'delete from gym_machines where id = $1', [machine.id])).affectedRows).toBe(0);
      expect((await as(uid, 'delete from gym_members where gym_id = $1 and user_id = $2', [id, owner])).affectedRows).toBe(0);
    }

    for (const statement of [
      'select id from gyms', "insert into gyms (name) values ('가상')", "update gyms set name = '가상'", 'delete from gyms',
      'select * from gym_members', 'insert into gym_members default values', 'update gym_members set joined_at = now()', 'delete from gym_members',
      'select * from gym_machines', 'insert into gym_machines default values', "update gym_machines set name = '가상'", 'delete from gym_machines',
    ]) {
      await expect(as(null, statement)).rejects.toThrow(/permission denied/);
    }

    for (const uid of [owner, outsider]) {
      expect((await as(uid, 'select display_name from profiles where user_id = $1', [member])).rows).toEqual([]);
      expect((await as(uid, 'select name from exercises where user_id = $1', [member])).rows).toEqual([]);
    }
    expect((await as(owner, "update gyms set name = '헬스장 이름 변경' where id = $1", [id])).affectedRows).toBe(1);
    expect((await as(owner, "update gym_machines set guide = '가상 운동 방법' where id = $1", [machine.id])).affectedRows).toBe(1);
    expect((await as(owner, 'delete from gym_machines where id = $1', [machine.id])).affectedRows).toBe(1);
    expect((await as(owner, 'delete from gyms where id = $1', [id])).affectedRows).toBe(1);
    expect((await as(member, 'select * from gym_members where gym_id = $1', [id])).rows).toEqual([]);
  });

  it('코드와 인원 수를 분리하고 옛 코드를 폐기한다', async () => {
    const { id, code } = await makeGym(owner, '\t 가상 체육관 \n');
    expect(code).toMatch(/^[0-9a-f]{12}$/);
    await as(owner, "insert into gym_machines (gym_id, name) values ($1, '가상 기구')", [id]);
    expect((await as(outsider, 'select * from peek_gym($1)', [code])).rows)
      .toEqual([{ name: '가상 체육관', machine_count: 1, already_member: false }]);
    expect((await as(member, 'select join_gym($1) id', [code])).rows).toEqual([{ id }]);
    expect((await as(member, 'select * from peek_gym($1)', [code])).rows)
      .toEqual([{ name: '가상 체육관', machine_count: 1, already_member: true }]);
    for (const uid of [owner, member, outsider]) {
      await expect(as(uid, 'select invite_code from gyms where id = $1', [id])).rejects.toThrow(/permission denied/);
      await expect(as(uid, 'select * from gyms where id = $1', [id])).rejects.toThrow(/permission denied/);
      const expected = uid === outsider ? [] : [{ gym_id: id, name: '가상 체육관', machine_count: 1, member_count: 2, is_owner: uid === owner }];
      expect((await as(uid, 'select * from gym_overview() where gym_id = $1', [id])).rows).toEqual(expected);
    }
    for (const fn of ['gym_invite_code', 'regenerate_gym_code']) {
      await expect(as(member, `select ${fn}($1)`, [id])).rejects.toThrow(/not_gym_owner/);
    }
    const { rows: [{ next }] } = await as<{ next: string }>(owner, 'select regenerate_gym_code($1) next', [id]);
    expect(next).not.toBe(code);
    expect((await as(owner, 'select gym_invite_code($1) code', [id])).rows).toEqual([{ code: next }]);
    expect((await as(outsider, 'select * from peek_gym($1)', [code])).rows).toEqual([]);
    await expect(as(outsider, 'select join_gym($1)', [code])).rejects.toThrow(/gym_not_found/);
    expect((await as(outsider, 'select join_gym($1) id', [next])).rows).toEqual([{ id }]);
    await as(owner, 'delete from gyms where id = $1', [id]);
  });

  it('로그인하지 않은 사용자는 헬스장 함수를 실행할 수 없다', async () => {
    const calls = [
      'is_gym_member(null)', 'is_gym_owner(null)', 'create_gym(null)', 'peek_gym(null)', 'join_gym(null)',
      'gym_invite_code(null)', 'regenerate_gym_code(null)', 'gym_overview()', 'leave_gym(null)', 'remove_gym_member(null, null)',
    ];
    for (const call of calls) await expect(as(null, `select ${call}`)).rejects.toThrow(/permission denied/);
  });

  it('주인은 나갈 수 없고 일반 구성원은 직접 나가거나 주인에게 내보내질 수 있다', async () => {
    const { id, code } = await makeGym(owner);
    await as(member, 'select join_gym($1)', [code]);
    expect((await as(owner, 'delete from gym_members where gym_id = $1 and user_id = $2', [id, owner])).affectedRows).toBe(0);
    expect((await as(owner, 'delete from gym_members where gym_id = $1 and user_id = $2', [id, member])).affectedRows).toBe(0);
    await expect(as(owner, 'select leave_gym($1)', [id])).rejects.toThrow(/gym_owner_cannot_leave/);
    await expect(as(owner, 'select remove_gym_member($1, $2)', [id, owner])).rejects.toThrow(/gym_owner_cannot_leave/);
    await expect(as(member, 'select remove_gym_member($1, $2)', [id, owner])).rejects.toThrow(/not_gym_owner/);
    expect((await as(member, 'delete from gym_members where gym_id = $1 and user_id = $2', [id, member])).affectedRows).toBe(1);
    await as(member, 'select join_gym($1)', [code]);
    await as(member, 'select leave_gym($1)', [id]);
    expect((await as(member, 'select is_gym_member($1) member', [id])).rows).toEqual([{ member: false }]);
    await as(member, 'select join_gym($1)', [code]);
    const kicked = await as(owner, 'select remove_gym_member($1, $2)', [id, member]);
    const absent = await as(owner, 'select remove_gym_member($1, $2)', [id, outsider]);
    expect(kicked.rows).toEqual(absent.rows);
    expect((await as(member, 'select is_gym_member($1) member', [id])).rows).toEqual([{ member: false }]);
    expect((await as(owner, 'select is_gym_member($1) member', [id])).rows).toEqual([{ member: true }]);
    await as(owner, 'delete from gyms where id = $1', [id]);
  });

  it('헬스장은 10곳, 가입은 주인 포함 500명으로 제한하고 중복 가입은 그대로 성공한다', async () => {
    await expect(as(owner, 'select create_gym($1)', ['\t \n'])).rejects.toThrow(/gym_invalid_name/);
    await expect(as(owner, 'select create_gym($1)', ['가'.repeat(41)])).rejects.toThrow(/gym_invalid_name/);
    const { id, code } = await makeGym(owner, '가'.repeat(40));
    await as(owner, "select create_gym('가상 헬스장') from generate_series(1, 9)");
    await expect(as(owner, "select create_gym('열한 번째')")).rejects.toThrow(/gym_owner_limit/);
    await db.exec(`
      insert into auth.users
      select ('20000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 498) n;
    `);
    await db.query("insert into gym_members (gym_id, user_id) select $1, id from auth.users where id::text like '20000000-%'", [id]);
    await as(member, 'select join_gym($1)', [code]);
    expect((await as(member, 'select join_gym($1) id', [code])).rows).toEqual([{ id }]);
    await expect(as(outsider, 'select join_gym($1)', [code])).rejects.toThrow(/gym_member_limit/);
    expect((await as(owner, 'select member_count from gym_overview() where gym_id = $1', [id])).rows).toEqual([{ member_count: 500 }]);
    await as(owner, 'delete from gyms');
  });

  it('기구를 옮길 수 없고 빈 번호를 통일하며 이름·번호·방법의 길이와 갱신 시각을 적용한다', async () => {
    const { id } = await makeGym(owner);
    const second = await makeGym(owner);
    const { rows: [machine] } = await as<{ id: string; label: string; updated_at: Date }>(owner,
      "insert into gym_machines (gym_id, machine_id, name, label) values ($1, '가상-01', '가상 기구', null) returning id, label, updated_at", [id]);
    expect(machine.label).toBe('');
    await expect(as(owner, 'update gym_machines set gym_id = $1 where id = $2', [second.id, machine.id]))
      .rejects.toThrow(/permission denied/);
    await expect(db.query('update gym_machines set gym_id = $1 where id = $2', [second.id, machine.id]))
      .rejects.toThrow(/gym_machine_cannot_move/);
    await expect(as(owner, "insert into gym_machines (gym_id, machine_id, name, label) values ($1, '가상-01', '가상 기구', '  ')", [id]))
      .rejects.toThrow(/gym_machine_duplicate/);
    await as(owner, "insert into gym_machines (gym_id, machine_id, name, label) values ($1, '가상-01', '가상 기구', '2번'), ($2, '가상-01', '가상 기구', '')", [id, second.id]);
    for (const [name, label, guide, error] of [
      ['', '', '', /gym_machine_invalid_name/],
      ['가'.repeat(61), '', '', /gym_machine_invalid_name/],
      ['기구', '가'.repeat(21), '', /gym_machine_label_too_long/],
      ['기구', '', '가'.repeat(2001), /gym_machine_guide_too_long/],
    ] as const) {
      await expect(as(owner, 'insert into gym_machines (gym_id, name, label, guide) values ($1, $2, $3, $4)', [id, name, label, guide]))
        .rejects.toThrow(error);
    }
    const { rows: [edited] } = await as<{ updated_at: Date }>(owner,
      'update gym_machines set name = $1, label = $2, guide = $3 where id = $4 returning updated_at',
      ['가'.repeat(60), '가'.repeat(20), '가'.repeat(2000), machine.id]);
    expect(edited.updated_at.getTime()).toBeGreaterThan(machine.updated_at.getTime());
    await as(owner, 'delete from gyms');
  });

  it('기구 501번째와 정원을 넘는 일괄 추가를 막고 일괄 입력 전체를 되돌린다', async () => {
    const { id } = await makeGym(owner);
    const fill = "insert into gym_machines (gym_id, name) select $1, '가상 기구' from generate_series(1, $2::int)";
    expect((await as(owner, fill, [id, 499])).affectedRows).toBe(499);
    await expect(as(owner, fill, [id, 2])).rejects.toThrow(/gym_machine_limit/);
    expect((await as(owner, 'select machine_count from gym_overview() where gym_id = $1', [id])).rows)
      .toEqual([{ machine_count: 499 }]);
    expect((await as(owner, fill, [id, 1])).affectedRows).toBe(1);
    await expect(as(owner, fill, [id, 1])).rejects.toThrow(/gym_machine_limit/);
    expect((await as(owner, 'select machine_count from gym_overview() where gym_id = $1', [id])).rows)
      .toEqual([{ machine_count: 500 }]);
    await as(owner, 'delete from gyms where id = $1', [id]);
  });

  it('탈퇴 시 계정 행을 지울 권한이 없어도 자기 헬스장과 가입 줄만 정리한다', async () => {
    const mine = await makeGym(leaving);
    const theirs = await makeGym(owner);
    await as(member, 'select join_gym($1)', [mine.code]);
    await as(member, 'select join_gym($1)', [theirs.code]);
    await as(leaving, 'select join_gym($1)', [theirs.code]);
    for (const [uid, id] of [[leaving, mine.id], [owner, theirs.id]]) {
      await as(uid, "insert into gym_machines (gym_id, name) values ($1, '가상 기구')", [id]);
    }
    await db.exec(`
      create function auth.reject_user_delete() returns trigger language plpgsql as $$
      begin raise insufficient_privilege; end $$;
      create trigger reject_user_delete before delete on auth.users
        for each row execute function auth.reject_user_delete();
    `);
    try {
      expect((await as(leaving, 'select delete_my_account() status')).rows).toEqual([{ status: 'data_deleted' }]);
    } finally {
      await db.exec('drop trigger reject_user_delete on auth.users');
    }
    expect((await db.query('select id from gyms where id in ($1, $2)', [mine.id, theirs.id])).rows).toEqual([{ id: theirs.id }]);
    expect((await db.query('select gym_id from gym_machines where gym_id in ($1, $2)', [mine.id, theirs.id])).rows)
      .toEqual([{ gym_id: theirs.id }]);
    expect((await db.query('select gym_id, user_id from gym_members where gym_id in ($1, $2) order by user_id', [mine.id, theirs.id])).rows)
      .toEqual([{ gym_id: theirs.id, user_id: owner }, { gym_id: theirs.id, user_id: member }]);
    expect((await as(leaving, 'select delete_my_account() status')).rows).toEqual([{ status: 'deleted' }]);
    expect((await db.query('select id from auth.users where id in ($1, $2, $3) order by id', [owner, member, leaving])).rows)
      .toEqual([{ id: owner }, { id: member }]);
    await as(owner, 'delete from gyms where id = $1', [theirs.id]);
  });

  it('0009 재실행은 자료를 보존하고 두 번 되돌린 뒤 0008 탈퇴 함수와 재적용을 확인한다', async () => {
    const { id, code } = await makeGym(owner);
    await db.exec(migration);
    expect((await as(owner, 'select gym_invite_code($1) code', [id])).rows).toEqual([{ code }]);
    expect((await as(owner, 'select member_count from gym_overview() where gym_id = $1', [id])).rows).toEqual([{ member_count: 1 }]);
    await db.exec(rollback);
    await db.exec(rollback);
    const { rows: [restored] } = await db.query(`
      select to_regclass('public.gyms')::text gyms, to_regclass('public.gym_members')::text members,
             to_regclass('public.gym_machines')::text machines,
             pg_get_functiondef('public.delete_my_account()'::regprocedure) like '%machine_photo_viewers%' photo_cleanup,
             pg_get_functiondef('public.delete_my_account()'::regprocedure) like '%gym_members%' gym_cleanup,
             to_regprocedure('public.leave_gym(uuid)')::text leave_gym
    `);
    expect(restored).toEqual({ gyms: null, members: null, machines: null, photo_cleanup: true, gym_cleanup: false, leave_gym: null });
    await db.exec(migration);
    expect(await makeGym(owner)).toEqual({ id: expect.any(String), code: expect.stringMatching(/^[0-9a-f]{12}$/) });
  });
});
