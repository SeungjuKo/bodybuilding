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

/** 주어진 시각까지의 섭취로 남은 양과 마지막 섭취에 따른 알림·소진 시각을 구한다. */
export function aminoPoolAt(intakes: AminoIntake[], now: Date): AminoState {
  const nowMs = now.getTime();
  const events = intakes
    .map(({ at, proteinG }) => ({ at, time: Date.parse(at), proteinG }))
    .filter(({ time, proteinG }) => time <= nowMs && Number.isFinite(proteinG) && proteinG > 0)
    .sort((a, b) => a.time - b.time);

  const last = events.at(-1);
  if (!last) return { poolG: 0, lastIntakeAt: null, alertAt: null, emptyAt: null };

  let pool = 0;
  let previousTime = events[0].time;
  for (const event of events) {
    const remaining = Math.max(0, pool - (event.time - previousTime) / MS_PER_G);
    pool = Math.min(AMINO_MAX, remaining + event.proteinG);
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
