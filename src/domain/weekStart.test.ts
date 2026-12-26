import { describe, expect, it } from 'vitest';
import { buildMonthCells } from '../components/MonthCalendar';
import { resolveWeekRoute } from '../pages/Weekly';
import * as C from './calc';
import { addDays, mondayOf, normalizeWeekStart, rangeDates, weekHeaderLabels, weekStartOf, type WeekStart } from './dates';
import { emptySnapshot, type Snapshot } from './types';

let seq = 0;
const id = () => `ws${++seq}`;

function snapWithDates(dates: string[]): Snapshot {
  const s = emptySnapshot();
  const plan = C.planDays(s, dates, id);
  s.weeks = plan.newWeeks;
  s.dailies = plan.newDailies;
  return s;
}

describe('weekStart 도메인 규칙', () => {
  it('잘못된 값은 모두 monday로 정규화한다', () => {
    expect(normalizeWeekStart('sunday')).toBe('sunday');
    expect(normalizeWeekStart('monday')).toBe('monday');
    expect(normalizeWeekStart(undefined)).toBe('monday');
    expect(normalizeWeekStart(null)).toBe('monday');
    expect(normalizeWeekStart('')).toBe('monday');
    expect(normalizeWeekStart('tuesday')).toBe('monday');
    expect(normalizeWeekStart('SUNDAY')).toBe('monday');
    expect(normalizeWeekStart(123)).toBe('monday');
    expect(normalizeWeekStart({})).toBe('monday');
  });

  it('요일 헤더 순서를 올바르게 반환한다', () => {
    expect(weekHeaderLabels('monday')).toEqual(['월', '화', '수', '목', '금', '토', '일']);
    expect(weekHeaderLabels('sunday')).toEqual(['일', '월', '화', '수', '목', '금', '토']);
  });

  it('monday 설정은 기존 mondayOf와 완전히 같다', () => {
    for (const d of rangeDates('2026-12-20', '2027-01-10')) {
      expect(weekStartOf(d, 'monday')).toBe(mondayOf(d));
    }
  });

  it('일요일이 오늘(2026-12-27)인 경우 두 설정의 이번 주 시작일과 범위', () => {
    const today = '2026-12-27'; // 일요일
    expect(weekStartOf(today, 'monday')).toBe('2026-12-21');
    expect(addDays(weekStartOf(today, 'monday'), 6)).toBe('2026-12-27');

    expect(weekStartOf(today, 'sunday')).toBe('2026-12-27');
    expect(addDays(weekStartOf(today, 'sunday'), 6)).toBe('2027-01-02');
  });

  it('연말연시(2026-12-28 ~ 2027-01-03) 주 경계 계산', () => {
    const dates = rangeDates('2026-12-28', '2027-01-03'); // 월~일
    expect(new Set(dates.map((d) => weekStartOf(d, 'monday')))).toEqual(new Set(['2026-12-28']));
    expect(dates.slice(0, 6).map((d) => weekStartOf(d, 'sunday'))).toEqual(Array(6).fill('2026-12-27'));
    expect(weekStartOf('2027-01-03', 'sunday')).toBe('2027-01-03');
  });

  it('listWeekStarts: 일요일/월요일 전환 시 경계 날이 빠지거나 중복되지 않고 전체 일수를 보존한다', () => {
    const dates = rangeDates('2026-11-29', '2027-01-03');
    const snap = snapWithDates(dates);
    const today = '2027-01-03'; // 일요일

    // monday 기준에서는 기존 snap.weeks 목록과 일치
    const monStarts = C.listWeekStarts(snap.dailies, today, 'monday');
    const existingWeeks = snap.weeks
      .filter((w) => w.monday <= mondayOf(today))
      .sort((a, b) => (a.monday < b.monday ? 1 : -1))
      .map((w) => w.monday);
    expect(monStarts).toEqual(existingWeeks);

    // 두 설정 모두 각 주(start ~ start+6)에 속한 기록 날 수 합이 전체 기록 날 수와 같다
    for (const ws of ['monday', 'sunday'] as WeekStart[]) {
      const starts = C.listWeekStarts(snap.dailies, today, ws);
      const bucketedDates: string[] = [];
      for (const s of starts) {
        const end = addDays(s, 6);
        const daysInWeek = snap.dailies.filter((d) => d.localDate >= s && d.localDate <= end && d.localDate <= today);
        bucketedDates.push(...daysInWeek.map((d) => d.localDate));
      }
      expect(bucketedDates).toHaveLength(dates.length);
      expect(new Set(bucketedDates).size).toBe(dates.length);
    }

    // 일요일이 오늘인 날 미래의 일요일 주가 미리 생성되어 있어도 오늘 이후 주는 제외된다
    const withFuture = snapWithDates(rangeDates('2026-12-20', '2027-01-10'));
    const satStarts = C.listWeekStarts(withFuture.dailies, '2026-12-26', 'sunday');
    expect(satStarts).toEqual(['2026-12-20']); // 12/27(일) 시작 주는 아직 미래이므로 제외
  });

  it('planDays는 weekStart와 무관하게 항상 weeks.monday를 월요일로 유지한다', () => {
    const s = emptySnapshot();
    const plan = C.planDays(s, ['2026-12-27', '2026-12-28', '2027-01-03'], id);
    expect(plan.newWeeks.map((w) => w.monday)).toEqual(['2026-12-21', '2026-12-28']);
  });
});

