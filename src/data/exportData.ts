import { dailyTargetTenths, dailyTitle, dayTotals, indexFoods, musclesByDaily } from '../domain/calc';
import { muscleByCode } from '../domain/muscles';
import type { Snapshot } from '../domain/types';

const stamp = () => new Date().toISOString().slice(0, 10);

export function download(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 전체 기록 JSON (로컬 모드 가져오기와 같은 형식) */
export function exportJson(snap: Snapshot) {
  const { comments: _c, ...data } = snap;
  download(`bodybuilding-backup-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
}

const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');

/** 엑셀에서 바로 열 수 있는 CSV (한글 깨짐 방지 BOM 포함) */
export function exportCsv(snap: Snapshot, kind: 'daily' | 'foods' | 'topsets') {
  const foodsBy = indexFoods(snap.foods);
  const dailies = [...snap.dailies].sort((a, b) => (a.localDate < b.localDate ? -1 : 1));
  if (kind === 'daily') {
    const mus = musclesByDaily(snap);
    const satisfaction = new Map((snap.dailySatisfaction ?? []).map((row) => [row.localDate, row.value]));
    const rows: unknown[][] = [['날짜', '제목', '목표 체중(kg)', '실측 체중(kg)', '총칼로리(kcal)', '총단백질(g)', '유산소(kcal)', '운동 부위', '컨디션(1~5)', '수면(시간)', '허리(cm)', '가슴(cm)', '팔(cm)', '허벅지(cm)', '메모', '오늘의 만족도(0~100)']];
    for (const d of dailies) {
      const t = dayTotals(d, foodsBy.get(d.id));
      const target = dailyTargetTenths(snap.goals, d);
      rows.push([
        d.localDate, dailyTitle(snap.goals, d), target == null ? '' : (target / 10).toFixed(1), d.measuredKg ?? '',
        t.kcal ?? '', t.protein ?? '', d.cardioKcal || '',
        (mus.get(d.id) ?? []).map((c) => muscleByCode(c)?.label ?? c).join(' '),
        d.condition ?? '', d.sleepH ?? '', d.waistCm ?? '', d.chestCm ?? '', d.armCm ?? '', d.thighCm ?? '', d.memo ?? '',
        satisfaction.get(d.localDate) ?? '',
      ]);
    }
    download(`bodybuilding-daily-${stamp()}.csv`, csv(rows), 'text/csv;charset=utf-8');
  } else if (kind === 'foods') {
    const dateOf = new Map(snap.dailies.map((d) => [d.id, d.localDate]));
    const rows: unknown[][] = [['날짜', '음식', '칼로리(kcal)', '단백질(g)']];
    for (const f of [...snap.foods].sort((a, b) => ((dateOf.get(a.dailyId) ?? '') + a.createdAt < (dateOf.get(b.dailyId) ?? '') + b.createdAt ? -1 : 1)))
      rows.push([dateOf.get(f.dailyId) ?? '', f.name, f.kcal, f.proteinG]);
    download(`bodybuilding-foods-${stamp()}.csv`, csv(rows), 'text/csv;charset=utf-8');
  } else {
    const exById = new Map(snap.exercises.map((e) => [e.id, e]));
    const rows: unknown[][] = [['날짜', '부위', '종목', '기구·변형', '중량 기준', '중량(kg)', '횟수', '중량 표기', '메모']];
    for (const s of [...snap.topSets].sort((a, b) => (a.localDate < b.localDate ? -1 : 1))) {
      const e = exById.get(s.exerciseId);
      rows.push([s.localDate, e?.muscleGroup ?? '', e?.name ?? '', e?.equipmentVariant ?? '', e?.loadBasis === 'per_side' ? '한쪽당' : '총중량', s.loadKg, s.reps, s.loadNote ?? '', s.memo ?? '']);
    }
    download(`bodybuilding-topsets-${stamp()}.csv`, csv(rows), 'text/csv;charset=utf-8');
  }
}
