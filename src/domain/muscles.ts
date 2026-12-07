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

/** 운동 부위 코드. 세부 부위는 집계 그룹으로 묶인다. (DB muscles 표와 같음) */
export const MUSCLES: Muscle[] = [
  { code: 'chest', label: '가슴', group: 'chest' },
  { code: 'upper_chest', label: '윗가슴', group: 'chest' },
  { code: 'mid_chest', label: '중간가슴', group: 'chest' },
  { code: 'lower_chest', label: '아랫가슴', group: 'chest' },
  { code: 'back', label: '등', group: 'back' },
  { code: 'lats', label: '광배', group: 'back' },
  { code: 'upper_back', label: '등 상부', group: 'back' },
  { code: 'legs', label: '하체', group: 'legs' },
  { code: 'quads', label: '대퇴사두', group: 'legs' },
  { code: 'hamstrings', label: '대퇴이두', group: 'legs' },
  { code: 'adductors', label: '내전근', group: 'legs' },
  { code: 'glutes', label: '대둔근', group: 'legs' },
  { code: 'abductors', label: '외전근', group: 'legs' },
  { code: 'shoulders', label: '어깨', group: 'shoulders' },
  { code: 'front_delt', label: '전면어깨', group: 'shoulders' },
  { code: 'side_delt', label: '측면어깨', group: 'shoulders' },
  { code: 'rear_delt', label: '후면어깨', group: 'shoulders' },
  { code: 'biceps', label: '이두', group: 'biceps' },
  { code: 'triceps', label: '삼두', group: 'triceps' },
  { code: 'abs', label: '복부', group: 'abs' },
  { code: 'abs_core', label: '복부', group: 'abs' }, // 예전 '복근' 기록 (복부와 같은 항목)
  { code: 'rest', label: '완전휴식', group: 'rest' },
];

export const REST = 'rest';

/** 선택 화면의 버튼. 그냥 누르면 whole 전체, 길게 누르면 subs 중에서 고른다 */
export interface PadGroup {
  key: string;
  label: string;
  color: string; // GROUP_COLOR 키
  whole: string[];
  subs: string[];
  /** 켜짐 판정에만 쓰는 예전 코드 */
  legacy?: string[];
}
export const PAD_GROUPS: PadGroup[] = [
  { key: 'chest', label: '가슴', color: 'chest', whole: ['chest'], subs: ['upper_chest', 'mid_chest', 'lower_chest'] },
  { key: 'back', label: '등', color: 'back', whole: ['back'], subs: ['lats', 'upper_back'] },
  { key: 'legs', label: '하체', color: 'legs', whole: ['legs'], subs: ['quads', 'hamstrings', 'adductors', 'glutes', 'abductors'] },
  { key: 'shoulders', label: '어깨', color: 'shoulders', whole: ['shoulders'], subs: ['front_delt', 'side_delt', 'rear_delt'] },
  { key: 'arms', label: '팔', color: 'biceps', whole: ['biceps', 'triceps'], subs: ['biceps', 'triceps'] },
  { key: 'abs', label: '복부', color: 'abs', whole: ['abs'], subs: [], legacy: ['abs_core'] },
  { key: 'rest', label: '완전휴식', color: 'rest', whole: [REST], subs: [] },
];
export const padCodes = (g: PadGroup) => [...new Set([...g.whole, ...g.subs, ...(g.legacy ?? [])])];

export const muscleByCode = (code: string) => MUSCLES.find((m) => m.code === code);
export const groupOf = (code: string) => muscleByCode(code)?.group ?? code;
export const groupLabel = (group: string) => (group === REST ? '휴식' : STAT_GROUPS.find((g) => g.code === group)?.label ?? group);

/** 집계 그룹별 고정 색 (막대·패드 공용). onColor는 그 색 위 글자색 */
export const GROUP_COLOR: Record<string, { color: string; onColor: string }> = {
  chest: { color: '#D9A21B', onColor: '#1C1B19' },
  back: { color: '#2B8A5E', onColor: '#FFFFFF' },
  legs: { color: '#C8402F', onColor: '#FFFFFF' },
  shoulders: { color: '#3563C9', onColor: '#FFFFFF' },
  biceps: { color: '#7E52C2', onColor: '#FFFFFF' },
  triceps: { color: '#B04A82', onColor: '#FFFFFF' },
  abs: { color: '#77736B', onColor: '#FFFFFF' },
  rest: { color: '#9C968A', onColor: '#FFFFFF' },
};
export const groupColor = (group: string) => GROUP_COLOR[group] ?? GROUP_COLOR.abs;
