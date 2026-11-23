import { useMemo, useState } from 'react';
import { ProductImage } from '../ProductList.jsx';
import { productName, productBrand, slotOf, canTryOnProduct } from '../../lib/catalog.js';
import { OUTFIT_SLOTS } from '../../lib/shop/userData.js';
import { navigate } from '../../lib/shop/router.js';

const SLOT_LABEL = { top: '상의', bottom: '하의', shoes: '신발' };

/**
 * 목록(장바구니·좋아요)에서 상의·하의·신발을 슬롯별 1개씩 골라 입어보기로.
 * entries: [{ product, size }]  size가 없으면 추천 사이즈
 * 슬롯마다 후보가 1개면 바로 채우고, 여러 개면 고르는 창을 띄움. 후보가 없는 슬롯은 지금 코디 그대로 둠.
 */
export function groupBySlot(entries) {
  const groups = { top: [], bottom: [], shoes: [] };
  const seen = new Set();
  for (const e of entries) {
    const slot = slotOf(e.product);
    if (!slot || !canTryOnProduct(e.product)) continue;
    const key = `${e.product.id}|${e.size ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    groups[slot].push(e);
  }
  return groups;
}

export default function OutfitFromList({ entries, onSetSlot, label = '한 번에 입어보기' }) {
  const groups = useMemo(() => groupBySlot(entries), [entries]);
  const slots = OUTFIT_SLOTS.filter((s) => groups[s].length);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState({});

  if (!slots.length) return null;

  const apply = (choice) => {
    for (const slot of slots) {
      const e = choice[slot] ?? groups[slot][0];
      onSetSlot(slot, { id: e.product.id, size: e.size ?? null });
    }
    setChoosing(false);
    navigate('/tryon');
  };
  const start = () => {
    if (slots.every((s) => groups[s].length === 1)) return apply({});
    setPicked(Object.fromEntries(slots.map((s) => [s, groups[s][0]])));
    setChoosing(true);
  };

  return (
    <>
      <button type="button" className="btn-primary tryon-all" onClick={start}>
        {label}
        <small>{slots.map((s) => `${SLOT_LABEL[s]} ${groups[s].length}`).join(' · ')}</small>
      </button>
      {choosing && (
        <div className="picker-backdrop" role="presentation" onClick={() => setChoosing(false)}>
          <div className="picker" role="dialog" aria-modal="true" aria-label="입어 볼 상품 고르기" onClick={(e) => e.stopPropagation()}>
            <div className="picker-head">
              <h2>입어 볼 상품 고르기</h2>
              <button type="button" className="remove" onClick={() => setChoosing(false)} aria-label="닫기">
                ×
              </button>
            </div>
            <p className="note">같은 종류가 여러 개예요. 종류마다 하나씩 골라 주세요.</p>
            <div className="picker-list">
              {slots.map((slot) => (
                <fieldset key={slot} className="pick-slot">
                  <legend>
                    {SLOT_LABEL[slot]} <small>{groups[slot].length}개</small>
                  </legend>
                  {groups[slot].map((e) => {
                    const id = `${slot}-${e.product.id}-${e.size ?? ''}`;
                    const on = picked[slot] === e;
                    return (
                      <label key={id} htmlFor={id} className={`pick-row${on ? ' on' : ''}`}>
                        <input id={id} type="radio" name={`pick-${slot}`} checked={on} onChange={() => setPicked((p) => ({ ...p, [slot]: e }))} />
                        <span className="picker-thumb">
                          <ProductImage product={e.product} />
                        </span>
                        <span className="picker-info">
                          <b>{productBrand(e.product)}</b>
                          <span>{productName(e.product)}</span>
                          <small>{e.size ? `사이즈 ${e.size}` : '추천 사이즈로'}</small>
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
              ))}
            </div>
            <button type="button" className="btn-primary wide" onClick={() => apply(picked)}>
              이 코디로 입어보기
            </button>
          </div>
        </div>
      )}
    </>
  );
}
