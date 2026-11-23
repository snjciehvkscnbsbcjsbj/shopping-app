import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import Mannequin from '../components/Mannequin.jsx';
import FitPanel from '../components/FitPanel.jsx';
import { ProductImage, FitBadge } from '../components/ProductList.jsx';
import {
  predictFit,
  recommendSize,
  hasTopMeasurements,
  garmentForDrawing,
  predictAllBottomSizes,
  recommendBottomSize,
  predictShoeFit,
} from '../lib/fitPredict.js';
import { garmentColor } from '../lib/colors.js';
import { hasFitMeasurements, productName, productBrand, slotOf, canTryOnProduct } from '../lib/catalog.js';
import { axesData, useBody } from '../lib/shop/hooks.js';
import { navigate, productPath } from '../lib/shop/router.js';
import { searchProducts } from '../lib/shop/shopFit.js';

// three.js는 무거우므로 3D 입어보기를 처음 열 때 불러옴
const Mannequin3D = lazy(() => import('../components/Mannequin3D.jsx'));

const SLOT_LABEL = { top: '상의', bottom: '하의', shoes: '신발' };
const GENDER_KO = { male: '남성', female: '여성' };
const sizeFromHash = () => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('size');
const validSize = (p, size) => (p?.sizes.some((s) => s.label === size) ? size : null);

/** 슬롯 바꾸기: 좋아요 · 장바구니 · 검색에서 그 슬롯 종류 상품만 */
function SlotPicker({ slot, products, likes, cart, badges, onPick, onClose }) {
  const [tab, setTab] = useState(likes.length ? 'likes' : cart.length ? 'cart' : 'search');
  const [query, setQuery] = useState('');
  const ofSlot = useMemo(() => products.filter((p) => slotOf(p) === slot && canTryOnProduct(p)), [products, slot]);
  const byId = useMemo(() => new Map(ofSlot.map((p) => [p.id, p])), [ofSlot]);
  const list = useMemo(() => {
    if (tab === 'likes') return likes.map((id) => byId.get(id)).filter(Boolean);
    if (tab === 'cart') return [...new Map(cart.map((x) => [x.id, { p: byId.get(x.id), size: x.size }])).values()].filter((x) => x.p).map((x) => ({ ...x.p, _size: x.size }));
    return searchProducts(ofSlot, query).slice(0, 60);
  }, [tab, likes, cart, byId, ofSlot, query]);

  return (
    <div className="picker-backdrop" role="presentation" onClick={onClose}>
      <div className="picker" role="dialog" aria-modal="true" aria-label={`${SLOT_LABEL[slot]} 고르기`} onClick={(e) => e.stopPropagation()}>
        <div className="picker-head">
          <h2>{SLOT_LABEL[slot]} 고르기</h2>
          <button type="button" className="remove" onClick={onClose} aria-label="닫기">
            ×
          </button>
        </div>
        <div className="chips" role="tablist">
          {[
            ['likes', `좋아요 ${likes.filter((id) => byId.has(id)).length}`],
            ['cart', `장바구니 ${new Set(cart.filter((x) => byId.has(x.id)).map((x) => x.id)).size}`],
            ['search', '검색'],
          ].map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? 'on' : ''} aria-selected={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {tab === 'search' && (
          <input className="picker-search" type="search" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`${SLOT_LABEL[slot]} 검색 (예: 슬림 청바지, 네이비, 스니커즈)`} />
        )}
        <ul className="picker-list">
          {list.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick({ id: p.id, size: p._size ?? null })}>
                <span className="picker-thumb">
                  <ProductImage product={p} />
                </span>
                <span className="picker-info">
                  <b>{productBrand(p)}</b>
                  <span>{productName(p)}</span>
                  {p._size && <small>장바구니 사이즈 {p._size}</small>}
                </span>
                <FitBadge badge={badges.get(p.id)} withSize />
              </button>
            </li>
          ))}
          {!list.length && <li className="empty">{tab === 'search' ? '검색 결과가 없어요.' : '이 목록에 담긴 상품이 없어요. 검색으로 찾아보세요.'}</li>}
        </ul>
      </div>
    </div>
  );
}

