import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import axesData from '../data/bodyAxes.json';
import catalog from '../data/products.json';
import { computeMeasurements, defaultBodyInput, clampMeasurement } from './lib/bodyMeasurements.js';
import { predictFit, recommendSize, hasTopMeasurements, garmentForDrawing } from './lib/fitPredict.js';
import { garmentColor } from './lib/colors.js';
import BodyForm from './components/BodyForm.jsx';
import Mannequin from './components/Mannequin.jsx';
import FitPanel from './components/FitPanel.jsx';
import RegisterPanel from './components/RegisterPanel.jsx';
import ProductList from './components/ProductList.jsx';
import { isTopLike, hasFitMeasurements, mergeCatalogs } from './lib/catalog.js';
import { IMPORT_QUERY } from './lib/productImport/bookmarklet.js';
import { DATASET_SOURCE_LABEL } from './lib/datasetCatalog/convert.js';
import './styles.css';

// three.js는 무거우므로 3D 보기를 처음 열 때 불러옴
const Mannequin3D = lazy(() => import('./components/Mannequin3D.jsx'));

// 공개 데이터셋 상품(약 1MB)은 JS 번들에 넣지 않고 public/catalog.json을 fetch로 불러옴
const DATASET_URL = '/catalog.json';
// 처음 고를 상의: products.json(번들에 있음)에서 핏 예측 가능한 첫 상의
const FIRST_FIT_TOP = mergeCatalogs(catalog).products.filter(isTopLike).find(hasFitMeasurements);

