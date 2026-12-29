export type LoadBasis = 'total' | 'per_side';
export type GoalType = 'cut' | 'maintain' | 'bulk';
/** daily_delta: 기준일부터 하루 변화량 고정 · reach_target: 마감일에 목표 체중 도달 */
export type PathMode = 'daily_delta' | 'reach_target';

export interface Goal {
  id: string;
  name: string;
  linkStart: string; // 연결 기간 시작 (YYYY-MM-DD)
  statsStart: string; // 집계 기간 시작
  endDate: string; // 마감일 (양끝 포함)
  targetKg: number;
  kcalBudget: number;
  weightBaseDate: string;
  baseWeightTenths: number;
  dailyDeltaTenths: number;
  goalType: GoalType;
  pathMode: PathMode;
  memo: string;
  version: number;
}

export interface Week {
  id: string;
  monday: string;
}

export interface DailyLog {
  id: string;
  localDate: string;
  weekId: string;
  /** 직접 지정한 제목 (null이면 목표 기준 자동 제목) */
  titleOverride: string | null;
  /** 이관된 날짜별 목표 체중 예외값 (null이면 목표 경로) */
  targetOverrideTenths: number | null;
  measuredKg: number | null;
  cardioKcal: number;
  legacyKcal: number | null;
  legacyProteinG: number | null;
  /** 하루 메모 · 컨디션(1~5) · 수면(시간) — 0003 이후 */
  memo?: string | null;
  condition?: number | null;
  sleepH?: number | null;
  /** 신체 치수 (cm) */
  waistCm?: number | null;
  chestCm?: number | null;
  armCm?: number | null;
  thighCm?: number | null;
  version: number;
}

export interface Food {
  id: string;
  dailyId: string;
  name: string;
  kcal: number;
  proteinG: number;
  /** 먹은 시각(ISO). 없으면 createdAt을 먹은 시각으로 본다 */
  eatenAt?: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface DailyMuscle {
  id: string;
  dailyId: string;
  muscleCode: string;
}

export interface Exercise {
  id: string;
  name: string;
  muscleGroup: string;
  subpart: string | null;
  equipmentVariant: string | null;
  loadBasis: LoadBasis;
  archived: boolean;
}

export interface TopSet {
  id: string;
  exerciseId: string;
  localDate: string;
  loadKg: number;
  reps: number;
  loadNote: string | null;
  memo: string | null;
  version: number;
}

export interface FavoriteFood {
  id: string;
  name: string;
  kcal: number;
  proteinG: number;
  createdAt: string;
}

export interface Profile {
  userId: string;
  displayName: string;
  timeZone: string;
  privacyAcceptedAt: string | null;
  reminderWeightHour: number | null;
  reminderFoodHour: number | null;
}

export interface Comment {
  id: string;
  ownerId: string;
  authorId: string;
  authorName: string;
  localDate: string;
  body: string;
  createdAt: string;
}

export interface DailySatisfaction {
  id: string;
  localDate: string;
  value: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface StatueStart {
  userId?: string;
  startDate: string;
  chest: number;
  back: number;
  legs: number;
  shoulders: number;
  biceps: number;
  triceps: number;
  abs: number;
  createdAt?: string;
}

export interface Snapshot {
  goals: Goal[];
  weeks: Week[];
  dailies: DailyLog[];
  dailySatisfaction: DailySatisfaction[];
  statueStarts: StatueStart[];
  foods: Food[];
  dailyMuscles: DailyMuscle[];
  exercises: Exercise[];
  topSets: TopSet[];
  favorites: FavoriteFood[];
  profiles: Profile[];
  comments: Comment[];
}

export const emptySnapshot = (): Snapshot => ({
  goals: [],
  weeks: [],
  dailies: [],
  dailySatisfaction: [],
  statueStarts: [],
  foods: [],
  dailyMuscles: [],
  exercises: [],
  topSets: [],
  favorites: [],
  profiles: [],
  comments: [],
});

export const DEFAULT_TIME_ZONE = 'Asia/Seoul';
