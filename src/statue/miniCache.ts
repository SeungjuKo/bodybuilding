import type { BodyFigure } from '../data/bodyFigure';
import { supabase } from '../data/supabaseRepo';
import type { StatueLevels } from './history';
import { miniAccountKey } from './miniRules';

const DB_NAME = 'bodybuilding-mini-statue';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';

export interface StoredMiniStatue {
  accountKey: string;
  userId: string;
  figure: BodyFigure;
  levels: StatueLevels;
  footRatio: number;
  headRatio: number;
  image: Blob;
  mask: Blob;
  savedAt: number;
}

interface PersistedMiniStatue {
  accountKey: string;
  userId: string;
  figure: BodyFigure;
  levels: StatueLevels;
  footRatio: number;
  headRatio: number;
  imageBytes?: ArrayBuffer;
  imageType?: string;
  maskBytes?: ArrayBuffer;
  maskType?: string;
  image?: Blob;
  mask?: Blob;
  savedAt: number;
}

export interface MiniStatueStore {
  get(key: string): Promise<StoredMiniStatue | null>;
  put(entry: StoredMiniStatue): Promise<void>;
  deleteUser?(userId: string): Promise<void>;
  deleteOtherUsers(currentUserId: string): Promise<void>;
  clearAll(): Promise<void>;
}

let authSubscribed = false;
/** 계정이 바뀌거나 비울 때마다 올라간다. 그 전에 시작한 저장은 버린다 */
let epoch = 0;
let writes: Promise<unknown> = Promise.resolve();

/** 저장과 삭제를 부른 차례대로 하나씩 한다 */
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const next = writes.then(work);
  writes = next.catch(() => {});
  return next;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openMiniDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'accountKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 열기 실패'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 트랜잭션 실패'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 트랜잭션 중단'));
  });
}

function reqResult<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 요청 실패'));
  });
}

function reviveStored(row: PersistedMiniStatue | undefined): StoredMiniStatue | null {
  if (!row) return null;
  const image = row.imageBytes
    ? new Blob([row.imageBytes], { type: row.imageType || 'image/webp' })
    : row.image;
  const mask = row.maskBytes
    ? new Blob([row.maskBytes], { type: row.maskType || 'image/webp' })
    : row.mask;
  if (!(image instanceof Blob) || !(mask instanceof Blob)) return null;
  return {
    accountKey: row.accountKey,
    userId: row.userId,
    figure: row.figure,
    levels: row.levels,
    footRatio: row.footRatio,
    headRatio: row.headRatio,
    image,
    mask,
    savedAt: row.savedAt,
  };
}

export const indexedDbMiniStore: MiniStatueStore = {
  async get(key) {
    if (!hasIndexedDb()) return null;
    const db = await openMiniDb();
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const row = await reqResult(tx.objectStore(STORE_NAME).get(key) as IDBRequest<PersistedMiniStatue | undefined>);
      await txDone(tx);
      return reviveStored(row);
    } finally {
      db.close();
    }
  },
  async put(entry) {
    if (!hasIndexedDb()) return;
    // WebKit 프라이빗/비영구 컨텍스트는 IDB에 Blob 직접 저장 시 UnknownError를 던지므로 ArrayBuffer로 저장한다
    const [imageBytes, maskBytes] = await Promise.all([
      entry.image.arrayBuffer(),
      entry.mask.arrayBuffer(),
    ]);
    const persisted: PersistedMiniStatue = {
      accountKey: entry.accountKey,
      userId: entry.userId,
      figure: entry.figure,
      levels: entry.levels,
      footRatio: entry.footRatio,
      headRatio: entry.headRatio,
      imageBytes,
      imageType: entry.image.type || 'image/webp',
      maskBytes,
      maskType: entry.mask.type || 'image/webp',
      savedAt: entry.savedAt,
    };
    const db = await openMiniDb();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(persisted);
      await txDone(tx);
    } finally {
      db.close();
    }
  },
  async deleteUser(userId) {
    if (!hasIndexedDb()) return;
    const db = await openMiniDb();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const keys = await reqResult(store.getAllKeys());
      const prefix = `${userId}:`;
      for (const k of keys) {
        if (typeof k === 'string' && k.startsWith(prefix)) {
          store.delete(k);
        }
      }
      await txDone(tx);
    } finally {
      db.close();
    }
  },
  async deleteOtherUsers(currentUserId) {
    if (!hasIndexedDb()) return;
    const db = await openMiniDb();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const keys = await reqResult(store.getAllKeys());
      const prefix = `${currentUserId}:`;
      for (const k of keys) {
        if (typeof k === 'string' && !k.startsWith(prefix)) {
          store.delete(k);
        }
      }
      await txDone(tx);
    } finally {
      db.close();
    }
  },
  async clearAll() {
    if (!hasIndexedDb()) return;
    const db = await openMiniDb();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      await txDone(tx);
    } finally {
      db.close();
    }
  },
};

