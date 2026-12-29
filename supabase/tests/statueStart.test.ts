import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migrations = new URL('../migrations/', import.meta.url);
const migration = readFileSync(new URL('0011_statue_start.sql', migrations), 'utf8');
const rollback = readFileSync(new URL('../rollback/0011_statue_start.rollback.sql', import.meta.url), 'utf8');
const owner = '10000000-0000-4000-8000-000000000001';
const viewer = '10000000-0000-4000-8000-000000000002';
const stranger = '10000000-0000-4000-8000-000000000003';
const leaving = '10000000-0000-4000-8000-000000000004';
const idempotentUser = '10000000-0000-4000-8000-000000000005';
const boundaryUser = '10000000-0000-4000-8000-000000000006';

const partColumns = ['chest', 'back', 'legs', 'shoulders', 'biceps', 'triceps', 'abs'] as const;
const insertSql = `
  insert into public.statue_starts (start_date, chest, back, legs, shoulders, biceps, triceps, abs)
  values ($1, $2, $3, $4, $5, $6, $7, $8)
`;

let db: PGlite;
let previousDelete: string;
let utcToday: string;
let utcMinus1: string;
let utcPlus1: string;
let utcMinus2: string;
let utcPlus2: string;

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

function validParts(overrides: Partial<Record<(typeof partColumns)[number], number | null>> = {}) {
  const base: Record<(typeof partColumns)[number], number | null> = {
    chest: 50,
    back: 55,
    legs: 60,
    shoulders: 45,
    biceps: 40,
    triceps: 35,
    abs: 30,
    ...overrides,
  };
  return partColumns.map((col) => base[col]);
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
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql') && f < '0011').sort()) {
    await db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  previousDelete = await deleteDefinition();
  // 새 표에 기본 권한이 넓게 부여되는 환경에서도 0011이 권한을 제한해야 한다.
  await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated');
  await db.exec(migration);
  await db.query(
    'insert into auth.users values ($1), ($2), ($3), ($4), ($5), ($6)',
    [owner, viewer, stranger, leaving, idempotentUser, boundaryUser],
  );
  const { rows: [dates] } = await db.query<{
    today: string;
    minus1: string;
    plus1: string;
    minus2: string;
    plus2: string;
  }>(`
    select
      ((now() at time zone 'UTC')::date)::text as today,
      (((now() at time zone 'UTC')::date) - 1)::text as minus1,
      (((now() at time zone 'UTC')::date) + 1)::text as plus1,
      (((now() at time zone 'UTC')::date) - 2)::text as minus2,
      (((now() at time zone 'UTC')::date) + 2)::text as plus2
  `);
  utcToday = dates.today;
  utcMinus1 = dates.minus1;
  utcPlus1 = dates.plus1;
  utcMinus2 = dates.minus2;
  utcPlus2 = dates.plus2;
}, 60_000);

afterAll(async () => { await db?.close(); });

