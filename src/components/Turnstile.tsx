import { useEffect, useRef } from 'react';

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY;
export const captchaEnabled = !!SITE_KEY;

declare global {
  interface Window {
    turnstile?: {
      render(el: HTMLElement, opts: Record<string, unknown>): string;
      reset(id?: string): void;
      remove(id: string): void;
    };
  }
}

let loader: Promise<void> | null = null;
function load() {
  loader ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('봇 확인 도구를 불러오지 못했습니다.'));
    document.head.appendChild(s);
  });
  return loader;
}

/** Cloudflare Turnstile 봇 확인 (VITE_TURNSTILE_SITE_KEY가 있을 때만). resetKey가 바뀌면 새 토큰을 받는다. */
export function Turnstile({ onToken, resetKey }: { onToken: (t: string | null) => void; resetKey: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  useEffect(() => {
    if (!SITE_KEY) return;
    let cancelled = false;
    load().then(() => {
      if (cancelled || !ref.current || !window.turnstile) return;
      id.current = window.turnstile.render(ref.current, {
        sitekey: SITE_KEY,
        language: 'ko',
        theme: 'dark',
        callback: (t: string) => onToken(t),
        'expired-callback': () => onToken(null),
        'error-callback': () => onToken(null),
      });
    }).catch(() => onToken(null));
    return () => {
      cancelled = true;
      if (id.current) window.turnstile?.remove(id.current);
      id.current = null;
    };
  }, [onToken]);
  useEffect(() => {
    if (resetKey && id.current) {
      window.turnstile?.reset(id.current);
      onToken(null);
    }
  }, [resetKey, onToken]);
  if (!SITE_KEY) return null;
  return <div ref={ref} style={{ minHeight: 65 }} />;
}
