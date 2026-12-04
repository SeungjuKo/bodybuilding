import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { emptySnapshot, type Snapshot } from '../domain/types';
import { ConflictError, TABLE_KEY, type Repo, type Row, type Table } from './repo';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null = url && anon ? createClient(url, anon) : null;

const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const toCamel = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

function out(obj: Record<string, unknown>) {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) o[toSnake(k)] = v;
  return o;
}
const NUMERIC = new Set(['measuredKg', 'legacyKcal', 'legacyProteinG', 'kcal', 'proteinG', 'loadKg', 'targetKg', 'cardioKcal']);
function inn(obj: Record<string, unknown>): Row {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'user_id') continue;
    const ck = toCamel(k);
    o[ck] = NUMERIC.has(ck) && v != null ? Number(v) : v;
  }
  return o as Row;
}

function db(): SupabaseClient {
  if (!supabase) throw new Error('Supabase가 설정되지 않았습니다.');
  return supabase;
}

/** Supabase Auth + PostgreSQL 저장소. 소유권은 RLS로 강제된다 (supabase/schema.sql). */
export const supabaseRepo: Repo = {
  mode: 'supabase',
  async loadAll() {
    const snap = emptySnapshot();
    await Promise.all(
      (Object.keys(TABLE_KEY) as Table[]).map(async (t) => {
        const all: Row[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await db().from(t).select('*').range(from, from + 999);
          if (error) throw error;
          all.push(...data.map(inn));
          if (data.length < 1000) break;
        }
        (snap[TABLE_KEY[t]] as unknown as Row[]) = all;
      }),
    );
    return snap;
  },
  async insert(table, row) {
    const onConflict = table === 'daily_muscles' ? 'daily_id,muscle_code' : 'id';
    const { error } = await db().from(table).upsert(out(row), { onConflict, ignoreDuplicates: true });
    if (error) throw error;
  },
  async update(table, id, changes, version) {
    let q = db()
      .from(table)
      .update(out({ ...changes, ...(version != null ? { version: version + 1 } : {}) }))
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
    const { error } = from
      ? await db().rpc('ensure_days', { p_from: from, p_to: to ?? from })
      : await db().rpc('ensure_daily_window');
    if (error) throw error;
  },
};
