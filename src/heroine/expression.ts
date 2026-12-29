// 표정을 정하는 규칙. 꾸준할수록 밝게 웃고, 오래 쉬면 졸려 보일 뿐이다.
export const EXPR_KEYS = ['smile', 'bright', 'laugh', 'blink', 'sleepy', 'yawn'] as const;
export type ExprKey = (typeof EXPR_KEYS)[number];
export type ExprWeights = Record<ExprKey, number>;

export interface Mood {
  /** 일곱 부위 평균 0~100 */
  average: number;
  /** 쉬는 정도 0~1 */
  rest: number;
  waving: boolean;
  /** 움직이는 중이면 흐른 시간(초), 멈춘 그림이면 null */
  time: number | null;
}

const pulse = (time: number, period: number, from: number, length: number) => {
  const at = time % period - from;
  return at > 0 && at < length ? Math.sin(at / length * Math.PI) : 0;
};

export function expressionFor({ average, rest, waving, time }: Mood): ExprWeights {
  const out: ExprWeights = { smile: 0, bright: 0, laugh: 0, blink: 0, sleepy: 0, yawn: 0 };
  if (time !== null) out.blink = pulse(time, 4.4, 4.18, 0.22);
  if (rest > 0.15) {
    out.sleepy = Math.min(1, (rest - 0.15) / 0.55);
    if (time !== null) out.yawn = pulse(time, 7.5, 5.4, 1.6) * out.sleepy;
    out.blink *= 1 - out.yawn * 0.7;
  } else if (waving) {
    out.laugh = 0.85;
  } else if (average < 40) {
    out.smile = 1;
  } else if (average < 72) {
    out.bright = (average - 40) / 32;
    out.smile = 1 - out.bright;
  } else {
    out.laugh = Math.min(1, (average - 72) / 20);
    out.bright = 1 - out.laugh;
  }
  return out;
}
