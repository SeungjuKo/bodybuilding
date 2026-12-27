import { useEffect, useRef, useState } from 'react';
import {
  emptyMachinePhotoAccess,
  isBrandPhotoEnabled,
  requestMachinePhotoUrls,
  type MachinePhotoAccess,
} from '../data/machinePhotos';
import {
  brandByLabel,
  loadBrandCatalog,
  machinePhotoSearchUrl,
  resolveCatalogEntry,
} from '../domain/machines';
import type { Exercise } from '../domain/types';
import { MachineIcon } from './MachineIcon';

// 내가 다니는 헬스장 머신 사진: 줄여서 이 기기에만 저장 (서버로 올리지 않음)
const key = (id: string) => `machine-photo:${id}`;
const load = (id: string) => {
  try {
    return localStorage.getItem(key(id));
  } catch {
    return null;
  }
};

async function shrink(file: File, max = 480): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

interface TouchGestureState {
  mode: 'none' | 'pan' | 'pinch';
  startDist: number;
  startScale: number;
  startX: number;
  startY: number;
  startPanX: number;
  startPanY: number;
  moved: boolean;
}

function clampPan(x: number, y: number, scale: number) {
  if (scale <= 1) return { x: 0, y: 0 };
  const limit = (scale - 1) * 220;
  return { x: clamp(x, -limit, limit), y: clamp(y, -limit, limit) };
}

function MachinePhotoDialog({
  open,
  src,
  alt,
  title,
  isPrivatePreview,
  onClose,
}: {
  open: boolean;
  src: string;
  alt: string;
  title: string;
  isPrivatePreview: boolean;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const gesture = useRef<TouchGestureState>({
    mode: 'none',
    startDist: 0,
    startScale: 1,
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    moved: false,
  });
  const lastTap = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      setScale(1);
      setPan({ x: 0, y: 0 });
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  const applyZoom = (nextScale: number) => {
    const s = clamp(Number(nextScale.toFixed(2)), 1, 4);
    setScale(s);
    setPan((p) => clampPan(p.x, p.y, s));
  };

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      gesture.current = {
        mode: 'pinch',
        startDist: Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1,
        startScale: scale,
        startX: (t0.clientX + t1.clientX) / 2,
        startY: (t0.clientY + t1.clientY) / 2,
        startPanX: pan.x,
        startPanY: pan.y,
        moved: true,
      };
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      gesture.current = {
        mode: 'pan',
        startDist: 0,
        startScale: scale,
        startX: t.clientX,
        startY: t.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
        moved: false,
      };
    }
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (e.touches.length === 2 && g.mode === 'pinch') {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const nextScale = clamp(g.startScale * (dist / g.startDist), 1, 4);
      setScale(nextScale);
      setPan((p) => clampPan(p.x, p.y, nextScale));
      return;
    }
    if (e.touches.length === 1 && g.mode === 'pan') {
      const t = e.touches[0];
      const dx = t.clientX - g.startX;
      const dy = t.clientY - g.startY;
      if (Math.hypot(dx, dy) > 6) g.moved = true;
      if (scale > 1) {
        setPan(clampPan(g.startPanX + dx, g.startPanY + dy, scale));
      }
    }
  }

  function handleTouchEnd(e: React.TouchEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (e.touches.length === 1) {
      const t = e.touches[0];
      gesture.current = {
        mode: 'pan',
        startDist: 0,
        startScale: scale,
        startX: t.clientX,
        startY: t.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
        moved: true,
      };
      return;
    }
    if (e.touches.length === 0) {
      if (g.mode === 'pan' && !g.moved && e.changedTouches.length === 1) {
        const t = e.changedTouches[0];
        const now = Date.now();
        const dt = now - lastTap.current.time;
        const dd = Math.hypot(t.clientX - lastTap.current.x, t.clientY - lastTap.current.y);
        if (dt > 0 && dt < 280 && dd < 28) {
          applyZoom(scale > 1.05 ? 1 : 2.2);
          lastTap.current = { time: 0, x: 0, y: 0 };
        } else {
          lastTap.current = { time: now, x: t.clientX, y: t.clientY };
        }
      } else if (scale <= 1.04) {
        applyZoom(1);
      }
      gesture.current.mode = 'none';
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || scale <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = {
      mode: 'pan',
      startDist: 0,
      startScale: scale,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
      moved: false,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || gesture.current.mode !== 'pan') return;
    const dx = e.clientX - gesture.current.startX;
    const dy = e.clientY - gesture.current.startY;
    setPan(clampPan(gesture.current.startPanX + dx, gesture.current.startPanY + dy, scale));
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse') return;
    gesture.current.mode = 'none';
  }

  return (
    <dialog
      ref={dialogRef}
      className="mp-dialog"
      aria-label={`${title} 크게 보기`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="mp-dialog-inner">
        <div className="mp-dialog-bar">
          <div className="mp-dialog-title">
            <strong>{title}</strong>
            {isPrivatePreview && <span className="mp-viewer-badge inline">나만 보기</span>}
          </div>
          <div className="mp-dialog-controls">
            <button
              type="button"
              className="btn small mp-zoom-btn"
              aria-label="축소"
              disabled={scale <= 1}
              onClick={() => applyZoom(scale - 0.5)}
            >
              <span className="t-cap">−</span>
            </button>
            <button
              type="button"
              className="btn small ghost mp-zoom-readout num"
              aria-label="배율 초기화"
              onClick={() => applyZoom(1)}
            >
              <span className="t-cap">{scale.toFixed(1)}×</span>
            </button>
            <button
              type="button"
              className="btn small mp-zoom-btn"
              aria-label="확대"
              disabled={scale >= 4}
              onClick={() => applyZoom(scale + 0.5)}
            >
              <span className="t-cap">+</span>
            </button>
            <button type="button" className="btn small ghost mp-close-btn" onClick={onClose}>
              <span className="t-cap">닫기</span>
            </button>
          </div>
        </div>
        <div
          className="mp-dialog-stage"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={() => applyZoom(scale > 1.05 ? 1 : 2.2)}
        >
          <img
            src={src}
            alt={alt}
            draggable={false}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
            }}
          />
        </div>
        <p className="mp-dialog-hint">두 손가락으로 확대하거나 두 번 눌러 크게 볼 수 있어요</p>
      </div>
    </dialog>
  );
}

