import type { LoadBasis } from '../types';

/** 머신 작동 방식: 핀 · 원판 · 스미스 · 케이블 · 체중 보조 */
export type MachineMode = 'pin' | 'plate' | 'smith' | 'cable' | 'bodyweight';

/** 공식 카탈로그에서 검증된 머신 하나 (불변 고유 id 포함) */
export interface MachineCatalogEntry {
  id: string;
  name: string;
  en: string;
  series: string;
  model?: string;
  mode: MachineMode;
  groups: string[]; // TOPSET_GROUPS 코드 (여러 부위 머신은 모두 포함)
  loadBasis: LoadBasis;
  discontinued?: boolean;
  aliases?: string[]; // 기존 저장 이름·다른 시리즈와의 호환용 별칭
}
