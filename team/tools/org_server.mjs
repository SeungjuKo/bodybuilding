// 미리보기 창(Claude 앱)에서 띄울 때 쓰는 포장: 파이썬 서버를 그대로 실행한다.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const py = fileURLToPath(new URL('./org_server.py', import.meta.url));
const p = spawn('python3', [py, ...process.argv.slice(2)], { stdio: 'inherit' });
p.on('exit', (c) => process.exit(c ?? 0));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => p.kill(s));
