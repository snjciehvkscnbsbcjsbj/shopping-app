import { useEffect, useMemo, useRef, useState } from 'react';
import axesData from '../../data/bodyAxes.json';
import Mannequin from './Mannequin.jsx';
import { computeMeasurements, defaultBodyInput } from '../lib/bodyMeasurements.js';
import { garmentForDrawing } from '../lib/fitPredict.js';
import { garmentColor } from '../lib/colors.js';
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
import { productPath } from '../lib/shop/router.js';

export const PAGE_SIZE = 40;

/** 상품 배지·안내: 실측 확인 상품 / 표준 실측(추정) */
export function ProductLabels({ product, showMeasure = true }) {
  return (
    <>
      {isVerifiedProduct(product) && <span className="chip verified">실측 확인 상품</span>}
      {showMeasure && isDatasetProduct(product) && product.measureLabel && <span className="chip estimate">{product.measureLabel}</span>}
    </>
  );
}

/** 가격 + (예시 가격) */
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

// 사진 없는 상의: 기존 2D 마네킹 렌더러로 그 상품 M(또는 첫) 사이즈를 표준 체형에 입혀 보여 줌
const standardBodies = {};
function standardBody(gender) {
  const g = gender === 'female' ? 'female' : 'male';
  standardBodies[g] ??= (() => {
    const input = defaultBodyInput(axesData, g);
    return { input, body: computeMeasurements(axesData, input) };
  })();
  return standardBodies[g];
}

function RenderedImage({ product }) {
  const { input, body } = standardBody(product.gender);
  const size = product.sizes.find((s) => s.label === 'M') ?? product.sizes.find((s) => hasFitMeasurements({ ...product, sizes: [s] }));
  const garment = garmentForDrawing(size?.measurements, product.fitType);
  if (!garment) return <span className="noimg">이미지 없음</span>;
  return (
    <div className="rendered" title="사진이 없어 앱의 마네킹 렌더러로 그린 착장 이미지">
      <Mannequin
        body={body}
        height={input.height}
        shape={{ gender: input.gender }}
        garment={garment}
        structure={product.shoulderStructure ?? 'soft'}
        color={garmentColor(product)}
        showFitLabels={false}
        renderWidth={240}
      />
      <small>마네킹 착장 이미지</small>
    </div>
  );
}

/** 상품 이미지. 사진이 없거나 깨지면 상의는 마네킹 렌더, 나머지는 '이미지 없음' */
export function ProductImage({ product, eager = false }) {
  const src = productImage(product);
  const [broken, setBroken] = useState(false);
  if (src && !broken) {
    return <img src={src} alt={productName(product)} loading={eager ? 'eager' : 'lazy'} onError={() => setBroken(true)} />;
  }
  if (isTopLike(product) && hasFitMeasurements(product)) return <RenderedImage product={product} />;
  return <span className="noimg">이미지 없음</span>;
}

export function FitBadge({ badge, withSize = false }) {
  if (!badge) return null;
  return (
    <span className={`fit-badge ${badge.tone}`}>
      {badge.label}
      {withSize && badge.size ? <em> · {badge.size}</em> : null}
    </span>
  );
}

export function LikeButton({ liked, onToggle, label }) {
  return (
    <button
      type="button"
      className={`like${liked ? ' on' : ''}`}
      aria-pressed={liked}
      aria-label={liked ? `${label} 좋아요 취소` : `${label} 좋아요`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.4 4.5 7 4.5c2 0 3.4 1.1 5 3 1.6-1.9 3-3 5-3 3.6 0 5.6 3.5 4.3 6.8-1.8 4.6-9.3 9.2-9.3 9.2z" />
      </svg>
    </button>
  );
}

export function ProductCard({ product, badge, liked, onToggleLike }) {
  const name = productName(product);
  return (
    <li className="product-card">
      <a href={`#${productPath(product.id)}`} className="card-link">
        <div className="thumb">
          <ProductImage product={product} />
          {onToggleLike && <LikeButton liked={liked} onToggle={() => onToggleLike(product.id)} label={name} />}
        </div>
        <div className="info">
          <span className="brand">{productBrand(product) || ' '}</span>
          <strong className="name">{name}</strong>
          <PriceText product={product} />
          <div className="labels">
            <FitBadge badge={badge} />
            <ProductLabels product={product} showMeasure={false} />
          </div>
        </div>
      </a>
    </li>
  );
}

export function SkeletonCards({ count = 10 }) {
  return Array.from({ length: count }, (_, i) => (
    <li key={`skeleton-${i}`} className="product-card skeleton" aria-hidden="true">
      <div className="card-link">
        <div className="thumb" />
        <div className="info">
          <span className="bar w40" />
          <span className="bar w80" />
          <span className="bar w50" />
        </div>
      </div>
    </li>
  ));
}

/**
 * 상품 그리드: 처음 PAGE_SIZE개, 끝에 닿으면 자동으로 더 보여 줌(무한 스크롤) + '더 보기' 버튼.
 * resetKey가 바뀌면(필터·정렬 변경) 처음부터.
 */
export default function ProductList({ products, loading = false, error = null, badges, likes = [], onToggleLike, resetKey, empty = '조건에 맞는 상품이 없습니다.' }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const sentinel = useRef(null);
  const likeSet = useMemo(() => new Set(likes), [likes]);

  useEffect(() => setLimit(PAGE_SIZE), [resetKey]);

  const hasMore = !loading && products.length > limit;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && setLimit((n) => n + PAGE_SIZE), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, limit]);

  return (
    <div className="product-list">
      {error && <p className="reg-msg error">{error}</p>}
      <ul className="product-grid" aria-busy={loading}>
        {products.slice(0, limit).map((p) => (
          <ProductCard key={p.id} product={p} badge={badges?.get(p.id)} liked={likeSet.has(p.id)} onToggleLike={onToggleLike} />
        ))}
        {loading && <SkeletonCards />}
      </ul>
      {!loading && !products.length && <p className="empty">{empty}</p>}
      {hasMore && (
        <div ref={sentinel} className="more-wrap">
          <button type="button" className="more" onClick={() => setLimit((n) => n + PAGE_SIZE)}>
            더 보기 ({products.length - limit}개 남음)
          </button>
        </div>
      )}
    </div>
  );
}
