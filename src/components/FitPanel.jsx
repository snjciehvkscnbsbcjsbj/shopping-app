import { productName, productLink, hasFitMeasurements } from '../lib/catalog.js';

const STOCK_LABEL = { in_stock: '재고 있음', low: '품절 임박', out_of_stock: '품절', unknown: '재고 확인 필요' };

/** 상의 선택 + 사이즈 선택 + 부위별 핏 예측 문장 */
export default function FitPanel({
  tops,
  product,
  onProductChange,
  sizeLabel,
  onSizeChange,
  recommended,
  fit,
  showFitLabels,
  onShowFitLabelsChange,
}) {
  const size = product?.sizes.find((s) => s.label === sizeLabel);

  return (
    <div className="fit-panel">
      <label className="field">
        상의
        <select value={product?.id ?? ''} onChange={(e) => onProductChange(e.target.value)}>
          {tops.map((p) => (
            <option key={p.id} value={p.id} disabled={!hasFitMeasurements(p)}>
              {productName(p)}
              {hasFitMeasurements(p) ? '' : ' — 실측 정보 없음'}
            </option>
          ))}
        </select>
      </label>

      {product && (
        <>
          <div className="sizes" role="radiogroup" aria-label="사이즈">
            {product.sizes.map((s) => (
              <button
                key={s.label}
                type="button"
                role="radio"
                aria-checked={s.label === sizeLabel}
                className={s.label === sizeLabel ? 'on' : ''}
                onClick={() => onSizeChange(s.label)}
              >
                {s.label}
                {s.label === recommended && <em> 추천</em>}
                <small>{STOCK_LABEL[s.stock?.status] ?? ''}</small>
              </button>
            ))}
          </div>

          <label className="toggle">
            <input type="checkbox" checked={showFitLabels} onChange={(e) => onShowFitLabelsChange(e.target.checked)} />
            핏 표시 <small>(마네킹 옆 부위별 라벨)</small>
          </label>

          {!hasFitMeasurements(product) && <p className="note">실측 정보 없음 — 핏 예측 대상이 아닙니다.</p>}

          {hasFitMeasurements(product) && size?.measurements && (
            <p className="garment-spec">
              실측 — 어깨 {size.measurements.shoulderWidth} · 가슴단면 {size.measurements.chestHalf} · 총장{' '}
              {size.measurements.totalLength} · 소매 {size.measurements.sleeveLength} · 소매통 {size.measurements.sleeveWidth ?? '정보 없음'} (cm)
            </p>
          )}

          {fit && (
            <>
              <p className="summary">
                <strong>{sizeLabel}</strong> {fit.summary}
              </p>
              <ul className="fit-list">
                {fit.parts.map((p) => (
                  <li key={p.part} className={p.status}>
                    <span className="badge">{p.statusLabel}</span>
                    {p.message}
                  </li>
                ))}
              </ul>
            </>
          )}

          <p className="note">
            재고는 {product.stockCheckedAt?.slice(0, 10) ?? '-'} 기준입니다. 최신 재고는{' '}
            <a href={productLink(product)} target="_blank" rel="noreferrer">
              구매 링크
            </a>
            에서 확인하세요.
          </p>
        </>
      )}
    </div>
  );
}
