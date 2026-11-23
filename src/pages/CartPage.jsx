import { ProductImage } from '../components/ProductList.jsx';
import OutfitFromList from '../components/shop/OutfitFromList.jsx';
import { productName, productBrand, productPrice, formatPrice } from '../lib/catalog.js';
import { productPath } from '../lib/shop/router.js';
import { cartCount, cartTotal } from '../lib/shop/userData.js';

/** 장바구니 목록 (장바구니 화면·마이페이지에서 같이 씀) */
export function CartView({ cart, byId, loading, onQty, onRemove, onSetSlot }) {
  if (!cart.length) {
    return (
      <div className="empty-box">
        <p>장바구니가 비었어요.</p>
        <a href="#/" className="btn-line">
          상품 보러 가기
        </a>
      </div>
    );
  }
  const priceOf = (id) => productPrice(byId.get(id));
  const total = cartTotal(cart, priceOf);
  const hasExample = cart.some((x) => byId.get(x.id)?.priceLabel);
  return (
    <div className="cart">
      <ul className="cart-list">
        {cart.map((x) => {
          const p = byId.get(x.id);
          const price = priceOf(x.id);
          return (
            <li key={`${x.id}|${x.size}`} className="cart-item">
              <a href={`#${productPath(x.id)}`} className="cart-thumb">
                {p ? <ProductImage product={p} /> : <span className="noimg">{loading ? '…' : '없음'}</span>}
              </a>
              <div className="cart-info">
                <span className="brand">{p ? productBrand(p) : ''}</span>
                <a href={`#${productPath(x.id)}`} className="name">
                  {p ? productName(p) : loading ? '불러오는 중…' : '판매가 끝난 상품'}
                </a>
                <span className="opt">사이즈 {x.size}</span>
              </div>
              <div className="qty" aria-label="수량">
                <button type="button" onClick={() => onQty(x.id, x.size, x.qty - 1)} aria-label="수량 줄이기">
                  −
                </button>
                <span>{x.qty}</span>
                <button type="button" onClick={() => onQty(x.id, x.size, x.qty + 1)} aria-label="수량 늘리기" disabled={x.qty >= 9}>
                  +
                </button>
              </div>
              <div className="cart-price">
                {price != null ? formatPrice(price * x.qty) : '-'}
                {p?.priceLabel && <small>{p.priceLabel}</small>}
              </div>
              <button type="button" className="remove" onClick={() => onRemove(x.id, x.size)} aria-label="삭제">
                ×
              </button>
            </li>
          );
        })}
      </ul>
      <div className="cart-summary">
        {onSetSlot && <OutfitFromList entries={cart.map((x) => ({ product: byId.get(x.id), size: x.size })).filter((e) => e.product)} onSetSlot={onSetSlot} />}
        <div>
          <span>상품 {cartCount(cart)}개</span>
          <strong>{formatPrice(total)}</strong>
        </div>
        {hasExample && <p className="note">공개 데이터셋 상품은 예시 가격이에요.</p>}
        <button type="button" className="btn-primary wide" disabled title="시연용 앱이라 결제는 지원하지 않아요">
          주문하기 (시연용 · 결제 없음)
        </button>
      </div>
    </div>
  );
}

export default function CartPage(props) {
  return (
    <main className="page">
      <h1 className="page-title">장바구니</h1>
      <CartView {...props} />
    </main>
  );
}
