import { useMemo } from 'react';
import ProductList from '../components/ProductList.jsx';
import { CATEGORY_FILTERS, SORTS, filterProducts, searchProducts, sortProducts } from '../lib/shop/shopFit.js';
import { profileSummary } from '../lib/shop/hooks.js';

const GENDERS = [
  { id: 'all', label: '전체' },
  { id: 'male', label: '남성' },
  { id: 'female', label: '여성' },
];

/** 메인: 카테고리 탭·성별·배너(내 체형 맞춤)·정렬 + 상품 그리드 */
export default function ShopPage({ catalog, badges, likes, onToggleLike, profile, query, onClearQuery, view, onViewChange }) {
  const { category, gender, onlyFit, sort } = view;
  const set = (patch) => onViewChange({ ...view, ...patch });

  const list = useMemo(() => {
    const searched = searchProducts(catalog.all, query);
    return sortProducts(filterProducts(searched, { category, gender, onlyFit, badges }), sort, badges);
  }, [catalog.all, query, category, gender, onlyFit, sort, badges]);

  const fitCount = useMemo(
    () => filterProducts(searchProducts(catalog.all, query), { category, gender, onlyFit: true, badges }).length,
    [catalog.all, query, category, gender, badges],
  );

  return (
    <main className="shop">
      <nav className="cat-tabs" aria-label="카테고리">
        {CATEGORY_FILTERS.map((c) => (
          <button key={c.id} type="button" className={category === c.id ? 'on' : ''} aria-pressed={category === c.id} onClick={() => set({ category: c.id })}>
            {c.label}
          </button>
        ))}
      </nav>

      <section className={`fit-banner${onlyFit ? ' on' : ''}`}>
        <div>
          <p className="eyebrow">ONME FIT</p>
          <h2>내 체형에 맞는 옷만 보기</h2>
          <p className="sub">
            {profileSummary(profile)} 기준으로 사이즈별 핏을 계산해 <b>잘 맞음</b> 상품만 골라 드려요.
            {!catalog.loading && ` 지금 조건에서 ${fitCount}개`}
          </p>
        </div>
        <div className="banner-actions">
          <button type="button" className={onlyFit ? 'btn-line light' : 'btn-white'} onClick={() => set({ onlyFit: !onlyFit })} aria-pressed={onlyFit}>
            {onlyFit ? '전체 상품 보기' : '맞는 옷만 보기'}
          </button>
          <a href="#/my/profile" className="banner-link">
            체형 수정
          </a>
        </div>
      </section>

      <div className="toolbar">
        <div className="toolbar-left">
          <div className="chips" role="group" aria-label="성별">
            {GENDERS.map((g) => (
              <button key={g.id} type="button" className={gender === g.id ? 'on' : ''} aria-pressed={gender === g.id} onClick={() => set({ gender: g.id })}>
                {g.label}
              </button>
            ))}
          </div>
          <span className="result-count">
            {catalog.loading ? '불러오는 중…' : `${list.length.toLocaleString('ko-KR')}개`}
            {query && (
              <>
                {' '}
                · ‘{query}’ 검색 결과{' '}
                <button type="button" className="link" onClick={onClearQuery}>
                  검색 지우기
                </button>
              </>
            )}
          </span>
        </div>
        <label className="sort">
          <span className="sr-only">정렬</span>
          <select value={sort} onChange={(e) => set({ sort: e.target.value })}>
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ProductList
        products={list}
        loading={catalog.loading}
        error={catalog.error}
        badges={badges}
        likes={likes}
        onToggleLike={onToggleLike}
        resetKey={`${query}|${category}|${gender}|${onlyFit}|${sort}`}
        empty={onlyFit ? '이 조건에서 잘 맞는 상품이 없어요. 카테고리·성별을 바꾸거나 전체 상품을 보세요.' : '조건에 맞는 상품이 없습니다.'}
      />
    </main>
  );
}
