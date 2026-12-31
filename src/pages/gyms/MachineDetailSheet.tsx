import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MachineIcon } from '../../components/MachineIcon';
import { BlockOwnerBody, MoreMenu, ReportFormBody } from '../../components/ReportSheet';
import { Sheet } from '../../components/ui';
import { rpcErrorKo } from '../../data/authErrors';
import { cloud, type GymMachine } from '../../data/cloud';
import { isBrandPhotoEnabled, requestMachinePhotoUrls, type MachinePhotoAccess } from '../../data/machinePhotos';
import { useStore } from '../../data/store';
import { TOPSET_GROUPS } from '../../domain/muscles';
import { isBlockedOnEdit, maskProfanity, WORD_FILTER_ERROR } from '../../domain/wordFilter';
import { brandById, gymGroupLabel, resolveGymMachineNavigation } from './gymHelpers';

export function MachineDetailSheet({
  gymId,
  machine,
  isOwner,
  canReport = false,
  access,
  userId,
  initialPhotoUrl,
  onUpdated,
  onDeleted,
  onLeftGym,
  onClose,
}: {
  gymId: string;
  machine: GymMachine;
  isOwner: boolean;
  canReport?: boolean;
  access: MachinePhotoAccess;
  userId: string | null;
  initialPhotoUrl?: string;
  onUpdated: (next: GymMachine) => void;
  onDeleted: (machineId: string) => void;
  onLeftGym?: () => void;
  onClose: () => void;
}) {
  const nav = useNavigate();
  const { snap } = useStore();
  const [editing, setEditing] = useState(false);
  const [subView, setSubView] = useState<'report' | 'block' | null>(null);
  const [name, setName] = useState(machine.name);
  const [muscleGroup, setMuscleGroup] = useState(machine.muscleGroup ?? TOPSET_GROUPS[0].code);
  const [label, setLabel] = useState(machine.label);
  const [guide, setGuide] = useState(machine.guide);
  const [busy, setBusy] = useState(false);
  const [navBusy, setNavBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErrs, setFieldErrs] = useState<{ name?: string; label?: string; guide?: string }>({});
  const [photoUrl, setPhotoUrl] = useState<string | null>(initialPhotoUrl ?? null);
  const [photoFailed, setPhotoFailed] = useState(false);

  const brand = brandById(machine.brandId);
  const brandAllowed = Boolean(brand && machine.machineId && isBrandPhotoEnabled(access, brand.id));

  useEffect(() => {
    setName(machine.name);
    setMuscleGroup(machine.muscleGroup ?? TOPSET_GROUPS[0].code);
    setLabel(machine.label);
    setGuide(machine.guide);
    setEditing(false);
    setSubView(null);
    setErr(null);
    setFieldErrs({});
    setPhotoUrl(initialPhotoUrl ?? null);
    setPhotoFailed(false);
  }, [machine, initialPhotoUrl]);

  useEffect(() => {
    if (!brandAllowed || !machine.brandId || !machine.machineId) return;
    let cancelled = false;
    const small = `${machine.brandId}/${machine.machineId}.thumb.webp`;
    const large = `${machine.brandId}/${machine.machineId}.webp`;
    requestMachinePhotoUrls([small, large], userId, access)
      .then((urls) => {
        if (cancelled) return;
        const first = urls[large] ?? urls[small] ?? initialPhotoUrl ?? null;
        if (first) setPhotoUrl(first);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [brandAllowed, machine.brandId, machine.machineId, userId, access, initialPhotoUrl]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    const trimmedLabel = label.trim();
    const nextFieldErrs: { name?: string; label?: string; guide?: string } = {};
    if (!trimmedName) nextFieldErrs.name = '기구 이름을 입력해 주세요.';
    else if (trimmedName.length > 60) nextFieldErrs.name = '기구 이름은 60자 이하로 입력해 주세요.';
    else if (isBlockedOnEdit(trimmedName, machine.name)) nextFieldErrs.name = WORD_FILTER_ERROR;

    if (trimmedLabel.length > 20) nextFieldErrs.label = '번호나 자리는 20자 이하로 입력해 주세요.';
    else if (isBlockedOnEdit(trimmedLabel, machine.label)) nextFieldErrs.label = WORD_FILTER_ERROR;

    if (guide.length > 2000) nextFieldErrs.guide = '운동 방법은 2,000자 이하로 입력해 주세요.';
    else if (isBlockedOnEdit(guide, machine.guide)) nextFieldErrs.guide = WORD_FILTER_ERROR;

    if (Object.keys(nextFieldErrs).length > 0) {
      setFieldErrs(nextFieldErrs);
      setErr(null);
      return;
    }
    setFieldErrs({});
    setBusy(true);
    setErr(null);
    try {
      await cloud.updateGymMachine(gymId, machine.id, {
        name: trimmedName,
        muscleGroup,
        label: trimmedLabel,
        guide,
      });
      onUpdated({
        ...machine,
        name: trimmedName,
        muscleGroup,
        label: trimmedLabel,
        guide,
      });
      setEditing(false);
    } catch (errVal) {
      setErr(rpcErrorKo(errVal));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (busy) return;
    if (!confirm(`‘${machine.name}’ 기구를 지울까요?`)) return;
    setBusy(true);
    setErr(null);
    try {
      await cloud.deleteGymMachine(gymId, machine.id);
      onDeleted(machine.id);
    } catch (errVal) {
      setErr(rpcErrorKo(errVal));
      setBusy(false);
    }
  }

  async function handleRecord() {
    if (navBusy) return;
    setNavBusy(true);
    try {
      const target = await resolveGymMachineNavigation(machine, snap.exercises);
      onClose();
      if (target.kind === 'existing') {
        nav(`/topsets?g=${encodeURIComponent(target.exercise.muscleGroup)}&ex=${encodeURIComponent(target.exercise.id)}`);
      } else {
        nav(`/topsets?g=${encodeURIComponent(target.prefill.muscleGroup)}`, {
          state: { addExercisePrefill: target.prefill },
        });
      }
    } finally {
      setNavBusy(false);
    }
  }

  const shownName = isOwner ? machine.name : maskProfanity(machine.name);
  const shownLabel = machine.label ? (isOwner ? machine.label : maskProfanity(machine.label)) : '';
  const shownGuide = isOwner ? machine.guide : maskProfanity(machine.guide);

  const metaParts = [
    shownLabel || null,
    brand?.label ?? null,
    gymGroupLabel(machine.muscleGroup) || null,
  ].filter(Boolean);

  const sheetTitle = editing
    ? '기구 고치기'
    : subView === 'report'
      ? '기구 신고'
      : subView === 'block'
        ? '헬스장 주인 차단'
        : shownName;

  return (
    <Sheet
      title={sheetTitle}
      onClose={onClose}
      right={
        !isOwner && !editing && !subView && canReport ? (
          <MoreMenu
            label="기구 더보기"
            items={[
              { label: '신고', onClick: () => setSubView('report') },
              { label: '헬스장 주인 차단', danger: true, onClick: () => setSubView('block') },
            ]}
          />
        ) : undefined
      }
    >
      {subView === 'report' ? (
        <ReportFormBody
          targetLabel={shownLabel ? `${shownName} (${shownLabel})` : shownName}
          onSubmit={(reason, detail) => cloud.reportGymMachine(machine.id, reason, detail)}
          onClose={() => setSubView(null)}
        />
      ) : subView === 'block' ? (
        <BlockOwnerBody
          question="이 헬스장의 주인을 차단하고 나갈까요?"
          effects={[
            '이 헬스장에서 즉시 나가게 됩니다.',
            '같은 사람이 주인인 다른 헬스장이나 방장인 그룹에서도 함께 나갑니다.',
            '차단한 사람의 초대 코드로는 다시 들어갈 수 없습니다.',
            '서로의 기록 공유와 댓글도 함께 끊어집니다.',
            '설정 > 차단한 사람에서 언제든 차단을 해제할 수 있습니다.',
          ]}
          onConfirm={async () => {
            await cloud.blockGymOwner(gymId);
            onClose();
            onLeftGym?.();
          }}
          onClose={() => setSubView(null)}
        />
      ) : editing ? (
        <form onSubmit={handleSave} className="gym-sheet" style={{ display: 'grid', gap: 10 }}>
          <label className="field">
            <span>기구 이름 *</span>
            <input
              className={fieldErrs.name ? 'invalid' : undefined}
              aria-invalid={fieldErrs.name ? true : undefined}
              value={name}
              maxLength={60}
              onChange={(e) => {
                setName(e.target.value);
                if (fieldErrs.name) setFieldErrs((prev) => ({ ...prev, name: undefined }));
              }}
            />
          </label>
          {fieldErrs.name && <span className="err" role="alert">{fieldErrs.name}</span>}
          <label className="field">
            <span>부위</span>
            <select value={muscleGroup} onChange={(e) => setMuscleGroup(e.target.value)}>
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
              value={label}
              maxLength={20}
              onChange={(e) => {
                setLabel(e.target.value);
                if (fieldErrs.label) setFieldErrs((prev) => ({ ...prev, label: undefined }));
              }}
              placeholder="예: 2번, 2층 창가"
            />
          </label>
          {fieldErrs.label && <span className="err" role="alert">{fieldErrs.label}</span>}
          <label className="field">
            <span>운동 방법 ({guide.length}/2,000자)</span>
            <textarea
              className={fieldErrs.guide ? 'invalid' : undefined}
              aria-invalid={fieldErrs.guide ? true : undefined}
              value={guide}
              maxLength={2000}
              onChange={(e) => {
                setGuide(e.target.value);
                if (fieldErrs.guide) setFieldErrs((prev) => ({ ...prev, guide: undefined }));
              }}
              placeholder="세팅, 동작, 주의할 점을 적어 주세요"
            />
          </label>
          {fieldErrs.guide && <span className="err" role="alert">{fieldErrs.guide}</span>}
          {err && <p className="err" role="alert" style={{ margin: 0 }}>{err}</p>}
          <div className="form-actions">
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={() => {
                setName(machine.name);
                setMuscleGroup(machine.muscleGroup ?? TOPSET_GROUPS[0].code);
                setLabel(machine.label);
                setGuide(machine.guide);
                setErr(null);
                setFieldErrs({});
                setEditing(false);
              }}
            >
              <span className="t-cap">취소</span>
            </button>
            <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
              <span className="t-cap">{busy ? '저장 중…' : '저장'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="gym-sheet" style={{ display: 'grid', gap: 12 }}>
          <div className="gym-detail-visual">
            {photoUrl && !photoFailed ? (
              <div className="mp-frame has-photo">
                <div className="mp-trigger" style={{ cursor: 'default' }}>
                  <img
                    src={photoUrl}
                    alt={`${shownName} 사진`}
                    onError={() => setPhotoFailed(true)}
                  />
                </div>
              </div>
            ) : (
              <div className="gym-detail-icon-box" aria-hidden="true">
                <MachineIcon name={machine.name} size={64} />
              </div>
            )}
            {metaParts.length > 0 && (
              <div className="gym-detail-meta">
                {metaParts.map((part, idx) => (
                  <span key={`${part}-${idx}`} className="chip">{part}</span>
                ))}
              </div>
            )}
          </div>

          <div className="gym-guide-box">
            <div className="gym-guide-label">운동 방법</div>
            {shownGuide.trim() ? (
              <p className="gym-guide-text">{shownGuide}</p>
            ) : (
              <p className="muted gym-guide-empty">아직 적힌 운동 방법이 없습니다</p>
            )}
          </div>

          {err && <p className="err" role="alert" style={{ margin: 0 }}>{err}</p>}

          <button type="button" className="btn primary block" disabled={navBusy || busy} onClick={handleRecord}>
            <span className="t-cap">{navBusy ? '이동 중…' : '이 기구로 기록'}</span>
          </button>

          {isOwner && (
            <div className="form-actions" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn danger ghost" disabled={busy} onClick={handleDelete}>
                <span className="t-cap">지우기</span>
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setEditing(true)}>
                <span className="t-cap">고치기</span>
              </button>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
