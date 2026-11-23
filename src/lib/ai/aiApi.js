// 브라우저 → /api AI 함수 호출. 실패해도 예외 대신 { ok: false } (화면은 규칙 기반으로 이어감).
import { useEffect, useState } from 'react';

let statusPromise = null;

/** AI를 쓸 수 있는지(키 유무). 배포판·오프라인·/api 없음이면 { ai: false } */
export function fetchAiStatus() {
  statusPromise ??= fetch('/api/ai/status')
    .then((r) => (r.ok ? r.json() : { ai: false }))
    .then((s) => ({ ai: Boolean(s?.ai), openrouter: Boolean(s?.openrouter), gemini: Boolean(s?.gemini), hosted: Boolean(s?.hosted) }))
    .catch(() => ({ ai: false, openrouter: false, gemini: false, hosted: false }));
  return statusPromise;
}

/** null(확인 중) → { ai, openrouter, gemini, hosted } */
export function useAiStatus() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    let alive = true;
    fetchAiStatus().then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, []);
  return status;
}

export async function postJson(url, body, { signal } = {}) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: { error: e?.name === 'AbortError' ? '취소됨' : '서버에 연결하지 못했어요.' }, aborted: e?.name === 'AbortError' };
  }
}