/** 코디 슬롯 한 칸 */
function SlotCard({ slot, product, size, badge, onChange, onRemove }) {
  return (
    <li className={`slot-card${product ? '' : ' empty'}`}>
      <span className="slot-label">{SLOT_LABEL[slot]}</span>
      {product ? (
        <>
          <a href={`#${productPath(product.id)}`} className="slot-thumb" title="상품 상세">
            <ProductImage product={product} />
          </a>
          <span className="slot-info">
            <b>{productBrand(product)}</b>
            <span>{productName(product)}</span>
            <small>
              {size} {badge && <FitBadge badge={badge} />}
            </small>
          </span>
          <span className="slot-actions">
            <button type="button" className="link" onClick={onChange}>
              바꾸기
            </button>
            <button type="button" className="link" onClick={onRemove}>
              빼기
            </button>
          </span>
        </>
      ) : (
        <button type="button" className="slot-add" onClick={onChange}>
          ＋ {SLOT_LABEL[slot]} 고르기
        </button>
      )}
    </li>
  );
}

/**
 * 코디 3D 입어보기: 상의·하의·신발 슬롯을 같이 입힘. 체형은 로그인한 사용자 프로필.
 * 주소 #/tryon/:id?size= 로 들어오면 그 상품을 해당 슬롯에 넣고 나머지 슬롯은 유지.
 */
