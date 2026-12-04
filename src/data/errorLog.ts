import { supabase } from './supabaseRepo';

const APP_VERSION = (import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 12);
let sent = 0;
const seen = new Set<string>();

/** 예상하지 못한 오류를 운영자가 볼 수 있게 남긴다 (세션당 최대 20건, 같은 메시지는 1회). 개인 기록 값은 보내지 않는다. */
export function logError(e: unknown, where = '') {
  const err = e instanceof Error ? e : new Error(typeof e === 'string' ? e : JSON.stringify(e));
  const message = `${where ? `[${where}] ` : ''}${err.message}`.slice(0, 2000);
  if (import.meta.env.DEV) console.error(message, e);
  if (!supabase || sent >= 20 || seen.has(message)) return;
  seen.add(message);
  sent++;
  supabase.auth.getSession().then(({ data }) => {
    if (!data.session) return;
    return supabase!.from('client_errors').insert({
      message,
      stack: err.stack?.slice(0, 8000) ?? null,
      path: location.pathname.slice(0, 300),
      user_agent: navigator.userAgent.slice(0, 400),
      app_version: APP_VERSION,
    });
  }).catch(() => {});
}

export function installGlobalErrorLogging() {
  window.addEventListener('error', (ev) => logError(ev.error ?? ev.message, 'window'));
  window.addEventListener('unhandledrejection', (ev) => logError(ev.reason, 'promise'));
}

export const appVersion = APP_VERSION;