describe('월 달력 그리드 (두 설정)', () => {
  it('1일이 일요일인 달 (2026-11)', () => {
    const s = emptySnapshot();
    const sun = buildMonthCells('2026-11', s, 'sunday');
    expect(sun[0].date).toBe('2026-11-01');
    expect(sun[0].inMonth).toBe(true);
    expect(sun).toHaveLength(35);

    const mon = buildMonthCells('2026-11', s, 'monday');
    expect(mon[0].date).toBe('2026-10-26');
    expect(mon[0].inMonth).toBe(false);
    expect(mon.slice(0, 6).every((c) => !c.inMonth)).toBe(true);
    expect(mon[6].date).toBe('2026-11-01');
    expect(mon).toHaveLength(42);
  });

  it('1일이 월요일인 달 (2026-06)', () => {
    const s = emptySnapshot();
    const mon = buildMonthCells('2026-06', s, 'monday');
    expect(mon[0].date).toBe('2026-06-01');
    expect(mon[0].inMonth).toBe(true);
    expect(mon).toHaveLength(35);

    const sun = buildMonthCells('2026-06', s, 'sunday');
    expect(sun[0].date).toBe('2026-05-31');
    expect(sun[0].inMonth).toBe(false);
    expect(sun[1].date).toBe('2026-06-01');
    expect(sun).toHaveLength(35);
  });

  it('1일이 토요일인 달 (2026-08)', () => {
    const s = emptySnapshot();
    const mon = buildMonthCells('2026-08', s, 'monday');
    expect(mon[0].date).toBe('2026-07-27');
    expect(mon.slice(0, 5).every((c) => !c.inMonth)).toBe(true);
    expect(mon[5].date).toBe('2026-08-01');
    expect(mon).toHaveLength(42);

    const sun = buildMonthCells('2026-08', s, 'sunday');
    expect(sun[0].date).toBe('2026-07-26');
    expect(sun.slice(0, 6).every((c) => !c.inMonth)).toBe(true);
    expect(sun[6].date).toBe('2026-08-01');
    expect(sun).toHaveLength(42);
  });

  it('2월 평년(2026-02, 28일)과 윤년(2024-02, 29일)', () => {
    const s = emptySnapshot();
    const feb26Sun = buildMonthCells('2026-02', s, 'sunday');
    expect(feb26Sun).toHaveLength(28);
    expect(feb26Sun.every((c) => c.inMonth)).toBe(true);
    expect(feb26Sun[0].date).toBe('2026-02-01');
    expect(feb26Sun[27].date).toBe('2026-02-28');

    const feb26Mon = buildMonthCells('2026-02', s, 'monday');
    expect(feb26Mon).toHaveLength(35);
    expect(feb26Mon.filter((c) => c.inMonth)).toHaveLength(28);

    const feb24Sun = buildMonthCells('2024-02', s, 'sunday');
    expect(feb24Sun).toHaveLength(35);
    expect(feb24Sun.filter((c) => c.inMonth)).toHaveLength(29);
    expect(feb24Sun.some((c) => c.date === '2024-02-29' && c.inMonth)).toBe(true);

    const feb24Mon = buildMonthCells('2024-02', s, 'monday');
    expect(feb24Mon).toHaveLength(35);
    expect(feb24Mon.filter((c) => c.inMonth)).toHaveLength(29);
  });

  it('연말연시 달력(2026-12, 2027-01) 셀 경계', () => {
    const s = emptySnapshot();
    const decSun = buildMonthCells('2026-12', s, 'sunday');
    expect(decSun.at(-1)!.date).toBe('2027-01-02');
    const janSun = buildMonthCells('2027-01', s, 'sunday');
    expect(janSun[0].date).toBe('2026-12-27');

    const decMon = buildMonthCells('2026-12', s, 'monday');
    expect(decMon.at(-1)!.date).toBe('2027-01-03');
    const janMon = buildMonthCells('2027-01', s, 'monday');
    expect(janMon[0].date).toBe('2026-12-28');
  });
});

describe('/weekly/:date 정규 주소 해석', () => {
  it('유효하지 않은 날짜는 invalid를 반환한다', () => {
    expect(resolveWeekRoute(undefined, 'monday')).toEqual({ kind: 'invalid' });
    expect(resolveWeekRoute('not-a-date', 'sunday')).toEqual({ kind: 'invalid' });
    expect(resolveWeekRoute('2026-02-30', 'monday')).toEqual({ kind: 'invalid' });
  });

  it('설정이 바뀐 뒤 옛 주 시작일 주소는 해당 날짜가 속한 주 시작일로 리다이렉트한다', () => {
    // 2026-12-21(월) 주에서 일요일 시작으로 바꾼 뒤 뒤로가기
    expect(resolveWeekRoute('2026-12-21', 'sunday')).toEqual({ kind: 'redirect', target: '2026-12-20' });
    // 2026-12-27(일) 주에서 월요일 시작으로 바꾼 뒤 뒤로가기
    expect(resolveWeekRoute('2026-12-27', 'monday')).toEqual({ kind: 'redirect', target: '2026-12-21' });
  });

  it('설정에 맞는 주 시작일 주소는 ok를 반환한다', () => {
    expect(resolveWeekRoute('2026-12-21', 'monday')).toEqual({ kind: 'ok', start: '2026-12-21' });
    expect(resolveWeekRoute('2026-12-27', 'sunday')).toEqual({ kind: 'ok', start: '2026-12-27' });
  });
});
