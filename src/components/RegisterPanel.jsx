import { useEffect, useMemo, useRef, useState } from 'react';
import { bookmarkletHref, IMPORT_QUERY, MSG_READY, MSG_DATA } from '../lib/productImport/bookmarklet.js';
import { SIZE_CHART_STATUS } from '../lib/productImport/normalize.js';
import { FIELD_LABELS } from '../lib/productImport/sizeTable.js';
import { CATEGORIES, fieldsFor, validateDraft, autoSaveCheck } from '../lib/productImport/toProduct.js';
import { productName, productBrand, hasFitMeasurements } from '../lib/catalog.js';

const FIT_TYPES = { slim: '슬림', regular: '레귤러', 'semi-over': '세미오버', oversized: '오버사이즈' };
const SHOULDER = { soft: '부드러운 어깨(soft)', structured: '각진 어깨(structured)' };

async function postJson(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: `응답 ${res.status}` }));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `응답 ${res.status}`), { data });
  return data;
}

const readFileAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** 상품 등록: 북마클릿/링크로 불러온 초안을 표로 고쳐서 저장 */
export default function RegisterPanel({ catalog }) {
  const [url, setUrl] = useState('');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null); // { kind: 'ok'|'error'|'info', text }
  const [showAllImages, setShowAllImages] = useState(false);
  const [uploadPreview, setUploadPreview] = useState('');
  const bookmarkRef = useRef(null);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const href = useMemo(() => bookmarkletHref(origin), [origin]);

  // React는 javascript: 주소를 href 속성으로 넣으면 경고하므로 직접 지정
  useEffect(() => {
    bookmarkRef.current?.setAttribute('href', href);
  }, [href]);

  useEffect(() => () => uploadPreview && URL.revokeObjectURL(uploadPreview), [uploadPreview]);

  const loadDraft = async (body, via) => {
    setBusy('import');
    setMessage({ kind: 'info', text: via === 'bookmarklet' ? '북마클릿에서 받은 페이지 정보를 정리하는 중…' : '페이지를 한 번 불러오는 중…' });
    try {
      const { draft: d } = await postJson('/api/products/import', body);
      setDraft(d);
      setShowAllImages(false);
      setMessage({ kind: 'ok', text: `불러왔습니다. 실측: ${SIZE_CHART_STATUS[d.sizeChart.status]}` });
      let ready = d;
      // 상의 실측표가 이미지면 바로 AI로 읽기
      if (d.category === 'top' && d.sizeChart.status === 'image' && d.sizeChart.imageUrls?.length) {
        ready = await readChart(d, { category: d.category, imageUrl: d.sizeChart.imageUrls[0] });
      }
      // 북마클릿: 필요한 값이 다 있으면 확인 없이 바로 저장, 빠진 값이 있으면 편집 화면 그대로
      if (via === 'bookmarklet' && ready) {
        const check = autoSaveCheck(ready);
        if (check.ok) await save(ready, { auto: true });
        else {
          const why = check.missing.length ? check.missing.join(', ') : validateDraft(ready).join(' ');
          setMessage({ kind: 'info', text: `빠진 값이 있어 저장하지 않았습니다: ${why.replace(/\.?$/, '.')} 채운 뒤 저장해 주세요.` });
        }
      }
    } catch (e) {
      setMessage({ kind: 'error', text: e.message });
    } finally {
      setBusy('');
    }
  };

  // 북마클릿이 이 창을 열었으면: 준비됐다고 알리고 원자료를 받음
  useEffect(() => {
    if (!window.location.search.includes(IMPORT_QUERY) || !window.opener) return undefined;
    let received = false;
    const onMessage = (e) => {
      if (e.source !== window.opener || e.data?.type !== MSG_DATA || received) return;
      received = true;
      // ?import=… 만 지우고 화면 주소(#/my/admin)는 유지
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);
      loadDraft({ raw: e.data.raw }, 'bookmarklet');
    };
    window.addEventListener('message', onMessage);
    const ping = () => !received && window.opener?.postMessage({ type: MSG_READY }, '*');
    ping();
    const timer = setInterval(ping, 700);
    const stop = setTimeout(() => clearInterval(timer), 15000);
    return () => {
      window.removeEventListener('message', onMessage);
      clearInterval(timer);
      clearTimeout(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function readChart(base, source) {
    setBusy('vision');
    setMessage({ kind: 'info', text: '실측표 이미지를 AI로 읽는 중… (최대 1~2분)' });
    try {
      const r = await postJson('/api/products/read-chart', source);
      if (!r.sizes?.length) throw new Error('표에서 사이즈별 실측을 찾지 못했습니다. 다른 이미지를 고르거나 직접 입력해 주세요.');
      const next = {
        ...base,
        sizes: r.sizes,
        sizeChart: { ...base.sizeChart, status: 'image', source: 'vision', model: r.model, extractedAt: r.extractedAt, labelsGuessed: false },
        verified: false,
      };
      setDraft(next);
      setMessage({ kind: 'ok', text: `AI가 ${r.sizes.length}개 사이즈를 읽었습니다(${r.model}${r.cached ? ', 캐시' : ''}). 값을 확인해 주세요.` });
      return next;
    } catch (e) {
      setDraft(base);
      setMessage({ kind: 'error', text: e.message });
      return null;
    } finally {
      setBusy('');
    }
  }

  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const fields = draft ? fieldsFor(draft.category) : [];
  const isTop = draft?.category === 'top';

  const setCell = (i, field, value) =>
    setDraft((d) => ({
      ...d,
      sizes: d.sizes.map((s, j) =>
        j !== i ? s : field === 'label' ? { ...s, label: value } : { ...s, measurements: { ...s.measurements, [field]: value === '' ? null : value } },
      ),
    }));

  const onUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !draft) return;
    if (!isTop) {
      setMessage({ kind: 'error', text: '실측표 AI 읽기는 상의만 지원합니다. 하의·신발은 표에 직접 입력해 주세요.' });
      return;
    }
    if (file.size > 8_000_000) {
      setMessage({ kind: 'error', text: '이미지는 8MB 이하만 올릴 수 있습니다.' });
      return;
    }
    setUploadPreview(URL.createObjectURL(file));
    const dataUrl = await readFileAsDataUrl(file);
    await readChart({ ...draft, sizeChart: { ...draft.sizeChart, status: 'image' } }, { category: 'top', imageBase64: dataUrl, mime: file.type });
  };

  async function save(target = draft, { auto = false } = {}) {
    const errors = validateDraft(target);
    if (errors.length) return setMessage({ kind: 'error', text: errors.join(' ') });
    setBusy('save');
    try {
      const r = await postJson('/api/products/save', { draft: target });
      if (auto) {
        // 자동 저장: 편집 화면은 닫고 짧게 알림만
        setDraft(null);
        setMessage({ kind: 'ok', text: '저장됨' });
        return;
      }
      set({ id: r.product.id });
      setMessage({
        kind: 'ok',
        text: `${r.replaced ? '기존 상품을 고쳐' : '새로'} 저장했습니다 (카탈로그 ${r.count}개). ${
          r.product.fitReady ? '핏 예측 탭에서 고를 수 있습니다.' : isTop ? '실측 정보 없음 — 핏 예측 대상에서는 빠집니다.' : '코디 추천용 목록에 들어갑니다.'
        }`,
      });
    } catch (e) {
      setMessage({ kind: 'error', text: e.message });
    } finally {
      setBusy('');
    }
  };

  const collected = (catalog?.products ?? []).filter((p) => p.source === 'collected');
  const chartImages = draft?.sizeChart?.imageUrls ?? [];
  const pickable = showAllImages ? [...chartImages, ...(draft?.candidateImages ?? [])] : chartImages;

  return (
    <div className="register">
      <section className="reg-box">
        <h2>1. 북마클릿으로 불러오기</h2>
        <p className="hint">
          아래 버튼을 브라우저 즐겨찾기 줄로 끌어다 놓으세요. 상품 페이지를 직접 열고(실측표가 보이게 펼친 뒤) 즐겨찾기를 누르면 그 페이지에 보이는
          정보만 이 화면으로 넘어옵니다.
        </p>
        <div className="row">
          <a ref={bookmarkRef} className="bookmarklet" onClick={(e) => e.preventDefault()} draggable>
            핏 상품 등록
          </a>
          <button type="button" className="link" onClick={() => navigator.clipboard?.writeText(href).then(() => setMessage({ kind: 'info', text: '북마클릿 주소를 복사했습니다.' }))}>
            주소 복사
          </button>
        </div>
      </section>

      <section className="reg-box">
        <h2>2. 링크로 불러오기</h2>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) loadDraft({ url: url.trim() }, 'url');
          }}
        >
          <input type="url" placeholder="상품 링크 1개 (https://…)" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button type="submit" disabled={Boolean(busy)}>
            불러오기
          </button>
          <button type="button" className="link" onClick={() => setDraft(emptyDraft(url))}>
            직접 입력
          </button>
        </form>
        <p className="hint">페이지 1개만 한 번 받아 옵니다. 사이트가 막으면 북마클릿을 쓰세요.</p>
      </section>

      {message && <p className={`reg-msg ${message.kind}`}>{message.text}</p>}

      {draft && (
        <section className="reg-box">
          <h2>3. 확인하고 저장</h2>
          <div className="reg-grid">
            <label>
              상품명
              <input value={draft.name ?? ''} onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label>
              브랜드
              <input value={draft.brand ?? ''} onChange={(e) => set({ brand: e.target.value })} />
            </label>
            <label>
              가격(원)
              <input inputMode="numeric" value={draft.price ?? ''} onChange={(e) => set({ price: e.target.value.replace(/[^\d]/g, '') })} />
            </label>
            <label>
              색상
              <span className="row">
                <input value={draft.color ?? ''} onChange={(e) => set({ color: e.target.value })} />
                <input type="color" value={draft.colorHex || '#9ca1a8'} onChange={(e) => set({ colorHex: e.target.value })} aria-label="색 hex" />
              </span>
            </label>
            <label>
              카테고리
              <select value={draft.category ?? ''} onChange={(e) => set({ category: e.target.value })}>
                <option value="">선택</option>
                {Object.entries(CATEGORIES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              세부 카테고리
              <input value={draft.subCategory ?? ''} onChange={(e) => set({ subCategory: e.target.value })} />
            </label>
            <label className="wide">
              상품 링크
              <input value={draft.url ?? ''} onChange={(e) => set({ url: e.target.value })} />
            </label>
            {(draft.category === 'top' || draft.category === 'outer') && (
              <>
                <label>
                  핏
                  <select value={draft.fitType ?? 'regular'} onChange={(e) => set({ fitType: e.target.value })}>
                    {Object.entries(FIT_TYPES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  어깨 구조
                  <select value={draft.shoulderStructure ?? 'soft'} onChange={(e) => set({ shoulderStructure: e.target.value })}>
                    {Object.entries(SHOULDER).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </div>

          <h3>
            실측 <span className={`chip ${draft.sizeChart?.status}`}>{SIZE_CHART_STATUS[draft.sizeChart?.status ?? 'none']}</span>
            {draft.sizeChart?.model && <small> · AI: {draft.sizeChart.model}</small>}
          </h3>

          {isTop ? (
            <div className="chart-tools">
              {pickable.length > 0 && (
                <div className="thumbs">
                  {pickable.map((src) => (
                    <button key={src} type="button" disabled={Boolean(busy)} title="이 이미지를 AI로 읽기" onClick={() => readChart(draft, { category: 'top', imageUrl: src })}>
                      <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
                    </button>
                  ))}
                </div>
              )}
              <div className="row">
                {(draft.candidateImages?.length ?? 0) > 0 && (
                  <button type="button" className="link" onClick={() => setShowAllImages((v) => !v)}>
                    {showAllImages ? '실측표 후보만 보기' : `페이지의 다른 이미지에서 고르기(${draft.candidateImages.length})`}
                  </button>
                )}
                <label className="upload">
                  실측표 이미지 직접 올리기
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={onUpload} disabled={Boolean(busy)} />
                </label>
              </div>
              {uploadPreview && <img className="upload-preview" src={uploadPreview} alt="올린 실측표" />}
            </div>
          ) : (
            draft.category && <p className="hint">하의·신발은 실측 AI 읽기를 하지 않습니다. 글자로 읽은 실측만 저장되고, 직접 고칠 수 있습니다.</p>
          )}

          <table className="size-edit">
            <thead>
              <tr>
                <th>사이즈</th>
                {fields.map((f) => (
                  <th key={f}>{FIELD_LABELS[f]}</th>
                ))}
                <th aria-label="삭제" />
              </tr>
            </thead>
            <tbody>
              {(draft.sizes ?? []).map((s, i) => (
                <tr key={i}>
                  <td>
                    <input value={s.label ?? ''} onChange={(e) => setCell(i, 'label', e.target.value)} />
                  </td>
                  {fields.map((f) => (
                    <td key={f}>
                      <input inputMode="decimal" value={s.measurements?.[f] ?? ''} onChange={(e) => setCell(i, f, e.target.value)} />
                    </td>
                  ))}
                  <td>
                    <button type="button" className="link" onClick={() => set({ sizes: draft.sizes.filter((_, j) => j !== i) })}>
                      삭제
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <button type="button" className="link" onClick={() => set({ sizes: [...(draft.sizes ?? []), { label: '', measurements: {} }] })}>
              + 사이즈 줄 추가
            </button>
          </div>
          {fields.length > 0 && <p className="hint">단위 cm · 단면 기준(둘레는 ÷2). 빈칸은 모르는 값입니다.</p>}

          <label className="toggle">
            <input type="checkbox" checked={Boolean(draft.verified)} onChange={(e) => set({ verified: e.target.checked })} />
            실측 값을 원본과 대조해 확인했어요
          </label>
          <div className="row">
            <button type="button" className="primary" onClick={() => save()} disabled={Boolean(busy)}>
              {busy === 'save' ? '저장 중…' : 'products.json에 저장'}
            </button>
            {busy && busy !== 'save' && <span className="hint">처리 중…</span>}
          </div>
        </section>
      )}

      <section className="reg-box">
        <h2>등록한 상품 ({collected.length})</h2>
        {collected.length === 0 ? (
          <p className="hint">아직 없습니다.</p>
        ) : (
          <ul className="collected">
            {collected.map((p) => (
              <li key={p.id}>
                <span className="cat">{CATEGORIES[p.category] ?? p.category}</span>
                <span className="name">
                  {productBrand(p) && <b>{productBrand(p)}</b>} {productName(p)}
                </span>
                {(p.category === 'top' || p.category === 'outer') && !hasFitMeasurements(p) ? (
                  <span className="chip none">실측 정보 없음</span>
                ) : p.category === 'top' || p.category === 'outer' ? (
                  <span className="chip text">핏 예측 가능</span>
                ) : (
                  <span className="chip">코디 추천용</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function emptyDraft(url) {
  return {
    url: url ?? '',
    shop: '',
    productNo: null,
    name: '',
    brand: '',
    price: '',
    color: '',
    colorHex: '',
    category: 'top',
    subCategory: '',
    fitType: 'regular',
    shoulderStructure: 'soft',
    styleTags: [],
    sizes: [{ label: 'M', measurements: {} }],
    sizeChart: { status: 'none' },
    candidateImages: [],
  };
}
