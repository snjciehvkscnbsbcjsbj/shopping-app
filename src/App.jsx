import { lazy, Suspense, useMemo, useState } from 'react';
import axesData from '../data/bodyAxes.json';
import catalog from '../data/products.json';
import { computeMeasurements, defaultBodyInput, clampMeasurement } from './lib/bodyMeasurements.js';
import { predictFit, recommendSize, hasTopMeasurements, garmentForDrawing } from './lib/fitPredict.js';
import { garmentColor } from './lib/colors.js';
import BodyForm from './components/BodyForm.jsx';
import Mannequin from './components/Mannequin.jsx';
import FitPanel from './components/FitPanel.jsx';
import RegisterPanel from './components/RegisterPanel.jsx';
import { isTopLike, hasFitMeasurements } from './lib/catalog.js';
import { IMPORT_QUERY } from './lib/productImport/bookmarklet.js';
import './styles.css';

// three.js는 무거우므로 3D 보기를 처음 열 때 불러옴
const Mannequin3D = lazy(() => import('./components/Mannequin3D.jsx'));

// 상의 목록. 실측(상의 5개 항목)이 있는 상의만 핏 예측·마네킹 착장 대상, 나머지는 '실측 정보 없음'
const TOPS = catalog.products.filter(isTopLike);
const FIT_TOPS = TOPS.filter(hasFitMeasurements);

const TABS = [
  { id: 'body', label: '체형 선택' },
  { id: 'fit', label: '핏 예측' },
  { id: 'register', label: '상품 등록' },
];

// 북마클릿이 연 창이면 상품 등록 탭으로 시작
const initialTab = () => (typeof window !== 'undefined' && window.location.search.includes(IMPORT_QUERY) ? 'register' : 'body');

export default function App() {
  const [tab, setTab] = useState(initialTab);
  const [input, setInput] = useState(() => defaultBodyInput(axesData));
  const [overrides, setOverrides] = useState({}); // { key: 사용자가 입력한 문자열 }
  const [productId, setProductId] = useState(FIT_TOPS[0]?.id);
  const [sizeLabel, setSizeLabel] = useState(null); // null이면 추천 사이즈
  const [showFitLabels, setShowFitLabels] = useState(true);
  const [viewMode, setViewMode] = useState('3d'); // '3d' | '2d'

  const height = Number(input.height) || axesData.genders[input.gender].defaultHeight;
  const computed = useMemo(() => computeMeasurements(axesData, { ...input, height }), [input, height]);

  // 최종 치수 = 계산값 + 사용자 수정값(숫자로 읽히는 것만, 범위 안으로)
  const body = useMemo(() => {
    const out = { ...computed };
    for (const [key, raw] of Object.entries(overrides)) {
      const n = Number(raw);
      if (raw !== '' && Number.isFinite(n)) out[key] = clampMeasurement(axesData, key, n);
    }
    return out;
  }, [computed, overrides]);

  // 같은 성별·키의 표준 체형(모든 축 '보통'): 3D 옷의 앞 기장 들림 기준
  const referenceBody = useMemo(
    () => computeMeasurements(axesData, { ...defaultBodyInput(axesData, input.gender), height }),
    [input.gender, height],
  );

  const product = TOPS.find((p) => p.id === productId);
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
    () => ({ gender: input.gender, bodyFat: input.bodyFat, torsoDepth: input.torsoDepth, muscleMass: input.muscleMass, shoulderFrame: input.shoulderFrame }),
    [input.gender, input.bodyFat, input.torsoDepth, input.muscleMass, input.shoulderFrame],
  );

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
          {tab === 'register' && <RegisterPanel catalog={catalog} />}
          {tab === 'fit' && (
            <FitPanel
              tops={TOPS}
              product={product}
              onProductChange={(id) => {
                setProductId(id);
                setSizeLabel(null);
              }}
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
    </div>
  );
}
