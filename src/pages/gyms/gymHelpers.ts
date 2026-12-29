import type { GymMachine } from '../../data/cloud';
import {
  brandByLabel,
  loadBrandCatalog,
  MACHINE_BRANDS,
  resolveCatalogEntry,
  type MachineCatalogEntry,
} from '../../domain/machines';
import { TOPSET_GROUPS } from '../../domain/muscles';
import type { Exercise, LoadBasis } from '../../domain/types';

export interface TopSetExercisePrefill {
  name: string;
  muscleGroup: string;
  equipmentVariant: string;
  loadBasis: LoadBasis;
}

const GROUP_LABEL_MAP = new Map(TOPSET_GROUPS.map((g) => [g.code, g.label]));
const BRAND_MAP = new Map(MACHINE_BRANDS.map((b) => [b.id, b]));

export const gymUrl = (code: string) => `${window.location.origin}/gym/${code}`;

export const gymGroupLabel = (code: string | null): string =>
  (code ? GROUP_LABEL_MAP.get(code) ?? '' : '');

export const brandById = (id: string | null) =>
  (id ? BRAND_MAP.get(id) ?? null : null);

/** 초대 링크 또는 12자리 코드에서 코드만 꺼낸다 */
export function extractGymCode(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/\/gym\/([0-9a-zA-Z_-]+)/);
  if (match) return match[1];
  return trimmed;
}

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

export function matchesGymMachine(m: GymMachine, query: string, group: string): boolean {
  if (group !== 'all' && m.muscleGroup !== group) return false;
  const q = norm(query);
  if (!q) return true;
  if (norm(m.name).includes(q)) return true;
  if (m.label && norm(m.label).includes(q)) return true;
  const brand = brandById(m.brandId);
  if (brand && (norm(brand.label).includes(q) || norm(brand.en).includes(q))) return true;
  const groupText = gymGroupLabel(m.muscleGroup);
  if (groupText && norm(groupText).includes(q)) return true;
  return false;
}

export function findMatchingExercise(
  machine: GymMachine,
  exercises: Exercise[],
  catalog: MachineCatalogEntry[] | null,
): Exercise | null {
  const active = exercises.filter((e) => !e.archived);
  const brand = brandById(machine.brandId);
  if (brand) {
    const byBrand = active.filter((e) => e.equipmentVariant === brand.label);
    const exact = byBrand.find((e) => e.name === machine.name);
    if (exact) return exact;
    if (catalog && machine.machineId) {
      const byCatalog = byBrand.find(
        (e) => resolveCatalogEntry(brand.id, e.name, catalog)?.id === machine.machineId,
      );
      if (byCatalog) return byCatalog;
    }
    return null;
  }

  const targetName = machine.name.trim();
  const byName = active.filter((e) => e.name.trim() === targetName);
  if (machine.muscleGroup) {
    const exactGroup = byName.find((e) => e.muscleGroup === machine.muscleGroup && !e.equipmentVariant);
    if (exactGroup) return exactGroup;
    const anyEquipSameGroup = byName.find((e) => e.muscleGroup === machine.muscleGroup);
    if (anyEquipSameGroup) return anyEquipSameGroup;
  }
  return byName.find((e) => !e.equipmentVariant) ?? byName[0] ?? null;
}

export async function resolveGymMachineNavigation(
  machine: GymMachine,
  exercises: Exercise[],
): Promise<{ kind: 'existing'; exercise: Exercise } | { kind: 'prefill'; prefill: TopSetExercisePrefill }> {
  const brand = brandById(machine.brandId);
  let catalog: MachineCatalogEntry[] | null = null;
  let entry: MachineCatalogEntry | null = null;

  if (brand) {
    try {
      catalog = await loadBrandCatalog(brand.id);
      if (machine.machineId) {
        entry = catalog.find((c) => c.id === machine.machineId) ?? null;
      }
      if (!entry) {
        entry = resolveCatalogEntry(brand.id, machine.name, catalog);
      }
    } catch {
      catalog = null;
    }
  }

  const matched = findMatchingExercise(machine, exercises, catalog);
  if (matched) return { kind: 'existing', exercise: matched };

  const fallbackBrand = brand ?? brandByLabel(null);
  return {
    kind: 'prefill',
    prefill: {
      name: machine.name,
      muscleGroup: machine.muscleGroup || entry?.groups[0] || TOPSET_GROUPS[0].code,
      equipmentVariant: fallbackBrand?.label ?? '',
      loadBasis: entry?.loadBasis ?? 'total',
    },
  };
}

export async function copyTextResult(text: string, doneMessage: string): Promise<{ ok: boolean; message: string }> {
  try {
    await navigator.clipboard.writeText(text);
    return { ok: true, message: doneMessage };
  } catch {
    return { ok: false, message: '복사하지 못했습니다. 직접 선택해 복사해 주세요.' };
  }
}

export async function copyTextSafe(text: string, doneMessage: string): Promise<string> {
  return (await copyTextResult(text, doneMessage)).message;
}

export async function shareGymLinkResult(url: string, title: string): Promise<{ ok: boolean; message: string }> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return { ok: true, message: '공유 창을 열었습니다.' };
    } catch {
      /* 취소하면 복사로 */
    }
  }
  return copyTextResult(url, '링크를 복사했습니다.');
}

export async function shareGymLink(url: string, title: string): Promise<string> {
  return (await shareGymLinkResult(url, title)).message;
}

/** 빠르게 페이지를 옮기거나 언마운트될 때 늦게 도착한 이전 비동기 응답을 걸러낸다 */
export function createLatestRequestGuard() {
  let seq = 0;
  return {
    next() {
      return ++seq;
    },
    isCurrent(ticket: number) {
      return ticket === seq;
    },
    invalidate() {
      seq++;
    },
  };
}
