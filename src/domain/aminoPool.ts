export const AMINO_MAX = 100;
export const AMINO_DECAY_MIN_PER_G = 6;
export const AMINO_ALERT_G = 5;

export interface AminoIntake {
  at: string;
  proteinG: number;
}

export interface AminoState {
  poolG: number;
  lastIntakeAt: string | null;
  alertAt: string | null;
  emptyAt: string | null;
}

const MS_PER_G = AMINO_DECAY_MIN_PER_G * 60_000;
const MS_PER_DAY = 86_400_000;

/** 작성 시각의 로컬 달력에서 이틀 이상 지난 날짜에 소급한 기록은 제외한다. */
export function intakeTime(createdAt: string, dailyDate: string): string | null {
  const created = new Date(createdAt);
  // 로컬 연·월·일만 비교하므로 일광절약시간제의 영향을 받지 않는다.
  const localDay = Date.UTC(created.getFullYear(), created.getMonth(), created.getDate());
  const recordedDay = Date.parse(dailyDate + 'T00:00:00Z');
  return localDay - recordedDay < 2 * MS_PER_DAY ? createdAt : null;
}

export function foodIntakeAt(eatenAt: string | null | undefined, createdAt: string, dailyDate: string): string | null {
  return eatenAt || intakeTime(createdAt, dailyDate);
}

function sortedIntakes(intakes: AminoIntake[], startMs: number, endMs: number) {
  return intakes
    .map(({ at, proteinG }) => ({ at, time: Date.parse(at), proteinG }))
    .filter(({ time, proteinG }) => time >= startMs && time <= endMs && Number.isFinite(proteinG) && proteinG > 0)
    .sort((a, b) => a.time - b.time);
}

function poolAfterIntake(pool: number, elapsedMs: number, proteinG: number) {
  return Math.min(AMINO_MAX, Math.max(0, pool - elapsedMs / MS_PER_G) + proteinG);
}

/** 주어진 시각까지의 섭취로 남은 양과 마지막 섭취에 따른 알림·소진 시각을 구한다. */
export function aminoPoolAt(intakes: AminoIntake[], now: Date): AminoState {
  const nowMs = now.getTime();
  const events = sortedIntakes(intakes, -Infinity, nowMs);

  const last = events.at(-1);
  if (!last) return { poolG: 0, lastIntakeAt: null, alertAt: null, emptyAt: null };

  let pool = 0;
  let previousTime = events[0].time;
  for (const event of events) {
    pool = poolAfterIntake(pool, event.time - previousTime, event.proteinG);
    previousTime = event.time;
  }
  return {
    poolG: Math.max(0, pool - (nowMs - last.time) / MS_PER_G),
    lastIntakeAt: last.at,
    alertAt: pool > AMINO_ALERT_G
      ? new Date(last.time + (pool - AMINO_ALERT_G) * MS_PER_G).toISOString()
      : null,
    emptyAt: new Date(last.time + pool * MS_PER_G).toISOString(),
  };
}

interface AminoSegment {
  state: 'mtor' | 'ampk';
  startMs: number;
  endMs: number;
}

export function aminoDayTimeline(intakes: AminoIntake[], dayStartMs: number, dayEndMs: number, nowMs: number) {
  const endMs = Math.min(dayEndMs, nowMs);
  const segments: AminoSegment[] = [];
  let cursor = dayStartMs;
  let mtorMs = 0;

  function append(state: AminoSegment['state'], untilMs: number) {
    if (untilMs <= cursor) return;
    const previous = segments.at(-1);
    if (previous?.state === state) previous.endMs = untilMs;
    else segments.push({ state, startMs: cursor, endMs: untilMs });
    if (state === 'mtor') mtorMs += untilMs - cursor;
    cursor = untilMs;
  }

  const events = sortedIntakes(intakes, dayStartMs - MS_PER_DAY, endMs);
  let pool = 0;
  let lastMs = dayStartMs - MS_PER_DAY;
  for (const event of events) {
    append('mtor', Math.min(lastMs + pool * MS_PER_G, event.time));
    append('ampk', event.time);
    pool = poolAfterIntake(pool, event.time - lastMs, event.proteinG);
    lastMs = event.time;
  }
  append('mtor', Math.min(lastMs + pool * MS_PER_G, endMs));
  append('ampk', endMs);
  return { mtorMin: mtorMs / 60_000, ampkMin: (cursor - dayStartMs - mtorMs) / 60_000, segments };
}
