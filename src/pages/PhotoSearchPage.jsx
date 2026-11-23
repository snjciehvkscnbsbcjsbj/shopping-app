import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProductCard } from '../components/ProductList.jsx';
import { useAiStatus, postJson } from '../lib/ai/aiApi.js';
import { similarProducts, shopLinks, tryOnSelection, manualItem, MANUAL_COLORS, MANUAL_CATEGORIES } from '../lib/photo/photoMatch.js';
import { BRAND_UNKNOWN, CATEGORY_KO, PATTERN_KO, FIT_KO } from '../lib/photo/photoAnalysis.js';
import { colourKo, articleKo } from '../lib/outfit/colorRules.js';
import { COLOURS } from '../lib/datasetCatalog/convert.js';
import { navigate } from '../lib/shop/router.js';

const MAX_SIDE = 1024;
const SLOT_KO = { top: '상의', bottom: '하의', shoes: '신발' };

/** 이미 작고(긴 변 1024px 이하, 1.5MB 이하) 메타데이터(EXIF·XMP)가 없는 JPEG면 바이트 그대로 보냄 → 같은 파일이면 늘 같은 캐시 키 */
async function cleanSmallJpeg(file, img) {
  if (file.type !== 'image/jpeg' || file.size > 1_500_000 || Math.max(img.naturalWidth, img.naturalHeight) > MAX_SIDE) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  // APP1(EXIF·XMP) 조각이 있으면 다시 그려서 지움
  for (let i = 2; i + 4 < bytes.length && bytes[i] === 0xff; ) {
    const marker = bytes[i + 1];
    if (marker === 0xe1) return null;
    if (marker === 0xda) break; // 영상 데이터 시작
    i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const base64 = btoa(bin);
  return { dataUrl: `data:image/jpeg;base64,${base64}`, base64, mime: 'image/jpeg' };
}

/** 올린 사진을 긴 변 1024px JPEG로 줄임(전송량↓, 위치 정보 등 메타데이터 제거) */
async function shrinkImage(file) {
  if (!file?.type?.startsWith('image/')) throw new Error('이미지 파일만 올릴 수 있어요.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('사진을 읽지 못했어요. JPG·PNG로 다시 올려 주세요.'));
      el.src = url;
    });
    const same = await cleanSmallJpeg(file, img);
    if (same) return same;
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return { dataUrl, base64: dataUrl.split(',')[1], mime: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function itemTitle(item) {
  return [colourKo(item.color), item.pattern && !['solid', 'other'].includes(item.pattern) ? PATTERN_KO[item.pattern] : '', articleKo(item.articleType) || CATEGORY_KO[item.category]]
    .filter(Boolean)
    .join(' ');
}

/** 아이템 1개: 특징, 브랜드 추정, 구매처 검색 링크, 비슷한 상품 8개 */
function ItemResult({ item, matches, badges, index, manual }) {
  const tags = [CATEGORY_KO[item.category], FIT_KO[item.fit], item.style].filter(Boolean);
  return (
    <section className="photo-item">
      <div className="photo-item-head">
        <span className="photo-item-no">{index + 1}</span>
        <div>
          <h3>{itemTitle(item)}</h3>
          <p className="photo-item-tags">{tags.join(' · ')}</p>
        </div>
      </div>
      {!manual && (
        <p className="photo-brand">
          브랜드 추정: <b>{item.brand || BRAND_UNKNOWN}</b>
          {item.brand && item.brand !== BRAND_UNKNOWN && item.logoText ? <small> (보이는 글자 “{item.logoText}”)</small> : null}
          {item.brand === BRAND_UNKNOWN && item.logoText ? <small> (보이는 글자 “{item.logoText}”)</small> : null}
        </p>
      )}
      <div className="shop-links">
        <span>구매처에서 찾아보기</span>
        {shopLinks(item).map((l) => (
          <a key={l.id} href={l.href} target="_blank" rel="noopener noreferrer" className={`shop-link ${l.id}`}>
            {l.label}
          </a>
        ))}
      </div>
      <h4 className="photo-similar-title">
        비슷한 상품 <small>{matches.length}개 · 핏 배지는 내 체형 기준</small>
      </h4>
      {matches.length ? (
        <ul className="product-grid photo-matches">
          {matches.map((p) => (
            <ProductCard key={p.id} product={p} badge={badges.get(p.id)} />
          ))}
        </ul>
      ) : (
        <p className="empty">비슷한 상품이 아직 없어요.</p>
      )}
    </section>
  );
}

/** 직접 고르기(AI 없음·실패): 종류 + 색 */
function ManualPicker({ value, onChange }) {
  return (
    <div className="manual-picker">
      <div className="manual-row" role="group" aria-label="종류">
        <span>종류</span>
        <div className="chips">
          {MANUAL_CATEGORIES.map((c) => (
            <button key={c.id} type="button" className={value.category === c.id ? 'on' : ''} aria-pressed={value.category === c.id} onClick={() => onChange({ ...value, category: c.id })}>
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <div className="manual-row" role="group" aria-label="색상">
        <span>색상</span>
        <div className="color-chips">
          {MANUAL_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={value.color === c ? 'on' : ''}
              aria-pressed={value.color === c}
              onClick={() => onChange({ ...value, color: c })}
              title={colourKo(c)}
            >
              <i style={{ background: COLOURS[c]?.[1] }} />
              {colourKo(c)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 사진으로 비슷한 옷 찾기 */
export default function PhotoSearchPage({ products, badges, gender, onSetSlot }) {
  const status = useAiStatus();
  const aiOn = Boolean(status?.ai);
  const [demos, setDemos] = useState([]);
  const [photo, setPhoto] = useState(null); // { dataUrl, base64, mime, demoId? }
  const [phase, setPhase] = useState('idle'); // idle | analyzing | consent | done | manual
  const [analysis, setAnalysis] = useState(null); // { items, source: 'ai'|'demo', model? }
  const [notice, setNotice] = useState('');
  const [consent, setConsent] = useState(false);
  const [manual, setManual] = useState({ category: 'top', color: 'Black' });
  const [dragging, setDragging] = useState(false);
  const ctl = useRef(null);

  useEffect(() => {
    fetch('/demo/index.json')
      .then((r) => (r.ok ? r.json() : { demos: [] }))
      .then((d) => setDemos(Array.isArray(d.demos) ? d.demos : []))
      .catch(() => setDemos([]));
    return () => ctl.current?.abort();
  }, []);

  const analyze = useCallback(
    async (img, allowGemini = false) => {
      ctl.current?.abort();
      ctl.current = new AbortController();
      setPhase('analyzing');
      setNotice('');
      const r = await postJson('/api/photo/analyze', { imageBase64: img.base64, mime: img.mime, allowGemini }, { signal: ctl.current.signal });
      if (r.aborted) return;
      if (r.ok) {
        setAnalysis({ items: r.data.items ?? [], source: 'ai', model: r.data.model, provider: r.data.provider });
        setPhase(r.data.items?.length ? 'done' : 'manual');
        if (!r.data.items?.length) setNotice('사진에서 옷을 찾지 못했어요. 종류와 색을 골라 찾아보세요.');
        return;
      }
      if (r.data.needsGeminiConsent) {
        setPhase('consent');
        return;
      }
      setPhase('manual');
      setNotice(r.data.noAiKey ? 'AI 사진 분석은 시연 노트북에서 동작해요. 종류와 색을 골라 비슷한 상품을 찾아보세요.' : 'AI 사진 분석이 지금 안 돼요. 종류와 색을 골라 찾아보세요.');
    },
    [],
  );

  const takeFile = useCallback(
    async (file) => {
      if (!file) return;
      try {
        const img = await shrinkImage(file);
        setPhoto(img);
        setAnalysis(null);
        setConsent(false);
        if (aiOn) analyze(img);
        else {
          setPhase('manual');
          setNotice('AI 사진 분석은 시연 노트북에서 동작해요. 종류와 색을 골라 비슷한 상품을 찾아보세요.');
        }
      } catch (e) {
        setNotice(e.message);
      }
    },
    [aiOn, analyze],
  );

  // 붙여넣기(Ctrl+V)
  useEffect(() => {
    const onPaste = (e) => {
      const file = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))?.getAsFile();
      if (file) {
        e.preventDefault();
        takeFile(file);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [takeFile]);

  const openDemo = async (demo) => {
    ctl.current?.abort();
    setPhoto({ dataUrl: demo.image, demoId: demo.id });
    setNotice('');
    try {
      const d = await fetch(demo.result).then((r) => r.json());
      setAnalysis({ items: d.items ?? [], source: 'demo', model: d.model });
      setPhase('done');
    } catch {
      setPhase('manual');
      setNotice('예시 결과를 불러오지 못했어요. 종류와 색을 골라 찾아보세요.');
    }
  };

  const reset = () => {
    ctl.current?.abort();
    setPhoto(null);
    setAnalysis(null);
    setPhase('idle');
    setNotice('');
  };

  const items = useMemo(() => {
    if (phase === 'manual') return [manualItem(manual)];
    return phase === 'done' ? analysis?.items ?? [] : [];
  }, [phase, analysis, manual]);
  const results = useMemo(() => items.map((item) => ({ item, matches: similarProducts(item, products, { badges, gender, limit: 8 }) })), [items, products, badges, gender]);
  const combo = useMemo(() => tryOnSelection(results), [results]);
  const comboSlots = Object.keys(combo);

  const tryCombo = () => {
    for (const [slot, p] of Object.entries(combo)) onSetSlot(slot, { id: p.id, size: null });
    navigate('/tryon');
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    takeFile(e.dataTransfer?.files?.[0]);
  };

  const demoFirst = status && !aiOn;

  const demoBlock = demos.length > 0 && (
    <div className={`demo-photos${demoFirst ? ' primary' : ''}`}>
      <h2>{demoFirst ? '예시 사진으로 해보기' : '예시 사진'}</h2>
      {demoFirst && <p className="note">배포판에서는 미리 분석해 둔 예시 사진으로 결과를 보여 줘요.</p>}
      <ul>
        {demos.map((d) => (
          <li key={d.id}>
            <button type="button" className={photo?.demoId === d.id ? 'on' : ''} onClick={() => openDemo(d)}>
              <img src={d.image} alt={d.title} loading="lazy" />
              <span>{d.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <main className="page photo-page">
      <h1 className="page-title">사진으로 비슷한 옷 찾기</h1>

      {demoFirst && demoBlock}

      <div
        className={`photo-drop${dragging ? ' over' : ''}${photo ? ' has-photo' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {photo ? (
          <div className="photo-preview">
            <img src={photo.dataUrl} alt="올린 사진" />
            <button type="button" className="btn-line" onClick={reset}>
              다른 사진
            </button>
          </div>
        ) : (
          <div className="photo-drop-inner">
            <svg viewBox="0 0 24 24" aria-hidden="true" className="photo-drop-icon">
              <path d="M4 8h3l2-2.5h6L17 8h3v11H4z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
            <p className="photo-drop-title">옷이 보이는 사진을 올려 주세요</p>
            <p className="note desktop-only">끌어다 놓거나, 복사한 사진을 Ctrl+V로 붙여넣어도 돼요.</p>
            <div className="photo-buttons">
              <label className="btn-primary">
                사진 올리기
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => takeFile(e.target.files?.[0])} />
              </label>
              <label className="btn-line phone-only">
                카메라로 찍기
                <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => takeFile(e.target.files?.[0])} />
              </label>
            </div>
            <p className="privacy-note">사진은 분석에만 쓰고 저장하지 않아요. 사진 속 인물이 누구인지는 식별하지 않아요.</p>
          </div>
        )}
      </div>

      {notice && (
        <p className="photo-notice" role="status">
          {notice}
        </p>
      )}

      {phase === 'analyzing' && (
        <p className="photo-analyzing" role="status">
          <span className="spinner" aria-hidden="true" /> 사진 속 옷을 분석하는 중이에요… (무료 모델이라 10~30초 걸릴 수 있어요)
        </p>
      )}

      {phase === 'consent' && (
        <div className="gemini-consent">
          <p>
            무료 AI(OpenRouter)가 지금 응답하지 않아요. 예비로 <b>Gemini</b>를 쓸 수 있어요.
          </p>
          <label>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            Gemini 무료 등급은 올린 사진이 Google의 서비스 개선에 쓰일 수 있다는 점을 확인했고, 이 사진을 보내는 데 동의해요.
          </label>
          <div className="photo-buttons">
            <button type="button" className="btn-primary" disabled={!consent} onClick={() => analyze(photo, true)}>
              Gemini로 분석
            </button>
            <button
              type="button"
              className="btn-line"
              onClick={() => {
                setPhase('manual');
                setNotice('종류와 색을 골라 비슷한 상품을 찾아보세요.');
              }}
            >
              직접 고를게요
            </button>
          </div>
        </div>
      )}

      {phase === 'manual' && (
        <>
          <ManualPicker value={manual} onChange={setManual} />
          <p className="rec-note-small">기본 검색 · 고른 종류·색 기준</p>
        </>
      )}

      {results.length > 0 && (
        <div className="photo-results">
          <div className="photo-results-head">
            <p>
              {phase === 'manual' ? '고른 조건으로 찾은 결과' : `사진에서 옷 ${results.length}개를 찾았어요`}
              <span className={`rec-source${analysis?.source === 'ai' && phase === 'done' ? ' ai' : ''}`}>
                {phase === 'manual' ? '기본 검색' : analysis?.source === 'demo' ? '예시 결과(미리 분석)' : 'AI 분석'}
              </span>
            </p>
            {comboSlots.length > 0 && (
              <button type="button" className="btn-primary" onClick={tryCombo}>
                이 조합 입어보기
                <small>{comboSlots.map((s) => SLOT_KO[s]).join('·')}</small>
              </button>
            )}
          </div>
          {results.map((r, i) => (
            <ItemResult key={`${i}-${r.item.articleType}-${r.item.color}`} item={r.item} matches={r.matches} badges={badges} index={i} manual={phase === 'manual'} />
          ))}
        </div>
      )}

      {!demoFirst && demoBlock}
    </main>
  );
}
