import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migrations = new URL('../migrations/', import.meta.url);
const migration = readFileSync(new URL('0010_daily_satisfaction.sql', migrations), 'utf8');
const rollback = readFileSync(new URL('../rollback/0010_daily_satisfaction.rollback.sql', import.meta.url), 'utf8');
const owner = '10000000-0000-4000-8000-000000000001';
const viewer = '10000000-0000-4000-8000-000000000002';
const stranger = '10000000-0000-4000-8000-000000000003';
const leaving = '10000000-0000-4000-8000-000000000004';
const insert = 'insert into public.daily_satisfaction (local_date, value) values ($1, $2)';
let db: PGlite;
let previousDelete: string;

async function as<T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.exec(uid ? 'set local role authenticated' : 'set local role anon');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? '']);
    return tx.query<T>(sql, params);
  });
}

async function deleteDefinition() {
  const result = await db.query<{ def: string }>(
    "select pg_get_functiondef('public.delete_my_account()'::regprocedure) as def",
  );
  return result.rows[0].def;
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

    create schema storage;
    create table storage.buckets (
      id text primary key, name text not null, public boolean not null default false,
      file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (id uuid primary key, bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, anon;
  `);
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql') && f < '0010').sort()) {
    await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  previousDelete = await deleteDefinition();
  // 새 표에 기본 권한이 넓게 부여되는 환경에서도 0010이 권한을 제한해야 한다.
  await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated');
  await db.exec(migration);
  await db.query('insert into auth.users values ($1), ($2), ($3), ($4)', [owner, viewer, stranger, leaving]);
}, 60_000);

afterAll(async () => { await db?.close(); });

describe('비공개 오늘 만족도', () => {
  it('본인이 0점부터 100점까지 저장·조회·수정·삭제하고 수정 시각을 자동 갱신한다', async () => {
    const { rows: [row] } = await as(owner, insert + ' returning *', ['2026-12-01', 0]);
    expect(row).toMatchObject({ id: expect.any(String), user_id: owner, version: 1, value: 0 });
    expect(row.created_at).toEqual(row.updated_at);
    expect((await as(owner, 'select value from public.daily_satisfaction where id = $1', [row.id])).rows)
      .toEqual([{ value: 0 }]);
    const updated = await as(owner, `
      update public.daily_satisfaction set value = 100, version = 2, updated_at = '2000-01-01'
      where id = $1 and version = 1 returning value, version, updated_at >= created_at as touched
    `, [row.id]);
    expect(updated.rows).toEqual([{ value: 100, version: 2, touched: true }]);
    await expect(as(owner, 'update public.daily_satisfaction set user_id = $1 where id = $2', [viewer, row.id]))
      .rejects.toMatchObject({ code: '42501' });
    expect((await as(owner, 'delete from public.daily_satisfaction where id = $1', [row.id])).affectedRows).toBe(1);
  });

  it('범위 밖 점수·빈 값·같은 사람의 같은 날짜 중복을 거부한다', async () => {
    for (const value of [-1, 101]) {
      await expect(as(owner, insert, ['2026-12-02', value])).rejects.toMatchObject({ code: '23514' });
    }
    await expect(as(owner, insert, ['2026-12-02', null])).rejects.toMatchObject({ code: '23502' });
    await as(owner, insert, ['2026-12-02', 50]);
    await expect(as(owner, insert, ['2026-12-02', 75])).rejects.toMatchObject({ code: '23505' });
    await as(stranger, insert, ['2026-12-02', 75]);
  });

  it('공유 초대를 수락한 사람과 다른 사용자가 본인 외의 점수를 읽거나 바꿀 수 없다', async () => {
    const { rows: [invite] } = await as(owner, 'insert into public.share_invites (can_comment) values (true) returning token');
    await as(viewer, 'select public.accept_share_invite($1)', [invite.token]);
    expect((await as(viewer, 'select public.can_view($1) as allowed', [owner])).rows).toEqual([{ allowed: true }]);
    const { rows: [row] } = await as(owner, insert + ' returning id', ['2026-12-03', 87]);
    for (const uid of [viewer, stranger]) {
      expect((await as(uid, 'select * from public.daily_satisfaction where user_id = $1', [owner])).rows).toEqual([]);
      expect((await as(uid, 'update public.daily_satisfaction set value = 1 where id = $1', [row.id])).affectedRows).toBe(0);
      expect((await as(uid, 'delete from public.daily_satisfaction where id = $1', [row.id])).affectedRows).toBe(0);
      await expect(as(uid, "insert into public.daily_satisfaction (user_id, local_date, value) values ($1, '2026-12-04', 1)", [owner]))
        .rejects.toMatchObject({ code: '42501' });
    }
    expect((await as(owner, 'select value from public.daily_satisfaction where id = $1', [row.id])).rows)
      .toEqual([{ value: 87 }]);
  });

  it('비로그인의 모든 접근과 인증 사용자의 표 비우기 권한을 차단한다', async () => {
    for (const sql of [
      'select * from public.daily_satisfaction',
      "insert into public.daily_satisfaction (local_date, value) values ('2026-12-05', 1)",
      'update public.daily_satisfaction set value = 1',
      'delete from public.daily_satisfaction',
      'select public.delete_my_account()',
    ]) {
      await expect(as(null, sql)).rejects.toThrow(/permission denied/);
    }
    expect((await db.query(`select has_table_privilege('authenticated', 'public.daily_satisfaction', 'truncate') as allowed`)).rows)
      .toEqual([{ allowed: false }]);
  });

  it('인증 계정 삭제 권한이 없어도 탈퇴자의 점수만 지우고, 일반 탈퇴도 처리한다', async () => {
    await as(owner, insert, ['2026-12-06', 76]);
    await as(leaving, insert, ['2026-12-06', 20]);
    await db.exec(`
      create function auth.deny_delete() returns trigger language plpgsql as $$
      begin raise insufficient_privilege; end $$;
      create trigger deny_delete before delete on auth.users for each row execute function auth.deny_delete();
    `);
    try {
      expect((await as(leaving, 'select public.delete_my_account() as result')).rows).toEqual([{ result: 'data_deleted' }]);
      expect((await db.query('select id from auth.users where id = $1', [leaving])).rows).toHaveLength(1);
      expect((await db.query('select id from public.daily_satisfaction where user_id = $1', [leaving])).rows).toEqual([]);
    } finally {
      await db.exec('drop trigger deny_delete on auth.users; drop function auth.deny_delete()');
    }
    await as(leaving, insert, ['2026-12-06', 20]);
    expect((await as(leaving, 'select public.delete_my_account() as result')).rows).toEqual([{ result: 'deleted' }]);
    expect((await db.query('select id from auth.users where id = $1', [leaving])).rows).toEqual([]);
    expect((await db.query("select value from public.daily_satisfaction where local_date = '2026-12-06'")).rows)
      .toEqual([{ value: 76 }]);
  });

  it('재실행해도 기록이 남고 되돌리면 0009 탈퇴 함수가 복원되며 다시 적용할 수 있다', async () => {
    await as(owner, insert, ['2026-12-07', 33]);
    await db.exec(migration);
    expect((await as(owner, "select value from public.daily_satisfaction where local_date = '2026-12-07'")).rows)
      .toEqual([{ value: 33 }]);
    const currentDelete = await deleteDefinition();
    expect(currentDelete.replace('  delete from public.daily_satisfaction where user_id = uid;\n', '')).toBe(previousDelete);
    await db.exec(rollback);
    await db.exec(rollback);
    expect((await db.query("select to_regclass('public.daily_satisfaction') as rel")).rows).toEqual([{ rel: null }]);
    expect(await deleteDefinition()).toBe(previousDelete);
    await expect(as(null, 'select public.delete_my_account()')).rejects.toThrow(/permission denied/);
    await db.exec(migration);
    expect(await deleteDefinition()).toBe(currentDelete);
    await as(owner, insert, ['2026-12-07', 33]);
    expect((await as(viewer, 'select * from public.daily_satisfaction where user_id = $1', [owner])).rows).toEqual([]);
  });
});
