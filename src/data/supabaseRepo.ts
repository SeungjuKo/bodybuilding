import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { emptySnapshot, type Profile, type StatueStart } from '../domain/types';
import { ConflictError, rowKey, TABLE_KEY, TABLES, type Changes, type Cursors, type Repo, type Row, type Table } from './repo';

const url = import.meta.env.VITE_SUPABASE_URL;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase: SupabaseClient | null = url && anon ? createClient(url, anon) : null;

const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const toCamel = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/** 서버가 채우는 열은 보내지 않는다 */
const SERVER_COLS = new Set(['user_id', 'updated_at', 'author_id', 'author_name']);
function out(table: Table, obj: Record<string, unknown>) {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const sk = toSnake(k);
    if (SERVER_COLS.has(sk) && !(table === 'foods' && sk === 'updated_at')) continue;
    o[sk] = v;
  }
  return o;
}
const NUMERIC = new Set([
  'measuredKg', 'legacyKcal', 'legacyProteinG', 'kcal', 'proteinG', 'loadKg', 'targetKg', 'cardioKcal',
  'sleepH', 'waistCm', 'chestCm', 'armCm', 'thighCm',
]);
export function inn(obj: Record<string, unknown>, keepUser = false): Row {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'user_id' && !keepUser) continue;
    const ck = toCamel(k);
    o[ck] = NUMERIC.has(ck) && v != null ? Number(v) : v;
  }
  return o as Row;
}

export function db(): SupabaseClient {
  if (!supabase) throw new Error('Supabase가 설정되지 않았습니다.');
  return supabase;
}

/** 이 테이블에서 "누구의 기록인지" 나타내는 열 */
const ownerCol = (t: Table) => (t === 'comments' ? 'owner_id' : 'user_id');
/** 행이 지워질 수 있는 테이블 (변경분 동기화 때 id 목록으로 삭제를 감지) */
const DELETABLE: Table[] = ['goals', 'foods', 'daily_muscles', 'exercises', 'top_sets', 'favorite_foods', 'comments'];
/** 다른 트랜잭션이 늦게 커밋해도 놓치지 않도록 커서를 조금 앞당긴다 */
const CURSOR_MARGIN_MS = 2 * 60_000;

async function fetchAll(t: Table, ownerId: string, since?: string, cols = '*', client = db()): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    let q = client.from(t).select(cols).eq(ownerCol(t), ownerId);
    if (since) q = q.gte('updated_at', since);
    // profiles·statue_starts는 id 열이 없고 user_id가 기본 키다
    const { data, error } = await q.order(t === 'profiles' || t === 'statue_starts' ? 'user_id' : 'id').range(from, from + 999);
    if (error) throw error;
    all.push(...(data as unknown as Record<string, unknown>[]));
    if (data.length < 1000) break;
  }
  return all;
}

type OptionalFetchResult =
  | { ok: true; rows: Record<string, unknown>[] }
  | { ok: false; reason: 'unavailable' | 'transient' };

export function isUnavailableOptionalError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  if (code === 'PGRST205' || code === 'PGRST204' || code === '42P01' || code === '42501') return true;
  const text = `${e.message ?? ''} ${e.details ?? ''} ${e.hint ?? ''}`.toLowerCase();
  return (
    text.includes('does not exist') ||
    text.includes('could not find the table') ||
    text.includes('schema cache') ||
    text.includes('permission denied') ||
    text.includes('insufficient_privilege')
  );
}

/** 0012 이전 서버처럼 `shared_profile` RPC가 아직 없을 때만 기존 테이블 조회로 폴백한다 */
export function isUnavailableRpcError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  if (code === 'PGRST202' || code === '42883') return true;
  const text = `${e.message ?? ''} ${e.details ?? ''} ${e.hint ?? ''}`.toLowerCase();
  return (
    text.includes('could not find the function') ||
    (text.includes('function') && text.includes('does not exist')) ||
    text.includes('schema cache')
  );
}

