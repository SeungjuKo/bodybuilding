import { useRef, useState } from 'react';
import { brandByLabel, machinePhotoSearchUrl } from '../domain/machines';
import type { Exercise } from '../domain/types';

// 내가 다니는 헬스장 머신 사진: 줄여서 이 기기에만 저장 (서버로 올리지 않음)
const key = (id: string) => `machine-photo:${id}`;
const load = (id: string) => { try { return localStorage.getItem(key(id)); } catch { return null; } };

async function shrink(file: File, max = 480): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

export function MachinePhoto({ ex, readOnly }: { ex: Exercise; readOnly: boolean }) {
  const [photo, setPhoto] = useState(() => load(ex.id));
  const [shownFor, setShownFor] = useState(ex.id);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  if (shownFor !== ex.id) { setShownFor(ex.id); setPhoto(load(ex.id)); setErr(null); }
  const brand = brandByLabel(ex.equipmentVariant);

  async function pick(f: File | undefined) {
    if (!f) return;
    try {
      const url = await shrink(f);
      localStorage.setItem(key(ex.id), url);
      setPhoto(url); setErr(null);
    } catch {
      setErr('사진을 저장하지 못했어요 (용량 부족일 수 있어요)');
    }
  }
  function remove() {
    if (!confirm('이 머신 사진을 지울까요?')) return;
    localStorage.removeItem(key(ex.id)); setPhoto(null);
  }

  if (!photo && !brand && readOnly) return null;
  return (
    <div className="machine-photo">
      {photo && <img src={photo} alt={`${ex.name} 사진`} />}
      <div className="mp-actions">
        {!readOnly && <button type="button" className="btn small" onClick={() => input.current?.click()}><span className="t-cap">{photo ? '사진 바꾸기' : '📷 내 머신 사진'}</span></button>}
        {!readOnly && photo && <button type="button" className="btn small ghost" onClick={remove}><span className="t-cap">지우기</span></button>}
        {brand && <a className="btn small ghost" href={machinePhotoSearchUrl(brand, ex.name)} target="_blank" rel="noopener noreferrer"><span className="t-cap">실제 사진 찾아보기 ↗</span></a>}
      </div>
      {err && <span className="err">{err}</span>}
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}
