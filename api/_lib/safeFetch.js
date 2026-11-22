// 외부 주소 1개를 받아 오는 도우미. 로컬 개발용이지만 최소한의 안전장치를 둠:
// https만, localhost·사설 IP 주소 금지, 크기·시간 제한. 응답은 메모리에서만 다루고 디스크에 저장하지 않음.

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1\]?|\[?f[cd][0-9a-f]{2}:)/i;

export class FetchError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

export function checkPublicHttps(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new FetchError('주소 형식이 올바르지 않습니다.');
  }
  if (u.protocol !== 'https:') throw new FetchError('https 주소만 불러올 수 있습니다.');
  if (PRIVATE_HOST.test(u.hostname)) throw new FetchError('내부 주소는 불러올 수 없습니다.');
  return u;
}

/** 주소 1개를 받아 Buffer로. accept: content-type 검사 정규식 */
export async function fetchLimited(url, { maxBytes = 8_000_000, timeoutMs = 20_000, accept, headers = {} } = {}) {
  checkPublicHttps(url);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal, redirect: 'follow' });
    checkPublicHttps(res.url || url);
    if (!res.ok) throw new FetchError(`응답 ${res.status}`, res.status);
    const type = res.headers.get('content-type') ?? '';
    if (accept && !accept.test(type)) throw new FetchError(`예상과 다른 형식(${type.split(';')[0] || '알 수 없음'})`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > maxBytes) throw new FetchError('파일이 너무 큽니다.');
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > maxBytes) throw new FetchError('파일이 너무 큽니다.');
      chunks.push(chunk);
    }
    return { buffer: Buffer.concat(chunks), contentType: type.split(';')[0].trim(), finalUrl: res.url || url };
  } catch (e) {
    if (e.name === 'AbortError') throw new FetchError('시간 초과');
    throw e instanceof FetchError ? e : new FetchError(`불러오기 실패: ${e.message}`);
  } finally {
    clearTimeout(timer);
  }
}
