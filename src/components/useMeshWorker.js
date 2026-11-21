import { useEffect, useRef, useState } from 'react';

/**
 * Web Worker에 메시 생성을 맡기는 훅. 입력이 바뀌면 debounceMs 뒤에 요청하고,
 * 늦게 도착한 옛 결과는 버림. 새 결과가 올 때까지는 이전 메시를 그대로 보여 줌.
 *
 * @param kind     'body' | 'garment'
 * @param payload  Worker에 보낼 값(null이면 요청하지 않고 결과도 비움)
 * @param key      payload가 실제로 바뀌었는지 판단하는 문자열
 */
export function useMeshWorker(kind, payload, key, debounceMs = 120) {
  const workerRef = useRef(null);
  const seqRef = useRef(0);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const worker = new Worker(new URL('../workers/meshWorker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = (event) => {
      const msg = event.data;
      if (msg.id !== seqRef.current) return; // 옛 요청
      setBusy(false);
      if (!msg.ok) {
        setError(msg.error);
        console.error(`[mesh worker:${kind}]`, msg.error);
        return;
      }
      setError(null);
      setResult({ mesh: msg.mesh, meta: msg.meta, ms: msg.ms, key: msg.key });
    };
    return () => worker.terminate();
  }, [kind]);

  useEffect(() => {
    if (!payload) {
      seqRef.current++;
      setResult(null);
      setBusy(false);
      return undefined;
    }
    setBusy(true);
    const timer = setTimeout(() => {
      const id = ++seqRef.current;
      workerRef.current?.postMessage({ id, kind, payload });
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return { result, busy, error };
}
