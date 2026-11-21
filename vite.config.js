import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 프론트는 Vite, /api는 Vercel 서버리스 함수.
// `npm run dev:api`(vercel dev)로 띄우면 프론트와 /api가 같은 포트에서 함께 동작합니다.
export default defineConfig({
  plugins: [react()],
});