export default function TryOnPage({ routeId, products, byId, tops, loading, profile, outfit, onSetSlot, likes, cart, badges }) {
  const [showFitLabels, setShowFitLabels] = useState(true);
  const [viewMode, setViewMode] = useState('3d');
  const [picker, setPicker] = useState(null); // 바꾸는 중인 슬롯
  // 상품 성별과 내 체형 성별이 다를 때 잠깐 다른 성별 마네킹으로 보기(체형 프로필은 바꾸지 않음)
  const [previewGender, setPreviewGender] = useState(null);

  // 상세에서 '3D로 입어보기' → 그 슬롯에 넣기
  const routed = routeId ? byId.get(routeId) : null;
  useEffect(() => {
    if (!routed) return;
    const slot = slotOf(routed);
    if (!slot || !canTryOnProduct(routed)) return;
    const size = validSize(routed, sizeFromHash());
    if (outfit[slot]?.id !== routed.id || (size && outfit[slot]?.size !== size)) onSetSlot(slot, { id: routed.id, size });
    setPreviewGender(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routed?.id]);

  const topP = byId.get(outfit.top?.id) ?? null;
  const bottomP = byId.get(outfit.bottom?.id) ?? null;
  const shoesP = byId.get(outfit.shoes?.id) ?? null;

  const { input, height, body, referenceBody, shape } = useBody(profile, previewGender);

  // 상의
  const topReady = hasFitMeasurements(topP);
  const topRec = useMemo(() => (topReady ? recommendSize(body, topP) : null), [body, topP, topReady]);
  const topSize = validSize(topP, outfit.top?.size) ?? topRec ?? topP?.sizes[0]?.label;
  const topM = topReady ? topP.sizes.find((s) => s.label === topSize)?.measurements : undefined;
  const garment = useMemo(() => garmentForDrawing(topM, topP?.fitType), [topM, topP]);
  const topFit = useMemo(() => (hasTopMeasurements(topM) ? predictFit(body, topM, { stretch: topP.fabric?.stretch }) : null), [body, topM, topP]);

  // 하의
  const bottomSizes = useMemo(() => (bottomP ? predictAllBottomSizes(body, bottomP) : []), [body, bottomP]);
  const bottomRec = useMemo(() => (bottomP ? recommendBottomSize(body, bottomP) : null), [body, bottomP]);
  const bottomSize = validSize(bottomP, outfit.bottom?.size) ?? bottomRec ?? bottomP?.sizes[0]?.label;
  const bottomRes = bottomSizes.find((r) => r.size === bottomSize) ?? null;
  const bottom3d = useMemo(() => {
    const m = bottomP?.sizes.find((s) => s.label === bottomSize)?.measurements;
    return m && bottomRes ? { garment: m, fit: bottomRes, color: garmentColor(bottomP) } : null;
  }, [bottomP, bottomSize, bottomRes]);

  // 신발
  const shoeFit = useMemo(() => (shoesP ? predictShoeFit(body, shoesP) : null), [body, shoesP]);
  const shoeSize = validSize(shoesP, outfit.shoes?.size) ?? shoeFit?.recommended ?? shoesP?.sizes[0]?.label;
  const shoeRes = shoeFit?.sizes.find((x) => x.size === shoeSize) ?? null;
  const shoes3d = useMemo(
    () => (shoesP && shoeRes ? { shoe: { mm: shoeRes.mm, articleType: shoesP.articleType }, fit: shoeRes, color: garmentColor(shoesP) } : null),
    [shoesP, shoeRes],
  );

  // 성별 안내: 코디 중 내 체형과 성별이 다른 상품이 있으면
  const otherGender = [topP, bottomP, shoesP].map((p) => p?.gender).find((g) => (g === 'male' || g === 'female') && g !== input.gender) ?? null;
  const genderHint = otherGender
    ? {
        productGender: otherGender,
        previewing: previewGender === otherGender,
        onPreview: () => setPreviewGender(otherGender),
        onReset: () => setPreviewGender(null),
        previewHeight: axesData.genders[otherGender].defaultHeight,
      }
    : null;

  const setSlotSize = (slot, product) => (size) => onSetSlot(slot, { id: product.id, size });
  const slotsForPanel = [
    bottomP && {
      key: 'bottom',
      title: '하의',
      product: bottomP,
      sizeLabel: bottomSize,
      onSizeChange: setSlotSize('bottom', bottomP),
      recommended: bottomRec,
      sizes: bottomSizes,
      result: bottomRes,
    },
    shoesP && {
      key: 'shoes',
      title: '신발',
      product: shoesP,
      sizeLabel: shoeSize,
      onSizeChange: setSlotSize('shoes', shoesP),
      recommended: shoeFit?.recommended,
      sizes: shoeFit?.sizes,
      result: shoeRes,
      advice: shoeFit?.advice,
    },
  ].filter(Boolean);

  const empty = !topP && !bottomP && !shoesP;

  return (
    <main className="tryon">
      <div className="tryon-top">
        {routed && (
          <a href={`#${productPath(routed.id)}`} className="back">
            ← 상품 상세로
          </a>
        )}
        <h1>코디 3D 입어보기</h1>
        <span className="note">상의·하의·신발을 같이 입혀 봐요. 상의 밑단은 하의 위로 덮어요.</span>
      </div>

      <ul className="slot-bar" aria-label="코디 슬롯">
        {[
          ['top', topP, topSize],
          ['bottom', bottomP, bottomSize],
          ['shoes', shoesP, shoeSize],
        ].map(([slot, p, size]) => (
          <SlotCard key={slot} slot={slot} product={p} size={size} badge={p ? badges.get(p.id) : null} onChange={() => setPicker(slot)} onRemove={() => onSetSlot(slot, null)} />
        ))}
      </ul>

      {empty && !loading ? (
        <div className="empty-box">
          <p>입어 볼 상품을 슬롯에 넣어 주세요.</p>
          <button type="button" className="btn-line" onClick={() => setPicker('top')}>
            상의 고르기
          </button>
        </div>
      ) : (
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
                  structure={topP?.shoulderStructure ?? 'soft'}
                  color={garmentColor(topP)}
                  fit={topFit}
                  showFitLabels={showFitLabels}
                  bottom={bottom3d}
                  shoes={shoes3d}
                />
              </Suspense>
            ) : (
              <>
                <Mannequin
                  body={body}
                  height={height}
                  shape={shape}
                  garment={garment}
                  structure={topP?.shoulderStructure ?? 'soft'}
                  color={garmentColor(topP)}
                  fit={topFit}
                  showFitLabels={showFitLabels}
                />
                {(bottomP || shoesP) && <p className="note">2D 정면 보기는 상의만 그려요. 하의·신발은 3D 회전 보기에서 확인하세요.</p>}
              </>
            )}
          </section>

          <section className="panel">
            {genderHint && !topP && (
              <div className={`gender-hint${genderHint.previewing ? ' on' : ''}`}>
                <p>
                  {GENDER_KO[otherGender]} 상품이 있어요.{' '}
                  {genderHint.previewing ? `${GENDER_KO[otherGender]} 표준 체형으로 보는 중이에요(프로필은 그대로).` : '핏이 실제와 다르게 보일 수 있어요.'}
                </p>
                <button type="button" onClick={genderHint.previewing ? genderHint.onReset : genderHint.onPreview}>
                  {genderHint.previewing ? '내 체형으로 돌아가기' : `${GENDER_KO[otherGender]} 마네킹으로 보기`}
                </button>
              </div>
            )}
            <FitPanel
              tops={tops}
              loading={loading}
              product={topP}
              genderHint={topP ? genderHint : null}
              onProductChange={(id) => id && onSetSlot('top', { id, size: null })}
              sizeLabel={topSize}
              onSizeChange={(size) => topP && onSetSlot('top', { id: topP.id, size })}
              recommended={topRec}
              fit={topFit}
              showFitLabels={showFitLabels}
              onShowFitLabelsChange={setShowFitLabels}
              slots={slotsForPanel}
            />
          </section>
        </div>
      )}

      {picker && (
        <SlotPicker
          slot={picker}
          products={products}
          likes={likes}
          cart={cart}
          badges={badges}
          onClose={() => setPicker(null)}
          onPick={(item) => {
            onSetSlot(picker, item);
            setPicker(null);
            if (routeId) navigate('/tryon', { replace: true });
          }}
        />
      )}
    </main>
  );
}
