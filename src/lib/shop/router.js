// 해시 주소(#/…)로 화면 전환. 서버 설정 없이 새로고침·뒤로가기가 동작.
import { useEffect, useState } from 'react';

const ROUTES = [
  ['login', /^\/login$/],
  ['signup', /^\/signup$/],
  ['shop', /^\/?$/],
  ['product', /^\/product\/([^/]+)$/],
  ['tryon', /^\/tryon(?:\/([^/]+))?$/],
  ['cart', /^\/cart$/],
  ['photo', /^\/photo$/],
  ['my', /^\/my(?:\/([a-z]+))?$/],
];

/** "#/product/dataset-15970?x" → { name: 'product', id: 'dataset-15970', path } */
export function parseHash(hash) {
  const path = decodeURIComponent(String(hash ?? '').replace(/^#/, '').split('?')[0]) || '/';
  for (const [name, re] of ROUTES) {
    const m = path.match(re);
    if (m) return { name, id: m[1] ?? null, path };
  }
  return { name: 'notFound', id: null, path };
}

export const PUBLIC_ROUTES = new Set(['login', 'signup']);

export function navigate(path, { replace = false } = {}) {
  const hash = `#${path}`;
  if (replace) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search + hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = path;
  }
}

export const productPath = (id) => `/product/${encodeURIComponent(id)}`;
export const tryOnPath = (id) => `/tryon/${encodeURIComponent(id)}`;

export function useHashRoute() {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
