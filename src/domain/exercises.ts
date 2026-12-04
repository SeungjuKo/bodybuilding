import type { LoadBasis } from './types';

export interface ExercisePreset {
  name: string;
  loadBasis: LoadBasis;
  equipment?: string;
}

/** 종목 추가 시 고를 수 있는 기본 목록 (사용자 기록은 넣지 않는다) */
export const EXERCISE_PRESETS: Record<string, ExercisePreset[]> = {
  legs: [
    { name: '바벨 스쿼트', loadBasis: 'total' },
    { name: '레그 프레스', loadBasis: 'total', equipment: '머신' },
    { name: '루마니안 데드리프트', loadBasis: 'total' },
    { name: '레그 익스텐션', loadBasis: 'total', equipment: '머신' },
    { name: '라잉 레그 컬', loadBasis: 'total', equipment: '머신' },
    { name: '핵 스쿼트', loadBasis: 'total', equipment: '머신' },
    { name: '불가리안 스플릿 스쿼트', loadBasis: 'per_side', equipment: '덤벨' },
    { name: '힙 쓰러스트', loadBasis: 'total' },
  ],
  chest: [
    { name: '벤치 프레스', loadBasis: 'total' },
    { name: '인클라인 벤치 프레스', loadBasis: 'total' },
    { name: '덤벨 프레스', loadBasis: 'per_side', equipment: '덤벨' },
    { name: '인클라인 덤벨 프레스', loadBasis: 'per_side', equipment: '덤벨' },
    { name: '체스트 프레스', loadBasis: 'total', equipment: '머신' },
    { name: '펙덱 플라이', loadBasis: 'total', equipment: '머신' },
    { name: '딥스', loadBasis: 'total' },
  ],
  back: [
    { name: '데드리프트', loadBasis: 'total' },
    { name: '랫풀다운', loadBasis: 'total', equipment: '머신' },
    { name: '바벨 로우', loadBasis: 'total' },
    { name: '시티드 케이블 로우', loadBasis: 'total', equipment: '케이블' },
    { name: '원암 덤벨 로우', loadBasis: 'per_side', equipment: '덤벨' },
    { name: '풀업', loadBasis: 'total' },
  ],
  shoulders: [
    { name: '오버헤드 프레스', loadBasis: 'total' },
    { name: '덤벨 숄더 프레스', loadBasis: 'per_side', equipment: '덤벨' },
    { name: '사이드 레터럴 레이즈', loadBasis: 'per_side', equipment: '덤벨' },
    { name: '리어 델트 플라이', loadBasis: 'total', equipment: '머신' },
    { name: '페이스 풀', loadBasis: 'total', equipment: '케이블' },
  ],
  biceps: [
    { name: '바벨 컬', loadBasis: 'total' },
    { name: '덤벨 컬', loadBasis: 'per_side', equipment: '덤벨' },
    { name: '해머 컬', loadBasis: 'per_side', equipment: '덤벨' },
    { name: '프리처 컬', loadBasis: 'total', equipment: '머신' },
    { name: '케이블 컬', loadBasis: 'total', equipment: '케이블' },
  ],
  triceps: [
    { name: '케이블 푸시다운', loadBasis: 'total', equipment: '케이블' },
    { name: '라잉 트라이셉스 익스텐션', loadBasis: 'total' },
    { name: '오버헤드 트라이셉스 익스텐션', loadBasis: 'total', equipment: '케이블' },
    { name: '클로즈그립 벤치 프레스', loadBasis: 'total' },
  ],
  abs: [
    { name: '케이블 크런치', loadBasis: 'total', equipment: '케이블' },
    { name: '행잉 레그 레이즈', loadBasis: 'total' },
    { name: '앱 롤아웃', loadBasis: 'total' },
    { name: '크런치 머신', loadBasis: 'total', equipment: '머신' },
  ],
};
