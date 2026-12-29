import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { TopSetExercisePrefill } from './gyms/gymHelpers';
import { LineChart } from '../components/LineChart';
import { MorphIcon, useMorphConfirm } from '../components/MorphIcon';
import { PageHead, Sheet } from '../components/ui';
import {
  emptyMachinePhotoAccess,
  isBrandPhotoEnabled,
  loadMachinePhotoAccess,
  requestMachinePhotoUrls,
  type MachinePhotoAccess,
} from '../data/machinePhotos';
import { useStore } from '../data/store';
import { distinctLoads, estimate1RM, personalRecords, PR_LABEL, progressByE1RM, progressByReps, progressByWeight } from '../domain/calc';
import { EXERCISE_PRESETS } from '../domain/exercises';
import { isDateKey, shortDate } from '../domain/dates';
import { TOPSET_GROUPS } from '../domain/muscles';
import type { Exercise, LoadBasis, TopSet } from '../domain/types';
import {
  brandByLabel,
  formatSavedMachineName,
  isMachineRegistered,
  loadBrandCatalog,
  MACHINE_BRANDS,
  machineMatchesGroup,
  machineMatchesQuery,
  machinePhotoSearchUrl,
  MODE_LABEL,
  type MachineCatalogEntry,
} from '../domain/machines';
import { MachinePhoto, warmMachinePhotos } from '../components/MachinePhoto';
import { BrandBadge, MachineIcon, warmBrandLogos } from '../components/MachineIcon';
import { NumInput } from '../components/NumPad';

const basisLabel = (b: LoadBasis) => (b === 'per_side' ? '한쪽당 중량' : '총중량');
/** 입력칸 글자를 숫자로 바꾸고, 잘못됐으면 안내 글을 돌려준다 */
function parseSet(kgText: string, repsText: string): { kg: number; reps: number } | string {
  const kg = Number(kgText.replace(',', '.')), reps = Number(repsText);
  if (kgText.trim() === '' || !Number.isFinite(kg) || kg < 0) return '중량은 0 이상의 숫자';
  if (!Number.isInteger(reps) || reps <= 0) return '성공 횟수는 1 이상의 정수';
  return { kg, reps };
}
const exTitle = (e: Exercise) => [e.name, e.equipmentVariant, e.subpart].filter(Boolean).join(' · ');

