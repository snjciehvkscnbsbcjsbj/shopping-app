import { lazy, Suspense, useMemo } from 'react';
import BodyForm from '../components/BodyForm.jsx';
// 체형 미리보기: 옷 없이 3D 마네킹(회전 가능). three.js는 무거워서 이 탭을 열 때 불러옴
const Mannequin3D = lazy(() => import('../components/Mannequin3D.jsx'));
import RegisterPanel from '../components/RegisterPanel.jsx';
import ProductList from '../components/ProductList.jsx';
import OutfitFromList from '../components/shop/OutfitFromList.jsx';
import { CartView } from './CartPage.jsx';
import { axesData, localCatalog, useBody, profileSummary } from '../lib/shop/hooks.js';
import { navigate } from '../lib/shop/router.js';

const TABS = [
  { id: 'profile', label: '내 체형 프로필' },
  { id: 'likes', label: '좋아요' },
  { id: 'cart', label: '장바구니' },
  { id: 'admin', label: '상품 등록', admin: true },
];

/** 마이페이지: 체형 프로필(BodyForm), 좋아요, 장바구니, 관리자 메뉴(상품 등록) */
export default function MyPage({ tab, user, profile, onProfileChange, likes, likedProducts, badges, onToggleLike, cartProps, catalogLoading, onLogOut }) {
  const isAdmin = user.role === 'admin';
  const tabs = TABS.filter((t) => !t.admin || isAdmin);
  const active = tabs.some((t) => t.id === tab) ? tab : 'profile';
  const { input, height, computed, body, shape, referenceBody } = useBody(profile);
  const overrides = profile.overrides ?? {};

  const handleInputChange = (next) => {
    // 성별을 바꿨는데 키가 이전 성별 기본값 그대로면 새 성별 기본 키로 맞춰 줌
    if (next.gender !== input.gender && input.height === axesData.genders[input.gender].defaultHeight) {
      next = { ...next, height: axesData.genders[next.gender].defaultHeight };
    }
    onProfileChange({ ...profile, input: next });
  };
  const handleOverride = (key, value) => {
    const next = { ...overrides };
    if (value === undefined) delete next[key];
    else next[key] = value;
    onProfileChange({ ...profile, overrides: next });
  };

  const likedList = useMemo(() => likedProducts, [likedProducts]);

  return (
    <main className="page my">
      <div className="my-head">
        <div>
          <h1 className="page-title">마이페이지</h1>
          <p className="my-user">
            <b>{user.username}</b>
            {isAdmin && <span className="chip admin">관리자</span>} · {profileSummary(profile)}
          </p>
        </div>
        <button
          type="button"
          className="btn-line"
          onClick={() => {
            onLogOut();
            navigate('/login', { replace: true });
          }}
        >
          로그아웃
        </button>
      </div>

      <nav className="my-tabs" aria-label="마이페이지 메뉴">
        {tabs.map((t) => (
          <a key={t.id} href={`#/my/${t.id}`} className={active === t.id ? 'on' : ''} aria-current={active === t.id ? 'page' : undefined}>
            {t.label}
            {t.id === 'likes' && likes.length > 0 && <b>{likes.length}</b>}
            {t.admin && <small> 관리자</small>}
          </a>
        ))}
      </nav>

      {active === 'profile' && (
        <div className="my-profile">
          <div className="my-profile-form">
            <p className="note">바꾸면 바로 저장되고, 메인의 핏 배지·추천 사이즈에 반영돼요.</p>
            <BodyForm
              axesData={axesData}
              input={input}
              onInputChange={handleInputChange}
              computed={computed}
              overrides={overrides}
              onOverrideChange={handleOverride}
              onResetOverrides={() => onProfileChange({ ...profile, overrides: {} })}
            />
          </div>
          <div className="my-profile-preview">
            <Suspense fallback={<div className="mannequin3d loading">3D 마네킹 불러오는 중…</div>}>
              <Mannequin3D body={body} height={height} shape={shape} referenceBody={referenceBody} garment={null} showFitLabels={false} />
            </Suspense>
            <p className="note">값을 바꾸면 바로 마네킹에 반영돼요. 끌어서 돌려 보세요.</p>
          </div>
        </div>
      )}

      {active === 'likes' && likedList.length > 0 && cartProps.onSetSlot && (
        <div className="likes-actions">
          <OutfitFromList entries={likedList.map((p) => ({ product: p, size: null }))} onSetSlot={cartProps.onSetSlot} />
        </div>
      )}
      {active === 'likes' && (
        <ProductList
          products={likedList}
          loading={catalogLoading && likes.length > 0 && !likedList.length}
          badges={badges}
          likes={likes}
          onToggleLike={onToggleLike}
          resetKey="likes"
          empty="좋아요한 상품이 없어요. 하트를 눌러 담아 두세요."
        />
      )}

      {active === 'cart' && <CartView {...cartProps} />}

      {active === 'admin' && isAdmin && (
        <div className="admin">
          <p className="note">관리자 메뉴 · 북마클릿이나 링크로 무신사 상품을 등록하면 data/products.json에 ‘실측 확인 상품’으로 저장돼요.</p>
          <RegisterPanel catalog={localCatalog} />
        </div>
      )}
    </main>
  );
}
