import { readFile, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';


/** Vite dev 서버에서만 저장소 밖 비공개 머신 사진 폴더(.env.local의 MACHINE_PHOTO_DIR)를 읽어 서빙한다 (빌드/dist에는 포함되지 않음) */
function privateMachinePhotosDevPlugin(): Plugin {
  return {
    name: 'private-machine-photos-dev',
    apply: 'serve',
    configureServer(server) {
      const dir = loadEnv('development', process.cwd(), 'MACHINE_PHOTO_DIR').MACHINE_PHOTO_DIR;
      if (!dir) return;
      server.middlewares.use('/__private_machine_photos', async (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next();
          return;
        }
        const rawPath = (req.url ?? '/').split('?')[0];
        let decoded: string;
        try {
          decoded = decodeURIComponent(rawPath);
        } catch {
          res.statusCode = 400;
          res.end('Bad Request');
          return;
        }

        if (decoded.includes('..') || decoded.includes('\\') || decoded.includes('\0')) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }

        const rel = decoded.replace(/^\/+/, '');
        const parts = rel.split('/');
        if (parts.length !== 2 || !parts[0] || !parts[1] || !parts[1].toLowerCase().endsWith('.webp')) {
          res.statusCode = 404;
          res.end('Not Found');
          return;
        }

        const fullPath = resolve(dir, parts[0], parts[1]);
        if (!fullPath.startsWith(`${dir}${sep}`)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }

        try {
          const info = await stat(fullPath);
          if (!info.isFile()) {
            res.statusCode = 404;
            res.end('Not Found');
            return;
          }
          const buf = await readFile(fullPath);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'image/webp');
          res.setHeader('Cache-Control', 'no-store');
          res.end(req.method === 'HEAD' ? undefined : buf);
        } catch {
          res.statusCode = 404;
          res.end('Not Found');
        }
      });
    },
  };
}

// Vercel 빌드 정보 (화면 하단 버전 표시 · 오류 기록용)
const env = process.env;
export default defineConfig({
  plugins: [react(), privateMachinePhotosDevPlugin()],
  server: { port: 5173, host: true },
  build: {
    rolldownOptions: {
      output: {
        // 라이브러리는 따로 묶어 앱 코드만 바뀐 배포에서도 브라우저 캐시를 재사용한다
        codeSplitting: {
          groups: [
            { name: 'supabase', test: /node_modules[\\/]@supabase/ },
            // 3D 화면을 열 때만 받는 묶음. sw.js가 이 이름으로 미리 받기에서 뺀다
            { name: 'figure-stage', test: /node_modules[\\/]three[\\/]|src[\\/]statue[\\/](stage|modelFile)\.ts/ },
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
