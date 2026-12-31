import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandBadge, MachineIcon } from '../../components/MachineIcon';
import { Sheet } from '../../components/ui';
import { rpcErrorKo } from '../../data/authErrors';
import { cloud, type GymMachine, type GymMachineInput } from '../../data/cloud';
import { isBrandPhotoEnabled, requestMachinePhotoUrls, type MachinePhotoAccess } from '../../data/machinePhotos';
import {
  formatSavedMachineName,
  loadBrandCatalog,
  MACHINE_BRANDS,
  machineMatchesGroup,
  machineMatchesQuery,
  MODE_LABEL,
  type MachineCatalogEntry,
} from '../../domain/machines';
import { TOPSET_GROUPS } from '../../domain/muscles';
import { containsProfanity, WORD_FILTER_ERROR } from '../../domain/wordFilter';

const MAX_MACHINES_PER_GYM = 500;

export function MachineBulkAddSheet({
  gymId,
  existingMachines,
  access,
  userId,
  onAdded,
  onClose,
}: {
  gymId: string;
  existingMachines: GymMachine[];
  access: MachinePhotoAccess;
  userId: string | null;
  onAdded: (added: GymMachine[]) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'brand' | 'custom'>('brand');
  const [brandId, setBrandId] = useState<string | null>(null);
  const [pickingBrand, setPickingBrand] = useState(true);
  const [catalog, setCatalog] = useState<MachineCatalogEntry[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogErr, setCatalogErr] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Map<string, GymMachineInput>>(() => new Map());

  const [customName, setCustomName] = useState('');
  const [customGroup, setCustomGroup] = useState(TOPSET_GROUPS[0].code);
  const [customLabel, setCustomLabel] = useState('');
  const [customBrandId, setCustomBrandId] = useState('');
  const [customGuide, setCustomGuide] = useState('');

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErrs, setFieldErrs] = useState<{ name?: string; label?: string; guide?: string }>({});

  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const observerRef = useRef<IntersectionObserver | null>(null);
  const observedElsRef = useRef(new Map<string, HTMLSpanElement>());
  const requestedPathsRef = useRef(new Set<string>());
  const pendingPathsRef = useRef(new Set<string>());
  const flushTimerRef = useRef<number | undefined>(undefined);
  const sheetBodyRef = useRef<HTMLDivElement>(null);

  const brand = MACHINE_BRANDS.find((b) => b.id === brandId) ?? null;
  const brandAllowed = Boolean(brand && isBrandPhotoEnabled(access, brand.id));

  const existingCatalogIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of existingMachines) {
      if (m.machineId) ids.add(m.machineId);
    }
    return ids;
  }, [existingMachines]);

  useEffect(() => {
    if (!brandId) {
      setCatalog([]);
      setCatalogErr(null);
      setLoadingCatalog(false);
      return;
    }
    let cancelled = false;
    setCatalog([]);
    setCatalogErr(null);
    setLoadingCatalog(true);
    setQuery('');
    setGroupFilter('all');
    loadBrandCatalog(brandId)
      .then(
        (list) => {
          if (!cancelled) setCatalog(list);
        },
        () => {
          if (!cancelled) setCatalogErr('기구 목록을 불러오지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.');
        },
      )
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });
    return () => {
      cancelled = true;
    };
  }, [brandId, reloadTick]);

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
      const batch = [...pendingPathsRef.current].slice(0, 40);
      for (const p of batch) pendingPathsRef.current.delete(p);
      if (batch.length === 0) return;
      queue = queue.then(async () => {
        if (cancelled) return;
        const urls = await requestMachinePhotoUrls(batch, userId, access);
        if (cancelled) return;
        const ready = batch.filter((p) => urls[p]).map((p) => [p, urls[p]]);
        if (ready.length) setThumbUrls((prev) => ({ ...prev, ...Object.fromEntries(ready) }));
        if (pendingPathsRef.current.size > 0) flushBatch();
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
      { root: sheetBodyRef.current?.closest('.sheet') ?? null, rootMargin: '600px 0px' },
    );
    observerRef.current = io;
    for (const el of observedElsRef.current.values()) io.observe(el);

    return () => {
      cancelled = true;
      window.clearTimeout(flushTimerRef.current);
      io.disconnect();
      if (observerRef.current === io) observerRef.current = null;
    };
  }, [brandId, brandAllowed, userId, access]);

  const observeEl = useCallback((machineId: string, el: HTMLSpanElement | null) => {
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

  const seriesGroups = useMemo(() => {
    const byGroup = groupFilter === 'all' ? catalog : catalog.filter((m) => machineMatchesGroup(m, groupFilter));
    const filtered = query.trim() ? byGroup.filter((m) => machineMatchesQuery(m, query)) : byGroup;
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
  }, [catalog, groupFilter, query]);

  const visibleCount = seriesGroups.reduce((sum, g) => sum + g.items.length, 0);

  function toggleCatalogMachine(m: MachineCatalogEntry) {
    if (!brand || existingCatalogIds.has(m.id)) return;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(m.id)) {
        next.delete(m.id);
      } else {
        const savedName = formatSavedMachineName(m, catalog).slice(0, 60);
        next.set(m.id, {
          name: savedName,
          brandId: brand.id,
          machineId: m.id,
          muscleGroup: groupFilter !== 'all' && m.groups.includes(groupFilter) ? groupFilter : m.groups[0] ?? null,
        });
      }
      return next;
    });
  }

  async function submitBulk() {
    if (busy || selected.size === 0) return;
    if (existingMachines.length + selected.size > MAX_MACHINES_PER_GYM) {
      setErr(`기구는 헬스장당 최대 ${MAX_MACHINES_PER_GYM}대까지 넣을 수 있습니다.`);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const added = await cloud.addGymMachines(gymId, [...selected.values()]);
      onAdded(added);
    } catch (e) {
      setErr(rpcErrorKo(e));
      setBusy(false);
    }
  }

  async function submitCustom(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmedName = customName.trim();
    const trimmedLabel = customLabel.trim();
    const nextFieldErrs: { name?: string; label?: string; guide?: string } = {};
    if (!trimmedName) nextFieldErrs.name = '기구 이름을 입력해 주세요.';
    else if (trimmedName.length > 60) nextFieldErrs.name = '기구 이름은 60자 이하로 입력해 주세요.';
    else if (containsProfanity(trimmedName)) nextFieldErrs.name = WORD_FILTER_ERROR;

    if (trimmedLabel.length > 20) nextFieldErrs.label = '번호나 자리는 20자 이하로 입력해 주세요.';
    else if (trimmedLabel && containsProfanity(trimmedLabel)) nextFieldErrs.label = WORD_FILTER_ERROR;

    if (customGuide.length > 2000) nextFieldErrs.guide = '운동 방법은 2,000자 이하로 입력해 주세요.';
    else if (customGuide.trim() && containsProfanity(customGuide)) nextFieldErrs.guide = WORD_FILTER_ERROR;

    if (Object.keys(nextFieldErrs).length > 0) {
      setFieldErrs(nextFieldErrs);
      setErr(null);
      return;
    }
    setFieldErrs({});
    setBusy(true);
    setErr(null);
    try {
      const added = await cloud.addGymMachine(gymId, {
        name: trimmedName,
        muscleGroup: customGroup,
        brandId: customBrandId || null,
        label: trimmedLabel,
        guide: customGuide,
      });
      onAdded([added]);
    } catch (errVal) {
      setErr(rpcErrorKo(errVal));
      setBusy(false);
    }
  }

  return (
    <Sheet title="기구 더하기" onClose={onClose}>
      <div ref={sheetBodyRef} className="gym-sheet" style={{ display: 'grid', gap: 10 }}>
        <div className="seg wide" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'brand'}
            className={tab === 'brand' ? 'on' : ''}
            onClick={() => { setTab('brand'); setErr(null); }}
          >
            <span className="t-cap">회사 라인업</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'custom'}
            className={tab === 'custom' ? 'on' : ''}
            onClick={() => { setTab('custom'); setErr(null); }}
          >
            <span className="t-cap">직접 적기</span>
          </button>
        </div>

        {tab === 'brand' ? (
          <>
            {!brand || pickingBrand ? (
              <>
                <div className="brand-grid">
                  {MACHINE_BRANDS.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={`brand-btn ${b.id === brandId ? 'on' : ''}`}
                      onClick={() => {
                        setBrandId(b.id);
                        setPickingBrand(false);
                      }}
                    >
                      <span className="t-cap">
                        <BrandBadge brand={b} />
                        <b>{b.label}</b>
                      </span>
                    </button>
                  ))}
                </div>
                <p className="muted brand-legal">회사 이름과 로고는 각 회사의 상표이며, 이 앱은 해당 회사와 제휴하지 않았습니다.</p>
              </>
            ) : (
              <>
                <div className="gym-brand-bar">
                  <span className="gym-brand-picked">{brand.label}</span>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => setPickingBrand(true)}
                  >
                    <span className="t-cap">회사 바꾸기</span>
                  </button>
                </div>

                {loadingCatalog ? (
                  <p className="muted" style={{ fontSize: 14, margin: '8px 0' }}>불러오는 중…</p>
                ) : catalogErr ? (
                  <div className="machine-load-err" role="alert">
                    <p className="err" style={{ margin: 0 }}>{catalogErr}</p>
                    <button type="button" className="btn small" onClick={() => setReloadTick((t) => t + 1)}>
                      <span className="t-cap">다시 시도</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="tabs" role="tablist" aria-label="부위 필터">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={groupFilter === 'all'}
                        className={`tab ${groupFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setGroupFilter('all')}
                      >
                        <span className="t-cap">전체</span>
                      </button>
                      {TOPSET_GROUPS.map((g) => (
                        <button
                          key={g.code}
                          type="button"
                          role="tab"
                          aria-selected={groupFilter === g.code}
                          className={`tab ${groupFilter === g.code ? 'active' : ''}`}
                          onClick={() => setGroupFilter(g.code)}
                        >
                          <span className="t-cap">{g.label}</span>
                        </button>
                      ))}
                    </div>

                    <input
                      className="machine-search"
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="기구 이름 · 모델 검색"
                      aria-label="라인업 기구 검색"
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
                                const already = existingCatalogIds.has(m.id);
                                const isChecked = selected.has(m.id);
                                const thumbUrl = thumbUrls[`${brand.id}/${m.id}.thumb.webp`];
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    disabled={already}
                                    aria-pressed={already ? undefined : isChecked}
                                    className={`machine-card ${isChecked ? 'on' : ''}${already ? ' gym-already' : ''}`}
                                    onClick={() => toggleCatalogMachine(m)}
                                  >
                                    <span className="t-cap">
                                      <BulkMachineThumb
                                        machine={m}
                                        allowed={brandAllowed}
                                        thumbUrl={thumbUrl}
                                        observeEl={observeEl}
                                      />
                                      <b>{m.name}</b>
                                      <span>
                                        {already
                                          ? '이미 넣음'
                                          : isChecked
                                            ? '선택됨'
                                            : [m.model, MODE_LABEL[m.mode]].filter(Boolean).join(' · ')}
                                      </span>
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="muted" style={{ fontSize: 14, margin: '6px 0' }}>
                        조건에 맞는 기구가 없습니다.
                      </p>
                    )}
                  </>
                )}
              </>
            )}

            {err && <p className="err" role="alert" style={{ margin: 0 }}>{err}</p>}

            <div className="gym-sheet-sticky">
              <button
                type="button"
                className="btn primary block"
                disabled={busy || selected.size === 0}
                onClick={submitBulk}
              >
                <span className="t-cap">
                  {busy
                    ? '넣는 중…'
                    : selected.size > 0
                      ? `${selected.size}대 넣기`
                      : '기구를 고르세요'}
                </span>
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submitCustom} style={{ display: 'grid', gap: 10 }}>
            <label className="field">
              <span>기구 이름 *</span>
              <input
                className={fieldErrs.name ? 'invalid' : undefined}
                aria-invalid={fieldErrs.name ? true : undefined}
                value={customName}
                maxLength={60}
                onChange={(e) => {
                  setCustomName(e.target.value);
                  if (fieldErrs.name) setFieldErrs((prev) => ({ ...prev, name: undefined }));
                }}
                placeholder="예: 스미스 머신"
              />
            </label>
            {fieldErrs.name && <span className="err" role="alert">{fieldErrs.name}</span>}
            <label className="field">
              <span>부위 *</span>
              <select value={customGroup} onChange={(e) => setCustomGroup(e.target.value)}>
                {TOPSET_GROUPS.map((g) => (
                  <option key={g.code} value={g.code}>{g.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>번호나 자리 (선택)</span>
              <input
                className={fieldErrs.label ? 'invalid' : undefined}
                aria-invalid={fieldErrs.label ? true : undefined}
                value={customLabel}
                maxLength={20}
                onChange={(e) => {
                  setCustomLabel(e.target.value);
                  if (fieldErrs.label) setFieldErrs((prev) => ({ ...prev, label: undefined }));
                }}
                placeholder="예: 2번, 2층 창가"
              />
            </label>
            {fieldErrs.label && <span className="err" role="alert">{fieldErrs.label}</span>}
            <label className="field">
              <span>회사 (선택)</span>
              <select value={customBrandId} onChange={(e) => setCustomBrandId(e.target.value)}>
                <option value="">선택 안 함</option>
                {MACHINE_BRANDS.map((b) => (
                  <option key={b.id} value={b.id}>{b.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>운동 방법 (선택 · {customGuide.length}/2,000자)</span>
              <textarea
                className={fieldErrs.guide ? 'invalid' : undefined}
                aria-invalid={fieldErrs.guide ? true : undefined}
                value={customGuide}
                maxLength={2000}
                onChange={(e) => {
                  setCustomGuide(e.target.value);
                  if (fieldErrs.guide) setFieldErrs((prev) => ({ ...prev, guide: undefined }));
                }}
                placeholder="세팅, 동작, 주의할 점을 적어 주세요"
              />
            </label>
            {fieldErrs.guide && <span className="err" role="alert">{fieldErrs.guide}</span>}
            {err && <p className="err" role="alert" style={{ margin: 0 }}>{err}</p>}
            <button type="submit" className="btn primary block" disabled={busy || !customName.trim()}>
              <span className="t-cap">{busy ? '넣는 중…' : '기구 더하기'}</span>
            </button>
          </form>
        )}
      </div>
    </Sheet>
  );
}

function BulkMachineThumb({
  machine,
  allowed,
  thumbUrl,
  observeEl,
}: {
  machine: MachineCatalogEntry;
  allowed: boolean;
  thumbUrl?: string;
  observeEl: (machineId: string, el: HTMLSpanElement | null) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [prevUrl, setPrevUrl] = useState(thumbUrl);
  if (prevUrl !== thumbUrl) {
    setPrevUrl(thumbUrl);
    setFailed(false);
  }
  const setRef = useCallback(
    (el: HTMLSpanElement | null) => observeEl(machine.id, el),
    [machine.id, observeEl],
  );
  if (!allowed) return <MachineIcon name={machine.name} />;
  return (
    <span ref={setRef} className="machine-thumb-box" data-machine-id={machine.id}>
      {thumbUrl && !failed ? (
        <img src={thumbUrl} alt="" decoding="async" onError={() => setFailed(true)} />
      ) : (
        <MachineIcon name={machine.name} />
      )}
    </span>
  );
}