async function fetchSharedProfile(ownerId: string, client = db(), since?: string): Promise<Record<string, unknown>[]> {
  const { data, error } = await client.rpc('shared_profile', { p_owner: ownerId });
  if (!error) {
    return ((data as unknown as Record<string, unknown>[]) ?? []).map((r) => ({
      user_id: ownerId,
      display_name: r.display_name ?? '',
      time_zone: r.time_zone ?? 'Asia/Seoul',
      privacy_accepted_at: null,
      reminder_weight_hour: null,
      reminder_food_hour: null,
    }));
  }
  if (isUnavailableRpcError(error)) {
    return fetchAll('profiles', ownerId, since, '*', client);
  }
  throw error;
}

// 표가 아직 배포되지 않았거나 읽기 권한이 없으면 비활성으로 처리하고, 잠깐의 통신 실패는 앞서 읽은 값을 유지할 수 있게 구분한다.
async function fetchOptional(
  t: 'daily_satisfaction' | 'statue_starts',
  ownerId: string,
  client = db(),
): Promise<OptionalFetchResult> {
  try {
    return { ok: true, rows: await fetchAll(t, ownerId, undefined, '*', client) };
  } catch (err) {
    return { ok: false, reason: isUnavailableOptionalError(err) ? 'unavailable' : 'transient' };
  }
}

function maxUpdated(rows: Record<string, unknown>[], prev?: string) {
  let m = prev;
  for (const r of rows) {
    const u = r.updated_at as string | undefined;
    if (u && (!m || u > m)) m = u;
  }
  return m;
}
const back = (iso: string) => new Date(new Date(iso).getTime() - CURSOR_MARGIN_MS).toISOString();

/**
 * Supabase Auth + PostgreSQL 저장소. 소유권은 RLS로 강제된다.
 * 공유받은 기록도 RLS상 읽을 수 있으므로 항상 ownerId로 걸러서 읽는다.
 */
