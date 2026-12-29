import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildLedger, type LedgerEntry } from '../domain/calc';
import { normalizeWeekStart, todayIn, type WeekStart } from '../domain/dates';
import type { StatueStartValues } from '../domain/muscleGrowth';
import { groupOf, REST } from '../domain/muscles';
import {
  DEFAULT_TIME_ZONE, emptySnapshot,
  type Comment, type DailyLog, type Exercise, type FavoriteFood, type Food, type Goal, type Profile, type Snapshot, type StatueStart, type TopSet,
} from '../domain/types';
import { logError } from './errorLog';
import { localRepo, LOCAL_STORAGE_KEY } from './localRepo';
import { applyChanges, ConflictError, rowKey, TABLE_KEY, type Cursors, type Repo, type Row, type Table } from './repo';
import { makeSupabaseRepo, supabase } from './supabaseRepo';
import { persistWeekStart, resolveWeekStart, tryWriteWeekStartCache, weekStartFromMetadata } from './weekStart';

export const MODE: 'local' | 'supabase' = supabase ? 'supabase' : 'local';

type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string; retry?: () => void }
  | { kind: 'conflict'; message: string; reapply: () => void }
  | { kind: 'undo'; message: string; undo: () => void };

export interface Store {
  snap: Snapshot;
  today: string;
  timeZone: string;
  weekStart: WeekStart;
  profile: Profile | null;
  ledger: Map<string, LedgerEntry[]>;
  ready: boolean;
  loadError: string | null;
  status: SaveStatus;
  mode: 'local' | 'supabase';
  /** 공유받은 기록 보기: 수정 불가 */
  readOnly: boolean;
  /** 화면 내 링크의 앞부분 ('' 또는 /shared/:ownerId) */
  base: string;
  /** 기록 주인 / 나 */
  ownerId: string | null;
  userId: string | null;
  ownerName: string;
  canComment: boolean;
  needsOnboarding: boolean;
  satisfactionAvailable: boolean;
  saveSatisfaction(date: string, value: number | null): Promise<void>;
  statueStartAvailable: boolean;
  saveStatueStart(values: StatueStartValues, startDate?: string): Promise<{ conflict: boolean }>;
  /** 서버에 연결하지 못해 이 기기에 남아 있던 마지막 기록을 보여 주는 중 */
  offline: boolean;
  dismissStatus(): void;
  reload(): Promise<void>;
  refresh(): Promise<void>;
  syncNow(): Promise<void>;
  ensureDay(date: string): Promise<void>;
  patch<T extends { id: string; version?: number }>(table: Table, row: T, changes: Partial<T>): Promise<void>;
  addMuscle(daily: DailyLog, code: string): Promise<void>;
  removeMuscle(daily: DailyLog, code: string): Promise<void>;
  saveFood(food: Food, isNew: boolean): Promise<void>;
  deleteFood(food: Food): Promise<void>;
  copyFoods(daily: DailyLog, foods: Pick<Food, 'name' | 'kcal' | 'proteinG'>[]): Promise<void>;
  addFavorite(f: Pick<FavoriteFood, 'name' | 'kcal' | 'proteinG'>): Promise<void>;
  removeFavorite(id: string): Promise<void>;
  saveExercise(ex: Exercise): Promise<void>;
  /** 방금 만든 종목이면 ex를 함께 넘긴다 (스냅샷에 아직 없을 수 있다) */
  saveTopSet(set: TopSet, isNew: boolean, ex?: Exercise): Promise<void>;
  deleteTopSet(set: TopSet): Promise<void>;
  saveGoal(goal: Goal, isNew: boolean): Promise<void>;
  deleteGoal(goal: Goal): Promise<void>;
  saveProfile(changes: Partial<Profile>): Promise<void>;
  setWeekStart(next: WeekStart): Promise<void>;
  addComment(localDate: string, body: string): Promise<void>;
  deleteComment(c: Comment): Promise<void>;
  removeCommentsByAuthor(authorId: string): void;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;

export const errMsg = (e: unknown) => {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return String(e);
};

export function shouldRefreshLocalOnStorageKey(key: string | null): boolean {
  return key === null || key === LOCAL_STORAGE_KEY;
}
const asRow = <T,>(x: T) => x as unknown as Row;
const REFRESH_THROTTLE_MS = 15_000;

interface ProviderProps {
  children: ReactNode;
  repo: Repo;
  userId?: string | null;
  ownerId?: string | null;
  userMetadata?: Record<string, unknown> | null;
  weekStartOverride?: WeekStart;
  supabaseClient?: SupabaseClient | null;
  readOnly?: boolean;
  base?: string;
  canComment?: boolean;
  ownerName?: string;
}

export function StoreProvider({
  children, repo, userId = null, ownerId = userId, userMetadata = null, weekStartOverride, supabaseClient = supabase,
  readOnly = false, base = '', canComment = false, ownerName = '',
}: ProviderProps) {
  const [snap, setSnap] = useState<Snapshot>(emptySnapshot);
  const profile = (ownerId ? snap.profiles.find((p) => p.userId === ownerId) : snap.profiles[0]) ?? null;
  const timeZone = profile?.timeZone ?? DEFAULT_TIME_ZONE;
  const [today, setToday] = useState(() => todayIn(DEFAULT_TIME_ZONE));
  const [weekStart, setWeekStartState] = useState<WeekStart>(() => weekStartOverride ?? resolveWeekStart(userId, userMetadata));
  const committedWeekStartRef = useRef<WeekStart>(weekStart);
  const metaRef = useRef<Record<string, unknown>>(userMetadata ?? {});
  const weekStartSeq = useRef(0);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' });
  const savedTimer = useRef<number | undefined>(undefined);
  const cursors = useRef<Cursors>({});
  const inflight = useRef<Promise<void> | null>(null);
  const refreshing = useRef<Promise<void> | null>(null);
  const lastRefresh = useRef(0);
  // 저장 중에 받은 서버 값으로 방금 입력한 값을 덮어쓰지 않도록 저장 순번을 센다
  const pending = useRef(0);
  const seq = useRef(0);
  const retryTimer = useRef<number | undefined>(undefined);
  const [satisfactionAvailable, setSatisfactionAvailable] = useState(false);
  const [statueStartAvailable, setStatueStartAvailable] = useState(false);
  const [offline, setOffline] = useState(false);
  // 내 기록(클라우드)만 이 기기에 마지막 상태를 남긴다. 공유받은 기록은 남기지 않는다
  const cacheKey = repo.mode === 'supabase' && !readOnly && ownerId ? `${SNAP_CACHE_PREFIX}${ownerId}` : null;

  const upsertLocal = useCallback((table: Table, row: Row) => {
    setSnap((s) => {
      const key = TABLE_KEY[table];
      const list = s[key] as unknown as Row[];
      const k = rowKey(table, row);
      const i = list.findIndex((r) => rowKey(table, r) === k);
      const next = i < 0 ? [...list, row] : list.map((r, j) => (j === i ? { ...r, ...row } : r));
      return { ...s, [key]: next };
    });
  }, []);
  const removeLocal = useCallback((table: Table, id: string) => {
    setSnap((s) => {
      const key = TABLE_KEY[table];
      return { ...s, [key]: (s[key] as unknown as Row[]).filter((r) => r.id !== id) };
    });
  }, []);

  const run = useCallback(async <T,>(fn: () => Promise<T>, onConflict?: (e: ConflictError) => void, retry = true): Promise<T> => {
    if (readOnly) throw new Error('읽기 전용입니다.');
    window.clearTimeout(savedTimer.current);
    setStatus({ kind: 'saving' });
    pending.current++;
    seq.current++;
    try {
      const r = await fn();
      setStatus({ kind: 'saved' });
      savedTimer.current = window.setTimeout(() => setStatus((s) => (s.kind === 'saved' ? { kind: 'idle' } : s)), 1500);
      return r;
    } catch (e) {
      if (e instanceof ConflictError && onConflict) onConflict(e);
      else setStatus({ kind: 'error', message: `저장 실패: ${errMsg(e)}`, retry: retry ? () => void run(fn, onConflict).catch(() => {}) : undefined });
      throw e;
    } finally {
      pending.current--;
      seq.current++;
    }
  }, [readOnly]);

  const applyRepoChanges = useCallback((changes: Parameters<typeof applyChanges>[1]) => {
    if (changes.satisfactionAvailable !== undefined) setSatisfactionAvailable(changes.satisfactionAvailable);
    if (changes.statueStartAvailable !== undefined) setStatueStartAvailable(changes.statueStartAvailable);
    setSnap((s) => applyChanges(s, changes));
  }, []);

  /** 변경분만 받아 합친다. 그 사이 저장이 있었으면 결과를 버리고 잠시 뒤 다시 받는다. */
  const refresh = useCallback(() => {
    if (refreshing.current) return refreshing.current;
    const p = (async () => {
      const s0 = seq.current;
      if (pending.current > 0) throw new Error('busy');
      const r = await repo.refresh(cursors.current);
      if (pending.current > 0 || seq.current !== s0) throw new Error('busy');
      cursors.current = r.cursors;
      lastRefresh.current = Date.now();
      applyRepoChanges(r.changes);
      setOffline(false);
    })()
      .catch((e) => {
        if (e instanceof Error && e.message === 'busy') {
          window.clearTimeout(retryTimer.current);
          retryTimer.current = window.setTimeout(() => void refresh().catch(() => {}), 1500);
          return;
        }
        throw e;
      })
      .finally(() => {
        refreshing.current = null;
      });
    refreshing.current = p;
    return p;
  }, [repo, applyRepoChanges]);

  // 처음 불러오기: 전체를 한 번 읽고, 날짜 창이 비어 있으면 만든 뒤 변경분만 더 받는다
  const reload = useCallback(() => {
    if (inflight.current) return inflight.current;
    const p = (async () => {
      let loaded;
      try {
        loaded = await repo.loadAll();
      } catch (e) {
        const cached = readSnapCache(cacheKey);
        if (!cached) throw e;
        const offlineState = resolveOfflineCacheState(cached, ownerId);
        setToday(offlineState.today);
        setSnap(offlineState.snap);
        setSatisfactionAvailable(offlineState.satisfactionAvailable);
        setStatueStartAvailable(offlineState.statueStartAvailable);
        setOffline(true);
        return;
      }
      const { snap: s, cursors: c } = loaded;
      const cached = readSnapCache(cacheKey);
      const preserveSat = loaded.satisfactionAvailable === undefined && repo.mode !== 'local';
      const preserveStart = loaded.statueStartAvailable === undefined && repo.mode !== 'local';
      const fallbackSat = cached?.dailySatisfaction ?? [];
      const fallbackStart = cached?.statueStarts ?? [];
      cursors.current = c;
      const tz = (ownerId ? s.profiles.find((x) => x.userId === ownerId) : s.profiles[0])?.timeZone ?? DEFAULT_TIME_ZONE;
      setToday(todayIn(tz));
      setSnap((prev) => ({
        ...s,
        ...(preserveSat ? { dailySatisfaction: fallbackSat.length ? fallbackSat : prev.dailySatisfaction } : {}),
        ...(preserveStart ? { statueStarts: fallbackStart.length ? fallbackStart : prev.statueStarts } : {}),
      }));
      setSatisfactionAvailable((prev) =>
        loaded.satisfactionAvailable ?? (repo.mode === 'local' ? true : prev || fallbackSat.length > 0),
      );
      setStatueStartAvailable((prev) =>
        loaded.statueStartAvailable ?? (repo.mode === 'local' ? true : prev),
      );
      setOffline(false);
      lastRefresh.current = Date.now();
      if (!readOnly && (await repo.ensureDays()) > 0) {
        const r = await repo.refresh(cursors.current);
        cursors.current = r.cursors;
        applyRepoChanges(r.changes);
      }
    })().finally(() => {
      inflight.current = null;
    });
    inflight.current = p;
    return p;
  }, [repo, readOnly, ownerId, cacheKey, applyRepoChanges]);

  useEffect(() => {
    reload()
      .then(() => setReady(true))
      .catch((e) => {
        logError(e, 'load');
        setLoadError(errMsg(e));
      });
  }, [reload]);

  // 마지막 기록을 이 기기에 남겨 두기 (인터넷이 끊겨도 볼 수 있게)
  useEffect(() => {
    if (!ready || !cacheKey || offline) return;
    const t = window.setTimeout(() => {
      try { localStorage.setItem(cacheKey, JSON.stringify(snap)); } catch { /* 저장 공간 부족: 무시 */ }
    }, 1000);
    return () => window.clearTimeout(t);
  }, [snap, ready, cacheKey, offline]);
  useEffect(() => {
    const onOnline = () => void refresh().catch(() => {});
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [refresh]);

  // 다른 탭에서 로컬 저장소(체중·만족도·시작 몸 등)를 고치면 즉시 새로 읽는다
  useEffect(() => {
    if (!ready || repo.mode !== 'local') return;
    const onStorage = (e: StorageEvent) => {
      if (shouldRefreshLocalOnStorageKey(e.key)) {
        void refresh().catch(() => {});
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [ready, repo.mode, refresh]);

  // 시간대가 바뀌면 오늘도 다시 계산
  useEffect(() => setToday(todayIn(timeZone)), [timeZone]);

  // 사용자 시간대 자정 전환 · 앱 복귀
  useEffect(() => {
    if (!ready) return;
    const tick = window.setInterval(() => {
      const t = todayIn(timeZone);
      if (t === today) return;
      setToday(t);
      (readOnly ? Promise.resolve(0) : repo.ensureDays()).then(() => refresh()).catch(() => {});
    }, 30_000);
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      const t = todayIn(timeZone);
      if (t !== today) {
        setToday(t);
        (readOnly ? Promise.resolve(0) : repo.ensureDays()).then(() => refresh()).catch(() => {});
      } else if (Date.now() - lastRefresh.current > REFRESH_THROTTLE_MS) {
        refresh().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [ready, timeZone, today, readOnly, repo, refresh]);

  const ensureDay = useCallback(
    async (date: string) => {
      if (snap.dailies.some((d) => d.localDate === date)) return;
      if (readOnly) throw new Error('이 날짜의 기록이 없습니다.');
      await repo.ensureDays(date, date);
      const r = await repo.refresh(cursors.current);
      cursors.current = r.cursors;
      applyRepoChanges(r.changes);
    },
    [snap.dailies, readOnly, repo, applyRepoChanges],
  );

  const patch = useCallback<Store['patch']>(
    async (table, row, changes) => {
      const attempt = (version: number | undefined) =>
        run(
          async () => upsertLocal(table, await repo.update(table, row.id, changes as Record<string, unknown>, version)),
          (e) => {
            if (e.latest) upsertLocal(table, e.latest as Row);
            setStatus({
              kind: 'conflict',
              message: '다른 기기에서 먼저 수정했습니다. 최신값을 표시 중입니다.',
              reapply: () => void attempt(e.latest?.version as number | undefined).catch(() => {}),
            });
          },
        );
      await attempt(row.version);
    },
    [run, upsertLocal, repo],
  );

  const insert = useCallback(
    async (table: Table, row: Row) => {
      await run(() => repo.insert(table, row));
      upsertLocal(table, row);
    },
    [run, repo, upsertLocal],
  );
  const removeWithUndo = useCallback(
    async (table: Table, row: Row, message: string) => {
      await run(() => repo.remove(table, row.id));
      removeLocal(table, row.id);
      setStatus({ kind: 'undo', message, undo: () => void insert(table, row).catch(() => {}) });
    },
    [run, repo, removeLocal, insert],
  );

  const markMuscleForTopSet = useCallback(
    async (set: TopSet, known?: Exercise) => {
      const ex = known ?? snap.exercises.find((e) => e.id === set.exerciseId);
      if (!ex || readOnly) return;
      let daily: DailyLog | undefined = snap.dailies.find((d) => d.localDate === set.localDate);
      if (!daily) {
        await repo.ensureDays(set.localDate, set.localDate);
        const r = await repo.refresh(cursors.current);
        cursors.current = r.cursors;
        setSnap((s) => applyChanges(s, r.changes));
        daily = (r.changes.rows.daily_logs as unknown as DailyLog[] | undefined)?.find((d) => d.localDate === set.localDate);
      }
      if (!daily) return;
      const dailyId = daily.id;
      if (snap.dailyMuscles.some((m) => m.dailyId === dailyId && groupOf(m.muscleCode) === ex.muscleGroup)) return;
      await insert('daily_muscles', { id: crypto.randomUUID(), dailyId, muscleCode: ex.muscleGroup });
      // 운동을 기록했으면 그날의 '완전휴식' 표시는 지운다
      for (const r of snap.dailyMuscles.filter((m) => m.dailyId === dailyId && m.muscleCode === REST)) {
        await repo.remove('daily_muscles', r.id).then(() => removeLocal('daily_muscles', r.id), () => {});
      }
    },
    [snap.exercises, snap.dailies, snap.dailyMuscles, readOnly, repo, insert, removeLocal],
  );

  useEffect(() => {
    if (weekStartOverride === undefined) return;
    const next = normalizeWeekStart(weekStartOverride);
    committedWeekStartRef.current = next;
    setWeekStartState(next);
  }, [weekStartOverride]);

  useEffect(() => {
    if (userMetadata) metaRef.current = userMetadata;
    if (readOnly || weekStartOverride !== undefined) return;
    const fromMeta = weekStartFromMetadata(userMetadata);
    if (fromMeta) {
      committedWeekStartRef.current = fromMeta;
      setWeekStartState(fromMeta);
      tryWriteWeekStartCache(userId, fromMeta);
    }
  }, [userId, userMetadata, readOnly, weekStartOverride]);

  const setWeekStart = useCallback(
    async (next: WeekStart) => {
      if (readOnly) throw new Error('읽기 전용입니다.');
      const normalized = normalizeWeekStart(next);
      if (normalized === weekStart) return;
      const reqSeq = ++weekStartSeq.current;
      window.clearTimeout(savedTimer.current);
      setWeekStartState(normalized);
      setStatus({ kind: 'saving' });
      try {
        const res = await persistWeekStart({
          supabaseClient,
          userId,
          existingMetadata: metaRef.current,
          next: normalized,
        });
        if (res.userMetadata) metaRef.current = res.userMetadata;
        committedWeekStartRef.current = res.weekStart;
        if (weekStartSeq.current === reqSeq) {
          setStatus({ kind: 'saved' });
          savedTimer.current = window.setTimeout(() => setStatus((s) => (s.kind === 'saved' ? { kind: 'idle' } : s)), 1500);
        }
      } catch (e) {
        if (weekStartSeq.current === reqSeq) {
          setWeekStartState(committedWeekStartRef.current);
        }
        setStatus({
          kind: 'error',
          message: `저장 실패: ${errMsg(e)}`,
          retry: () => void setWeekStart(normalized).catch(() => {}),
        });
        throw e;
      }
    },
    [readOnly, weekStart, supabaseClient, userId],
  );

  const { foods, dailies, goals } = snap;
  const ledger = useMemo(() => buildLedger({ foods, dailies, goals }, today), [foods, dailies, goals, today]);
  const needsOnboarding = !readOnly && (snap.goals.length === 0 || (MODE === 'supabase' && !profile?.privacyAcceptedAt));

  const store: Store = useMemo(
    () => ({
      snap,
      today,
      timeZone,
      weekStart,
      profile,
      ledger,
      ready,
      loadError,
      status,
      mode: repo.mode,
      readOnly,
      base,
      ownerId,
      userId,
      ownerName: ownerName || profile?.displayName || '',
      canComment: readOnly ? canComment : repo.mode === 'supabase',
      needsOnboarding,
      satisfactionAvailable: !readOnly && satisfactionAvailable,
      async saveSatisfaction(date, value) {
        if (readOnly || !satisfactionAvailable) return;
        const current = snap.dailySatisfaction.find((row) => row.localDate === date);
        if ((current?.value ?? null) === value) return;
        const table = 'daily_satisfaction';
        const onConflict = (e: ConflictError) => {
          if (e.latest) upsertLocal(table, e.latest as Row);
          setStatus({
            kind: 'conflict',
            message: '다른 기기에서 먼저 수정했습니다. 최신값을 표시 중입니다.',
            reapply: () => {
              const latest = e.latest as { id?: string; version?: number } | null;
              if (!latest?.id) return;
              void run(async () => {
                if (value === null) {
                  await repo.remove(table, latest.id!);
                  removeLocal(table, latest.id!);
                } else {
                  upsertLocal(table, await repo.update(table, latest.id!, { value }, latest.version));
                }
              }, onConflict, false).catch(() => {});
            },
          });
        };
        await run(async () => {
          if (current && value === null) {
            await repo.remove(table, current.id);
            removeLocal(table, current.id);
          } else if (current) {
            upsertLocal(table, await repo.update(table, current.id, { value }, current.version));
          } else {
            const at = new Date().toISOString();
            const row = { id: crypto.randomUUID(), localDate: date, value, version: 1, createdAt: at, updatedAt: at };
            await repo.insert(table, row);
            upsertLocal(table, row);
          }
        }, onConflict, false);
      },
      statueStartAvailable: !readOnly && statueStartAvailable,
      async saveStatueStart(values, startDate = today) {
        if (readOnly || !statueStartAvailable) throw new Error('시작 몸을 저장할 수 없습니다.');
        const result = await run(async () => {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            throw new Error('인터넷에 연결되어 있지 않아 시작 몸을 정할 수 없습니다.');
          }
          const row: StatueStart = {
            startDate,
            chest: Math.round(values.chest),
            back: Math.round(values.back),
            legs: Math.round(values.legs),
            shoulders: Math.round(values.shoulders),
            biceps: Math.round(values.biceps),
            triceps: Math.round(values.triceps),
            abs: Math.round(values.abs),
          };
          return repo.saveStatueStart(row);
        }, undefined, false);
        setSnap((s) => ({ ...s, statueStarts: [result.row] }));
        return { conflict: result.conflict };
      },
      offline,
      dismissStatus: () => setStatus({ kind: 'idle' }),
      reload,
      refresh,
      syncNow: refresh,
      ensureDay,
      patch,
      async addMuscle(daily, code) {
        await insert('daily_muscles', { id: crypto.randomUUID(), dailyId: daily.id, muscleCode: code });
      },
      async removeMuscle(daily, code) {
        const rows = snap.dailyMuscles.filter((m) => m.dailyId === daily.id && m.muscleCode === code);
        await run(async () => {
          for (const r of rows) await repo.remove('daily_muscles', r.id);
        });
        rows.forEach((r) => removeLocal('daily_muscles', r.id));
      },
      async saveFood(food, isNew) {
        if (isNew) return insert('foods', asRow(food));
        const { name, kcal, proteinG, eatenAt = null } = food;
        const prev = snap.foods.find((f) => f.id === food.id)!;
        await patch('foods', prev, { name, kcal, proteinG, eatenAt, updatedAt: new Date().toISOString() });
      },
      deleteFood: (food) => removeWithUndo('foods', asRow(food), `‘${food.name}’ 삭제됨`),
      async copyFoods(daily, foods) {
        const base = Date.now();
        const rows = foods.map((f, i) => {
          const at = new Date(base + i).toISOString();
          return { id: crypto.randomUUID(), dailyId: daily.id, name: f.name, kcal: f.kcal, proteinG: f.proteinG, createdAt: at, updatedAt: at, version: 1 } satisfies Food;
        });
        await run(async () => {
          for (const r of rows) await repo.insert('foods', asRow(r));
        });
        rows.forEach((r) => upsertLocal('foods', asRow(r)));
      },
      async addFavorite(f) {
        await insert('favorite_foods', asRow({ id: crypto.randomUUID(), name: f.name.trim(), kcal: f.kcal, proteinG: f.proteinG, createdAt: new Date().toISOString() } satisfies FavoriteFood));
      },
      async removeFavorite(id) {
        await run(() => repo.remove('favorite_foods', id));
        removeLocal('favorite_foods', id);
      },
      saveExercise: (ex) => insert('exercises', asRow(ex)),
      async saveTopSet(set, isNew, ex) {
        if (isNew) {
          await insert('top_sets', asRow(set));
          // 탑세트를 기록한 날에는 그 부위도 운동한 것으로 표시 (실패해도 탑세트 저장은 유지)
          await markMuscleForTopSet(set, ex).catch(() => {});
          return;
        }
        const prev = snap.topSets.find((s) => s.id === set.id)!;
        const { localDate, loadKg, reps, loadNote, memo } = set;
        await patch('top_sets', prev, { localDate, loadKg, reps, loadNote, memo });
      },
      deleteTopSet: (set) => removeWithUndo('top_sets', asRow(set), '탑세트 삭제됨'),
      async saveGoal(goal, isNew) {
        if (isNew) {
          await insert('goals', asRow(goal));
          await repo.ensureDays().catch(() => 0);
          return;
        }
        const prev = snap.goals.find((g) => g.id === goal.id)!;
        const { id: _id, version: _v, ...changes } = goal;
        await patch('goals', prev, changes);
      },
      async deleteGoal(goal) {
        await run(() => repo.remove('goals', goal.id));
        removeLocal('goals', goal.id);
      },
      async saveProfile(changes) {
        const next: Profile = {
          userId: ownerId ?? 'local',
          displayName: '',
          timeZone: DEFAULT_TIME_ZONE,
          privacyAcceptedAt: null,
          reminderWeightHour: null,
          reminderFoodHour: null,
          ...profile,
          ...changes,
        };
        const saved = await run(() => repo.saveProfile(next));
        setSnap((s) => ({ ...s, profiles: [...s.profiles.filter((p) => p.userId !== saved.userId), saved] }));
      },
      setWeekStart,
      async addComment(localDate, body) {
        if (!ownerId) throw new Error('로그인이 필요합니다.');
        const c: Comment = {
          id: crypto.randomUUID(), ownerId, authorId: userId ?? '', authorName: '나',
          localDate, body: body.trim(), createdAt: new Date().toISOString(),
        };
        // 읽기 전용 화면에서도 댓글은 쓸 수 있다 (권한은 서버가 확인)
        window.clearTimeout(savedTimer.current);
        setStatus({ kind: 'saving' });
        try {
          await repo.insert('comments', asRow(c));
          upsertLocal('comments', asRow(c));
          setStatus({ kind: 'saved' });
          savedTimer.current = window.setTimeout(() => setStatus((s) => (s.kind === 'saved' ? { kind: 'idle' } : s)), 1500);
          refresh().catch(() => {});
        } catch (e) {
          setStatus({ kind: 'error', message: `댓글 저장 실패: ${errMsg(e)}` });
          throw e;
        }
      },
      async deleteComment(c) {
        try {
          await repo.remove('comments', c.id);
          removeLocal('comments', c.id);
        } catch (e) {
          setStatus({ kind: 'error', message: `댓글 삭제 실패: ${errMsg(e)}` });
          throw e;
        }
      },
      removeCommentsByAuthor(authorId) {
        setSnap((s) => ({ ...s, comments: s.comments.filter((c) => c.authorId !== authorId) }));
      },
    }),
    [snap, today, timeZone, weekStart, profile, ledger, ready, loadError, status, repo, readOnly, base, ownerId, userId, ownerName, canComment,
      needsOnboarding, satisfactionAvailable, statueStartAvailable, offline, reload, refresh, ensureDay, patch, setWeekStart, run, insert, removeWithUndo, upsertLocal, removeLocal, markMuscleForTopSet],
  );

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

/** 내 기록 */
export function OwnStoreProvider({
  userId, userMetadata = null, children,
}: { userId: string | null; userMetadata?: Record<string, unknown> | null; children: ReactNode }) {
  const repo = useMemo(() => (supabase && userId ? makeSupabaseRepo(userId) : localRepo), [userId]);
  return (
    <StoreProvider repo={repo} userId={userId} userMetadata={userMetadata}>
      {children}
    </StoreProvider>
  );
}

/** 공유받은 사람의 기록 (읽기 전용) */
export function SharedStoreProvider({
  ownerId, userId, weekStart, userMetadata = null, canComment, ownerName, children,
}: {
  ownerId: string; userId: string; weekStart?: WeekStart; userMetadata?: Record<string, unknown> | null;
  canComment: boolean; ownerName: string; children: ReactNode;
}) {
  const repo = useMemo(
    () => makeSupabaseRepo(ownerId, ['goals', 'weeks', 'daily_logs', 'foods', 'daily_muscles', 'exercises', 'top_sets', 'profiles', 'comments'], undefined, true),
    [ownerId],
  );
  return (
    <StoreProvider
      repo={repo}
      userId={userId}
      ownerId={ownerId}
      userMetadata={userMetadata}
      weekStartOverride={weekStart}
      readOnly
      base={`/shared/${ownerId}`}
      canComment={canComment}
      ownerName={ownerName}
    >
      {children}
    </StoreProvider>
  );
}

/** Supabase 모드에서 로그인 세션 */
const SNAP_CACHE_PREFIX = 'snap-cache:';
function readSnapCache(key: string | null): Snapshot | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...emptySnapshot(), ...(JSON.parse(raw) as Snapshot) } : null;
  } catch {
    return null;
  }
}
export function resolveOfflineCacheState(cached: Snapshot, ownerId: string | null) {
  const tz = cached.profiles.find((x) => x.userId === ownerId)?.timeZone ?? DEFAULT_TIME_ZONE;
  return {
    today: todayIn(tz),
    snap: cached,
    satisfactionAvailable: cached.dailySatisfaction.length > 0,
    statueStartAvailable: false,
  };
}
/** 로그아웃·탈퇴 시 이 기기에 남긴 기록을 지운다 */
export function clearSnapCaches() {
  for (const k of Object.keys(localStorage)) if (k.startsWith(SNAP_CACHE_PREFIX)) localStorage.removeItem(k);
}

export function nextSessionOnAuthEvent(prev: Session | null, event: string, next: Session | null): Session | null {
  if (event === 'USER_UPDATED') return next;
  return prev?.user.id === next?.user.id && prev && next ? prev : next;
}

export function useSession(): { session: Session | null; checked: boolean; recovery: boolean } {
  const [session, setSession] = useState<Session | null>(null);
  const [checked, setChecked] = useState(!supabase);
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecked(true);
    });
    const { data } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === 'PASSWORD_RECOVERY') setRecovery(true);
      if (e === 'SIGNED_OUT') clearSnapCaches();
      // 토큰 갱신 때마다 화면 전체를 다시 만들지 않도록 사용자가 바뀔 때만 교체 (USER_UPDATED는 metadata 반영을 위해 교체)
      setSession((prev) => nextSessionOnAuthEvent(prev, e, s));
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return { session, checked, recovery };
}

export type { Goal };
