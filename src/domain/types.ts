export type LoadBasis = 'total' | 'per_side';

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
  title: string;
  weekId: string;
  goalId: string | null;
  targetTenths: number;
  measuredKg: number | null;
  cardioKcal: number;
  legacyKcal: number | null;
  legacyProteinG: number | null;
  version: number;
}

export interface Food {
  id: string;
  dailyId: string;
  name: string;
  kcal: number;
  proteinG: number;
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

export interface Snapshot {
  goals: Goal[];
  weeks: Week[];
  dailies: DailyLog[];
  foods: Food[];
  dailyMuscles: DailyMuscle[];
  exercises: Exercise[];
  topSets: TopSet[];
}

export const emptySnapshot = (): Snapshot => ({
  goals: [],
  weeks: [],
  dailies: [],
  foods: [],
  dailyMuscles: [],
  exercises: [],
  topSets: [],
});
