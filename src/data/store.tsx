import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { makeDefaultGoal } from '../domain/calc';
import { seoulToday } from '../domain/dates';
import { emptySnapshot, type DailyLog, type Exercise, type Food, type Goal, type Snapshot, type TopSet } from '../domain/types';
import { localRepo } from './localRepo';
import { ConflictError, TABLE_KEY, type Repo, type Row, type Table } from './repo';
import { supabase, supabaseRepo } from './supabaseRepo';

export const repo: Repo = supabase ? supabaseRepo : localRepo;

type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string; retry?: () => void }
  | { kind: 'conflict'; message: string; reapply: () => void }
  | { kind: 'undo'; message: string; undo: () => void };

interface Store {
  snap: Snapshot;
  today: string;
  ready: boolean;
  loadError: string | null;
  status: SaveStatus;
  dismissStatus(): void;
  reload(): Promise<void>;
  ensureDay(date: string): Promise<void>;
  patch<T extends { id: string; version?: number }>(table: Table, row: T, changes: Partial<T>): Promise<void>;
  addMuscle(daily: DailyLog, code: string): Promise<void>;
  removeMuscle(daily: DailyLog, code: string): Promise<void>;
  saveFood(food: Food, isNew: boolean): Promise<void>;
  deleteFood(food: Food): Promise<void>;
  saveExercise(ex: Exercise): Promise<void>;
  saveTopSet(set: TopSet, isNew: boolean): Promise<void>;
  deleteTopSet(set: TopSet): Promise<void>;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function StoreProvider({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<Snapshot>(emptySnapshot);
  const [today, setToday] = useState(seoulToday);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' });
  const savedTimer = useRef<number | undefined>(undefined);
  const inflight = useRef<Promise<void> | null>(null);

  const setRows = useCallback(<K extends keyof Snapshot>(key: K, fn: (rows: Snapshot[K]) => Snapshot[K]) => {
    setSnap((s) => ({ ...s, [key]: fn(s[key]) }));
  }, []);
  const upsertLocal = useCallback(
    (table: Table, row: Row) =>
      setRows(TABLE_KEY[table], (rows) => {
        const list = rows as unknown as Row[];
        const i = list.findIndex((r) => r.id === row.id);
        const next = i < 0 ? [...list, row] : list.map((r, j) => (j === i ? { ...r, ...row } : r));
        return next as never;
      }),
    [setRows],
  );
  const removeLocal = useCallback(
    (table: Table, id: string) => setRows(TABLE_KEY[table], (rows) => (rows as unknown as Row[]).filter((r) => r.id !== id) as never),
    [setRows],
  );

  const run = useCallback(async <T,>(fn: () => Promise<T>, onConflict?: (e: ConflictError) => void): Promise<T> => {
    window.clearTimeout(savedTimer.current);
    setStatus({ kind: 'saving' });
    try {
      const r = await fn();
      setStatus({ kind: 'saved' });
      savedTimer.current = window.setTimeout(() => setStatus((s) => (s.kind === 'saved' ? { kind: 'idle' } : s)), 1500);
      return r;
    } catch (e) {
      if (e instanceof ConflictError && onConflict) onConflict(e);
      else setStatus({ kind: 'error', message: `저장 실패: ${errMsg(e)}`, retry: () => void run(fn, onConflict).catch(() => {}) });
      throw e;
    }
  }, []);

  // 동시에 여러 번 호출돼도 준비 작업은 한 번만 진행한다
  const reload = useCallback(() => {
    if (inflight.current) return inflight.current;
    const p = (async () => {
      setToday(seoulToday());
      let s = await repo.loadAll();
      if (s.goals.length === 0) {
        await repo.insert('goals', makeDefaultGoal(crypto.randomUUID()) as unknown as Row);
      }
      await repo.ensureDays();
      s = await repo.loadAll();
      setSnap(s);
    })().finally(() => {
      inflight.current = null;
    });
    inflight.current = p;
    return p;
  }, []);

  useEffect(() => {
    reload()
      .then(() => setReady(true))
      .catch((e) => setLoadError(errMsg(e)));
    // 서울 자정 전환 및 앱 복귀 시 같은 준비 함수 실행
    const tick = window.setInterval(() => {
      if (seoulToday() !== today) reload().catch(() => {});
    }, 30_000);
    const onVis = () => document.visibilityState === 'visible' && reload().catch(() => {});
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [reload, today]);

  const ensureDay = useCallback(
    async (date: string) => {
      if (snap.dailies.some((d) => d.localDate === date)) return;
      await repo.ensureDays(date, date);
      setSnap(await repo.loadAll());
    },
    [snap.dailies],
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
    [run, upsertLocal],
  );

  const store: Store = useMemo(
    () => ({
      snap,
      today,
      ready,
      loadError,
      status,
      dismissStatus: () => setStatus({ kind: 'idle' }),
      reload,
      ensureDay,
      patch,
      async addMuscle(daily, code) {
        const row = { id: crypto.randomUUID(), dailyId: daily.id, muscleCode: code };
        await run(() => repo.insert('daily_muscles', row));
        upsertLocal('daily_muscles', row);
      },
      async removeMuscle(daily, code) {
        const rows = snap.dailyMuscles.filter((m) => m.dailyId === daily.id && m.muscleCode === code);
        await run(async () => {
          for (const r of rows) await repo.remove('daily_muscles', r.id);
        });
        rows.forEach((r) => removeLocal('daily_muscles', r.id));
      },
      async saveFood(food, isNew) {
        if (isNew) {
          await run(() => repo.insert('foods', food as unknown as Row));
          upsertLocal('foods', food as unknown as Row);
        } else {
          const { name, kcal, proteinG } = food;
          const prev = snap.foods.find((f) => f.id === food.id)!;
          await patch('foods', prev, { name, kcal, proteinG, updatedAt: new Date().toISOString() });
        }
      },
      async deleteFood(food) {
        await run(() => repo.remove('foods', food.id));
        removeLocal('foods', food.id);
        setStatus({
          kind: 'undo',
          message: `‘${food.name}’ 삭제됨`,
          undo: () =>
            void run(() => repo.insert('foods', food as unknown as Row))
              .then(() => upsertLocal('foods', food as unknown as Row))
              .catch(() => {}),
        });
      },
      async saveExercise(ex) {
        await run(() => repo.insert('exercises', ex as unknown as Row));
        upsertLocal('exercises', ex as unknown as Row);
      },
      async saveTopSet(set, isNew) {
        if (isNew) {
          await run(() => repo.insert('top_sets', set as unknown as Row));
          upsertLocal('top_sets', set as unknown as Row);
        } else {
          const prev = snap.topSets.find((s) => s.id === set.id)!;
          const { localDate, loadKg, reps, loadNote, memo } = set;
          await patch('top_sets', prev, { localDate, loadKg, reps, loadNote, memo });
        }
      },
      async deleteTopSet(set) {
        await run(() => repo.remove('top_sets', set.id));
        removeLocal('top_sets', set.id);
        setStatus({
          kind: 'undo',
          message: '탑세트 삭제됨',
          undo: () =>
            void run(() => repo.insert('top_sets', set as unknown as Row))
              .then(() => upsertLocal('top_sets', set as unknown as Row))
              .catch(() => {}),
        });
      },
    }),
    [snap, today, ready, loadError, status, reload, ensureDay, patch, run, upsertLocal, removeLocal],
  );

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export type { Goal };

/** Supabase 모드에서 로그인 세션 */
export function useSession(): { session: Session | null; checked: boolean } {
  const [session, setSession] = useState<Session | null>(null);
  const [checked, setChecked] = useState(!supabase);
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecked(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return { session, checked };
}
