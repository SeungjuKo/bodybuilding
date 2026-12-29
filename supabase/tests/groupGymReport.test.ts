import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migrationsDir = new URL('../migrations/', import.meta.url);
const migration0013 = readFileSync(new URL('0013_group_gym_report.sql', migrationsDir), 'utf8');
const rollback0013 = readFileSync(new URL('./fixtures/0013_group_gym_report.rollback.sql', import.meta.url), 'utf8');

const OWNER = '30000000-0000-4000-8000-000000000001';
const MEMBER = '30000000-0000-4000-8000-000000000002';
const MEMBER2 = '30000000-0000-4000-8000-000000000003';
const OUTSIDER = '30000000-0000-4000-8000-000000000004';
const LEAVING_REPORTER = '30000000-0000-4000-8000-000000000005';
const LEAVING_OWNER = '30000000-0000-4000-8000-000000000006';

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

  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql') && f < '0013').sort()) {
    await db.exec(readFileSync(new URL(file, migrationsDir), 'utf8'));
  }

  previousDeleteDef = await deleteDefinition();

  // 넓은 기본 권한이 있는 환경에서도 0013이 새 표·함수 권한을 좁히는지 검증한다.
  await db.exec(`
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  await db.exec(migration0013);

  await db.query(
    'insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5), ($6)',
    [OWNER, MEMBER, MEMBER2, OUTSIDER, LEAVING_REPORTER, LEAVING_OWNER],
  );
  await as(OWNER, "insert into public.profiles (display_name, time_zone) values ('주인', 'Asia/Seoul')");
  await as(MEMBER, "insert into public.profiles (display_name, time_zone) values ('회원1', 'Asia/Seoul')");
  await as(MEMBER2, "insert into public.profiles (display_name, time_zone) values ('회원2', 'Asia/Seoul')");
  await as(OUTSIDER, "insert into public.profiles (display_name, time_zone) values ('외부인', 'Asia/Seoul')");
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe('0013 표·함수 보안과 권한 설정', () => {
  it('content_reports 표는 RLS+무정책이며 authenticated·anon 직접 읽기/쓰기가 전면 차단된다', async () => {
    const { rows: [rls] } = await db.query<{ rls: boolean; policies: number }>(`
      select
        (select relrowsecurity from pg_class where oid = 'public.content_reports'::regclass) as rls,
        (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'content_reports') as policies
    `);
    expect(rls).toEqual({ rls: true, policies: 0 });

    for (const role of ['anon', 'authenticated']) {
      const { rows: [priv] } = await db.query<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }>(`
        select
          has_table_privilege($1, 'public.content_reports', 'select') as sel,
          has_table_privilege($1, 'public.content_reports', 'insert') as ins,
          has_table_privilege($1, 'public.content_reports', 'update') as upd,
          has_table_privilege($1, 'public.content_reports', 'delete') as del
      `, [role]);
      expect(priv).toEqual({ sel: false, ins: false, upd: false, del: false });
    }

    for (const uid of [null, OWNER, MEMBER]) {
      await expect(as(uid, 'select * from public.content_reports')).rejects.toMatchObject({ code: '42501' });
      await expect(as(uid, "insert into public.content_reports (target_type, target_id, reported_user_id, reason) values ('gym', gen_random_uuid(), $1, 'spam')", [OWNER]))
        .rejects.toMatchObject({ code: '42501' });
      await expect(as(uid, "update public.content_reports set detail = 'x'")).rejects.toMatchObject({ code: '42501' });
      await expect(as(uid, 'delete from public.content_reports')).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('0013의 모든 함수는 search_path=""가 고정되고 anon·내부 함수 호출이 거부된다', async () => {
    const fns = [
      'content_report_ready()',
      '_submit_content_report(text,uuid,uuid,uuid,uuid,text,text,text,text)',
      'report_gym(uuid,text,text)',
      'report_gym_machine(uuid,text,text)',
      'report_group(uuid,text,text)',
      'handle_user_block_shares()',
      'block_user(uuid)',
      'block_gym_owner(uuid)',
      'peek_gym(text)',
      'join_gym(text)',
      'delete_my_account()',
    ];
    for (const sig of fns) {
      const { rows: [proc] } = await db.query<{ proconfig: string[] | null }>(
        'select proconfig from pg_proc where oid = to_regprocedure($1)',
        [`public.${sig}`],
      );
      expect(proc?.proconfig).toContain('search_path=""');
    }

    expect((await as<{ r: boolean }>(MEMBER, 'select public.content_report_ready() r')).rows[0].r).toBe(true);
    expect((await as<{ r: boolean }>('', 'select public.content_report_ready() r')).rows[0].r).toBe(false);
    await expect(as(null, 'select public.content_report_ready()')).rejects.toMatchObject({ code: '42501' });
    await expect(as(MEMBER, "select public._submit_content_report('gym', gen_random_uuid(), null, null, $1, 'spam', '', 'x', '')", [OWNER]))
      .rejects.toMatchObject({ code: '42501' });
  });
});

describe('헬스장 · 기구 · 그룹 신고 (report_gym / report_gym_machine / report_group)', () => {
  let gymId = '';
  let gymCode = '';
  let machineId = '';
  let groupId = '';
  let groupCode = '';

  beforeAll(async () => {
    gymId = (await as<{ id: string }>(OWNER, "select public.create_gym('문제 헬스장') id")).rows[0].id;
    gymCode = (await as<{ c: string }>(OWNER, 'select public.gym_invite_code($1) c', [gymId])).rows[0].c;
    await as(MEMBER, 'select public.join_gym($1)', [gymCode]);
    await as(MEMBER2, 'select public.join_gym($1)', [gymCode]);

    machineId = (await as<{ id: string }>(
      OWNER,
      "insert into public.gym_machines (gym_id, name, label, guide) values ($1, '스쿼트 랙', '1번', '이상한 광고 설명') returning id",
      [gymId],
    )).rows[0].id;

    groupId = (await as<{ id: string }>(OWNER, "select public.create_group('문제 그룹') id")).rows[0].id;
    groupCode = (await as<{ invite_code: string }>(OWNER, 'select invite_code from public.groups where id = $1', [groupId])).rows[0].invite_code;
    await as(MEMBER, 'select public.join_group($1)', [groupCode]);
    await as(MEMBER2, 'select public.join_group($1)', [groupCode]);
  });

  it('들어와 있는 회원은 신고 가능하고 원문 스냅샷이 보존되며, 비회원·본인·잘못된 사유·긴 설명·미인증은 거부된다', async () => {
    // 비회원·본인·잘못된 입력 거부
    await expect(as(OUTSIDER, "select public.report_gym($1, 'spam', '')", [gymId])).rejects.toThrow(/gym_not_found/);
    await expect(as(OUTSIDER, "select public.report_gym_machine($1, 'spam', '')", [machineId])).rejects.toThrow(/gym_machine_not_found/);
    await expect(as(OUTSIDER, "select public.report_group($1, 'spam', '')", [groupId])).rejects.toThrow(/group_not_found/);

    await expect(as(OWNER, "select public.report_gym($1, 'spam', '')", [gymId])).rejects.toThrow(/cannot_report_self/);
    await expect(as(OWNER, "select public.report_gym_machine($1, 'spam', '')", [machineId])).rejects.toThrow(/cannot_report_self/);
    await expect(as(OWNER, "select public.report_group($1, 'spam', '')", [groupId])).rejects.toThrow(/cannot_report_self/);

    await expect(as(MEMBER, "select public.report_gym($1, 'bad_reason', '')", [gymId])).rejects.toThrow(/invalid_reason/);
    await expect(as(MEMBER, "select public.report_gym($1, 'spam', $2)", [gymId, '가'.repeat(501)])).rejects.toThrow(/detail_too_long/);
    await expect(as('', "select public.report_gym($1, 'spam', '')", [gymId])).rejects.toThrow(/not authenticated/);
    await expect(as(null, "select public.report_gym($1, 'spam', '')", [gymId])).rejects.toMatchObject({ code: '42501' });

    // 정상 신고
    const rGym = (await as<{ id: string }>(MEMBER, "select public.report_gym($1, 'hate', '  헬스장 이름 신고  ') id", [gymId])).rows[0].id;
    const rMac = (await as<{ id: string }>(MEMBER, "select public.report_gym_machine($1, 'spam', '기구 홍보') id", [machineId])).rows[0].id;
    const rGrp = (await as<{ id: string }>(MEMBER, "select public.report_group($1, 'harassment', '그룹 이름 욕설') id", [groupId])).rows[0].id;

    // 주인이 나중에 글을 고쳐도 신고 당시 스냅샷이 그대로 남는다
    await as(OWNER, "update public.gyms set name = '정상 헬스장' where id = $1", [gymId]);
    await as(OWNER, "update public.gym_machines set name = '정상 기구', label = '2번', guide = '정상 안내' where id = $1", [machineId]);
    await as(OWNER, "update public.groups set name = '정상 그룹' where id = $1", [groupId]);

    const { rows: saved } = await db.query<{
      id: string; target_type: string; target_title: string; target_body: string; detail: string; reason: string;
    }>(
      'select id, target_type, target_title, target_body, detail, reason from public.content_reports where id in ($1, $2, $3) order by target_type',
      [rGym, rMac, rGrp],
    );
    expect(saved).toEqual([
      { id: rGrp, target_type: 'group', target_title: '문제 그룹', target_body: '', detail: '그룹 이름 욕설', reason: 'harassment' },
      { id: rGym, target_type: 'gym', target_title: '문제 헬스장', target_body: '', detail: '헬스장 이름 신고', reason: 'hate' },
      { id: rMac, target_type: 'gym_machine', target_title: '스쿼트 랙', target_body: '1번\n이상한 광고 설명', detail: '기구 홍보', reason: 'spam' },
    ]);

    // 헬스장 주인은 신고자나 신고 내역을 볼 수 없다
    await expect(as(OWNER, 'select * from public.content_reports')).rejects.toMatchObject({ code: '42501' });

    // 같은 것을 같은 사람이 두 번 신고하면 한 번으로 친다 (같은 id 반환, 행 수 1건 유지)
    const rGym2 = (await as<{ id: string }>(MEMBER, "select public.report_gym($1, 'other', '두번째') id", [gymId])).rows[0].id;
    const rMac2 = (await as<{ id: string }>(MEMBER, "select public.report_gym_machine($1, 'other', '두번째') id", [machineId])).rows[0].id;
    const rGrp2 = (await as<{ id: string }>(MEMBER, "select public.report_group($1, 'other', '두번째') id", [groupId])).rows[0].id;
    expect([rGym2, rMac2, rGrp2]).toEqual([rGym, rMac, rGrp]);

    const cnt = (await db.query<{ c: number }>('select count(*)::int c from public.content_reports where reporter_id = $1', [MEMBER])).rows[0].c;
    expect(cnt).toBe(3);
  });

  it('하루 신고 수(10건)를 제한하고, 중복 신고는 한도를 추가로 쓰지 않으며, 다음 날 다시 허용된다', async () => {
    // MEMBER는 이미 3건 신고 완료. 다른 기구 7건을 추가해 총 10건 채우기
    const extraMachineIds: string[] = [];
    for (let i = 0; i < 8; i++) {
      const mid = (await as<{ id: string }>(
        OWNER,
        'insert into public.gym_machines (gym_id, name) values ($1, $2) returning id',
        [gymId, `테스트 기구 ${i}`],
      )).rows[0].id;
      extraMachineIds.push(mid);
    }

    for (let i = 0; i < 7; i++) {
      await as(MEMBER, "select public.report_gym_machine($1, 'spam', '')", [extraMachineIds[i]]);
    }

    // 10건 도달 후에도 이미 신고했던 대상 재신고는 기존 id를 돌려준다
    const dupId = (await as<{ id: string }>(MEMBER, "select public.report_gym($1, 'spam', '') id", [gymId])).rows[0].id;
    expect(dupId).toBeTruthy();

    // 11번째 새로운 대상 신고는 report_rate_limited로 거부된다
    await expect(as(MEMBER, "select public.report_gym_machine($1, 'spam', '')", [extraMachineIds[7]]))
      .rejects.toThrow(/report_rate_limited/);

    // 다른 회원(MEMBER2)은 제한되지 않는다
    const m2Report = (await as<{ id: string }>(MEMBER2, "select public.report_gym($1, 'spam', '') id", [gymId])).rows[0].id;
    expect(m2Report).toBeTruthy();

    // 하루가 지난 뒤에는 다시 신고 가능
    await db.query(
      "update public.content_reports set created_at = now() - interval '1 day 1 second' where reporter_id = $1",
      [MEMBER],
    );
    const nextDayId = (await as<{ id: string }>(MEMBER, "select public.report_gym_machine($1, 'spam', '') id", [extraMachineIds[7]]))
      .rows[0].id;
    expect(nextDayId).toBeTruthy();
  });
});

describe('주인/방장 차단 시 자동 탈퇴 및 초대 코드 재가입 차단', () => {
  let gymId = '';
  let gymCode = '';
  let gym2Id = '';
  let groupId = '';
  let groupCode = '';
  let peerGroupId = '';
  let peerGroupCode = '';

  beforeAll(async () => {
    gymId = (await as<{ id: string }>(OWNER, "select public.create_gym('차단 테스트 헬스장') id")).rows[0].id;
    gymCode = (await as<{ c: string }>(OWNER, 'select public.gym_invite_code($1) c', [gymId])).rows[0].c;
    gym2Id = (await as<{ id: string }>(OWNER, "select public.create_gym('같은 주인 헬스장2') id")).rows[0].id;
    const gym2Code = (await as<{ c: string }>(OWNER, 'select public.gym_invite_code($1) c', [gym2Id])).rows[0].c;

    groupId = (await as<{ id: string }>(OWNER, "select public.create_group('차단 테스트 그룹') id")).rows[0].id;
    groupCode = (await as<{ invite_code: string }>(OWNER, 'select invite_code from public.groups where id = $1', [groupId])).rows[0].invite_code;

    // OUTSIDER가 방장인 별도 그룹 (OWNER와 MEMBER가 함께 참여 -> OWNER를 차단해도 이 그룹에서는 나가지 않음)
    peerGroupId = (await as<{ id: string }>(OUTSIDER, "select public.create_group('제3자 방장 그룹') id")).rows[0].id;
    peerGroupCode = (await as<{ invite_code: string }>(OUTSIDER, 'select invite_code from public.groups where id = $1', [peerGroupId])).rows[0].invite_code;

    await as(MEMBER, 'select public.join_gym($1)', [gymCode]);
    await as(MEMBER, 'select public.join_gym($1)', [gym2Code]);
    await as(MEMBER, 'select public.join_group($1)', [groupCode]);
    await as(MEMBER, 'select public.join_group($1)', [peerGroupCode]);
    await as(OWNER, 'select public.join_group($1)', [peerGroupCode]);
  });

  it('헬스장 회원이 block_gym_owner를 호출하면 주인 ID를 노출하지 않고 차단·자동 탈퇴되며 초대 코드 재가입이 막힌다', async () => {
    await expect(as(OWNER, 'select public.block_gym_owner($1)', [gymId])).rejects.toThrow(/cannot_block_self/);
    await expect(as(OUTSIDER, 'select public.block_gym_owner($1)', [gymId])).rejects.toThrow(/gym_not_found/);

    await as(MEMBER, 'select public.block_gym_owner($1)', [gymId]);

    // 주인이 OWNER인 헬스장 2곳·그룹 1곳에서 모두 나갔지만, 제3자(OUTSIDER)가 방장인 그룹은 그대로 남는다
    expect((await as<{ m: boolean }>(MEMBER, 'select public.is_gym_member($1) m', [gymId])).rows[0].m).toBe(false);
    expect((await as<{ m: boolean }>(MEMBER, 'select public.is_gym_member($1) m', [gym2Id])).rows[0].m).toBe(false);
    expect((await as<{ m: boolean }>(MEMBER, 'select public.is_group_member($1) m', [groupId])).rows[0].m).toBe(false);
    expect((await as<{ m: boolean }>(MEMBER, 'select public.is_group_member($1) m', [peerGroupId])).rows[0].m).toBe(true);

    // 차단한 사람의 헬스장·그룹 초대 코드로는 존재 여부 확인과 가입 모두 실패(없는 코드와 동일)
    expect((await as(MEMBER, 'select * from public.peek_gym($1)', [gymCode])).rows).toEqual([]);
    await expect(as(MEMBER, 'select public.join_gym($1)', [gymCode])).rejects.toThrow(/gym_not_found/);
    expect((await as(MEMBER, 'select * from public.peek_group($1)', [groupCode])).rows).toEqual([]);
    expect((await as<{ id: string | null }>(MEMBER, 'select public.join_group($1) id', [groupCode])).rows[0]).toEqual({ id: null });

    // 차단 해제 후에는 다시 초대 코드로 들어갈 수 있다
    await as(MEMBER, 'select public.unblock_user($1)', [OWNER]);
    expect((await as(MEMBER, 'select * from public.peek_gym($1)', [gymCode])).rows).toHaveLength(1);
    expect((await as<{ id: string }>(MEMBER, 'select public.join_gym($1) id', [gymCode])).rows[0]).toEqual({ id: gymId });
  });

  it('주인/방장이 회원을 차단한 경우에도 초대 코드로 다시 들어갈 수 없다 (나간 뒤 재가입 불가)', async () => {
    await as(MEMBER, 'select public.leave_gym($1)', [gymId]);
    await as(OWNER, 'select public.block_user($1)', [MEMBER]);

    expect((await as(MEMBER, 'select * from public.peek_gym($1)', [gymCode])).rows).toEqual([]);
    await expect(as(MEMBER, 'select public.join_gym($1)', [gymCode])).rejects.toThrow(/gym_not_found/);

    await as(OWNER, 'select public.unblock_user($1)', [MEMBER]);
  });

  it('block_user로 방장을 차단하면 그룹·헬스장에서 모두 나간다', async () => {
    await as(MEMBER, 'select public.join_group($1)', [groupCode]);
    await as(MEMBER, 'select public.join_gym($1)', [gymCode]);
    expect((await as<{ m: boolean }>(MEMBER, 'select public.is_group_member($1) m', [groupId])).rows[0].m).toBe(true);

    await as(MEMBER, 'select public.block_user($1)', [OWNER]);
    expect((await as<{ m: boolean }>(MEMBER, 'select public.is_group_member($1) m', [groupId])).rows[0].m).toBe(false);
    expect((await as<{ m: boolean }>(MEMBER, 'select public.is_gym_member($1) m', [gymId])).rows[0].m).toBe(false);

    await as(MEMBER, 'select public.unblock_user($1)', [OWNER]);
  });
});

describe('탈퇴 시 신고 정리 및 0013 멱등성 · 되돌리기 · 재적용', () => {
  it('신고자 또는 피신고자가 탈퇴(insufficient_privilege 환경 포함)하면 관련 content_reports만 삭제된다', async () => {
    const ownedGym = (await as<{ id: string }>(LEAVING_OWNER, "select public.create_gym('탈퇴 주인 헬스장') id")).rows[0].id;
    const ownedCode = (await as<{ c: string }>(LEAVING_OWNER, 'select public.gym_invite_code($1) c', [ownedGym])).rows[0].c;
    await as(LEAVING_REPORTER, 'select public.join_gym($1)', [ownedCode]);
    await as(MEMBER, 'select public.join_gym($1)', [ownedCode]);

    await as(LEAVING_REPORTER, "select public.report_gym($1, 'spam', '신고자 탈퇴 테스트')", [ownedGym]);
    await as(MEMBER, "select public.report_gym($1, 'hate', '주인 탈퇴 테스트')", [ownedGym]);

    // 남이 남긴 신고(OWNER 대상)가 기준선으로 남아 있는지 확인
    const otherGym = (await as<{ id: string }>(OWNER, "select public.create_gym('유지될 헬스장') id")).rows[0].id;
    const otherCode = (await as<{ c: string }>(OWNER, 'select public.gym_invite_code($1) c', [otherGym])).rows[0].c;
    await as(MEMBER2, 'select public.join_gym($1)', [otherCode]);
    const keepReportId = (await as<{ id: string }>(MEMBER2, "select public.report_gym($1, 'other', '유지 확인') id", [otherGym])).rows[0].id;

    await db.exec(`
      create function auth.deny_delete_0013() returns trigger language plpgsql as $$
      begin raise insufficient_privilege; end $$;
      create trigger deny_delete_0013 before delete on auth.users
        for each row execute function auth.deny_delete_0013();
    `);
    try {
      expect((await as<{ r: string }>(LEAVING_REPORTER, 'select public.delete_my_account() r')).rows[0]).toEqual({ r: 'data_deleted' });
      expect((await db.query<{ c: number }>('select count(*)::int c from public.content_reports where reporter_id = $1', [LEAVING_REPORTER])).rows[0].c).toBe(0);

      expect((await as<{ r: string }>(LEAVING_OWNER, 'select public.delete_my_account() r')).rows[0]).toEqual({ r: 'data_deleted' });
      expect((await db.query<{ c: number }>('select count(*)::int c from public.content_reports where reported_user_id = $1', [LEAVING_OWNER])).rows[0].c).toBe(0);
    } finally {
      await db.exec('drop trigger deny_delete_0013 on auth.users; drop function auth.deny_delete_0013();');
    }

    // 다른 사람의 신고는 남아 있다
    expect((await db.query<{ c: number }>('select count(*)::int c from public.content_reports where id = $1', [keepReportId])).rows[0].c).toBe(1);
    expect((await as<{ r: string }>(LEAVING_REPORTER, 'select public.delete_my_account() r')).rows[0]).toEqual({ r: 'deleted' });
    expect((await as<{ r: string }>(LEAVING_OWNER, 'select public.delete_my_account() r')).rows[0]).toEqual({ r: 'deleted' });
  });

  it('0013 2회 실행 시 데이터 보존, rollback 2회 실행 시 0012 복원, 재적용 후 정상 동작한다', async () => {
    const countBefore = (await db.query<{ c: number }>('select count(*)::int c from public.content_reports')).rows[0].c;
    expect(countBefore).toBeGreaterThan(0);

    // 0013 2회차 실행
    await db.exec(migration0013);
    const countAfter = (await db.query<{ c: number }>('select count(*)::int c from public.content_reports')).rows[0].c;
    expect(countAfter).toBe(countBefore);

    // rollback 2회 실행
    await db.exec(rollback0013);
    await db.exec(rollback0013);

    const { rows: [afterRollback] } = await db.query<{
      tbl: string | null;
      ready_fn: string | null;
      report_gym_fn: string | null;
      block_gym_fn: string | null;
    }>(`
      select
        to_regclass('public.content_reports')::text as tbl,
        to_regprocedure('public.content_report_ready()')::text as ready_fn,
        to_regprocedure('public.report_gym(uuid,text,text)')::text as report_gym_fn,
        to_regprocedure('public.block_gym_owner(uuid)')::text as block_gym_fn
    `);
    expect(afterRollback).toEqual({ tbl: null, ready_fn: null, report_gym_fn: null, block_gym_fn: null });
    expect(await deleteDefinition()).toBe(previousDeleteDef);
    await expect(as(null, 'select public.delete_my_account()')).rejects.toMatchObject({ code: '42501' });

    // 0013 재적용
    await db.exec(migration0013);
    expect((await db.query<{ rel: string | null }>("select to_regclass('public.content_reports')::text rel")).rows[0].rel)
      .toBe('content_reports');
    expect((await as<{ r: boolean }>(MEMBER, 'select public.content_report_ready() r')).rows[0].r).toBe(true);
  });
});
