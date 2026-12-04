// 모든 날짜 키는 서울 달력 기준 YYYY-MM-DD. 날짜 차이는 달력 일수 차이로만 계산한다.
const DAY = 86_400_000;
const seoulFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export function seoulToday(now: Date = new Date()): string {
  return seoulFmt.format(now);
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
