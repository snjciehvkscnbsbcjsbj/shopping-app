import { useEffect, useMemo, useState } from 'react';
import { ProductImage, ProductLabels, PriceText, FitBadge, LikeButton } from '../components/ProductList.jsx';
import { productName, productBrand, productLink, isTopLike, isDatasetProduct, canTryOnProduct } from '../lib/catalog.js';
import { fitBySize, BADGE } from '../lib/shop/shopFit.js';
import { TOP_FIELDS, BOTTOM_FIELDS, FIELD_LABELS } from '../lib/productImport/sizeTable.js';
import { SHOE_WIDTH } from '../lib/datasetCatalog/convert.js';
import { tryOnPath } from '../lib/shop/router.js';
import OutfitRecs from '../components/shop/OutfitRecs.jsx';

const CATEGORY_KO = { top: '상의', outer: '상의', bottom: '하의', shoes: '신발' };
const GENDER_KO = { male: '남성', female: '여성', unisex: '공용' };

/** 사이즈 1개의 판정: 상의·하의는 부위별, 신발은 발 길이 여유 */
export function SizeFitDetail({ fitResult }) {
  if (!fitResult) return null;
  if (fitResult.parts) {
    return (
      <ul className="fit-parts">
        {fitResult.parts.map((p) => (
          <li key={p.part} className={`${p.status}${p.statusLabel === '수선' ? ' alter' : ''}`}>
            <span className="part-status">{p.statusLabel}</span>
            <span>{p.message.replace(/^[^:]+:\s*/, '')}</span>
            <b className="part-name">{p.label}</b>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul className="fit-parts">
      <li className={fitResult.status}>
        <span className="part-status">{fitResult.statusLabel}</span>
        <span>{fitResult.message}</span>
        <b className="part-name">길이</b>
      </li>
    </ul>
  );
}

function MeasureTable({ product, selected }) {
  const fields = isTopLike(product) ? TOP_FIELDS : product.category === 'bottom' ? BOTTOM_FIELDS : [];
  const shown = fields.filter((f) => product.sizes.some((s) => typeof s.measurements?.[f] === 'number'));
  if (!shown.length) return null;
  return (
    <div className="measure">
      <h3>
        실측 사이즈 <small>(cm)</small>
        {product.measureLabel && <span className="chip estimate">{product.measureLabel}</span>}
      </h3>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>사이즈</th>
              {shown.map((f) => (
                <th key={f}>{FIELD_LABELS[f]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {product.sizes.map((s) => (
              <tr key={s.label} className={s.label === selected ? 'on' : ''}>
                <th>{s.label}</th>
                {shown.map((f) => (
                  <td key={f}>{s.measurements?.[f] ?? '-'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 상품 상세 */
export default function ProductPage({ product, loading, body, profileGender, liked, onToggleLike, onAddToCart, products = [], badges = new Map(), bodySummary = '', onSetSlot }) {
  const fit = useMemo(() => (product ? fitBySize(body, product) : null), [body, product]);
  const [size, setSize] = useState(null);
  const [toast, setToast] = useState('');
  useEffect(() => {
    setSize(fit?.recommended ?? null);
    setToast('');
  }, [product?.id, fit?.recommended]);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!product) {
    return (
      <main className="detail">
        {loading ? <div className="detail-loading">상품을 불러오는 중…</div> : <p className="empty">상품을 찾을 수 없습니다. <a href="#/">메인으로</a></p>}
      </main>
    );
  }

  const name = productName(product);
  const sizeFit = fit?.sizes.find((s) => s.size === size);
  const canTryOn = canTryOnProduct(product);
  const genderMismatch = ['male', 'female'].includes(product.gender) && product.gender !== profileGender;
  const link = productLink(product);

  const add = () => {
    if (!size) return setToast('사이즈를 골라 주세요.');
    onAddToCart(product.id, size);
    setToast(`장바구니에 담았어요 · ${size}`);
  };

  return (
    <main className="detail">
      <nav className="crumbs" aria-label="위치">
        <a href="#/">홈</a> <span>›</span> <span>{CATEGORY_KO[product.category] ?? '상품'}</span> <span>›</span> <span>{product.subCategory ?? ''}</span>
      </nav>
      <div className="detail-grid">
        <div className="detail-image">
          <ProductImage product={product} eager />
        </div>

        <section className="detail-info">
          <div className="labels">
            <ProductLabels product={product} showMeasure={false} />
            {product.gender && <span className="chip">{GENDER_KO[product.gender] ?? product.gender}</span>}
          </div>
          <p className="detail-brand">{productBrand(product)}</p>
          <h1 className="detail-name">{name}</h1>
          {product.originalName && <p className="original-name">{product.originalName}</p>}
          <p className="detail-price">
            <PriceText product={product} />
          </p>

          {fit && (
            <div className="recommend">
              <span>내 체형 추천 사이즈</span>
              <strong>{fit.recommended}</strong>
              <FitBadge badge={product.category === 'shoes' && fit.best.status === 'loose' ? { label: '큼', tone: 'loose' } : BADGE[fit.best.status]} />
              {fit.allowance && (
                <small className="rec-note">
                  발 길이 {body.footLength}mm + 여유 {fit.allowance[0]}~{fit.allowance[1]}mm
                </small>
              )}
            </div>
          )}
          {fit?.advice?.map((a) => (
            <p key={a} className="advice">
              {a}
            </p>
          ))}
          {genderMismatch && (
            <p className="gender-note">
              {GENDER_KO[product.gender]} 상품이에요. 지금 체형은 {GENDER_KO[profileGender]}이라 핏이 다르게 보일 수 있어요.
              {canTryOn && ' 3D 입어보기에서 다른 성별 마네킹으로 볼 수 있어요.'}
            </p>
          )}

          <div className="size-picker">
            <h3>사이즈</h3>
            <div className="size-buttons" role="radiogroup" aria-label="사이즈">
              {product.sizes.map((s) => {
                const r = fit?.sizes.find((x) => x.size === s.label);
                return (
                  <button
                    key={s.label}
                    type="button"
                    role="radio"
                    aria-checked={size === s.label}
                    className={`${size === s.label ? 'on' : ''}${r ? ` ${r.status}` : ''}`}
                    onClick={() => setSize(s.label)}
                  >
                    <span>{s.label}</span>
                    {r && <small>{r.parts ? BADGE[r.status].label : r.statusLabel}</small>}
                    {!r && product.category === 'shoes' && s.measurements?.width && <small>발볼 {SHOE_WIDTH[s.measurements.width]}</small>}
                    {fit?.recommended === s.label && <em>추천</em>}
                  </button>
                );
              })}
            </div>
          </div>

          {sizeFit && (
            <div className="size-fit">
              <h3>
                {size} 사이즈 핏 예측
                {sizeFit.summary && <small> — {sizeFit.summary}</small>}
              </h3>
              <SizeFitDetail fitResult={sizeFit} />
            </div>
          )}

          <div className="detail-actions">
            <LikeButton liked={liked} onToggle={() => onToggleLike(product.id)} label={name} />
            <button type="button" className="btn-line" onClick={add}>
              장바구니 담기
            </button>
            {canTryOn && (
              <a className="btn-primary" href={`#${tryOnPath(product.id)}${size ? `?size=${encodeURIComponent(size)}` : ''}`}>
                3D로 입어보기
              </a>
            )}
          </div>
          {toast && (
            <p className="toast" role="status">
              {toast} {toast.startsWith('장바구니') && <a href="#/cart">장바구니 보기</a>}
            </p>
          )}

          <MeasureTable product={product} selected={size} />

          <p className="note">
            {isDatasetProduct(product) ? (
              '공개 데이터셋 예시 상품이라 구매 링크·재고 정보가 없어요. 가격은 예시, 실측은 표준 사이즈표 추정값이에요.'
            ) : link ? (
              <>
                최신 가격·재고는{' '}
                <a href={link} target="_blank" rel="noreferrer">
                  판매 페이지
                </a>
                에서 확인하세요.
              </>
            ) : (
              '개발용 샘플 상품이에요. 이미지는 앱의 마네킹 렌더러로 그린 착장 이미지예요.'
            )}
          </p>
        </section>
      </div>
      {canTryOn && onSetSlot && <OutfitRecs product={product} products={products} badges={badges} bodySummary={bodySummary} onSetSlot={onSetSlot} />}
    </main>
  );
}
