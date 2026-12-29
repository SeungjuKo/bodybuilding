import type { Profile, Snapshot, StatueStart } from '../domain/types';

export type Table =
  | 'goals' | 'weeks' | 'daily_logs' | 'foods' | 'daily_muscles' | 'exercises' | 'top_sets'
  | 'daily_satisfaction' | 'statue_starts' | 'favorite_foods' | 'profiles' | 'comments';

export const TABLE_KEY: Record<Table, keyof Snapshot> = {
  goals: 'goals',
  weeks: 'weeks',
  daily_logs: 'dailies',
  daily_satisfaction: 'dailySatisfaction',
  statue_starts: 'statueStarts',
  foods: 'foods',
  daily_muscles: 'dailyMuscles',
  exercises: 'exercises',
  top_sets: 'topSets',
  favorite_foods: 'favorites',
  profiles: 'profiles',
  comments: 'comments',
};
export const TABLES = Object.keys(TABLE_KEY) as Table[];

export class ConflictError extends Error {
  constructor(public latest: Record<string, unknown> | null) {
    super('다른 기기에서 먼저 수정했습니다.');
  }
}

export type Row = { id: string } & Record<string, unknown>;
/** 테이블별 마지막으로 받은 updated_at (변경분만 받기) */
export type Cursors = Partial<Record<Table, string>>;
export interface Changes {
  satisfactionAvailable?: boolean;
  statueStartAvailable?: boolean;
  rows: Partial<Record<Table, Row[]>>;
  /** 현재 서버에 있는 행 id 전체 (지워진 행을 찾는 데 쓴다) */
  ids: Partial<Record<Table, string[]>>;
}

export const rowKey = (t: Table, r: Record<string, unknown>) =>
  String(t === 'profiles' || t === 'statue_starts' ? (r.userId ?? 'own') : r.id);

export function applyChanges(s: Snapshot, c: Changes): Snapshot {
  const next = { ...s };
  const tables = new Set([...Object.keys(c.rows), ...Object.keys(c.ids)] as Table[]);
  for (const t of tables) {
    const key = TABLE_KEY[t];
    const map = new Map((next[key] as unknown as Row[]).map((r) => [rowKey(t, r), r]));
    for (const r of c.rows[t] ?? []) map.set(rowKey(t, r), r);
    let list = [...map.values()];
    const ids = c.ids[t];
    if (ids) {
      const keep = new Set(ids);
      list = list.filter((r) => keep.has(rowKey(t, r)));
    }
    (next[key] as unknown as Row[]) = list;
  }
  return next;
}

export interface Repo {
  mode: 'local' | 'supabase';
  loadAll(): Promise<{ snap: Snapshot; cursors: Cursors; satisfactionAvailable?: boolean; statueStartAvailable?: boolean }>;
  /** 마지막 동기화 이후 바뀐 행만 받는다 */
  refresh(cursors: Cursors): Promise<{ changes: Changes; cursors: Cursors }>;
  /** id 기준 멱등 삽입: 같은 id 재시도는 한 건만 반영 */
  insert(table: Table, row: Row): Promise<void>;
  /** version이 주어지면 낙관적 잠금. 성공 시 갱신된 행 반환 */
  update(table: Table, id: string, changes: Record<string, unknown>, version?: number): Promise<Row>;
  remove(table: Table, id: string): Promise<void>;
  /** 날짜 행과 주를 확보 (누락분만 생성). 인자 없으면 사용자 시간대 오늘~+10일. 새로 만든 날짜 수 반환 */
  ensureDays(from?: string, to?: string): Promise<number>;
  saveProfile(profile: Profile): Promise<Profile>;
  /** 시작 몸은 최초 1회만 저장한다. 이미 있으면 먼저 저장된 값을 반환한다. */
  saveStatueStart(start: StatueStart): Promise<{ row: StatueStart; conflict: boolean }>;
}
