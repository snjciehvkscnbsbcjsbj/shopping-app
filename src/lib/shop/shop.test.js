import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAuth, memoryStorage, hashPassword, validateCredentials, DEMO_ACCOUNT, USERS_KEY, SESSION_KEY } from './auth.js';
import { loadUserData, saveUserData, toggleLike, addToCart, setCartQty, removeFromCart, cartCount, cartTotal, DEMO_PROFILE } from './userData.js';
import { fitBadge, fitBadges, fitBySize, searchProducts, filterProducts, sortProducts } from './shopFit.js';
import { parseHash } from './router.js';
import { resolveBody } from '../bodyMeasurements.js';
import { mergeCatalogs } from '../catalog.js';

const axes = JSON.parse(readFileSync(new URL('../../../data/bodyAxes.json', import.meta.url)));
const local = JSON.parse(readFileSync(new URL('../../../data/products.json', import.meta.url)));
const dataset = JSON.parse(readFileSync(new URL('../../../public/catalog.json', import.meta.url)));
const ALL = mergeCatalogs(local, dataset).products;
const demoBody = resolveBody(axes, DEMO_PROFILE.input, DEMO_PROFILE.overrides).body;

describe('로그인·회원가입', () => {
  test('비밀번호는 salt + SHA-256 해시로만 저장, 평문 없음', async () => {
    const storage = memoryStorage();
    const auth = createAuth(storage);
    await auth.signUp('alice_01', 'secret-pass');
    const raw = storage.getItem(USERS_KEY);
    assert.ok(!raw.includes('secret-pass'), '평문 저장 금지');
    const u = JSON.parse(raw).alice_01;
    assert.match(u.salt, /^[0-9a-f]{32}$/);
    assert.match(u.hash, /^[0-9a-f]{64}$/);
    assert.equal(u.hash, await hashPassword('secret-pass', u.salt));
    // 같은 비밀번호도 계정마다 salt가 달라 해시가 다름
    await auth.signUp('bob_02', 'secret-pass');
    assert.notEqual(JSON.parse(storage.getItem(USERS_KEY)).bob_02.hash, u.hash);
  });

  test('로그인 성공·실패, 세션, 로그아웃', async () => {
    const storage = memoryStorage();
    const auth = createAuth(storage);
    await auth.signUp('alice_01', 'secret-pass');
    assert.equal(auth.currentUser(), null);
    await assert.rejects(auth.logIn('alice_01', 'wrong-pass'), /아이디 또는 비밀번호/);
    await assert.rejects(auth.logIn('nobody', 'secret-pass'), /아이디 또는 비밀번호/);
    assert.deepEqual(await auth.logIn('Alice_01', 'secret-pass'), { username: 'alice_01', role: 'user' });
    assert.equal(auth.currentUser().username, 'alice_01');
    assert.ok(!storage.getItem(SESSION_KEY).includes('secret-pass'));
    auth.logOut();
    assert.equal(auth.currentUser(), null);
  });

  test('입력 검사와 중복 아이디', async () => {
    assert.equal(validateCredentials('ab', 'longenough').length, 1);
    assert.equal(validateCredentials('good_id', 'short').length, 1);
    assert.equal(validateCredentials('Bad Id!', '12').length, 2);
    const auth = createAuth(memoryStorage());
    await auth.signUp('alice_01', 'secret-pass');
    await assert.rejects(auth.signUp('alice_01', 'another-pass'), /이미 있는 아이디/);
  });

  test('데모 계정: 한 번만 만들고 관리자, demo1234로 로그인', async () => {
    const auth = createAuth(memoryStorage());
    assert.equal(await auth.ensureDemo(), true);
    assert.equal(await auth.ensureDemo(), false);
    const u = await auth.logIn(DEMO_ACCOUNT.username, DEMO_ACCOUNT.password);
    assert.deepEqual(u, { username: 'demo', role: 'admin' });
  });
});

describe('좋아요·장바구니', () => {
  test('저장·불러오기, 좋아요 토글', () => {
    const s = memoryStorage();
    assert.deepEqual(loadUserData(s, 'a'), { profile: null, likes: [], cart: [], outfit: { top: null, bottom: null, shoes: null } });
    saveUserData(s, 'a', { profile: DEMO_PROFILE, likes: toggleLike([], 'p1'), cart: [] });
    const d = loadUserData(s, 'a');
    assert.deepEqual(d.likes, ['p1']);
    assert.equal(d.profile.input.height, 178);
    assert.deepEqual(toggleLike(d.likes, 'p1'), []);
    assert.deepEqual(loadUserData(s, 'b').likes, [], '사용자마다 따로');
  });

  test('장바구니: 같은 상품·사이즈는 수량 합침, 수량 변경·삭제·합계', () => {
    let c = addToCart([], { id: 'p1', size: 'M' });
    c = addToCart(c, { id: 'p1', size: 'M' });
    c = addToCart(c, { id: 'p1', size: 'L' });
    c = addToCart(c, { id: 'p2', size: '260', qty: 2 });
    assert.equal(c.length, 3);
    assert.equal(c[0].qty, 2);
    assert.equal(cartCount(c), 5);
    c = setCartQty(c, 'p1', 'L', 3);
    assert.equal(cartCount(c), 7);
    c = setCartQty(c, 'p1', 'L', 0);
    assert.equal(c.length, 2);
    c = removeFromCart(c, 'p2', '260');
    assert.deepEqual(c.map((x) => [x.id, x.size, x.qty]), [['p1', 'M', 2]]);
    assert.equal(cartTotal([...c, { id: 'nope', size: 'S', qty: 1 }], (id) => (id === 'p1' ? 10000 : null)), 20000);
  });
});

