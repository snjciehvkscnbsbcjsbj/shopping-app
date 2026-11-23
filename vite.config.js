import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// `npm run dev` 하나로 프론트와 /api 함수를 함께 띄움(Vercel 로그인 불필요).
// /api/<경로> → api/<경로>.js 또는 api/<경로>/index.js 의 default export(req, res)를 실행.
// 함수 코드는 ssrLoadModule로 불러와서 고치면 바로 반영됨.
const MAX_BODY = 15 * 1024 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('요청이 너무 큽니다.'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function resolveApiFile(root, pathname) {
  const rel = pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  if (!rel || rel.split('/').some((seg) => !/^[\w-]+$/.test(seg) || seg.startsWith('_'))) return null;
  for (const candidate of [`${rel}.js`, `${rel}/index.js`]) {
    const file = path.join(root, 'api', candidate);
    if (existsSync(file)) return file;
  }
  return null;
}

/** /api/* 요청을 api/ 폴더의 함수로. loadModule: 개발은 ssrLoadModule(고치면 바로 반영), 미리보기는 import */
function mountApi(middlewares, root, loadModule) {
  middlewares.use(async (req, res, next) => {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return next();
    const file = resolveApiFile(root, url.pathname);
    const send = (status, obj) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(obj));
    };
    if (!file) return send(404, { error: '없는 API입니다.' });
    try {
      const text = ['GET', 'HEAD'].includes(req.method) ? '' : await readBody(req);
      req.query = Object.fromEntries(url.searchParams);
      req.body = text && /json/.test(req.headers['content-type'] ?? '') ? JSON.parse(text) : text || undefined;
      res.status = (code) => {
        res.statusCode = code;
        return res;
      };
      res.json = (obj) => send(res.statusCode || 200, obj);
      const mod = await loadModule(file);
      await mod.default(req, res);
    } catch (e) {
      if (!res.headersSent) send(e.status ?? 500, { error: e instanceof SyntaxError ? 'JSON 형식이 올바르지 않습니다.' : e.message });
    }
  });
}

/**
 * .env는 서버(Node) 쪽 process.env에만 넣음. 브라우저 번들(define)에는 넣지 않음.
 * VERCEL=1이면 .env를 읽지 않음 → 배포판(키 없음)과 같은 상태로 로컬에서 시험할 수 있음:
 *   VERCEL=1 npm run build && VERCEL=1 npx vite preview
 */
function loadServerEnv(mode, root) {
  if (process.env.VERCEL) return;
  const env = loadEnv(mode, root, '');
  for (const [k, v] of Object.entries(env)) if (process.env[k] === undefined) process.env[k] = v;
}

function apiMiddleware() {
  return {
    name: 'local-api',
    configureServer(server) {
      loadServerEnv(server.config.mode, server.config.root);
      mountApi(server.middlewares, server.config.root, (file) => server.ssrLoadModule(file));
    },
    configurePreviewServer(server) {
      loadServerEnv(server.config.mode, server.config.root);
      mountApi(server.middlewares, server.config.root, (file) => import(pathToFileURL(file).href));
    },
  };
}

export default defineConfig({
  plugins: [react(), apiMiddleware()],
  server: {
    // .cache/(AI 읽기 결과)가 바뀔 때 화면이 새로 고쳐지지 않도록
    watch: { ignored: ['**/.cache/**'] },
  },
});
