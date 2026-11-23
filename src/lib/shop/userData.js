// 사용자별 데이터(체형 프로필·좋아요·장바구니). localStorage의 onme.user.<아이디>에 저장. 순수 함수 위주.

export const userDataKey = (username) => `onme.user.${username}`;

/**
 * 데모 계정 체형: 키 178cm 남성, 어깨 넓음·흉통 두꺼움·근육질·허벅지 두꺼움 (핏 배지가 다양하게 나오도록).
 * 하체·발은 일부만 직접 입력(발 길이 270mm, 발볼 넓음) → 화면에 '직접 입력'과 '추정'이 같이 보임.
 * version이 오르면 이미 저장된 데모 프로필을 한 번 새 값으로 바꿈.
 */
export const DEMO_PROFILE_VERSION = 2;
export const DEMO_PROFILE = {
  version: DEMO_PROFILE_VERSION,
  input: {
    gender: 'male',
    height: 178,
    shoulderFrame: 'wide',
    torsoDepth: 'thick',
    bodyFat: 'normal',
    muscleMass: 'muscular',
    headSize: 'normal',
    torsoLength: 'normal',
    thigh: 'thick',
  },
  overrides: { footLength: '270', footWidth: 'wide' },
};

/** 3D 코디 슬롯. 각 슬롯은 { id, size } 또는 null(size가 null이면 추천 사이즈) */
export const OUTFIT_SLOTS = ['top', 'bottom', 'shoes'];
export const emptyOutfit = () => ({ top: null, bottom: null, shoes: null });

export function normalizeOutfit(o) {
  const out = emptyOutfit();
  for (const slot of OUTFIT_SLOTS) {
    const v = o?.[slot];
    if (v && typeof v.id === 'string') out[slot] = { id: v.id, size: typeof v.size === 'string' ? v.size : null };
  }
  return out;
}

/** 슬롯 하나만 바꾸고 나머지는 유지 */
export function setOutfitSlot(outfit, slot, item) {
  if (!OUTFIT_SLOTS.includes(slot)) return outfit;
  return { ...normalizeOutfit(outfit), [slot]: item ? { id: item.id, size: item.size ?? null } : null };
}

export const emptyUserData = () => ({ profile: null, likes: [], cart: [], outfit: emptyOutfit() });

export function loadUserData(storage, username) {
  try {
    const raw = storage.getItem(userDataKey(username));
    const d = raw ? JSON.parse(raw) : {};
    return {
      profile: d.profile?.input ? { ...(d.profile.version ? { version: d.profile.version } : {}), input: d.profile.input, overrides: d.profile.overrides ?? {} } : null,
      likes: Array.isArray(d.likes) ? d.likes.filter((x) => typeof x === 'string') : [],
      cart: Array.isArray(d.cart) ? d.cart.filter((x) => x && typeof x.id === 'string' && x.size) : [],
      outfit: normalizeOutfit(d.outfit),
    };
  } catch {
    return emptyUserData();
  }
}

export function saveUserData(storage, username, data) {
  storage.setItem(userDataKey(username), JSON.stringify(data));
}

export function toggleLike(likes, id) {
  return likes.includes(id) ? likes.filter((x) => x !== id) : [id, ...likes];
}

/** 같은 상품·사이즈면 수량만 늘림 (최대 9) */
export function addToCart(cart, { id, size, qty = 1 }) {
  const i = cart.findIndex((x) => x.id === id && x.size === size);
  if (i >= 0) return cart.map((x, j) => (j === i ? { ...x, qty: Math.min(9, x.qty + qty) } : x));
  return [...cart, { id, size, qty: Math.min(9, Math.max(1, qty)), addedAt: new Date().toISOString() }];
}

export function setCartQty(cart, id, size, qty) {
  if (qty <= 0) return removeFromCart(cart, id, size);
  return cart.map((x) => (x.id === id && x.size === size ? { ...x, qty: Math.min(9, qty) } : x));
}

export function removeFromCart(cart, id, size) {
  return cart.filter((x) => !(x.id === id && x.size === size));
}

export const cartCount = (cart) => cart.reduce((s, x) => s + x.qty, 0);

/** 장바구니 합계. priceOf(id) → 숫자 또는 null(가격 모름은 빼고 셈) */
export function cartTotal(cart, priceOf) {
  return cart.reduce((s, x) => s + (priceOf(x.id) ?? 0) * x.qty, 0);
}