export function TopSets() {
  const { snap, patch, readOnly, userId } = useStore();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const nav = useNavigate();
  const group = params.get('g') ?? TOPSET_GROUPS[0].code;
  const exId = params.get('ex');
  const [addEx, setAddEx] = useState(false);
  const [prefill, setPrefill] = useState<TopSetExercisePrefill | null>(null);
  const [setForm, setSetForm] = useState<TopSet | 'new' | null>(null);
  const [draft, setDraft] = useState<Exercise | null>(null);
  const [mode, setMode] = useState<'weight' | 'reps' | 'e1rm'>('weight');
  const [load, setLoad] = useState<number | null>(null);
  const [photoAccess, setPhotoAccess] = useState<MachinePhotoAccess>(emptyMachinePhotoAccess);

  useEffect(() => {
    let cancelled = false;
    loadMachinePhotoAccess(userId).then((acc) => {
      if (!cancelled) setPhotoAccess(acc);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const exercises = snap.exercises.filter((e) => e.muscleGroup === group && !e.archived);
  const ex = snap.exercises.find((e) => e.id === exId && e.muscleGroup === group) ?? null;
  const cardRef = useRef<HTMLElement>(null);
  const jumpRef = useRef(false);
  const jumpToInput = () => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    cardRef.current?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  };
  useEffect(() => {
    if (!jumpRef.current) return;
    jumpRef.current = false;
    jumpToInput();
  }, [ex?.id]);

  useEffect(() => {
    const state = location.state as { addExercisePrefill?: TopSetExercisePrefill } | null;
    if (!state?.addExercisePrefill) return;
    setPrefill(state.addExercisePrefill);
    setAddEx(true);
    nav(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [location.state, location.pathname, location.search, nav]);

  useEffect(() => {
    if (!readOnly) warmBrandLogos(MACHINE_BRANDS);
  }, [readOnly]);
  // 이 부위에 등록한 머신 사진을 미리 받아 둔다
  const warmKey = exercises.map((e) => e.id).join();
  useEffect(() => {
    warmMachinePhotos(exercises, userId, photoAccess).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warmKey, userId, photoAccess]);
  const sets = useMemo(() => snap.topSets.filter((s) => s.exerciseId === ex?.id), [snap.topSets, ex]);
  const loads = distinctLoads(sets);
  const activeLoad = load != null && loads.includes(load) ? load : loads[0] ?? null;
  const points = mode === 'weight' ? progressByWeight(sets) : mode === 'e1rm' ? progressByE1RM(sets) : activeLoad != null ? progressByReps(sets, activeLoad) : [];
  const prs = useMemo(() => personalRecords(sets), [sets]);
  const best = sets.reduce<TopSet | null>((b, s) => (!b || estimate1RM(s.loadKg, s.reps) > estimate1RM(b.loadKg, b.reps) ? s : b), null);
  const table = [...sets].sort((a, b) => (a.localDate === b.localDate ? b.loadKg - a.loadKg : a.localDate < b.localDate ? 1 : -1));

  const select = (g: string, e?: string) => setParams(e ? { g, ex: e } : { g }, { replace: true });

  return (
    <>
      <PageHead title="탑세트 기록장" />
      <div className="tabs even" role="tablist">
        {TOPSET_GROUPS.map((g) => (
          <button key={g.code} role="tab" aria-selected={g.code === group} className={`tab ${g.code === group ? 'active' : ''}`} onClick={() => select(g.code)}>
            <span className="t-cap">{g.label}</span>
          </button>
        ))}
      </div>

      <div className="tabs">
        {exercises.map((e) => (
          <button key={e.id} className={`tab ${e.id === ex?.id ? 'active' : ''}`} onClick={() => {
            if (e.id === ex?.id) return jumpToInput();
            jumpRef.current = true;
            select(group, e.id);
          }}><span className="t-cap">{exTitle(e)}</span></button>
        ))}
        {!readOnly && <button className="tab" onClick={() => setAddEx(true)}><span className="t-cap">+ 종목 추가</span></button>}
      </div>

      {!ex ? (
        <div className="card empty">{exercises.length ? '운동 종류를 선택하세요.' : readOnly ? '이 부위에 등록된 종목이 없습니다.' : '이 부위에 등록된 종목이 없습니다. 종목을 추가하세요.'}</div>
      ) : (
        <>
          <section className="card topset-card" ref={cardRef}>
            <div className="card-title">
              <span className="ex-title">
                {brandByLabel(ex.equipmentVariant) && <MachineIcon name={ex.name} size={36} />}
                <span>{exTitle(ex)} <span className="badge gray">{basisLabel(ex.loadBasis)}</span></span>
              </span>
              {!readOnly && <button className="btn small ghost" onClick={() => flushSync(() => setSetForm('new'))}><span className="t-cap">날짜·메모</span></button>}
            </div>
            {!readOnly && <QuickSet key={ex.id} ex={ex} last={table[0] ?? null} />}
            <MachinePhoto ex={ex} readOnly={readOnly} access={photoAccess} userId={userId} />
            {sets.length === 0 ? (
              <div className="empty">아직 기록이 없습니다.</div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8, alignItems: 'center' }}>
                  <div className="seg">
                    <button className={mode === 'weight' ? 'on' : ''} onClick={() => setMode('weight')}><span className="t-cap">중량</span></button>
                    <button className={mode === 'e1rm' ? 'on' : ''} onClick={() => setMode('e1rm')}><span className="t-cap">추정 1RM</span></button>
                    <button className={mode === 'reps' ? 'on' : ''} onClick={() => setMode('reps')}><span className="t-cap">같은 중량 횟수</span></button>
                  </div>
                  {mode === 'reps' && (
                    <select className="btn small" aria-label="중량 선택" value={activeLoad ?? ''} onChange={(e) => setLoad(Number(e.target.value))}>
                      {loads.map((l) => <option key={l} value={l}>{l}kg</option>)}
                    </select>
                  )}
                </div>
                <LineChart
                  key={`${mode}-${activeLoad}`}
                  points={points}
                  yKey={mode === 'weight' ? 'loadKg' : mode === 'e1rm' ? 'e1rm' : 'reps'}
                  yLabel={mode === 'weight' ? `${basisLabel(ex.loadBasis)} (kg)` : mode === 'e1rm' ? '추정 1RM (kg)' : `${activeLoad}kg 성공 횟수 (회)`}
                  badges={prs}
                  renderDetail={(p) => (
                    <>
                      <b className="num">{shortDate(p.date)}</b> · <span className="num">{p.loadKg}kg × {p.reps}회 · 1RM≈{p.e1rm.toFixed(1)}kg</span>
                      {prs.get(p.set.id)?.map((k) => <span key={k} className="badge pr" style={{ marginLeft: 6 }}>PR {PR_LABEL[k]}</span>)}
                      {p.set.loadNote && <> · {p.set.loadNote}</>}
                      {p.set.memo && <div className="muted">{p.set.memo}</div>}
                    </>
                  )}
                />
                {best && (
                  <p className="muted num" style={{ fontSize: 13, margin: '8px 0 0' }}>
                    최고 추정 1RM {estimate1RM(best.loadKg, best.reps).toFixed(1)}kg ({shortDate(best.localDate)} {best.loadKg}kg × {best.reps}회) · Epley 공식 추정치
                  </p>
                )}
              </>
            )}
          </section>

          {sets.length > 0 && (
            <div className="table-wrap">
              <table style={{ minWidth: 360 }}>
                <thead><tr><th>날짜</th><th>중량 kg</th><th>횟수</th><th>1RM</th><th>표기·메모</th></tr></thead>
                <tbody>
                  {table.map((s) => (
                    <tr key={s.id} className={readOnly ? '' : 'clickable'} onClick={() => !readOnly && setSetForm(s)}>
                      <td className="num">{shortDate(s.localDate)}{prs.has(s.id) && <span className="badge pr" style={{ marginLeft: 4 }}>PR</span>}</td>
                      <td className="num">{s.loadKg}</td>
                      <td className="num">{s.reps}</td>
                      <td className="num">{estimate1RM(s.loadKg, s.reps).toFixed(1)}</td>
                      <td style={{ whiteSpace: 'normal', textAlign: 'left', maxWidth: 160 }}>{[s.loadNote, s.memo].filter(Boolean).join(' · ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!readOnly && <button className="btn ghost small" onClick={() => {
            if (confirm(`‘${exTitle(ex)}’ 종목을 보관할까요? 기록은 유지됩니다.`)) patch('exercises', ex, { archived: true }).then(() => select(group), () => {});
          }}><span className="t-cap">종목 보관</span></button>}
        </>
      )}

      {addEx && (
        <ExerciseForm
          group={group}
          prefill={prefill}
          access={photoAccess}
          userId={userId}
          onPick={(e) => flushSync(() => setDraft(e))}
          onClose={() => { if (!draft) { setAddEx(false); setPrefill(null); } }}
          onSaved={(id, savedGroup) => { setAddEx(false); setPrefill(null); select(savedGroup ?? group, id); }}
        />
      )}
      {draft && <TopSetForm key={draft.id} ex={draft} initial={null} isDraft onClose={() => setDraft(null)} onSaved={(id) => { setDraft(null); setAddEx(false); setPrefill(null); select(draft.muscleGroup, id); }} />}
      {setForm && ex && <TopSetForm ex={ex} initial={setForm === 'new' ? null : setForm} onClose={() => setSetForm(null)} />}
    </>
  );
}

/** 종목을 고르면 바로 적는 칸 (오늘 날짜로 저장) */
function QuickSet({ ex, last }: { ex: Exercise; last: TopSet | null }) {
  const { today, saveTopSet } = useStore();
  const [kg, setKg] = useState('');
  const [reps, setReps] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saveMorph = useMorphConfirm();
  const idRef = useRef(crypto.randomUUID());
  async function save() {
    const v = parseSet(kg, reps);
    if (typeof v === 'string') return setErr(v);
    setErr(null);
    setBusy(true);
    const set: TopSet = { id: idRef.current, exerciseId: ex.id, localDate: today, loadKg: v.kg, reps: v.reps, loadNote: null, memo: null, version: 1 };
    await saveTopSet(set, true).then(() => {
      idRef.current = crypto.randomUUID();
      setKg('');
      setReps('');
      saveMorph.trigger();
    }, () => {});
    setBusy(false);
  }
  return (
    <form className="quick-set" onSubmit={(e) => { e.preventDefault(); if (!busy) save(); }}>
      <label className="field"><span>오늘 중량</span>
        <span className="input-unit"><NumInput decimal className="num" value={kg} placeholder={last ? String(last.loadKg) : ''} onChange={(e) => setKg(e.target.value)} /><em>kg</em></span>
      </label>
      <label className="field"><span>성공 횟수</span>
        <span className="input-unit"><NumInput className="num" value={reps} placeholder={last ? String(last.reps) : ''} onChange={(e) => setReps(e.target.value)} /><em>회</em></span>
      </label>
      <button className="btn primary" disabled={busy}>
        <span className="t-cap">
          <MorphIcon name={saveMorph.confirmed ? 'check' : 'save'} size={15} />
          <span>저장</span>
        </span>
        <span className="sr-only" aria-live="polite">{saveMorph.confirmed ? '탑세트 저장됨' : ''}</span>
      </button>
      {err && <span className="err">{err}</span>}
    </form>
  );
}

function MachineCardVisual({
  machine,
  brandId,
  access,
  thumbUrl,
  observeEl,
}: {
  machine: MachineCatalogEntry;
  brandId: string;
  access: MachinePhotoAccess;
  thumbUrl?: string;
  observeEl: (machineId: string, el: HTMLSpanElement | null) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [prevUrl, setPrevUrl] = useState(thumbUrl);
  if (prevUrl !== thumbUrl) {
    setPrevUrl(thumbUrl);
    setFailed(false);
  }
  const allowed = isBrandPhotoEnabled(access, brandId);
  const showPhoto = allowed && Boolean(thumbUrl) && !failed;
  const setRef = useCallback(
    (el: HTMLSpanElement | null) => {
      observeEl(machine.id, el);
    },
    [machine.id, observeEl],
  );

  // 사진 권한이 없으면 원래 그림만 보인다
  if (!allowed) return <MachineIcon name={machine.name} />;
  return (
    <span ref={setRef} className="machine-thumb-box" data-machine-id={machine.id}>
      {showPhoto ? (
        <img src={thumbUrl} alt="" decoding="async" onError={() => setFailed(true)} />
      ) : (
        <MachineIcon name={machine.name} />
      )}
    </span>
  );
}

function ExerciseForm({
  group,
  prefill = null,
  access,
  userId,
  onPick,
  onClose,
  onSaved,
}: {
  group: string;
  prefill?: TopSetExercisePrefill | null;
  access: MachinePhotoAccess;
  userId: string | null;
  /** 목록에서 고르면 저장하지 않고 바로 기록 입력으로 넘긴다 */
  onPick: (ex: Exercise) => void;
  onClose: () => void;
  onSaved: (id: string, savedGroup?: string) => void;
}) {
  const { saveExercise, snap } = useStore();
  const [selectedGroup, setSelectedGroup] = useState(prefill?.muscleGroup ?? group);
  const existing = new Set(snap.exercises.filter((e) => e.muscleGroup === selectedGroup && !e.archived).map((e) => `${e.name}|${e.equipmentVariant ?? ''}`));
  const presets = (EXERCISE_PRESETS[selectedGroup] ?? []).filter((p) => !existing.has(`${p.name}|${p.equipment ?? ''}`));
  const [f, setF] = useState({
    name: prefill?.name ?? '',
    subpart: '',
    equipmentVariant: prefill?.equipmentVariant ?? '',
    loadBasis: prefill?.loadBasis ?? ('total' as LoadBasis),
  });
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [source, setSource] = useState<'preset' | 'machine'>('preset');
  const [brandId, setBrandId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<MachineCatalogEntry[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [machineQuery, setMachineQuery] = useState('');
  const [selectedMachineId, setSelectedMachineId] = useState<string | null>(null);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const brand = MACHINE_BRANDS.find((b) => b.id === brandId) ?? null;
  const brandAllowed = Boolean(brand && isBrandPhotoEnabled(access, brand.id));
  const observerRef = useRef<IntersectionObserver | null>(null);
  const observedElsRef = useRef(new Map<string, HTMLSpanElement>());
  const requestedPathsRef = useRef(new Set<string>());
  const pendingPathsRef = useRef(new Set<string>());
  const flushTimerRef = useRef<number | undefined>(undefined);
  const groupPathsRef = useRef<string[]>([]);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setThumbUrls({});
    requestedPathsRef.current.clear();
    pendingPathsRef.current.clear();
    window.clearTimeout(flushTimerRef.current);

    if (!brandId || !brandAllowed || typeof IntersectionObserver === 'undefined') {
      observerRef.current?.disconnect();
      observerRef.current = null;
      return;
    }

    let cancelled = false;
    let queue: Promise<unknown> = Promise.resolve();
    const flushBatch = () => {
      const batch = [...pendingPathsRef.current];
      pendingPathsRef.current.clear();
      if (batch.length === 0) return;
      // 첫 요청 때 이 부위 머신의 주소를 모두 받아 두어, 내릴 때마다 서버를 다시 거치지 않게 한다
      queue = queue.then(async () => {
        if (cancelled) return;
        const urls = await requestMachinePhotoUrls([...batch, ...groupPathsRef.current], userId, access);
        if (cancelled) return;
        const ready = batch.filter((p) => urls[p]).map((p) => [p, urls[p]]);
        if (ready.length) setThumbUrls((prev) => ({ ...prev, ...Object.fromEntries(ready) }));
      });
    };

    const io = new IntersectionObserver(
      (entries) => {
        let added = false;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.machineId;
          if (!id) continue;
          io.unobserve(entry.target);
          const path = `${brandId}/${id}.thumb.webp`;
          if (requestedPathsRef.current.has(path)) continue;
          requestedPathsRef.current.add(path);
          pendingPathsRef.current.add(path);
          added = true;
        }
        if (added) {
          window.clearTimeout(flushTimerRef.current);
          flushTimerRef.current = window.setTimeout(flushBatch, 16);
        }
      },
      // 목록은 창 안에서 스크롤되므로 창을 기준으로 잡아야 미리 받는 범위가 먹힌다
      { root: formRef.current?.closest('.sheet') ?? null, rootMargin: '800px 0px' },
    );
    observerRef.current = io;
    for (const el of observedElsRef.current.values()) {
      io.observe(el);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(flushTimerRef.current);
      io.disconnect();
      if (observerRef.current === io) observerRef.current = null;
    };
  }, [brandId, brandAllowed, userId, access]);

  const observeCardEl = useCallback((machineId: string, el: HTMLSpanElement | null) => {
    const prev = observedElsRef.current.get(machineId);
    if (prev && prev !== el) {
      observerRef.current?.unobserve(prev);
      observedElsRef.current.delete(machineId);
    }
    if (el) {
      observedElsRef.current.set(machineId, el);
      observerRef.current?.observe(el);
    }
  }, []);

  useEffect(() => {
    if (!brandId) {
      setCatalog([]);
      setCatalogError(null);
      setLoadingCatalog(false);
      return;
    }
    let cancelled = false;
    setCatalog([]);
    setCatalogError(null);
    setLoadingCatalog(true);
    setMachineQuery('');
    setSelectedMachineId(null);
    loadBrandCatalog(brandId)
      .then(
        (list) => {
          if (!cancelled) setCatalog(list);
        },
        () => {
          if (!cancelled) setCatalogError('머신 목록을 불러오지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.');
        },
      )
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });
    return () => {
      cancelled = true;
    };
  }, [brandId, reloadTick]);

  const groupMachines = useMemo(
    () => (brand ? catalog.filter((m) => machineMatchesGroup(m, selectedGroup) && !isMachineRegistered(m, brand.label, catalog, existing)) : []),
    [brand, catalog, selectedGroup, existing],
  );

  groupPathsRef.current = groupMachines.map((m) => `${brandId}/${m.id}.thumb.webp`);

  const seriesGroups = useMemo(() => {
    const filtered = machineQuery.trim()
      ? groupMachines.filter((m) => machineMatchesQuery(m, machineQuery))
      : groupMachines;
    const map = new Map<string, { series: string; discontinued: boolean; items: MachineCatalogEntry[] }>();
    for (const m of filtered) {
      let bucket = map.get(m.series);
      if (!bucket) {
        bucket = { series: m.series, discontinued: Boolean(m.discontinued), items: [] };
        map.set(m.series, bucket);
      } else if (!m.discontinued) {
        bucket.discontinued = false;
      }
      bucket.items.push(m);
    }
    const list = [...map.values()];
    list.sort((a, b) => Number(a.discontinued) - Number(b.discontinued));
    return list;
  }, [groupMachines, machineQuery]);

  const visibleCount = seriesGroups.reduce((sum, g) => sum + g.items.length, 0);
  const build = (v: typeof f): Exercise => ({
    id: crypto.randomUUID(),
    name: v.name.trim(),
    muscleGroup: selectedGroup,
    subpart: v.subpart.trim() || null,
    equipmentVariant: v.equipmentVariant.trim() || null,
    loadBasis: v.loadBasis,
    archived: false,
  });
  function pick(next: typeof f) {
    setF(next);
    onPick(build(next));
  }
  async function save() {
    if (savingRef.current) return;
    if (!f.name.trim()) return setErr('운동 이름을 입력하세요');
    savingRef.current = true;
    setSaving(true);
    setErr(null);
    const ex = build(f);
    try {
      await saveExercise(ex);
      onSaved(ex.id, ex.muscleGroup);
    } catch {
      /* 저장소의 공통 상태 표시줄에서 오류를 알린다. */
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }
  return (
    <Sheet title="종목 추가" onClose={onClose}>
      <div ref={formRef} style={{ display: 'grid', gap: 10 }}>
        {!prefill && (
          <div className="seg wide" role="tablist">
            <button type="button" role="tab" aria-selected={source === 'preset'} className={source === 'preset' ? 'on' : ''} onClick={() => setSource('preset')}><span className="t-cap">자주 쓰는 종목</span></button>
            <button type="button" role="tab" aria-selected={source === 'machine'} className={source === 'machine' ? 'on' : ''} onClick={() => setSource('machine')}><span className="t-cap">머신 회사</span></button>
          </div>
        )}
        {!prefill && source === 'machine' && (
          <div>
            <div className="brand-grid">
              {MACHINE_BRANDS.map((b) => (
                <button key={b.id} type="button" className={`brand-btn ${b.id === brandId ? 'on' : ''}`} onClick={() => setBrandId(b.id)}>
                  <span className="t-cap"><BrandBadge brand={b} /><b>{b.label}</b></span>
                </button>
              ))}
            </div>
            <p className="muted brand-legal">회사 이름과 로고는 각 회사의 상표이며, 이 앱은 해당 회사와 제휴하지 않았습니다.</p>
            {brand && (
              <>
                <div className="muted" style={{ fontSize: 13, margin: '10px 0 6px' }}>{brand.label} · {brand.note}</div>
                {loadingCatalog ? (
                  <p className="muted" style={{ fontSize: 13, margin: '8px 0' }}>머신 목록을 불러오는 중...</p>
                ) : catalogError ? (
                  <div className="machine-load-err" role="alert">
                    <p className="err" style={{ margin: 0 }}>{catalogError}</p>
                    <button type="button" className="btn small" onClick={() => setReloadTick((t) => t + 1)}>
                      <span className="t-cap">다시 시도</span>
                    </button>
                  </div>
                ) : groupMachines.length > 0 ? (
                  <>
                    <input
                      className="machine-search"
                      type="search"
                      value={machineQuery}
                      onChange={(e) => setMachineQuery(e.target.value)}
                      placeholder="기구명 · 영문 · 모델 검색"
                      aria-label="머신 검색"
                    />
                    {visibleCount > 0 ? (
                      <div className="machine-series-list">
                        {seriesGroups.map((sg) => (
                          <div key={sg.series} className="machine-series-group">
                            <div className="machine-series-head">
                              <span>{sg.series}</span>
                              {sg.discontinued && <span className="machine-disc-badge">단종·구형</span>}
                            </div>
                            <div className="machine-grid">
                              {sg.items.map((m) => {
                                const savedName = formatSavedMachineName(m, catalog);
                                const isOn = selectedMachineId === m.id || (selectedMachineId === null && f.name === savedName && f.equipmentVariant === brand.label);
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    className={`machine-card ${isOn ? 'on' : ''}`}
                                    onClick={() => {
                                      setSelectedMachineId(m.id);
                                      pick({ ...f, name: savedName, equipmentVariant: brand.label, loadBasis: m.loadBasis });
                                    }}
                                  >
                                    <span className="t-cap">
                                      <MachineCardVisual
                                        machine={m}
                                        brandId={brand.id}
                                        access={access}
                                        thumbUrl={thumbUrls[`${brand.id}/${m.id}.thumb.webp`]}
                                        observeEl={observeCardEl}
                                      />
                                      <b>{m.name}</b>
                                      <span>{[m.model, MODE_LABEL[m.mode], m.loadBasis === 'per_side' ? '한쪽당' : '총중량'].filter(Boolean).join(' · ')}</span>
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="muted" style={{ fontSize: 13, margin: '8px 0 0' }}>‘{machineQuery.trim()}’에 맞는 머신이 없어요. 다른 검색어로 찾거나 아래에 직접 입력하세요.</p>
                    )}
                  </>
                ) : (
                  <p className="muted" style={{ fontSize: 13, margin: 0 }}>이 부위 머신은 이미 다 등록했거나 목록에 없어요. 아래에 직접 입력하세요.</p>
                )}
                {f.equipmentVariant === brand.label && f.name && (
                  <a className="text-link" href={machinePhotoSearchUrl(brand, f.name)} target="_blank" rel="noopener noreferrer">‘{f.name}’ 실제 사진 찾아보기 ↗</a>
                )}
              </>
            )}
          </div>
        )}
        {!prefill && source === 'preset' && presets.length > 0 && (
          <div>
            <div className="chips" style={{ justifyContent: 'flex-start' }}>
              {presets.map((p) => (
                <button key={p.name + (p.equipment ?? '')} type="button" className={`chip-btn ${f.name === p.name ? 'on' : ''}`}
                  onClick={() => pick({ ...f, name: p.name, equipmentVariant: p.equipment ?? '', loadBasis: p.loadBasis })}>
                  <span className="t-cap">{p.name}{p.equipment && <span className="muted"> · {p.equipment}</span>}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {prefill && (
          <label className="field"><span>부위 *</span>
            <select value={selectedGroup} onChange={(e) => setSelectedGroup(e.target.value)}>
              {TOPSET_GROUPS.map((g) => <option key={g.code} value={g.code}>{g.label}</option>)}
            </select>
          </label>
        )}
        <label className="field"><span>운동 종류 *</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="예: 레그 프레스" /></label>
        <label className="field"><span>머신 회사 · 기구 (다른 머신, 밴드 유무 등)</span><input value={f.equipmentVariant} onChange={(e) => setF({ ...f, equipmentVariant: e.target.value })} placeholder="예: 해머 스트렝스" /></label>
        <label className="field"><span>세부 부위</span><input value={f.subpart} onChange={(e) => setF({ ...f, subpart: e.target.value })} /></label>
        <label className="field"><span>중량 기준 *</span>
          <select value={f.loadBasis} onChange={(e) => setF({ ...f, loadBasis: e.target.value as LoadBasis })}>
            <option value="total">총중량</option>
            <option value="per_side">한쪽당 중량</option>
          </select>
        </label>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>기구나 중량 기준이 다르면 별도 종목으로 등록해야 그래프에서 섞이지 않습니다.</p>
        {err && <span className="err">{err}</span>}
        <button type="button" className="btn primary block" disabled={saving} onClick={save}><span className="t-cap">{saving ? '저장 중…' : '종목 저장'}</span></button>
      </div>
    </Sheet>
  );
}

function TopSetForm({ ex: given, initial, isDraft = false, onClose, onSaved }: {
  ex: Exercise;
  initial: TopSet | null;
  /** 아직 저장하지 않은 종목: 기록을 저장할 때 종목도 함께 만든다 */
  isDraft?: boolean;
  onClose: () => void;
  onSaved?: (exerciseId: string) => void;
}) {
  const { today, saveExercise, saveTopSet, deleteTopSet } = useStore();
  const [basis, setBasis] = useState(given.loadBasis);
  const ex = { ...given, loadBasis: basis };
  const exSaved = useRef(!isDraft);
  const [busy, setBusy] = useState(false);
  const done = () => (onSaved ? onSaved(ex.id) : onClose());
  // 종목은 저장됐는데 기록만 실패했을 때, 다시 눌러도 종목이 두 번 생기지 않게 한다
  async function ensureExercise() {
    if (exSaved.current) return;
    await saveExercise(ex);
    exSaved.current = true;
  }
  async function attempt(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    await task().then(done, () => setBusy(false));
  }
  const [f, setF] = useState({
    id: initial?.id ?? crypto.randomUUID(),
    localDate: initial?.localDate ?? today,
    loadKg: initial ? String(initial.loadKg) : '',
    reps: initial ? String(initial.reps) : '',
    loadNote: initial?.loadNote ?? '',
    memo: initial?.memo ?? '',
  });
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (!isDateKey(f.localDate)) return setErr('날짜를 확인하세요');
    const v = parseSet(f.loadKg, f.reps);
    if (typeof v === 'string') return setErr(v);
    setErr(null);
    const set: TopSet = {
      id: f.id, exerciseId: ex.id, localDate: f.localDate, loadKg: v.kg, reps: v.reps,
      loadNote: f.loadNote.trim() || null, memo: f.memo.trim() || null, version: initial?.version ?? 1,
    };
    await attempt(async () => {
      await ensureExercise();
      await saveTopSet(set, !initial, ex);
    });
  }
  return (
    <Sheet title={`${initial ? '기록 수정' : '기록 추가'} · ${exTitle(ex)}`} onClose={onClose}>
      <div style={{ display: 'grid', gap: 10 }}>
        {isDraft && (
          <div className="seg wide" role="group" aria-label="중량 기준">
            {(['total', 'per_side'] as const).map((b) => (
              <button key={b} type="button" aria-pressed={basis === b} className={basis === b ? 'on' : ''} disabled={exSaved.current} onClick={() => setBasis(b)}><span className="t-cap">{basisLabel(b)}</span></button>
            ))}
          </div>
        )}
        <label className="field"><span>날짜</span><input type="date" value={f.localDate} onChange={(e) => setF({ ...f, localDate: e.target.value })} /></label>
        <div className="set-row">
          <label className="field"><span>중량 · {basisLabel(ex.loadBasis)}</span>
            <span className="input-unit"><NumInput decimal className="num" value={f.loadKg} onChange={(e) => setF({ ...f, loadKg: e.target.value })} autoFocus /><em>kg</em></span>
          </label>
          <label className="field"><span>성공 횟수</span>
            <span className="input-unit"><NumInput className="num" value={f.reps} onChange={(e) => setF({ ...f, reps: e.target.value })} /><em>회</em></span>
          </label>
        </div>
        <label className="field"><span>중량 표기 (선택)</span><input value={f.loadNote} onChange={(e) => setF({ ...f, loadNote: e.target.value })} placeholder="예: 40kg × 양쪽" /></label>
        <label className="field"><span>메모 (선택)</span><input value={f.memo} onChange={(e) => setF({ ...f, memo: e.target.value })} /></label>
        {err && <span className="err">{err}</span>}
        <div className="form-actions" style={{ justifyContent: initial || isDraft ? 'space-between' : 'flex-end' }}>
          {initial && <button className="btn danger ghost" onClick={() => deleteTopSet(initial).then(onClose, () => {})}><span className="t-cap">삭제</span></button>}
          {isDraft && <button className="btn ghost" disabled={busy} onClick={() => attempt(ensureExercise)}><span className="t-cap">종목만 저장</span></button>}
          <button className="btn primary" disabled={busy} onClick={save}><span className="t-cap">저장</span></button>
        </div>
      </div>
    </Sheet>
  );
}
