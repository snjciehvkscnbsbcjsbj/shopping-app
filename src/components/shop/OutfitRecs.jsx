import { useEffect, useMemo, useRef, useState } from 'react';
import { ProductImage, FitBadge } from '../ProductList.jsx';
import { productName, productBrand, slotOf } from '../../lib/catalog.js';
import { ruleRecommendations, applyAiRanking, describeForAi, companionSlots } from '../../lib/outfit/outfitRules.js';
import { useAiStatus, postJson } from '../../lib/ai/aiApi.js';
import { navigate, productPath } from '../../lib/shop/router.js';

const SLOT_KO = { top: '상의', bottom: '하의', shoes: '신발' };
const AI_POOL = 8; // AI에 보낼 후보 세트 수
const aiMemo = new Map(); // 같은 화면을 다시 열면 다시 묻지 않음(서버에도 캐시가 있음)

/**
 * 상품 상세 "이 옷과 어울리는 코디": 규칙으로 후보를 고르고, AI가 있으면 순위·이유만 AI가.
 * 상의 → 하의+신발 3세트, 하의 → 상의+신발 3세트. 폰에서는 가로 스크롤 카드.
 */
export default function OutfitRecs({ product, products, badges, bodySummary, onSetSlot }) {
  const slots = companionSlots(product);
  const ai = useAiStatus();
  const pool = useMemo(() => (companionSlots(product) ? ruleRecommendations(product, products, { badges, count: AI_POOL }) : []), [product, products, badges]);
  const req = useRef(null);
  const ruleTop = useMemo(() => pool.slice(0, 3), [pool]);
  const memoKey = useMemo(() => `${product?.id}|${pool.map((s) => Object.values(s.items).map((p) => p.id).join('+')).join(',')}|${bodySummary}`, [product?.id, pool, bodySummary]);
  const [aiResult, setAiResult] = useState(() => aiMemo.get(memoKey) ?? null);
  const [loading, setLoading] = useState(false);

  req.current = { product, pool, bodySummary };
  useEffect(() => {
    setAiResult(aiMemo.get(memoKey) ?? null);
    const { product, pool, bodySummary } = req.current;
    if (!ai?.ai || pool.length < 2 || aiMemo.has(memoKey)) return undefined;
    const ctl = new AbortController();
    setLoading(true);
    postJson(
      '/api/outfit/recommend',
      {
        base: describeForAi(product),
        sets: pool.map((s) => ({ id: s.id, items: Object.values(s.items).map(describeForAi) })),
        body: bodySummary,
      },
      { signal: ctl.signal },
    ).then((r) => {
      if (r.aborted) return;
      setLoading(false);
      if (r.ok && r.data.ranking?.length) {
        const value = { ranking: r.data.ranking, model: r.data.model };
        aiMemo.set(memoKey, value);
        setAiResult(value);
      } else {
        aiMemo.set(memoKey, { failed: true });
        setAiResult({ failed: true });
      }
    });
    return () => {
      ctl.abort();
      setLoading(false);
    };
  }, [ai?.ai, memoKey]);

  if (!slots) return null;
  const sets = aiResult?.ranking ? applyAiRanking(pool, aiResult.ranking) : ruleTop;
  const byAi = sets.some((s) => s.by === 'ai');
  const [s1, s2] = slots;

  const tryOn = (set) => {
    onSetSlot(slotOf(product), { id: product.id, size: null });
    for (const [slot, p] of Object.entries(set.items)) onSetSlot(slot, { id: p.id, size: null });
    navigate('/tryon');
  };

  return (
    <section className="outfit-recs" aria-labelledby="outfit-recs-title">
      <div className="outfit-recs-head">
        <h2 id="outfit-recs-title">이 옷과 어울리는 코디</h2>
        <span className={`rec-source${byAi ? ' ai' : ''}`} title={byAi ? `AI가 후보 중 순위와 이유를 골랐어요 (${aiResult?.model ?? ''})` : '색 조화·상황·계절·내 체형 기준 규칙 추천'}>
          {loading ? 'AI가 고르는 중…' : byAi ? 'AI 추천' : '기본 추천'}
        </span>
      </div>
      <p className="outfit-recs-sub">
        {SLOT_KO[s1]}+{SLOT_KO[s2]} · 색 조화, 상황, 계절이 맞고 내 체형에 작은 상품은 뺐어요
      </p>
      {sets.length ? (
        <ol className="outfit-sets">
          {sets.map((set, i) => (
            <li key={set.id} className="outfit-set">
              <div className="outfit-set-top">
                <b>코디 {i + 1}</b>
              </div>
              <div className="outfit-items">
                {[s1, s2].map((slot) => {
                  const p = set.items[slot];
                  return (
                    <a key={slot} href={`#${productPath(p.id)}`} className="outfit-item">
                      <span className="outfit-thumb">
                        <ProductImage product={p} />
                      </span>
                      <span className="outfit-item-info">
                        <small>{SLOT_KO[slot]}</small>
                        <b>{productBrand(p)}</b>
                        <span className="outfit-item-name">{productName(p)}</span>
                        <FitBadge badge={badges.get(p.id)} withSize />
                      </span>
                    </a>
                  );
                })}
              </div>
              <p className="outfit-reason">{set.reason}</p>
              <button type="button" className="btn-primary outfit-try" onClick={() => tryOn(set)}>
                3D로 같이 입어보기
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="outfit-empty">지금 체형에 맞는 사이즈가 있는 {SLOT_KO[s1]}·{SLOT_KO[s2]} 조합을 찾지 못했어요. 마이페이지에서 체형을 확인해 보세요.</p>
      )}
    </section>
  );
}

