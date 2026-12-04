/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** 'off'면 회원가입 화면을 숨긴다 (초대한 사람만 쓰는 운영) */
  readonly VITE_SIGNUP?: string;
  /** 'on'이면 카카오 로그인 버튼 표시 (Supabase에서 Kakao 공급자 설정 필요) */
  readonly VITE_AUTH_KAKAO?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_VAPID_PUBLIC_KEY?: string;
  readonly VITE_CONTACT_EMAIL?: string;
  readonly VITE_VERCEL_ENV?: string;
  readonly VITE_VERCEL_GIT_COMMIT_SHA?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
