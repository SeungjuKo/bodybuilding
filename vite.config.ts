import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vercel 빌드 정보 (화면 하단 버전 표시 · 오류 기록용)
const env = process.env;
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, host: true },
  build: {
    rolldownOptions: {
      output: {
        // 라이브러리는 따로 묶어 앱 코드만 바뀐 배포에서도 브라우저 캐시를 재사용한다
        codeSplitting: {
          groups: [
            { name: 'supabase', test: /node_modules[\\/]@supabase/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  define: {
    'import.meta.env.VITE_VERCEL_ENV': JSON.stringify(env.VERCEL_ENV ?? env.VITE_VERCEL_ENV ?? ''),
    'import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA': JSON.stringify(env.VERCEL_GIT_COMMIT_SHA ?? env.VITE_VERCEL_GIT_COMMIT_SHA ?? ''),
  },
});
