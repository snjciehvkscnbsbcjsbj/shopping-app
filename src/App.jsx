// 온미(ONME) — 나에게 맞춰 입어보는 쇼핑. 노트북 시연용(배포 없음).
// 화면: #/login, #/signup, #/(메인), #/product/:id, #/tryon/:id, #/cart, #/photo, #/my/:tab
import { useCallback, useEffect, useMemo, useState } from 'react';
import Header from './components/shop/Header.jsx';
import LoginPage from './pages/LoginPage.jsx';
import ShopPage from './pages/ShopPage.jsx';
import ProductPage from './pages/ProductPage.jsx';
import TryOnPage from './pages/TryOnPage.jsx';
import CartPage from './pages/CartPage.jsx';
import MyPage from './pages/MyPage.jsx';
import PhotoSearchPage from './pages/PhotoSearchPage.jsx';
import { useCatalog, useSession, bodyFromProfile, defaultProfile, profileSummary } from './lib/shop/hooks.js';
import { useHashRoute, navigate, PUBLIC_ROUTES } from './lib/shop/router.js';
import { fitBadges } from './lib/shop/shopFit.js';
import { toggleLike, addToCart, setCartQty, removeFromCart, cartCount, setOutfitSlot, emptyOutfit } from './lib/shop/userData.js';
import { isTopLike } from './lib/catalog.js';
import { IMPORT_QUERY } from './lib/productImport/bookmarklet.js';
import { DATASET_SOURCE_LABEL } from './lib/datasetCatalog/convert.js';
import './styles.css';
import './onme.css';

const DEFAULT_VIEW = { category: 'all', gender: 'all', onlyFit: false, sort: 'recommend' };

export default function App() {
  const route = useHashRoute();
  const session = useSession();
  const catalog = useCatalog();
  const [query, setQuery] = useState('');
  // 메인 필터·정렬은 상세에 다녀와도 유지
  const [view, setView] = useState(DEFAULT_VIEW);

  // 북마클릿이 연 창(?import=bookmarklet)이면 관리자 상품 등록 화면으로
  useEffect(() => {
    if (window.location.search.includes(IMPORT_QUERY) && !(route.name === 'my' && route.id === 'admin')) navigate('/my/admin', { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 로그인 안 했으면 로그인 화면, 로그인했는데 로그인 화면이면 메인으로
  const needLogin = session.ready && !session.user && !PUBLIC_ROUTES.has(route.name);
  const loggedInOnAuth = session.ready && session.user && PUBLIC_ROUTES.has(route.name);
  useEffect(() => {
    if (needLogin) navigate('/login', { replace: true });
    else if (loggedInOnAuth) navigate('/', { replace: true });
  }, [needLogin, loggedInOnAuth]);

  const profile = useMemo(() => session.data.profile ?? defaultProfile(), [session.data.profile]);
  const body = useMemo(() => bodyFromProfile(profile), [profile]);
  const badges = useMemo(() => fitBadges(body, catalog.all), [body, catalog.all]);
  const byId = useMemo(() => new Map(catalog.all.map((p) => [p.id, p])), [catalog.all]);
  const tops = useMemo(() => catalog.all.filter(isTopLike), [catalog.all]);
  const { likes, cart } = session.data;

  const { update } = session;
  const onToggleLike = useCallback((id) => update((d) => ({ ...d, likes: toggleLike(d.likes, id) })), [update]);
  const onAddToCart = useCallback((id, size) => update((d) => ({ ...d, cart: addToCart(d.cart, { id, size }) })), [update]);
  const onSetSlot = useCallback((slot, item) => update((d) => ({ ...d, outfit: setOutfitSlot(d.outfit, slot, item) })), [update]);
  const cartProps = {
    cart,
    byId,
    loading: catalog.loading,
    onQty: (id, size, qty) => update((d) => ({ ...d, cart: setCartQty(d.cart, id, size, qty) })),
    onRemove: (id, size) => update((d) => ({ ...d, cart: removeFromCart(d.cart, id, size) })),
    onSetSlot,
  };

  if (!session.ready) return <div className="splash">ONME</div>;

  if (!session.user || PUBLIC_ROUTES.has(route.name)) {
    return (
      <div className="onme">
        {session.error && <p className="auth-error">{session.error}</p>}
        <LoginPage mode={route.name === 'signup' ? 'signup' : 'login'} onLogIn={session.logIn} onSignUp={session.signUp} />
        <footer className="credits">{DATASET_SOURCE_LABEL}</footer>
      </div>
    );
  }

  let page;
  switch (route.name) {
    case 'product':
      page = (
        <ProductPage
          product={byId.get(route.id)}
          loading={catalog.loading}
          body={body}
          profileGender={profile.input.gender}
          liked={likes.includes(route.id)}
          onToggleLike={onToggleLike}
          onAddToCart={onAddToCart}
          products={catalog.all}
          badges={badges}
          bodySummary={profileSummary(profile)}
          onSetSlot={onSetSlot}
        />
      );
      break;
    case 'tryon':
      page = (
        <TryOnPage
          routeId={route.id}
          products={catalog.all}
          byId={byId}
          tops={tops}
          loading={catalog.loading}
          profile={profile}
          outfit={session.data.outfit ?? emptyOutfit()}
          onSetSlot={onSetSlot}
          likes={likes}
          cart={cart}
          badges={badges}
        />
      );
      break;
    case 'cart':
      page = <CartPage {...cartProps} />;
      break;
    case 'photo':
      page = <PhotoSearchPage products={catalog.all} badges={badges} gender={profile.input.gender} onSetSlot={onSetSlot} />;
      break;
    case 'my':
      page = (
        <MyPage
          tab={route.id ?? 'profile'}
          user={session.user}
          profile={profile}
          onProfileChange={(next) => update((d) => ({ ...d, profile: next }))}
          likes={likes}
          likedProducts={likes.map((id) => byId.get(id)).filter(Boolean)}
          badges={badges}
          onToggleLike={onToggleLike}
          cartProps={cartProps}
          catalogLoading={catalog.loading}
          onLogOut={session.logOut}
        />
      );
      break;
    case 'shop':
      page = (
        <ShopPage
          catalog={catalog}
          badges={badges}
          likes={likes}
          onToggleLike={onToggleLike}
          profile={profile}
          query={query}
          onClearQuery={() => setQuery('')}
          view={view}
          onViewChange={setView}
        />
      );
      break;
    default:
      page = (
        <main className="page">
          <p className="empty">
            없는 화면이에요. <a href="#/">메인으로</a>
          </p>
        </main>
      );
  }

  return (
    <div className="onme">
      <Header user={session.user} cartCount={cartCount(cart)} query={query} onSearch={setQuery} />
      {page}
      <footer className="credits">{DATASET_SOURCE_LABEL}</footer>
    </div>
  );
}