export function ensureMiniAuthCleanup(): void {
  if (authSubscribed || !supabase) return;
  authSubscribed = true;
  let prevUserId: string | null | undefined;
  supabase.auth.onAuthStateChange((event, session) => {
    const nextUserId = session?.user.id ?? null;
    if (event === 'SIGNED_OUT' || (prevUserId !== undefined && prevUserId !== nextUserId)) {
      void clearMiniStatueCache();
    }
    prevUserId = nextUserId;
  });
}

export async function loadMiniStatue(
  userId: string | null | undefined,
  figure: BodyFigure,
  store: MiniStatueStore = indexedDbMiniStore,
): Promise<StoredMiniStatue | null> {
  ensureMiniAuthCleanup();
  const normalizedUserId = userId || 'local';
  const key = miniAccountKey(normalizedUserId, figure);
  try {
    await store.deleteOtherUsers(normalizedUserId);
    const entry = await store.get(key);
    if (!entry) return null;
    if (entry.userId !== normalizedUserId || entry.figure !== figure) return null;
    return entry;
  } catch {
    return null;
  }
}

/** 그림을 찍기 전에 받아 저장할 때 낸다. 그 사이 계정이 바뀌면 쓸모없어진다 */
export function miniSaveTicket(): number {
  ensureMiniAuthCleanup();
  return epoch;
}

export async function saveMiniStatue(
  userId: string | null | undefined,
  figure: BodyFigure,
  data: Omit<StoredMiniStatue, 'accountKey' | 'userId' | 'figure' | 'savedAt'>,
  store: MiniStatueStore = indexedDbMiniStore,
  ticket = miniSaveTicket(),
): Promise<boolean> {
  const normalizedUserId = userId || 'local';
  const key = miniAccountKey(normalizedUserId, figure);
  try {
    return await inOrder(async () => {
      if (ticket !== epoch) return false;
      await store.deleteOtherUsers(normalizedUserId);
      if (ticket !== epoch) return false;
      await store.put({
        accountKey: key,
        userId: normalizedUserId,
        figure,
        ...data,
        savedAt: Date.now(),
      });
      // 저장하는 사이 계정이 바뀌었으면 바로 뒤에 줄 선 비우기가 지운다
      return ticket === epoch;
    });
  } catch {
    return false;
  }
}

export async function clearMiniStatueForUser(
  userId: string | null | undefined,
  store: MiniStatueStore = indexedDbMiniStore,
): Promise<void> {
  epoch += 1;
  const normalizedUserId = userId || 'local';
  try {
    await inOrder(async () => {
      if (store.deleteUser) {
        await store.deleteUser(normalizedUserId);
        return;
      }
      await Promise.all([
        store.get(miniAccountKey(normalizedUserId, 'male')),
        store.get(miniAccountKey(normalizedUserId, 'female')),
      ]);
    });
  } catch {
    /* 저장소 접근 실패 시 앱 동작을 막지 않는다 */
  }
}

export async function clearMiniStatueCache(store: MiniStatueStore = indexedDbMiniStore): Promise<void> {
  epoch += 1;
  try {
    await inOrder(() => store.clearAll());
  } catch {
    /* 저장소 접근 실패 시 앱 동작을 막지 않는다 */
  }
}
