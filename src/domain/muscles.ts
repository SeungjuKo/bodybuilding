export interface MuscleGroup {
  code: string;
  label: string;
}

/** 통계 집계 순서 */
export const STAT_GROUPS: MuscleGroup[] = [
  { code: 'chest', label: '가슴' },
  { code: 'back', label: '등' },
  { code: 'legs', label: '하체' },
  { code: 'shoulders', label: '어깨' },
  { code: 'biceps', label: '이두' },
  { code: 'triceps', label: '삼두' },
  { code: 'abs', label: '복부' },
];

/** 탑세트 탐색 순서 */
export const TOPSET_GROUPS: MuscleGroup[] = ['legs', 'chest', 'back', 'shoulders', 'biceps', 'triceps', 'abs'].map(
  (c) => STAT_GROUPS.find((g) => g.code === c)!,
);

export interface Muscle {
  code: string;
  label: string;
  group: string;
}

/** 운동 부위 선택지. 세부 부위는 집계 그룹으로 묶인다. */
export const MUSCLES: Muscle[] = [
  { code: 'chest', label: '가슴', group: 'chest' },
  { code: 'back', label: '등', group: 'back' },
  { code: 'lats', label: '광배', group: 'back' },
  { code: 'upper_back', label: '등상부', group: 'back' },
  { code: 'legs', label: '하체', group: 'legs' },
  { code: 'shoulders', label: '어깨', group: 'shoulders' },
  { code: 'front_delt', label: '전면삼각근', group: 'shoulders' },
  { code: 'side_delt', label: '측면삼각근', group: 'shoulders' },
  { code: 'rear_delt', label: '후면삼각근', group: 'shoulders' },
  { code: 'biceps', label: '이두', group: 'biceps' },
  { code: 'triceps', label: '삼두', group: 'triceps' },
  { code: 'abs', label: '복부', group: 'abs' },
  { code: 'abs_core', label: '복근', group: 'abs' },
];

export const muscleByCode = (code: string) => MUSCLES.find((m) => m.code === code);
export const groupOf = (code: string) => muscleByCode(code)?.group ?? code;
export const groupLabel = (group: string) => STAT_GROUPS.find((g) => g.code === group)?.label ?? group;

/** 집계 그룹별 고정 색 (막대·패드 공용). onColor는 그 색 위 글자색 */
export const GROUP_COLOR: Record<string, { color: string; onColor: string }> = {
  chest: { color: '#D9A21B', onColor: '#1C1B19' },
  back: { color: '#2B8A5E', onColor: '#FFFFFF' },
  legs: { color: '#C8402F', onColor: '#FFFFFF' },
  shoulders: { color: '#3563C9', onColor: '#FFFFFF' },
  biceps: { color: '#7E52C2', onColor: '#FFFFFF' },
  triceps: { color: '#B04A82', onColor: '#FFFFFF' },
  abs: { color: '#77736B', onColor: '#FFFFFF' },
};
export const groupColor = (group: string) => GROUP_COLOR[group] ?? GROUP_COLOR.abs;