/** public/catalog.json 불러오기. { products: [] | null(불러오는 중), error } */
function useDatasetCatalog() {
  const [state, setState] = useState({ products: null, error: null });
  useEffect(() => {
    let alive = true;
    fetch(DATASET_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`상품 목록을 불러오지 못했습니다 (응답 ${res.status})`);
        return res.json();
      })
      .then((data) => alive && setState({ products: data.products ?? [], error: null }))
      .catch((e) => alive && setState({ products: [], error: e.message }));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

const TABS = [
  { id: 'body', label: '체형 선택' },
  { id: 'shop', label: '상품 목록' },
  { id: 'fit', label: '핏 예측' },
  { id: 'register', label: '상품 등록' },
];

// 북마클릿이 연 창이면 상품 등록 탭으로 시작
const initialTab = () => (typeof window !== 'undefined' && window.location.search.includes(IMPORT_QUERY) ? 'register' : 'body');

export default function App() {
  const [tab, setTab] = useState(initialTab);
  const [input, setInput] = useState(() => defaultBodyInput(axesData));
  const [overrides, setOverrides] = useState({}); // { key: 사용자가 입력한 문자열 }
  const [productId, setProductId] = useState(FIRST_FIT_TOP?.id);
  const [sizeLabel, setSizeLabel] = useState(null); // null이면 추천 사이즈
  const [showFitLabels, setShowFitLabels] = useState(true);
  const [viewMode, setViewMode] = useState('3d'); // '3d' | '2d'
  // 상품 성별과 내 체형 성별이 다를 때 잠깐 다른 성별 마네킹으로 보기(체형 프로필은 바꾸지 않음)
  const [previewGender, setPreviewGender] = useState(null);

  // 상품 목록 = products.json(실측 확인·샘플) + public/catalog.json(공개 데이터셋)
  const dataset = useDatasetCatalog();
  const all = useMemo(() => mergeCatalogs(catalog, { products: dataset.products ?? [] }).products, [dataset.products]);
  // 상의 목록. 실측(어깨·가슴단면·총장·소매길이)이 있는 상의만 핏 예측·마네킹 착장 대상, 나머지는 '실측 정보 없음'
  const tops = useMemo(() => all.filter(isTopLike), [all]);

  // 마네킹에 쓰는 체형: 보통은 내 프로필, 미리보기 중이면 그 성별의 표준 키 + 내 체형 축 선택
  const viewInput = useMemo(
    () => (previewGender ? { ...input, gender: previewGender, height: axesData.genders[previewGender].defaultHeight } : input),
    [input, previewGender],
  );
  const height = Number(viewInput.height) || axesData.genders[viewInput.gender].defaultHeight;
  const computed = useMemo(() => computeMeasurements(axesData, { ...viewInput, height }), [viewInput, height]);

  // 최종 치수 = 계산값 + 사용자 수정값(숫자로 읽히는 것만, 범위 안으로). 다른 성별 미리보기 중에는 수정값을 쓰지 않음
  const body = useMemo(() => {
    const out = { ...computed };
    if (previewGender) return out;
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

  const product = tops.find((p) => p.id === productId);
  const pickProduct = (id) => {
    setProductId(id);
    setSizeLabel(null);
    setPreviewGender(null);
  };
  const fitReady = hasFitMeasurements(product);
  const recommended = useMemo(() => (fitReady ? recommendSize(body, product) : null), [body, product, fitReady]);
  const activeSize = sizeLabel ?? recommended ?? product?.sizes[0]?.label;
  const activeMeasurements = fitReady ? product.sizes.find((s) => s.label === activeSize)?.measurements : undefined;
  // 핏 판정은 실측표 그대로(소매통이 없으면 '정보 없음'), 3D 옷은 빠진 소매통을 추정해서 그림
  const garment = useMemo(() => garmentForDrawing(activeMeasurements, product?.fitType), [activeMeasurements, product]);
  const fit = useMemo(
    () => (hasTopMeasurements(activeMeasurements) ? predictFit(body, activeMeasurements, { stretch: product.fabric?.stretch }) : null),
    [body, activeMeasurements, product],
  );

  const shape = useMemo(
    () => ({ gender: viewInput.gender, bodyFat: viewInput.bodyFat, torsoDepth: viewInput.torsoDepth, muscleMass: viewInput.muscleMass, shoulderFrame: viewInput.shoulderFrame }),
    [viewInput.gender, viewInput.bodyFat, viewInput.torsoDepth, viewInput.muscleMass, viewInput.shoulderFrame],
  );

  // 상품 성별(남성/여성)이 내 체형 성별과 다르면 핏 예측 화면에 안내
  const genderHint =
    product && ['male', 'female'].includes(product.gender) && product.gender !== input.gender
      ? {
          productGender: product.gender,
          previewing: previewGender === product.gender,
          onPreview: () => setPreviewGender(product.gender),
          onReset: () => setPreviewGender(null),
          previewHeight: axesData.genders[product.gender].defaultHeight,
        }
      : null;

  const handleInputChange = (next) => {
    // 성별을 바꿨는데 키가 이전 성별 기본값 그대로면 새 성별 기본 키로 맞춰 줌
    if (next.gender !== input.gender && input.height === axesData.genders[input.gender].defaultHeight) {
      next = { ...next, height: axesData.genders[next.gender].defaultHeight };
    }
    setInput(next);
  };

  const handleOverride = (key, value) =>
    setOverrides((prev) => {
      const next = { ...prev };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });

  return (
    <div className="app">
      <header>
        <h1>AI 핏 쇼핑</h1>
        <nav className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="layout">
        <section className="stage">
          <div className="view-mode" role="tablist" aria-label="마네킹 보기">
            <button type="button" role="tab" aria-selected={viewMode === '3d'} className={viewMode === '3d' ? 'on' : ''} onClick={() => setViewMode('3d')}>
              3D 회전 보기
            </button>
            <button type="button" role="tab" aria-selected={viewMode === '2d'} className={viewMode === '2d' ? 'on' : ''} onClick={() => setViewMode('2d')}>
              2D 정면 보기
            </button>
          </div>
          {viewMode === '3d' ? (
            <Suspense fallback={<div className="mannequin3d loading">3D 마네킹 불러오는 중…</div>}>
              <Mannequin3D
                body={body}
                height={height}
                shape={shape}
                referenceBody={referenceBody}
                garment={tab === 'fit' ? garment : null}
                structure={product?.shoulderStructure ?? 'soft'}
                color={garmentColor(product)}
                fit={tab === 'fit' ? fit : null}
                showFitLabels={showFitLabels}
              />
            </Suspense>
          ) : (
            <Mannequin
              body={body}
              height={height}
              shape={shape}
              garment={tab === 'fit' ? garment : null}
              structure={product?.shoulderStructure ?? 'soft'}
              color={garmentColor(product)}
              fit={tab === 'fit' ? fit : null}
              showFitLabels={showFitLabels}
            />
          )}
        </section>

        <section className="panel">
          {tab === 'body' && (
            <BodyForm
              axesData={axesData}
              input={input}
              onInputChange={handleInputChange}
              computed={computed}
              overrides={overrides}
              onOverrideChange={handleOverride}
              onResetOverrides={() => setOverrides({})}
            />
          )}
          {tab === 'shop' && (
            <ProductList
              products={all}
              loading={dataset.products === null}
              error={dataset.error}
              selectedId={productId}
              onPickTop={(id) => {
                pickProduct(id);
                setTab('fit');
              }}
            />
          )}
          {tab === 'register' && <RegisterPanel catalog={catalog} />}
          {tab === 'fit' && (
            <FitPanel
              tops={tops}
              loading={dataset.products === null}
              product={product}
              genderHint={genderHint}
              onProductChange={pickProduct}
              sizeLabel={activeSize}
              onSizeChange={setSizeLabel}
              recommended={recommended}
              fit={fit}
              showFitLabels={showFitLabels}
              onShowFitLabelsChange={setShowFitLabels}
            />
          )}
        </section>
      </main>

      <footer className="credits">{DATASET_SOURCE_LABEL}</footer>
    </div>
  );
}