export function makeSupabaseRepo(ownerId: string, tables: Table[] = TABLES, client?: SupabaseClient, shared = false): Repo {
  const c = () => client ?? db();
  return {
    mode: 'supabase',
    async loadAll() {
      const snap = emptySnapshot();
      const cursors: Cursors = {};
      let satisfactionAvailable: boolean | undefined = false;
      let statueStartAvailable: boolean | undefined = false;
      await Promise.all(
        tables.map(async (t) => {
          if (t === 'daily_satisfaction') {
            const res = await fetchOptional('daily_satisfaction', ownerId, c());
            if (res.ok) {
              satisfactionAvailable = true;
              snap.dailySatisfaction = res.rows.map((row) => inn(row)) as unknown as typeof snap.dailySatisfaction;
            } else {
              satisfactionAvailable = res.reason === 'unavailable' ? false : undefined;
            }
            return;
          }
          if (t === 'statue_starts') {
            const res = await fetchOptional('statue_starts', ownerId, c());
            if (res.ok) {
              statueStartAvailable = true;
              snap.statueStarts = res.rows.map((row) => inn(row, true)) as unknown as typeof snap.statueStarts;
            } else {
              statueStartAvailable = res.reason === 'unavailable' ? false : undefined;
            }
            return;
          }
          if (shared && t === 'profiles') {
            const rows = await fetchSharedProfile(ownerId, c());
            cursors[t] = maxUpdated(rows);
            snap.profiles = rows.map((r) => inn(r, true)) as unknown as Profile[];
            return;
          }
          const rows = await fetchAll(t, ownerId, undefined, '*', c());
          cursors[t] = maxUpdated(rows);
          (snap[TABLE_KEY[t]] as unknown as Row[]) = rows.map((r) => inn(r, t === 'profiles'));
        }),
      );
      return { snap, cursors, satisfactionAvailable, statueStartAvailable };
    },
    async refresh(cursors) {
      const changes: Changes = { rows: {}, ids: {} };
      const next: Cursors = { ...cursors };
      await Promise.all(
        tables.map(async (t) => {
          if (t === 'daily_satisfaction') {
            const res = await fetchOptional('daily_satisfaction', ownerId, c());
            if (res.ok) {
              changes.satisfactionAvailable = true;
              changes.rows[t] = res.rows.map((row) => inn(row));
              changes.ids[t] = changes.rows[t].map((row) => row.id);
            } else if (res.reason === 'unavailable') {
              changes.satisfactionAvailable = false;
              changes.rows[t] = [];
              changes.ids[t] = [];
            }
            return;
          }
          if (t === 'statue_starts') {
            const res = await fetchOptional('statue_starts', ownerId, c());
            if (res.ok) {
              changes.statueStartAvailable = true;
              changes.rows[t] = res.rows.map((row) => inn(row, true));
              changes.ids[t] = changes.rows[t].map((row) => rowKey(t, row));
            } else if (res.reason === 'unavailable') {
              changes.statueStartAvailable = false;
              changes.rows[t] = [];
              changes.ids[t] = [];
            }
            return;
          }
          if (shared && t === 'profiles') {
            const rows = await fetchSharedProfile(ownerId, c(), cursors[t] ? back(cursors[t]!) : undefined);
            next[t] = maxUpdated(rows, cursors[t]);
            changes.rows[t] = rows.map((r) => inn(r, true));
            return;
          }
          const rows = await fetchAll(t, ownerId, cursors[t] ? back(cursors[t]!) : undefined, '*', c());
          next[t] = maxUpdated(rows, cursors[t]);
          changes.rows[t] = rows.map((r) => inn(r, t === 'profiles'));
          if (DELETABLE.includes(t)) changes.ids[t] = (await fetchAll(t, ownerId, undefined, 'id', c())).map((r) => String(r.id));
        }),
      );
      return { changes, cursors: next };
    },
    async insert(table, row) {
      const onConflict = table === 'daily_muscles' ? 'daily_id,muscle_code' : 'id';
      const { error } = await c().from(table).upsert(out(table, row), { onConflict, ignoreDuplicates: true });
      if (error) {
        if (table === 'daily_satisfaction' && (error as { code?: string }).code === '23505') {
          const latest = await c()
            .from(table)
            .select('*')
            .eq('user_id', ownerId)
            .eq('local_date', String(row.localDate))
            .maybeSingle();
          throw new ConflictError(latest.data ? inn(latest.data) : null);
        }
        throw error;
      }
    },
    async update(table, id, changes, version) {
      let q = db()
        .from(table)
        .update(out(table, { ...changes, ...(version != null ? { version: version + 1 } : {}) }))
        .eq('id', id);
      if (version != null) q = q.eq('version', version);
      const { data, error } = await q.select();
      if (error) throw error;
      if (!data || data.length === 0) {
        const latest = await db().from(table).select('*').eq('id', id).maybeSingle();
        throw new ConflictError(latest.data ? inn(latest.data) : null);
      }
      return inn(data[0]);
    },
    async remove(table, id) {
      const { error } = await db().from(table).delete().eq('id', id);
      if (error) throw error;
    },
    async ensureDays(from, to) {
      const { data, error } = from
        ? await db().rpc('ensure_days', { p_from: from, p_to: to ?? from })
        : await db().rpc('ensure_daily_window');
      if (error) throw error;
      return Number(data ?? 0);
    },
    async saveProfile(p: Profile) {
      const { data, error } = await db()
        .from('profiles')
        .upsert(
          {
            user_id: ownerId,
            display_name: p.displayName,
            time_zone: p.timeZone,
            privacy_accepted_at: p.privacyAcceptedAt,
            reminder_weight_hour: p.reminderWeightHour,
            reminder_food_hour: p.reminderFoodHour,
          },
          { onConflict: 'user_id' },
        )
        .select()
        .single();
      if (error) throw error;
      return inn(data, true) as unknown as Profile;
    },
    async saveStatueStart(start: StatueStart) {
      const payload = out('statue_starts', start as unknown as Record<string, unknown>);
      const { data, error } = await db().from('statue_starts').insert(payload).select().single();
      if (!error) return { row: inn(data, true) as unknown as StatueStart, conflict: false };
      if (error.code === '23505') {
        const { data: existing, error: readErr } = await db()
          .from('statue_starts')
          .select('*')
          .eq('user_id', ownerId)
          .maybeSingle();
        if (readErr) throw readErr;
        if (existing) return { row: inn(existing, true) as unknown as StatueStart, conflict: true };
      }
      throw error;
    },
  };
}
