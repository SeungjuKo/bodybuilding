// 모든 날짜 키는 사용자 시간대(기본 Asia/Seoul) 달력 기준 YYYY-MM-DD. 날짜 차이는 달력 일수 차이로만 계산한다.
const DAY = 86_400_000;
const fmtCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = fmtCache.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    } catch {
      f = formatterFor('Asia/Seoul');
    }
    fmtCache.set(timeZone, f);
  }
  return f;
}

function partsIn(timeZone: string, now: Date) {
  const parts = Object.fromEntries(formatterFor(timeZone).formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 };
}

export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
export type WeekStart = 'monday' | 'sunday';

export function normalizeWeekStart(v: unknown): WeekStart {
  return v === 'sunday' ? 'sunday' : 'monday';
}

export function weekHeaderLabels(weekStart: WeekStart = 'monday'): string[] {
  return weekStart === 'sunday' ? [...WEEKDAYS] : ['월', '화', '수', '목', '금', '토', '일'];
}

/** 주어진 시간대 달력의 오늘 (YYYY-MM-DD) */
export function todayIn(timeZone = 'Asia/Seoul', now: Date = new Date()): string {
  return partsIn(timeZone, now).date;
}

/** 주어진 시간대의 현재 시 (0~23) */
export function hourIn(timeZone = 'Asia/Seoul', now: Date = new Date()): number {
  return partsIn(timeZone, now).hour;
}

export function seoulToday(now: Date = new Date()): string {
  return todayIn('Asia/Seoul', now);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function toDayNumber(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

export function fromDayNumber(n: number): string {
  return new Date(n * DAY).toISOString().slice(0, 10);
}

export function isDateKey(s: string | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return fromDayNumber(toDayNumber(s)) === s;
}

export const addDays = (key: string, n: number) => fromDayNumber(toDayNumber(key) + n);
/** a − b (일) */
export const diffDays = (a: string, b: string) => toDayNumber(a) - toDayNumber(b);
export const weekdayIndex = (key: string) => new Date(toDayNumber(key) * DAY).getUTCDay();
export const weekdayName = (key: string) => WEEKDAYS[weekdayIndex(key)];

/** 해당 날짜 직전 또는 당일 월요일 */
export function mondayOf(key: string): string {
  const w = weekdayIndex(key);
  return addDays(key, -((w + 6) % 7));
}

/** 설정된 주 시작 요일 기준 해당 날짜가 속한 주의 첫날 */
export function weekStartOf(key: string, weekStart: WeekStart = 'monday'): string {
  return normalizeWeekStart(weekStart) === 'sunday'
    ? addDays(key, -weekdayIndex(key))
    : mondayOf(key);
}

export function dRemaining(end: string, date: string): string {
  const d = diffDays(end, date);
  if (d > 0) return `D-${d}`;
  if (d === 0) return 'D-Day';
  return `D+${-d}`;
}

export function shortDate(key: string): string {
  const [, m, d] = key.split('-').map(Number);
  return `${m}/${d}(${weekdayName(key)})`;
}

export const minDate = (a: string, b: string) => (a < b ? a : b);
export const maxDate = (a: string, b: string) => (a > b ? a : b);

export function rangeDates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let n = toDayNumber(from), e = toDayNumber(to); n <= e; n++) out.push(fromDayNumber(n));
  return out;
}
