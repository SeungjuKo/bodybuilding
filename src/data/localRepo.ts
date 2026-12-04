import { planDays, windowDates } from '../domain/calc';
import { rangeDates, seoulToday } from '../domain/dates';
import { emptySnapshot, type Snapshot } from '../domain/types';
import { ConflictError, TABLE_KEY, type Repo, type Row, type Table } from './repo';

const KEY = 'bodybuilding-log:v1';

function read(): Snapshot {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...emptySnapshot(), ...JSON.parse(raw) } : emptySnapshot();
  } catch {
    return emptySnapshot();
  }
}
const write = (s: Snapshot) => localStorage.setItem(KEY, JSON.stringify(s));
const rows = (s: Snapshot, t: Table) => s[TABLE_KEY[t]] as unknown as Row[];

/** 이 기기의 브라우저 저장소에만 기록하는 저장소 (계정 없이 바로 사용) */
export const localRepo: Repo = {
  mode: 'local',
  async loadAll() {
    return read();
  },
  async insert(table, row) {
    const s = read();
    const list = rows(s, table);
    if (list.some((r) => r.id === row.id)) return;
    if (table === 'daily_muscles' && list.some((r) => r.dailyId === row.dailyId && r.muscleCode === row.muscleCode)) return;
    list.push(row);
    write(s);
  },
  async update(table, id, changes, version) {
    const s = read();
    const list = rows(s, table);
    const i = list.findIndex((r) => r.id === id);
    if (i < 0) throw new ConflictError(null);
    const cur = list[i];
    if (version != null && cur.version !== version) throw new ConflictError(cur);
    const next = { ...cur, ...changes, ...(version != null ? { version: version + 1 } : {}) } as Row;
    list[i] = next;
    write(s);
    return next;
  },
  async remove(table, id) {
    const s = read();
    const key = TABLE_KEY[table];
    (s[key] as unknown as Row[]) = rows(s, table).filter((r) => r.id !== id);
    if (table === 'daily_logs') {
      s.foods = s.foods.filter((f) => f.dailyId !== id);
      s.dailyMuscles = s.dailyMuscles.filter((m) => m.dailyId !== id);
    }
    write(s);
  },
  async ensureDays(from, to) {
    const s = read();
    const dates = from ? rangeDates(from, to ?? from) : windowDates(seoulToday());
    const plan = planDays(s, dates, () => crypto.randomUUID());
    if (!plan.newWeeks.length && !plan.newDailies.length && !plan.patchedDailies.length) return;
    s.weeks.push(...plan.newWeeks);
    s.dailies.push(...plan.newDailies);
    for (const p of plan.patchedDailies) {
      const d = s.dailies.find((x) => x.id === p.id)!;
      if (p.weekId) d.weekId = p.weekId;
      if (p.goalId) d.goalId = p.goalId;
    }
    write(s);
  },
};

export function exportLocal(): string {
  return JSON.stringify(read(), null, 2);
}
export function importLocal(json: string) {
  const data = JSON.parse(json);
  if (!data || !Array.isArray(data.dailies)) throw new Error('올바른 백업 파일이 아닙니다.');
  write({ ...emptySnapshot(), ...data });
}
