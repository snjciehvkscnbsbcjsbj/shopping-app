import { useMemo, useState } from 'react';
import {
  productName,
  productBrand,
  productImage,
  productPrice,
  formatPrice,
  isTopLike,
  hasFitMeasurements,
  isVerifiedProduct,
  isDatasetProduct,
} from '../lib/catalog.js';

const CATEGORY_TABS = [
  { id: 'top', label: '상의', match: isTopLike },
  { id: 'bottom', label: '하의', match: (p) => p.category === 'bottom' },
  { id: 'shoes', label: '신발', match: (p) => p.category === 'shoes' },
];
const GENDER_TABS = [
  { id: 'all', label: '전체' },
  { id: 'male', label: '남성' },
  { id: 'female', label: '여성' },
];
const PAGE = 48;

/** 상품 배지·안내: 실측 확인 상품 / 예시 가격 / 표준 실측(추정) */
export function ProductLabels({ product, showMeasure = true }) {
  return (
    <>
      {isVerifiedProduct(product) && <span className="chip verified">실측 확인 상품</span>}
      {showMeasure && isDatasetProduct(product) && product.measureLabel && <span className="chip estimate">{product.measureLabel}</span>}
    </>
  );
}

export function PriceText({ product }) {
  const price = productPrice(product);
  if (price == null) return null;
  return (
    <span className="price">
      {formatPrice(price)}
      {product.priceLabel && <small className="price-label"> {product.priceLabel}</small>}
    </span>
  );
}

/** 메인 상품 목록: 종류·성별로 거르고, 상의를 누르면 핏 예측으로 */
export default function ProductList({ products, loading = false, error = null, selectedId, onPickTop }) {
  const [category, setCategory] = useState('top');
  const [gender, setGender] = useState('all');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const list = useMemo(() => {
    const match = CATEGORY_TABS.find((c) => c.id === category).match;
    return products.filter(
      (p) => match(p) && (gender === 'all' || p.gender === gender || p.gender === 'unisex') && (!verifiedOnly || isVerifiedProduct(p)),
    );
  }, [products, category, gender, verifiedOnly]);

  const reset = (fn) => (v) => {
    fn(v);
    setLimit(PAGE);
  };

  return (
    <div className="product-list">
      <div className="filters">
        <div className="seg" role="tablist" aria-label="종류">
          {CATEGORY_TABS.map((c) => (
            <button key={c.id} type="button" className={category === c.id ? 'on' : ''} aria-selected={category === c.id} onClick={() => reset(setCategory)(c.id)}>
              {c.label}
            </button>
          ))}
        </div>
        <div className="seg" role="tablist" aria-label="성별">
          {GENDER_TABS.map((g) => (
            <button key={g.id} type="button" className={gender === g.id ? 'on' : ''} aria-selected={gender === g.id} onClick={() => reset(setGender)(g.id)}>
              {g.label}
            </button>
          ))}
        </div>
        <label className="toggle">
          <input type="checkbox" checked={verifiedOnly} onChange={(e) => reset(setVerifiedOnly)(e.target.checked)} />
          실측 확인 상품만
        </label>
      </div>
      <p className="note">
        {loading ? '상품을 불러오는 중…' : `${list.length}개 · `}
        {!loading && (category === 'top' ? '상의를 누르면 핏 예측으로 이동합니다.' : '코디 추천에 쓰이는 상품입니다.')}
      </p>
      {error && <p className="reg-msg error">{error}</p>}

      <ul className="cards" aria-busy={loading}>
        {list.slice(0, limit).map((p) => {
          const pickable = isTopLike(p) && hasFitMeasurements(p);
          const body = (
            <>
              <div className="thumb">
                {productImage(p) ? <img src={productImage(p)} alt="" loading="lazy" /> : <span className="noimg">이미지 없음</span>}
              </div>
              <div className="info">
                <div className="labels">
                  <ProductLabels product={p} showMeasure={false} />
                </div>
                <strong className="name">{productName(p)}</strong>
                <span className="brand">{productBrand(p)}</span>
                <PriceText product={p} />
              </div>
            </>
          );
          return (
            <li key={p.id} className={p.id === selectedId ? 'on' : ''}>
              {pickable ? (
                <button type="button" className="card" onClick={() => onPickTop(p.id)}>
                  {body}
                </button>
              ) : (
                <div className="card">{body}</div>
              )}
            </li>
          );
        })}
        {loading &&
          Array.from({ length: 9 }, (_, i) => (
            <li key={`skeleton-${i}`} className="skeleton" aria-hidden="true">
              <div className="card">
                <div className="thumb" />
                <div className="info">
                  <span className="bar w80" />
                  <span className="bar w50" />
                  <span className="bar w40" />
                </div>
              </div>
            </li>
          ))}
      </ul>
      {list.length > limit && (
        <button type="button" className="more" onClick={() => setLimit((n) => n + PAGE)}>
          더 보기 ({list.length - limit}개 남음)
        </button>
      )}
    </div>
  );
}
