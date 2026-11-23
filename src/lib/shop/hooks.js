// 온미 화면 공통 훅: 상품 목록 불러오기, 로그인 세션 + 사용자 데이터, 체형 치수 계산.
import { useCallback, useEffect, useMemo, useState } from 'react';
import axesData from '../../../data/bodyAxes.json';
import localCatalog from '../../../data/products.json';
import { computeMeasurements, defaultBodyInput, clampMeasurement } from '../bodyMeasurements.js';
import { mergeCatalogs } from '../catalog.js';
import { browserStorage, createAuth } from './auth.js';
import { loadUserData, saveUserData, emptyUserData, DEMO_PROFILE } from './userData.js';

export { axesData, localCatalog };

// 공개 데이터셋 상품(약 1MB)은 JS 번들에 넣지 않고 public/catalog.json을 fetch로 불러옴
const DATASET_URL = '/catalog.json';

/** 상품 목록 = products.json(번들) + public/catalog.json(fetch). { all, loading, error } */
export function useCatalog() {
  const [dataset, setDataset] = useState({ products: null, error: null });
  useEffect(() => {
    let alive = true;
    fetch(DATASET_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`상품 목록을 불러오지 못했습니다 (응답 ${res.status})`);
        return res.json();
      })
      .then((data) => alive && setDataset({ products: data.products ?? [], error: null }))
      .catch((e) => alive && setDataset({ products: [], error: e.message }));
    return () => {
      alive = false;
    };
  }, []);
  const all = useMemo(() => mergeCatalogs(localCatalog, { products: dataset.products ?? [] }).products, [dataset.products]);
  return { all, loading: dataset.products === null, error: dataset.error };
}

const storage = browserStorage();
const auth = createAuth(storage);
// StrictMode에서 효과가 두 번 돌아도 데모 계정을 한 번만 만들도록 공유
let demoReady = null;
function ensureDemoOnce() {
  demoReady ??= auth.ensureDemo().then((created) => {
    const d = loadUserData(storage, 'demo');
    if (created || !d.profile) saveUserData(storage, 'demo', { ...d, profile: DEMO_PROFILE });
  });
  return demoReady;
}

/** 새 계정의 기본 체형(남성 표준). 마이페이지에서 바꿈 */
export const defaultProfile = (gender = 'male') => ({ input: defaultBodyInput(axesData, gender), overrides: {} });

/**
 * 로그인 세션 + 사용자 데이터(체형·좋아요·장바구니).
 * update(fn): 현재 데이터를 받아 새 데이터를 돌려주면 저장까지 함
 */
export function useSession() {
  const [state, setState] = useState({ ready: false, user: null, data: emptyUserData(), error: null });

  useEffect(() => {
    let alive = true;
    ensureDemoOnce()
      .catch((e) => e)
      .then((err) => {
        if (!alive) return;
        const user = auth.currentUser();
        setState({
          ready: true,
          user,
          data: user ? loadUserData(storage, user.username) : emptyUserData(),
          error: err instanceof Error ? `계정 저장소를 준비하지 못했습니다: ${err.message}` : null,
        });
      });
    return () => {
      alive = false;
    };
  }, []);

  const logIn = useCallback(async (username, password) => {
    const user = await auth.logIn(username, password);
    setState((s) => ({ ...s, user, data: loadUserData(storage, user.username) }));
    return user;
  }, []);

  const signUp = useCallback(async (username, password, profile) => {
    await auth.signUp(username, password);
    const user = await auth.logIn(username, password);
    const data = { ...emptyUserData(), profile: profile ?? defaultProfile() };
    saveUserData(storage, user.username, data);
    setState((s) => ({ ...s, user, data }));
    return user;
  }, []);

  const logOut = useCallback(() => {
    auth.logOut();
    setState((s) => ({ ...s, user: null, data: emptyUserData() }));
  }, []);

  const update = useCallback((fn) => {
    setState((s) => {
      if (!s.user) return s;
      const data = fn(s.data);
      saveUserData(storage, s.user.username, data);
      return { ...s, data };
    });
  }, []);

  return { ...state, logIn, signUp, logOut, update };
}

/** 체형 입력 + 직접 수정값 → 치수 (핏 배지용, 미리보기 없음) */
export function bodyFromProfile(profile) {
  const input = profile?.input ?? defaultBodyInput(axesData, 'male');
  const height = Number(input.height) || axesData.genders[input.gender].defaultHeight;
  const out = computeMeasurements(axesData, { ...input, height });
  for (const [key, raw] of Object.entries(profile?.overrides ?? {})) {
    const n = Number(raw);
    if (raw !== '' && Number.isFinite(n)) out[key] = clampMeasurement(axesData, key, n);
  }
  return out;
}

/**
 * 마네킹용 체형. previewGender가 있으면 그 성별 표준 키 + 내 체형 축 선택(프로필은 그대로, 수정값은 안 씀)
 */
export function useBody(profile, previewGender = null) {
  const input = profile?.input ?? defaultBodyInput(axesData, 'male');
  const overrides = profile?.overrides ?? {};
  const viewInput = useMemo(
    () => (previewGender ? { ...input, gender: previewGender, height: axesData.genders[previewGender].defaultHeight } : input),
    [input, previewGender],
  );
  const height = Number(viewInput.height) || axesData.genders[viewInput.gender].defaultHeight;
  const computed = useMemo(() => computeMeasurements(axesData, { ...viewInput, height }), [viewInput, height]);
  const body = useMemo(() => {
    if (previewGender) return computed;
    const out = { ...computed };
    for (const [key, raw] of Object.entries(overrides)) {
      const n = Number(raw);
      if (raw !== '' && Number.isFinite(n)) out[key] = clampMeasurement(axesData, key, n);
    }
    return out;
  }, [computed, overrides, previewGender]);
  // 같은 성별·키의 표준 체형(모든 축 '보통'): 3D 옷의 앞 기장 들림 기준
  const referenceBody = useMemo(
    () => computeMeasurements(axesData, { ...defaultBodyInput(axesData, viewInput.gender), height }),
    [viewInput.gender, height],
  );
  const shape = useMemo(
    () => ({
      gender: viewInput.gender,
      bodyFat: viewInput.bodyFat,
      torsoDepth: viewInput.torsoDepth,
      muscleMass: viewInput.muscleMass,
      shoulderFrame: viewInput.shoulderFrame,
    }),
    [viewInput.gender, viewInput.bodyFat, viewInput.torsoDepth, viewInput.muscleMass, viewInput.shoulderFrame],
  );
  return { input, viewInput, height, computed, body, referenceBody, shape };
}

/** 체형 요약 한 줄 (예: "남성 · 178cm · 어깨 넓음 · 근육질") */
export function profileSummary(profile) {
  const input = profile?.input;
  if (!input) return '';
  const parts = [axesData.genders[input.gender]?.label ?? input.gender, `${input.height}cm`];
  for (const axis of axesData.axes) {
    const v = input[axis.id];
    if (v && v !== 'normal') {
      const level = axis.levels.find((l) => (l.id ?? l) === v);
      parts.push(`${axis.label ?? axis.id} ${level?.label ?? v}`);
    }
  }
  return parts.join(' · ');
}