describe('비공개 시작 몸 설정(statue_starts)', () => {
  it('본인이 최초 1회 저장·조회할 수 있고 두 번째 저장과 수정·삭제·표 비우기는 모두 거부된다', async () => {
    const { rows: [row] } = await as(
      owner,
      insertSql + ' returning *',
      [utcToday, ...validParts({ chest: 0, back: 100 })],
    );
    expect(row).toMatchObject({
      user_id: owner,
      chest: 0,
      back: 100,
      legs: 60,
      shoulders: 45,
      biceps: 40,
      triceps: 35,
      abs: 30,
    });
    expect(row.created_at).toBeTruthy();

    expect((await as(owner, 'select chest, back from public.statue_starts where user_id = $1', [owner])).rows)
      .toEqual([{ chest: 0, back: 100 }]);

    // 두 번째 넣기는 PK 충돌(23505)로 거부
    await expect(as(owner, insertSql, [utcToday, ...validParts()]))
      .rejects.toMatchObject({ code: '23505' });

    // 본인조차 update / delete 권한이 없어 42501(permission denied)
    await expect(as(owner, 'update public.statue_starts set chest = 99 where user_id = $1', [owner]))
      .rejects.toMatchObject({ code: '42501' });
    await expect(as(owner, 'delete from public.statue_starts where user_id = $1', [owner]))
      .rejects.toMatchObject({ code: '42501' });

    // truncate / update / delete 테이블 권한 없음 및 created_at insert 권한 차단(칸 단위 insert 권한) 확인
    const { rows: [privs] } = await db.query<{
      can_select: boolean;
      can_insert_table: boolean;
      can_insert_user_id: boolean;
      can_insert_start_date: boolean;
      can_insert_created_at: boolean;
      can_update: boolean;
      can_delete: boolean;
      can_truncate: boolean;
    }>(`
      select
        has_table_privilege('authenticated', 'public.statue_starts', 'select') as can_select,
        has_table_privilege('authenticated', 'public.statue_starts', 'insert') as can_insert_table,
        has_column_privilege('authenticated', 'public.statue_starts', 'user_id', 'insert') as can_insert_user_id,
        has_column_privilege('authenticated', 'public.statue_starts', 'start_date', 'insert') as can_insert_start_date,
        has_column_privilege('authenticated', 'public.statue_starts', 'created_at', 'insert') as can_insert_created_at,
        has_table_privilege('authenticated', 'public.statue_starts', 'update') as can_update,
        has_table_privilege('authenticated', 'public.statue_starts', 'delete') as can_delete,
        has_table_privilege('authenticated', 'public.statue_starts', 'truncate') as can_truncate
    `);
    expect(privs).toEqual({
      can_select: true,
      can_insert_table: false,
      can_insert_user_id: true,
      can_insert_start_date: true,
      can_insert_created_at: false,
      can_update: false,
      can_delete: false,
      can_truncate: false,
    });
    for (const col of partColumns) {
      const { rows: [colPriv] } = await db.query<{ can_insert: boolean }>(
        "select has_column_privilege('authenticated', 'public.statue_starts', $1, 'insert') as can_insert",
        [col],
      );
      expect(colPriv.can_insert).toBe(true);
    }

    // 사용자는 created_at을 임의로 넣을 수 없다 (42501)
    await expect(as(
      stranger,
      `insert into public.statue_starts (start_date, chest, back, legs, shoulders, biceps, triceps, abs, created_at)
       values ($1, 10, 10, 10, 10, 10, 10, 10, '2020-01-01T00:00:00Z')`,
      [utcToday],
    )).rejects.toMatchObject({ code: '42501' });
  });

  it('다른 사용자·공유 초대를 수락한 사람·비로그인(anon)의 모든 읽기/쓰기/수정/삭제를 거부한다', async () => {
    const { rows: [invite] } = await as(owner, 'insert into public.share_invites (can_comment) values (true) returning token');
    await as(viewer, 'select public.accept_share_invite($1)', [invite.token]);
    expect((await as(viewer, 'select public.can_view($1) as allowed', [owner])).rows).toEqual([{ allowed: true }]);

    for (const uid of [viewer, stranger]) {
      expect((await as(uid, 'select * from public.statue_starts where user_id = $1', [owner])).rows).toEqual([]);
      await expect(as(
        uid,
        `insert into public.statue_starts (user_id, start_date, chest, back, legs, shoulders, biceps, triceps, abs)
         values ($1, $2, 10, 10, 10, 10, 10, 10, 10)`,
        [owner, utcToday],
      )).rejects.toMatchObject({ code: '42501' });
      await expect(as(uid, 'update public.statue_starts set chest = 1 where user_id = $1', [owner]))
        .rejects.toMatchObject({ code: '42501' });
      await expect(as(uid, 'delete from public.statue_starts where user_id = $1', [owner]))
        .rejects.toMatchObject({ code: '42501' });
    }

    for (const sql of [
      'select * from public.statue_starts',
      `insert into public.statue_starts (start_date, chest, back, legs, shoulders, biceps, triceps, abs)
       values ('${utcToday}', 10, 10, 10, 10, 10, 10, 10)`,
      'update public.statue_starts set chest = 1',
      'delete from public.statue_starts',
      'select public.delete_my_account()',
    ]) {
      await expect(as(null, sql)).rejects.toMatchObject({ code: '42501' });
    }

    const { rows: [anonPrivs] } = await db.query<{
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
      can_delete: boolean;
      can_truncate: boolean;
    }>(`
      select
        has_table_privilege('anon', 'public.statue_starts', 'select') as can_select,
        has_table_privilege('anon', 'public.statue_starts', 'insert') as can_insert,
        has_table_privilege('anon', 'public.statue_starts', 'update') as can_update,
        has_table_privilege('anon', 'public.statue_starts', 'delete') as can_delete,
        has_table_privilege('anon', 'public.statue_starts', 'truncate') as can_truncate
    `);
    expect(anonPrivs).toEqual({
      can_select: false,
      can_insert: false,
      can_update: false,
      can_delete: false,
      can_truncate: false,
    });
  });

  it('일곱 부위 범위 밖 값(-1, 101, null)과 서버 UTC 기준 범위 밖 start_date(-2일, +2일, null)를 거부하고 경계값(-1일, +1일)은 허용한다', async () => {
    for (const col of partColumns) {
      for (const bad of [-1, 101]) {
        await expect(as(boundaryUser, insertSql, [utcToday, ...validParts({ [col]: bad })]))
          .rejects.toMatchObject({ code: '23514' });
      }
      await expect(as(boundaryUser, insertSql, [utcToday, ...validParts({ [col]: null })]))
        .rejects.toMatchObject({ code: '23502' });
    }

    for (const badDate of [utcMinus2, utcPlus2]) {
      await expect(as(boundaryUser, insertSql, [badDate, ...validParts()]))
        .rejects.toMatchObject({ code: '42501' });
    }
    await expect(as(boundaryUser, insertSql, [null, ...validParts()]))
      .rejects.toMatchObject({ code: '42501' });
    await expect(db.query(
      'insert into public.statue_starts (user_id, start_date, chest, back, legs, shoulders, biceps, triceps, abs) values ($1, null, 10, 10, 10, 10, 10, 10, 10)',
      [boundaryUser],
    )).rejects.toMatchObject({ code: '23502' });

    await as(boundaryUser, insertSql, [utcMinus1, ...validParts()]);
    await as(stranger, insertSql, [utcPlus1, ...validParts()]);
    expect((await as(boundaryUser, 'select start_date::text as start_date from public.statue_starts')).rows)
      .toEqual([{ start_date: utcMinus1 }]);
    expect((await as(stranger, 'select start_date::text as start_date from public.statue_starts')).rows)
      .toEqual([{ start_date: utcPlus1 }]);
  });

  it('관리자 권한으로는 백업 되살리기용 지난 날짜와 created_at을 그대로 넣을 수 있다', async () => {
    const restoredUser = '10000000-0000-4000-8000-000000000099';
    await db.query('insert into auth.users values ($1)', [restoredUser]);
    const pastDate = '2020-01-15';
    const pastCreatedAt = '2020-01-15T09:30:00.000Z';
    await db.query(
      `insert into public.statue_starts (user_id, start_date, chest, back, legs, shoulders, biceps, triceps, abs, created_at)
       values ($1, $2, 20, 25, 30, 35, 40, 45, 50, $3)`,
      [restoredUser, pastDate, pastCreatedAt],
    );
    const { rows: [restored] } = await as(
      restoredUser,
      'select start_date::text as start_date, chest, abs from public.statue_starts where user_id = $1',
      [restoredUser],
    );
    expect(restored).toEqual({ start_date: pastDate, chest: 20, abs: 50 });
  });

  it('인증 계정 삭제 권한이 없어도 탈퇴자의 시작 몸 설정만 지우고, 일반 탈퇴도 처리한다', async () => {
    await as(leaving, insertSql, [utcToday, ...validParts({ abs: 77 })]);
    await db.exec(`
      create function auth.deny_delete() returns trigger language plpgsql as $$
      begin raise insufficient_privilege; end $$;
      create trigger deny_delete before delete on auth.users for each row execute function auth.deny_delete();
    `);
    try {
      expect((await as(leaving, 'select public.delete_my_account() as result')).rows)
        .toEqual([{ result: 'data_deleted' }]);
      expect((await db.query('select id from auth.users where id = $1', [leaving])).rows).toHaveLength(1);
      expect((await db.query('select user_id from public.statue_starts where user_id = $1', [leaving])).rows).toEqual([]);
      expect((await db.query('select user_id from public.statue_starts where user_id = $1', [owner])).rows).toHaveLength(1);
    } finally {
      await db.exec('drop trigger deny_delete on auth.users; drop function auth.deny_delete()');
    }

    await as(leaving, insertSql, [utcToday, ...validParts({ abs: 88 })]);
    expect((await as(leaving, 'select public.delete_my_account() as result')).rows)
      .toEqual([{ result: 'deleted' }]);
    expect((await db.query('select id from auth.users where id = $1', [leaving])).rows).toEqual([]);
    expect((await db.query('select user_id from public.statue_starts where user_id = $1', [leaving])).rows).toEqual([]);
    expect((await db.query('select chest from public.statue_starts where user_id = $1', [owner])).rows)
      .toEqual([{ chest: 0 }]);
  });

  it('마이그레이션을 두 번 실행해도 기존 데이터가 남고, 되돌리기(2회 포함) 후 0010 탈퇴 함수가 복원되며 다시 적용할 수 있다', async () => {
    await as(idempotentUser, insertSql, [utcToday, ...validParts({ chest: 64 })]);
    await db.exec(migration);
    expect((await as(idempotentUser, 'select chest from public.statue_starts where user_id = $1', [idempotentUser])).rows)
      .toEqual([{ chest: 64 }]);

    const currentDelete = await deleteDefinition();
    expect(currentDelete.replace('  delete from public.statue_starts where user_id = uid;\n', '')).toBe(previousDelete);

    await db.exec(rollback);
    await db.exec(rollback);
    expect((await db.query("select to_regclass('public.statue_starts') as rel")).rows).toEqual([{ rel: null }]);
    expect(await deleteDefinition()).toBe(previousDelete);
    await expect(as(null, 'select public.delete_my_account()')).rejects.toMatchObject({ code: '42501' });

    await db.exec(migration);
    expect(await deleteDefinition()).toBe(currentDelete);
    await as(idempotentUser, insertSql, [utcToday, ...validParts({ chest: 64 })]);
    expect((await as(viewer, 'select * from public.statue_starts where user_id = $1', [idempotentUser])).rows).toEqual([]);
    await expect(as(idempotentUser, 'update public.statue_starts set chest = 1 where user_id = $1', [idempotentUser]))
      .rejects.toMatchObject({ code: '42501' });
  });
});
