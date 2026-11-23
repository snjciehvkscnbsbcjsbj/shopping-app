import { productName, productLink, productBrand, productImage, hasFitMeasurements, isVerifiedProduct, isDatasetProduct } from '../lib/catalog.js';
import { ProductLabels, PriceText } from './ProductList.jsx';

const GENDER_KO = { male: '남성', female: '여성' };
/** 상의 드롭다운 묶음: 실측 확인 상품 → 샘플 → 데이터셋(남성/여성) */
function groupTops(tops) {
  const groups = [
    ['실측 확인 상품', tops.filter(isVerifiedProduct)],
    ['샘플', tops.filter((p) => !isVerifiedProduct(p) && !isDatasetProduct(p))],
    ...['male', 'female'].map((g) => [`${GENDER_KO[g]} · 표준 실측(추정)`, tops.filter((p) => isDatasetProduct(p) && p.gender === g)]),
  ];
  return groups.filter(([, list]) => list.length);
}

const STOCK_LABEL = { in_stock: '재고 있음', low: '품절 임박', out_of_stock: '품절', unknown: '재고 확인 필요' };

/** 상의 선택 + 사이즈 선택 + 부위별 핏 예측 문장 */
/** 상품 성별 ≠ 내 체형 성별: 안내 + 그 성별 마네킹으로 보기(프로필은 그대로) */
function GenderHint({ hint }) {
  if (!hint) return null;
  const g = GENDER_KO[hint.productGender];
  if (hint.previewing) {
    return (
      <div className="gender-hint on">
        <p>
          {g} 표준 체형(키 {hint.previewHeight}cm, 체형 축은 내 선택 그대로)으로 보는 중입니다. 체형 프로필은 바뀌지 않았어요.
        </p>
        <button type="button" onClick={hint.onReset}>
          내 체형으로 돌아가기
        </button>
      </div>
    );
  }
  return (
    <div className="gender-hint">
      <p>
        {g} 상품이에요. 지금 체형은 {GENDER_KO[hint.productGender === 'female' ? 'male' : 'female']}이라 핏이 실제와 다르게 보일 수 있어요.
      </p>
      <button type="button" onClick={hint.onPreview}>
        {g} 마네킹으로 보기
      </button>
    </div>
  );
}

export default function FitPanel({
  tops,
  loading,
  genderHint,
  product,
  onProductChange,
  sizeLabel,
  onSizeChange,
  recommended,
  fit,
  showFitLabels,
  onShowFitLabelsChange,
  slots = [], // 하의·신발 슬롯 핏 결과: [{ key, title, product, sizeLabel, onSizeChange, recommended, sizes, result, advice, onRemove }]
}) {
  const size = product?.sizes.find((s) => s.label === sizeLabel);

  return (
    <div className="fit-panel">
      <label className="field">
        상의
        <select value={product?.id ?? ''} onChange={(e) => onProductChange(e.target.value)}>
          {!product && <option value="">상의 없음 — 골라 주세요</option>}
          {groupTops(tops).map(([label, list]) => (
            <optgroup key={label} label={label}>
              {list.map((p) => (
                <option key={p.id} value={p.id} disabled={!hasFitMeasurements(p)}>
                  {productBrand(p) ? `${productBrand(p)} · ` : ''}
                  {productName(p)}
                  {hasFitMeasurements(p) ? '' : ' — 실측 정보 없음'}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {loading && <small className="note">공개 데이터셋 상품을 불러오는 중…</small>}
      </label>

      {product && (
        <>
          <div className="picked">
            {productImage(product) && <img src={productImage(product)} alt="" />}
            <div>
              <div className="labels">
                <ProductLabels product={product} showMeasure={false} />
              </div>
              <strong>{productName(product)}</strong>
              <span className="brand">{productBrand(product)}</span>
              <PriceText product={product} />
            </div>
          </div>
          <GenderHint hint={genderHint} />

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
                {/* 재고를 모르는 상품('재고 확인 필요')은 버튼마다 쓰지 않고 아래 안내 한 줄로 */}
                {s.stock?.status && s.stock.status !== 'unknown' && <small>{STOCK_LABEL[s.stock.status]}</small>}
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
              {product.measureLabel && <span className="chip estimate">{product.measureLabel}</span>}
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

          {productLink(product) ? (
            <p className="note">
              재고는 {product.stockCheckedAt?.slice(0, 10) ?? '-'} 기준입니다. 최신 재고는{' '}
              <a href={productLink(product)} target="_blank" rel="noreferrer">
                구매 링크
              </a>
              에서 확인하세요.
            </p>
          ) : (
            <p className="note">
              {isDatasetProduct(product)
                ? '공개 데이터셋 예시 상품이라 구매 링크·재고 정보가 없습니다. 가격은 예시, 실측은 표준 사이즈표 추정값입니다.'
                : '개발용 샘플 상품이라 구매 링크가 없습니다.'}
            </p>
          )}
        </>
      )}

      {slots.map((s) => (
        <SlotFit key={s.key} slot={s} />
      ))}
    </div>
  );
}

/** 하의·신발 슬롯: 사이즈 선택 + 핏 결과(부위별 또는 발 길이) */
function SlotFit({ slot }) {
  const { title, product, sizeLabel, onSizeChange, recommended, sizes, result, advice = [] } = slot;
  return (
    <section className="slot-fit">
      <h3>
        {title}
        <span className="slot-name">
          {productBrand(product) ? `${productBrand(product)} · ` : ''}
          {productName(product)}
        </span>
      </h3>
      <div className="sizes" role="radiogroup" aria-label={`${title} 사이즈`}>
        {product.sizes.map((s) => {
          const r = sizes?.find((x) => x.size === s.label);
          return (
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
              {r && <small>{r.parts ? FIT_SUMMARY_LABEL[r.status] : r.statusLabel}</small>}
            </button>
          );
        })}
      </div>
      {advice.map((a) => (
        <p key={a} className="advice">
          {a}
        </p>
      ))}
      {result?.summary && (
        <p className="summary">
          <strong>{sizeLabel}</strong> {result.summary}
        </p>
      )}
      <ul className="fit-list">
        {(result?.parts ?? (result ? [{ part: 'length', status: result.status, statusLabel: result.statusLabel, message: `길이: ${result.message}` }] : [])).map((p) => (
          <li key={p.part} className={`${p.status}${p.statusLabel === '수선' ? ' alter' : ''}`}>
            <span className="badge">{p.statusLabel}</span>
            {p.message}
          </li>
        ))}
      </ul>
    </section>
  );
}

const FIT_SUMMARY_LABEL = { fit: '잘 맞음', loose: '여유', tight: '작음' };
