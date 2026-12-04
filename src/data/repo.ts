import type { Snapshot } from '../domain/types';

export type Table = 'goals' | 'weeks' | 'daily_logs' | 'foods' | 'daily_muscles' | 'exercises' | 'top_sets';

export const TABLE_KEY: Record<Table, keyof Snapshot> = {
  goals: 'goals',
  weeks: 'weeks',
  daily_logs: 'dailies',
  foods: 'foods',
  daily_muscles: 'dailyMuscles',
  exercises: 'exercises',
  top_sets: 'topSets',
};

export class ConflictError extends Error {
  constructor(public latest: Record<string, unknown> | null) {
    super('다른 기기에서 먼저 수정했습니다.');
  }
}

export type Row = { id: string } & Record<string, unknown>;

export interface Repo {
  mode: 'local' | 'supabase';
  loadAll(): Promise<Snapshot>;
  /** id 기준 멱등 삽입: 같은 id 재시도는 한 건만 반영 */
  insert(table: Table, row: Row): Promise<void>;
  /** version이 주어지면 낙관적 잠금. 성공 시 갱신된 행 반환 */
  update(table: Table, id: string, changes: Record<string, unknown>, version?: number): Promise<Row>;
  remove(table: Table, id: string): Promise<void>;
  /** 날짜 행과 주를 확보 (누락분만 생성, 기존 값 보존). today 생략 시 서울 오늘 기준 11일 창 */
  ensureDays(from?: string, to?: string): Promise<void>;
}
