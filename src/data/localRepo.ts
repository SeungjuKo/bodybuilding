import { planDays, windowDates } from '../domain/calc';
import { rangeDates, todayIn } from '../domain/dates';
import { DEFAULT_TIME_ZONE, emptySnapshot, type Snapshot, type StatueStart } from '../domain/types';
import { ConflictError, rowKey, TABLE_KEY, TABLES, type Changes, type Repo, type Row, type Table } from './repo';

export const LOCAL_STORAGE_KEY = 'bodybuilding-log:v2';
const KEY = LOCAL_STORAGE_KEY;
const OLD_KEY = 'bodybuilding-log:v1';

/** v1(제목·목표 체중·목표 연결 저장) → v2(계산값) */
export function migrateV1(old: Record<string, unknown[]>): Snapshot {
  const s = { ...emptySnapshot(), ...old } as Snapshot;
  s.dailies = (old.dailies as Record<string, unknown>[] ?? []).map(({ title: _t, targetTenths: _w, goalId: _g, ...d }) => ({
    ...d, titleOverride: null, targetOverrideTenths: null,
  })) as unknown as Snapshot['dailies'];
  s.goals = s.goals.map((g) => ({ ...g, goalType: g.goalType ?? 'cut', pathMode: g.pathMode ?? 'daily_delta' }));
  return s;
}

function read(): Snapshot {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...emptySnapshot(), ...JSON.parse(raw) };
    const old = localStorage.getItem(OLD_KEY);
    if (old) {
      const s = migrateV1(JSON.parse(old));
      write(s);
      return s;
    }
  } catch {
    /* 손상된 저장값은 빈 상태로 시작 */
  }
  return emptySnapshot();
}
const write = (s: Snapshot) => localStorage.setItem(KEY, JSON.stringify(s));
const rows = (s: Snapshot, t: Table) => s[TABLE_KEY[t]] as unknown as Row[];

function fullChanges(s: Snapshot): Changes {
  const c: Changes = { rows: {}, ids: {} };
  for (const t of TABLES) {
    c.rows[t] = rows(s, t);
    c.ids[t] = rows(s, t).map((r) => rowKey(t, r));
  }
  return c;
}

/** 이 기기의 브라우저 저장소에만 기록하는 저장소 (계정 없이 바로 사용) */
export const localRepo: Repo = {
  mode: 'local',
  async loadAll() {
    return { snap: read(), cursors: {} };
  },
  async refresh() {
    return { changes: fullChanges(read()), cursors: {} };
  },
  async insert(table, row) {
    const s = read();
    const list = rows(s, table);
    if (list.some((r) => r.id === row.id)) return;
    if (table === 'daily_muscles' && list.some((r) => r.dailyId === row.dailyId && r.muscleCode === row.muscleCode)) return;
    if (table === 'daily_satisfaction') {
      const existing = list.find((r) => r.localDate === row.localDate);
      if (existing) throw new ConflictError(existing);
    }
    if (table === 'statue_starts' && list.length > 0) {
      throw new Error('이미 시작 몸을 정했습니다.');
    }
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
    (s[TABLE_KEY[table]] as unknown as Row[]) = rows(s, table).filter((r) => r.id !== id);
    write(s);
  },
  async ensureDays(from, to) {
    const s = read();
    const tz = s.profiles[0]?.timeZone ?? DEFAULT_TIME_ZONE;
    const dates = from ? rangeDates(from, to ?? from) : windowDates(todayIn(tz));
    const plan = planDays(s, dates, () => crypto.randomUUID());
    if (!plan.newWeeks.length && !plan.newDailies.length) return 0;
    s.weeks.push(...plan.newWeeks);
    s.dailies.push(...plan.newDailies);
    write(s);
    return plan.newDailies.length;
  },
  async saveProfile(profile) {
    const s = read();
    s.profiles = [profile];
    write(s);
    return profile;
  },
  async saveStatueStart(start: StatueStart) {
    const s = read();
    if (s.statueStarts.length > 0) {
      return { row: s.statueStarts[0], conflict: true };
    }
    const row: StatueStart = {
      ...start,
      userId: start.userId ?? 'local',
      createdAt: start.createdAt ?? new Date().toISOString(),
    };
    s.statueStarts = [row];
    write(s);
    return { row, conflict: false };
  },
};

export function exportLocal(): string {
  return JSON.stringify(read(), null, 2);
}
export function importLocal(json: string) {
  const data = JSON.parse(json);
  if (!data || !Array.isArray(data.dailies)) throw new Error('올바른 백업 파일이 아닙니다.');
  const isV1 = data.dailies.some((d: Record<string, unknown>) => 'title' in d || 'targetTenths' in d);
  write(isV1 ? migrateV1(data) : { ...emptySnapshot(), ...data });
}