/** 등록해 둔 머신들의 작은 사진을 미리 받아, 종목을 누르자마자 보이게 한다 */
export async function warmMachinePhotos(exercises: Exercise[], userId: string | null, access: MachinePhotoAccess) {
  const paths = await Promise.all(
    exercises.map(async (ex) => {
      const brand = brandByLabel(ex.equipmentVariant);
      if (!brand || !isBrandPhotoEnabled(access, brand.id) || load(ex.id)) return null;
      const entry = resolveCatalogEntry(brand.id, ex.name, await loadBrandCatalog(brand.id));
      return entry ? `${brand.id}/${entry.id}.thumb.webp` : null;
    }),
  );
  const urls = await requestMachinePhotoUrls(paths.filter((p) => p !== null), userId, access);
  for (const url of Object.values(urls)) new Image().src = url;
}

export function MachinePhoto({
  ex,
  readOnly,
  access,
  userId = null,
}: {
  ex: Exercise;
  readOnly: boolean;
  access?: MachinePhotoAccess;
  userId?: string | null;
}) {
  const [photo, setPhoto] = useState(() => load(ex.id));
  const [shownFor, setShownFor] = useState(ex.id);
  const [err, setErr] = useState<string | null>(null);
  const [officialUrl, setOfficialUrl] = useState<string | null>(null);
  const [officialFailed, setOfficialFailed] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  if (shownFor !== ex.id) {
    setShownFor(ex.id);
    setPhoto(load(ex.id));
    setErr(null);
    setOfficialUrl(null);
    setOfficialFailed(false);
    setViewerOpen(false);
  }

  const brand = brandByLabel(ex.equipmentVariant);
  const effectiveAccess = access ?? emptyMachinePhotoAccess();
  const brandAllowed = Boolean(brand && isBrandPhotoEnabled(effectiveAccess, brand.id));

  // 작은 사진을 먼저 띄우고, 고화질을 다 받으면 바꿔 끼운다 (주소는 한 번에 받는다)
  useEffect(() => {
    if (photo || !brand || !brandAllowed) {
      setOfficialUrl(null);
      return;
    }
    let cancelled = false;
    setOfficialFailed(false);
    loadBrandCatalog(brand.id)
      .then(async (catalog) => {
        const entry = resolveCatalogEntry(brand.id, ex.name, catalog);
        if (cancelled || !entry) return;
        const small = `${brand.id}/${entry.id}.thumb.webp`;
        const large = `${brand.id}/${entry.id}.webp`;
        const urls = await requestMachinePhotoUrls([small, large], userId, effectiveAccess);
        if (cancelled) return;
        setOfficialUrl(urls[small] ?? urls[large] ?? null);
        if (!urls[small] || !urls[large]) return;
        const img = new Image();
        img.onload = () => {
          if (cancelled) return;
          setOfficialFailed(false);
          setOfficialUrl(urls[large]);
        };
        img.src = urls[large];
      })
      .catch(() => {
        if (!cancelled) setOfficialUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [ex.id, ex.name, photo, brand, brandAllowed, userId, effectiveAccess]);

  async function pick(f: File | undefined) {
    if (!f) return;
    try {
      const url = await shrink(f);
      localStorage.setItem(key(ex.id), url);
      setPhoto(url);
      setErr(null);
    } catch {
      setErr('사진을 저장하지 못했어요 (용량 부족일 수 있어요)');
    }
  }
  function remove() {
    if (!confirm('이 머신 사진을 지울까요?')) return;
    localStorage.removeItem(key(ex.id));
    setPhoto(null);
  }

  if (!photo && !brand && readOnly) return null;

  const showOfficial = !photo && Boolean(officialUrl) && !officialFailed;
  const activeSrc = photo ?? (showOfficial ? officialUrl : null);
  // 사진 권한이 없는 사람에게는 빈 자리를 만들지 않는다
  const showFrame = Boolean(photo) || brandAllowed;
  const showViewerBadge = showOfficial && effectiveAccess.isViewer;

  return (
    <div className="machine-photo">
      {showFrame && (
        <div className={`mp-frame${activeSrc ? ' has-photo' : ''}`}>
          {activeSrc ? (
            <button
              type="button"
              className="mp-trigger"
              onClick={() => setViewerOpen(true)}
              aria-label={`${ex.name} 사진 크게 보기`}
            >
              <img
                src={activeSrc}
                alt={photo ? `${ex.name} 사진` : `${ex.name} 머신`}
                onError={() => {
                  if (!photo) setOfficialFailed(true);
                }}
              />
            </button>
          ) : (
            <div className="mp-fallback" aria-hidden="true">
              <MachineIcon name={ex.name} size={72} />
            </div>
          )}
          {showViewerBadge && <span className="mp-viewer-badge">나만 보기</span>}
        </div>
      )}
      <div className="mp-actions">
        {!readOnly && (
          <button type="button" className="btn small" onClick={() => input.current?.click()}>
            <span className="t-cap">{photo ? '사진 바꾸기' : '내 머신 사진'}</span>
          </button>
        )}
        {!readOnly && photo && (
          <button type="button" className="btn small ghost" onClick={remove}>
            <span className="t-cap">지우기</span>
          </button>
        )}
        {brand && (
          <a className="btn small ghost" href={machinePhotoSearchUrl(brand, ex.name)} target="_blank" rel="noopener noreferrer">
            <span className="t-cap">실제 사진 찾아보기 ↗</span>
          </a>
        )}
      </div>
      {err && <span className="err">{err}</span>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {activeSrc && (
        <MachinePhotoDialog
          open={viewerOpen}
          src={activeSrc}
          alt={photo ? `${ex.name} 사진` : `${ex.name} 머신`}
          title={ex.name}
          isPrivatePreview={showViewerBadge}
          onClose={() => setViewerOpen(false)}
        />
      )}
    </div>
  );
}
