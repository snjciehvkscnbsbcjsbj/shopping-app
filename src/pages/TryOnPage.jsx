import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import Mannequin from '../components/Mannequin.jsx';
import FitPanel from '../components/FitPanel.jsx';
import { predictFit, recommendSize, hasTopMeasurements, garmentForDrawing } from '../lib/fitPredict.js';
import { garmentColor } from '../lib/colors.js';
import { hasFitMeasurements } from '../lib/catalog.js';
import { axesData, useBody } from '../lib/shop/hooks.js';
import { navigate, productPath, tryOnPath } from '../lib/shop/router.js';

// three.js는 무거우므로 3D 입어보기를 처음 열 때 불러옴
const Mannequin3D = lazy(() => import('../components/Mannequin3D.jsx'));

const sizeFromHash = () => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('size');

/** 3D 입어보기: 기존 3D/2D 마네킹 + 핏 예측 패널. 체형은 로그인한 사용자 프로필 */
export default function TryOnPage({ product, tops, loading, profile }) {
  const [sizeLabel, setSizeLabel] = useState(sizeFromHash);
  const [showFitLabels, setShowFitLabels] = useState(true);
  const [viewMode, setViewMode] = useState('3d');
  // 상품 성별과 내 체형 성별이 다를 때 잠깐 다른 성별 마네킹으로 보기(체형 프로필은 바꾸지 않음)
  const [previewGender, setPreviewGender] = useState(null);
  useEffect(() => {
    setSizeLabel(sizeFromHash());
    setPreviewGender(null);
  }, [product?.id]);

  const { input, height, body, referenceBody, shape } = useBody(profile, previewGender);
  const fitReady = hasFitMeasurements(product);
  const recommended = useMemo(() => (fitReady ? recommendSize(body, product) : null), [body, product, fitReady]);
  const activeSize = product?.sizes.some((s) => s.label === sizeLabel) ? sizeLabel : (recommended ?? product?.sizes[0]?.label);
  const activeMeasurements = fitReady ? product.sizes.find((s) => s.label === activeSize)?.measurements : undefined;
  // 핏 판정은 실측표 그대로(소매통이 없으면 '정보 없음'), 3D 옷은 빠진 소매통을 추정해서 그림
  const garment = useMemo(() => garmentForDrawing(activeMeasurements, product?.fitType), [activeMeasurements, product]);
  const fit = useMemo(
    () => (hasTopMeasurements(activeMeasurements) ? predictFit(body, activeMeasurements, { stretch: product.fabric?.stretch }) : null),
    [body, activeMeasurements, product],
  );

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

  if (!product) {
    return <main className="tryon">{loading ? <div className="detail-loading">상품을 불러오는 중…</div> : <p className="empty">상품을 찾을 수 없습니다.</p>}</main>;
  }

  return (
    <main className="tryon">
      <div className="tryon-top">
        <a href={`#${productPath(product.id)}`} className="back">
          ← 상품 상세로
        </a>
        <h1>3D로 입어보기</h1>
      </div>
      <div className="layout">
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
                garment={garment}
                structure={product.shoulderStructure ?? 'soft'}
                color={garmentColor(product)}
                fit={fit}
                showFitLabels={showFitLabels}
              />
            </Suspense>
          ) : (
            <Mannequin
              body={body}
              height={height}
              shape={shape}
              garment={garment}
              structure={product.shoulderStructure ?? 'soft'}
              color={garmentColor(product)}
              fit={fit}
              showFitLabels={showFitLabels}
            />
          )}
        </section>

        <section className="panel">
          <FitPanel
            tops={tops}
            loading={loading}
            product={product}
            genderHint={genderHint}
            onProductChange={(id) => navigate(tryOnPath(id), { replace: true })}
            sizeLabel={activeSize}
            onSizeChange={setSizeLabel}
            recommended={recommended}
            fit={fit}
            showFitLabels={showFitLabels}
            onShowFitLabelsChange={setShowFitLabels}
          />
        </section>
      </div>
    </main>
  );
}
