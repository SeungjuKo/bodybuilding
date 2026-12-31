import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { MachineIcon } from '../../components/MachineIcon';
import { MorphIcon, useMorphConfirm } from '../../components/MorphIcon';
import { BlockOwnerSheet, MoreMenu, ReportSheet } from '../../components/ReportSheet';
import { PageHead } from '../../components/ui';
import { rpcErrorKo } from '../../data/authErrors';
import { cloud, type GymMachine, type GymOverview } from '../../data/cloud';
import {
  emptyMachinePhotoAccess,
  isBrandPhotoEnabled,
  loadMachinePhotoAccess,
  requestMachinePhotoUrls,
  type MachinePhotoAccess,
} from '../../data/machinePhotos';
import { useStore } from '../../data/store';
import { TOPSET_GROUPS } from '../../domain/muscles';
import { isBlockedOnEdit, maskProfanity, WORD_FILTER_ERROR } from '../../domain/wordFilter';
import { brandById, copyTextResult, createLatestRequestGuard, gymGroupLabel, gymUrl, matchesGymMachine, shareGymLinkResult } from './gymHelpers';
import { MachineBulkAddSheet } from './MachineBulkAddSheet';
import { MachineDetailSheet } from './MachineDetailSheet';

export function GymDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { mode, userId } = useStore();

  const [overview, setOverview] = useState<GymOverview | null | undefined>(undefined);
  const [machines, setMachines] = useState<GymMachine[]>([]);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const [group, setGroup] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [access, setAccess] = useState<MachinePhotoAccess>(emptyMachinePhotoAccess);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

  const [selectedMachine, setSelectedMachine] = useState<GymMachine | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [reportReady, setReportReady] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);

  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [renameErr, setRenameErr] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const shareMorph = useMorphConfirm();
  const codeMorph = useMorphConfirm();

  const observerRef = useRef<IntersectionObserver | null>(null);
  const observedElsRef = useRef(new Map<string, HTMLSpanElement>());
  const requestedPathsRef = useRef(new Set<string>());
  const pendingPathsRef = useRef(new Set<string>());
  const flushTimerRef = useRef<number | undefined>(undefined);
  const loadGuardRef = useRef(createLatestRequestGuard());

  useEffect(() => {
    let cancelled = false;
    loadMachinePhotoAccess(userId).then((acc) => {
      if (!cancelled) setAccess(acc);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    setSelectedMachine(null);
    setAddOpen(false);
    setReportOpen(false);
    setBlockOpen(false);
    setRenaming(false);
    setRenameErr(null);
    setMsg(null);
    setErrMsg(null);
  }, [id]);

  const load = useCallback(async () => {
    const ticket = loadGuardRef.current.next();
    if (mode !== 'supabase') return;
    setLoadErr(null);
    setOverview(undefined);
    setMachines([]);
    setInviteCode(null);
    setReportReady(false);
    try {
      const list = await cloud.gymOverview();
      if (!loadGuardRef.current.isCurrent(ticket)) return;
      const found = list.find((g) => g.gymId === id) ?? null;
      if (!found) {
        setOverview(null);
        setMachines([]);
        setInviteCode(null);
        return;
      }
      const [ms, code, canReport] = await Promise.all([
        cloud.gymMachines(id),
        found.isOwner ? cloud.gymInviteCode(id) : Promise.resolve(null),
        found.isOwner ? Promise.resolve(false) : cloud.contentReportReady(),
      ]);
      if (!loadGuardRef.current.isCurrent(ticket)) return;
      setOverview(found);
      setRenameText(found.name);
      setMachines(ms);
      setInviteCode(code);
      setReportReady(canReport);
    } catch (e) {
      if (!loadGuardRef.current.isCurrent(ticket)) return;
      setLoadErr(rpcErrorKo(e));
    }
  }, [id, mode]);

  useEffect(() => {
    void load();
    return () => {
      loadGuardRef.current.invalidate();
    };
  }, [load]);

  useEffect(() => {
    setThumbUrls({});
    requestedPathsRef.current.clear();
    pendingPathsRef.current.clear();
    window.clearTimeout(flushTimerRef.current);

    if (typeof IntersectionObserver === 'undefined') {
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
          const path = (entry.target as HTMLElement).dataset.photoPath;
          if (!path) continue;
          io.unobserve(entry.target);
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
      { rootMargin: '600px 0px' },
    );
    observerRef.current = io;
    for (const el of observedElsRef.current.values()) io.observe(el);

    return () => {
      cancelled = true;
      window.clearTimeout(flushTimerRef.current);
      io.disconnect();
      if (observerRef.current === io) observerRef.current = null;
    };
  }, [userId, access, id]);

  const observeThumb = useCallback((rowId: string, el: HTMLSpanElement | null) => {
    const prev = observedElsRef.current.get(rowId);
    if (prev && prev !== el) {
      observerRef.current?.unobserve(prev);
      observedElsRef.current.delete(rowId);
    }
    if (el) {
      observedElsRef.current.set(rowId, el);
      observerRef.current?.observe(el);
    }
  }, []);

  const filtered = useMemo(
    () => machines.filter((m) => matchesGymMachine(m, query, group)),
    [machines, query, group],
  );

  if (mode !== 'supabase') {
    return (
      <>
        <PageHead back="/more" title="헬스장" />
        <section className="card">
          <p className="muted" style={{ margin: 0 }}>로그인한 뒤 이용할 수 있습니다.</p>
        </section>
      </>
    );
  }

  if (loadErr) {
    return (
      <>
        <PageHead back="/gyms" title="헬스장" />
        <section className="card">
          <div className="gym-state-box" role="alert">
            <p className="err" style={{ margin: 0 }}>{loadErr}</p>
            <button type="button" className="btn small" onClick={load}>
              <span className="t-cap">다시 시도</span>
            </button>
          </div>
        </section>
      </>
    );
  }

  if (overview === undefined) {
    return (
      <>
        <PageHead back="/gyms" title="헬스장" />
        <div className="center muted">불러오는 중…</div>
      </>
    );
  }

  if (overview === null) {
    return (
      <>
        <PageHead back="/gyms" title="헬스장" />
        <section className="card">
          <p className="err" style={{ margin: 0 }}>헬스장을 찾을 수 없습니다.</p>
        </section>
      </>
    );
  }

  const isOwner = overview.isOwner;
  const shownGymName = isOwner ? overview.name : maskProfanity(overview.name);

  async function handleRename(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = renameText.trim();
    if (!trimmed || busyAction) return;
    if (isBlockedOnEdit(trimmed, overview?.name)) {
      setRenameErr(WORD_FILTER_ERROR);
      return;
    }
    setBusyAction(true);
    setRenameErr(null);
    setErrMsg(null);
    setMsg(null);
    try {
      await cloud.renameGym(id, trimmed);
      setOverview((prev) => (prev ? { ...prev, name: trimmed } : prev));
      setRenaming(false);
      setMsg('헬스장 이름을 바꿨습니다.');
    } catch (errVal) {
      setErrMsg(rpcErrorKo(errVal));
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRegenerateCode() {
    if (busyAction) return;
    if (!confirm('초대 코드를 새로 만들까요? 이전 링크와 코드는 더 이상 쓸 수 없습니다.')) return;
    setBusyAction(true);
    setErrMsg(null);
    setMsg(null);
    try {
      const nextCode = await cloud.regenerateGymCode(id);
      setInviteCode(nextCode);
      setMsg('새 초대 코드를 만들었습니다.');
    } catch (errVal) {
      setErrMsg(rpcErrorKo(errVal));
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteGym() {
    if (busyAction) return;
    if (!confirm('헬스장을 지울까요? 모든 회원에게서 사라집니다.')) return;
    setBusyAction(true);
    setErrMsg(null);
    try {
      await cloud.deleteGym(id);
      nav('/gyms', { replace: true });
    } catch (errVal) {
      setErrMsg(rpcErrorKo(errVal));
      setBusyAction(false);
    }
  }

  async function handleLeaveGym() {
    if (busyAction) return;
    if (!confirm('이 헬스장에서 나갈까요?')) return;
    setBusyAction(true);
    setErrMsg(null);
    try {
      await cloud.leaveGym(id);
      nav('/gyms', { replace: true });
    } catch (errVal) {
      setErrMsg(rpcErrorKo(errVal));
      setBusyAction(false);
    }
  }

  return (
    <div className="gym-page">
      <PageHead
        back="/gyms"
        title={shownGymName}
        right={
          isOwner ? (
            <button type="button" className="btn small primary" onClick={() => setAddOpen(true)}>
              <span className="t-cap">기구 더하기</span>
            </button>
          ) : reportReady ? (
            <MoreMenu
              label="헬스장 더보기"
              items={[
                { label: '신고', onClick: () => setReportOpen(true) },
                { label: '헬스장 주인 차단', danger: true, onClick: () => setBlockOpen(true) },
              ]}
            />
          ) : undefined
        }
      />

      <p className="muted num gym-summary-line">
        기구 {machines.length}대{isOwner ? ` · 회원 ${overview.memberCount}명` : ''}
      </p>

      <div className="tabs" role="tablist" aria-label="운동 부위">
        <button
          type="button"
          role="tab"
          aria-selected={group === 'all'}
          className={`tab ${group === 'all' ? 'active' : ''}`}
          onClick={() => setGroup('all')}
        >
          <span className="t-cap">전체</span>
        </button>
        {TOPSET_GROUPS.map((g) => (
          <button
            key={g.code}
            type="button"
            role="tab"
            aria-selected={group === g.code}
            className={`tab ${group === g.code ? 'active' : ''}`}
            onClick={() => setGroup(g.code)}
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
        placeholder="기구 이름 · 번호 · 회사 검색"
        aria-label="기구 검색"
      />

      {machines.length === 0 ? (
        <section className="card">
          <div className="empty">
            등록된 기구가 없습니다.{isOwner ? ' 위 단추로 기구를 더해 보세요.' : ''}
          </div>
        </section>
      ) : filtered.length === 0 ? (
        <section className="card">
          <div className="empty">검색 조건에 맞는 기구가 없습니다.</div>
        </section>
      ) : (
        <div className="gym-machine-list">
          {filtered.map((m) => {
            const photoPath =
              m.brandId && m.machineId && isBrandPhotoEnabled(access, m.brandId)
                ? `${m.brandId}/${m.machineId}.thumb.webp`
                : null;
            return (
              <GymMachineRow
                key={m.id}
                machine={m}
                maskText={!isOwner}
                photoPath={photoPath}
                thumbUrl={photoPath ? thumbUrls[photoPath] : undefined}
                observeEl={observeThumb}
                onSelect={setSelectedMachine}
              />
            );
          })}
        </div>
      )}

      {isOwner ? (
        <>
          <div className="section-title">초대</div>
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="gym-invite-code-line">
              <span className="muted">초대 코드</span>
              <b className="num" style={{ userSelect: 'all' }}>{inviteCode ?? '—'}</b>
            </div>
            <div className="gym-btn-row">
              <button
                type="button"
                className="btn primary"
                disabled={!inviteCode || busyAction}
                onClick={() => inviteCode && shareGymLinkResult(gymUrl(inviteCode), `${shownGymName} 헬스장 초대`).then(
                  (r) => { setMsg(r.message); if (r.ok) shareMorph.trigger(); },
                  () => setErrMsg('공유하지 못했습니다.'),
                )}
              >
                <span className="t-cap">
                  <MorphIcon name={shareMorph.confirmed ? 'check' : 'share'} size={15} />
                  <span>링크 공유</span>
                </span>
                <span className="sr-only" aria-live="polite">{shareMorph.confirmed ? '링크 준비 완료' : ''}</span>
              </button>
              <button
                type="button"
                className="btn"
                disabled={!inviteCode || busyAction}
                onClick={() => inviteCode && copyTextResult(inviteCode, '초대 코드를 복사했습니다.').then(
                  (r) => { setMsg(r.message); if (r.ok) codeMorph.trigger(); },
                )}
              >
                <span className="t-cap">
                  <MorphIcon name={codeMorph.confirmed ? 'check' : 'copy'} size={15} />
                  <span>코드 복사</span>
                </span>
                <span className="sr-only" aria-live="polite">{codeMorph.confirmed ? '초대 코드 복사됨' : ''}</span>
              </button>
            </div>
            <button
              type="button"
              className="btn small ghost"
              disabled={busyAction}
              onClick={handleRegenerateCode}
            >
              <span className="t-cap">코드 새로 만들기</span>
            </button>
          </section>

          <div className="section-title">헬스장 관리</div>
          <section className="card" style={{ display: 'grid', gap: 10 }}>
            {renaming ? (
              <form onSubmit={handleRename} style={{ display: 'grid', gap: 8 }}>
                <label className="field">
                  <span>헬스장 이름</span>
                  <input
                    className={renameErr ? 'invalid' : undefined}
                    aria-invalid={renameErr ? true : undefined}
                    value={renameText}
                    maxLength={40}
                    onChange={(e) => {
                      setRenameText(e.target.value);
                      if (renameErr) setRenameErr(null);
                    }}
                  />
                </label>
                {renameErr && <span className="err" role="alert">{renameErr}</span>}
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busyAction}
                    onClick={() => {
                      setRenameText(overview.name);
                      setRenameErr(null);
                      setRenaming(false);
                    }}
                  >
                    <span className="t-cap">취소</span>
                  </button>
                  <button type="submit" className="btn primary" disabled={busyAction || !renameText.trim()}>
                    <span className="t-cap">{busyAction ? '저장 중…' : '저장'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="btn"
                disabled={busyAction}
                onClick={() => {
                  setRenameText(overview.name);
                  setRenameErr(null);
                  setRenaming(true);
                }}
              >
                <span className="t-cap">이름 바꾸기</span>
              </button>
            )}
            <button
              type="button"
              className="btn danger ghost"
              disabled={busyAction}
              onClick={handleDeleteGym}
            >
              <span className="t-cap">헬스장 지우기</span>
            </button>
          </section>
        </>
      ) : (
        <section className="card" style={{ display: 'grid', gap: 8 }}>
          <button
            type="button"
            className="btn danger ghost"
            disabled={busyAction}
            onClick={handleLeaveGym}
          >
            <span className="t-cap">나가기</span>
          </button>
        </section>
      )}

      {msg && <p className="muted" role="status">{msg}</p>}
      {errMsg && <p className="err" role="alert">{errMsg}</p>}

      {selectedMachine && (
        <MachineDetailSheet
          gymId={id}
          machine={selectedMachine}
          isOwner={isOwner}
          canReport={!isOwner && reportReady}
          access={access}
          userId={userId}
          initialPhotoUrl={
            selectedMachine.brandId && selectedMachine.machineId
              ? thumbUrls[`${selectedMachine.brandId}/${selectedMachine.machineId}.thumb.webp`]
              : undefined
          }
          onUpdated={(next) => {
            setMachines((prev) => prev.map((m) => (m.id === next.id ? next : m)));
            setSelectedMachine(next);
          }}
          onDeleted={(deletedId) => {
            setMachines((prev) => prev.filter((m) => m.id !== deletedId));
            setSelectedMachine(null);
          }}
          onLeftGym={() => nav('/gyms', { replace: true })}
          onClose={() => setSelectedMachine(null)}
        />
      )}

      {reportOpen && (
        <ReportSheet
          title="헬스장 신고"
          targetLabel={shownGymName}
          onSubmit={(reason, detail) => cloud.reportGym(id, reason, detail)}
          onClose={() => setReportOpen(false)}
        />
      )}

      {blockOpen && (
        <BlockOwnerSheet
          title="헬스장 주인 차단"
          question={`‘${shownGymName}’ 헬스장의 주인을 차단하고 나갈까요?`}
          effects={[
            '이 헬스장에서 즉시 나가게 됩니다.',
            '같은 사람이 주인인 다른 헬스장이나 방장인 그룹에서도 함께 나갑니다.',
            '차단한 사람의 초대 코드로는 다시 들어갈 수 없습니다.',
            '서로의 기록 공유와 댓글도 함께 끊어집니다.',
            '설정 > 차단한 사람에서 언제든 차단을 해제할 수 있습니다.',
          ]}
          onConfirm={async () => {
            await cloud.blockGymOwner(id);
            nav('/gyms', { replace: true });
          }}
          onClose={() => setBlockOpen(false)}
        />
      )}

      {addOpen && (
        <MachineBulkAddSheet
          gymId={id}
          existingMachines={machines}
          access={access}
          userId={userId}
          onAdded={(added) => {
            setMachines((prev) => [...prev, ...added]);
            setAddOpen(false);
          }}
          onClose={() => setAddOpen(false)}
        />
      )}
    </div>
  );
}

const GymMachineRow = memo(function GymMachineRow({
  machine,
  maskText = false,
  photoPath,
  thumbUrl,
  observeEl,
  onSelect,
}: {
  machine: GymMachine;
  maskText?: boolean;
  photoPath: string | null;
  thumbUrl?: string;
  observeEl: (rowId: string, el: HTMLSpanElement | null) => void;
  onSelect: (machine: GymMachine) => void;
}) {
  const brand = brandById(machine.brandId);
  const shownName = maskText ? maskProfanity(machine.name) : machine.name;
  const shownLabel = machine.label ? (maskText ? maskProfanity(machine.label) : machine.label) : null;
  const subParts = [
    shownLabel,
    brand?.label ?? null,
    gymGroupLabel(machine.muscleGroup) || null,
  ].filter(Boolean);

  return (
    <button
      type="button"
      className="gym-machine-row"
      data-tactile=""
      onClick={() => onSelect(machine)}
    >
      <GymMachineThumb
        rowId={machine.id}
        name={machine.name}
        photoPath={photoPath}
        thumbUrl={thumbUrl}
        observeEl={observeEl}
      />
      <span className="gym-machine-info">
        <span className="gym-machine-name">{shownName}</span>
        {subParts.length > 0 && (
          <span className="gym-machine-sub">{subParts.join(' · ')}</span>
        )}
      </span>
      <span className="gym-machine-chev" aria-hidden="true">›</span>
    </button>
  );
});

function GymMachineThumb({
  rowId,
  name,
  photoPath,
  thumbUrl,
  observeEl,
}: {
  rowId: string;
  name: string;
  photoPath: string | null;
  thumbUrl?: string;
  observeEl: (rowId: string, el: HTMLSpanElement | null) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [prevUrl, setPrevUrl] = useState(thumbUrl);
  if (prevUrl !== thumbUrl) {
    setPrevUrl(thumbUrl);
    setFailed(false);
  }
  const setRef = useCallback(
    (el: HTMLSpanElement | null) => observeEl(rowId, el),
    [rowId, observeEl],
  );
  if (!photoPath) {
    return (
      <span className="gym-machine-thumb" aria-hidden="true">
        <MachineIcon name={name} size={36} />
      </span>
    );
  }
  const showImg = Boolean(thumbUrl && !failed);
  return (
    <span
      ref={setRef}
      className={`gym-machine-thumb${showImg ? ' has-photo' : ''}`}
      data-photo-path={photoPath}
      aria-hidden="true"
    >
      {showImg ? (
        <img src={thumbUrl} alt="" decoding="async" onError={() => setFailed(true)} />
      ) : (
        <MachineIcon name={name} size={36} />
      )}
    </span>
  );
}