describe('핏 배지·검색·정렬', () => {
  test('상의: 추천 사이즈 판정으로 잘 맞음/여유/작음', () => {
    const top = dataset.products.find((p) => p.category === 'top');
    const b = fitBadge(demoBody, top);
    assert.ok(['잘 맞음', '여유', '작음'].includes(b.label));
    assert.ok(top.sizes.some((s) => s.label === b.size));
    // 아주 작은 옷은 작음, 아주 큰 옷은 여유
    const tiny = { ...top, sizes: top.sizes.map((s) => ({ ...s, measurements: { ...s.measurements, shoulderWidth: 30, chestHalf: 35 } })) };
    assert.equal(fitBadge(demoBody, tiny).label, '작음');
    const huge = { ...top, sizes: top.sizes.map((s) => ({ ...s, measurements: { ...s.measurements, shoulderWidth: 70, chestHalf: 80, totalLength: 95 } })) };
    assert.equal(fitBadge(demoBody, huge).label, '여유');
  });

  test('하의: 허리·엉덩이·허벅지·총장·밑위로 배지, 신발도 발 길이로 배지', () => {
    const pants = {
      id: 'x',
      category: 'bottom',
      sizes: [28, 30, 32, 34].map((w, i) => ({ label: String(w), measurements: { waistHalf: 38 + i * 2.5, totalLength: 100 } })),
    };
    const body = { ...demoBody, waistCirc: 82 };
    const r = fitBySize(body, pants);
    assert.equal(r.recommended, '30'); // 허리 40.5×2=81: 여유 −1 → 경계 안, 엉덩이·허벅지는 실측이 없어 '정보 없음'
    assert.equal(r.best.parts.find((p) => p.part === 'hip').status, 'unknown');
    assert.equal(fitBadge(body, pants).label, '잘 맞음');
    assert.equal(fitBadge({ ...body, waistCirc: 120 }, pants).label, '작음');
    assert.equal(fitBadge({ ...body, waistCirc: 50 }, pants).label, '여유');
    const shoe = dataset.products.find((p) => p.category === 'shoes' && p.gender === 'male');
    assert.ok(['잘 맞음', '작음', '큼'].includes(fitBadge(demoBody, shoe).label));
    // 여성 신발(230~260)은 발 270mm에 작음
    assert.equal(fitBadge(demoBody, dataset.products.find((p) => p.category === 'shoes' && p.gender === 'female')).label, '작음');
  });

  test('카탈로그 전체 배지: 상의·하의는 모두 배지, 세 종류가 다 나옴', () => {
    const badges = fitBadges(demoBody, ALL);
    assert.ok(ALL.every((p) => badges.has(p.id)), '상의·하의·신발 모두 배지');
    const kinds = new Set([...badges.values()].map((b) => b.label));
    assert.deepEqual([...kinds].sort(), ['여유', '작음', '잘 맞음'].sort());
  });

  test('검색: 한국어 이름·브랜드·원문, 여러 단어', () => {
    assert.ok(searchProducts(ALL, '셔츠').length > 10);
    const adidas = searchProducts(ALL, 'adidas');
    assert.ok(adidas.length > 5 && adidas.every((p) => /adidas/i.test(`${p.display?.brand} ${p.originalName}`)));
    const navyShirt = searchProducts(ALL, '네이비 셔츠');
    assert.ok(navyShirt.length > 0 && navyShirt.every((p) => p.display.name.includes('네이비')));
    assert.equal(searchProducts(ALL, '  ').length, ALL.length);
  });

  test('필터와 정렬', () => {
    const badges = fitBadges(demoBody, ALL);
    const tops = filterProducts(ALL, { category: 'top', gender: 'female' });
    assert.ok(tops.length > 50 && tops.every((p) => ['top', 'outer'].includes(p.category) && p.gender !== 'male'));
    const onlyFit = filterProducts(ALL, { onlyFit: true, badges });
    assert.ok(onlyFit.length > 0 && onlyFit.every((p) => badges.get(p.id).label === '잘 맞음'));

    const byPrice = sortProducts(ALL, 'price', badges);
    for (let i = 1; i < byPrice.length; i++) assert.ok((byPrice[i - 1].display?.price ?? Infinity) <= (byPrice[i].display?.price ?? Infinity));
    const byFit = sortProducts(ALL, 'fit', badges);
    assert.equal(badges.get(byFit[0].id).label, '잘 맞음');
    assert.equal(badges.get(byFit.at(-1).id).label, '작음', '작은 상품은 뒤로');
    const rec = sortProducts(ALL, 'recommend', badges);
    assert.equal(rec[0].source, 'collected', '추천순은 실측 확인 상품 먼저');
    assert.equal(sortProducts(ALL, 'recommend', badges).length, ALL.length);
  });
});

describe('화면 주소', () => {
  test('해시 → 화면', () => {
    assert.deepEqual(parseHash(''), { name: 'shop', id: null, path: '/' });
    assert.deepEqual(parseHash('#/'), { name: 'shop', id: null, path: '/' });
    assert.equal(parseHash('#/product/dataset-15970').id, 'dataset-15970');
    assert.equal(parseHash('#/tryon/sample-top-001').name, 'tryon');
    assert.deepEqual(parseHash('#/my/likes'), { name: 'my', id: 'likes', path: '/my/likes' });
    assert.equal(parseHash('#/my').id, null);
    assert.equal(parseHash('#/cart').name, 'cart');
    assert.equal(parseHash('#/nope').name, 'notFound');
  });
});
