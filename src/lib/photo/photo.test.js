import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeAnalysis, BRAND_UNKNOWN, PHOTO_PROMPT, MAX_ITEMS } from './photoAnalysis.js';
import { similarProducts, shopLinks, searchQuery, tryOnSelection, manualItem } from './photoMatch.js';
import { COLOR_FAMILY } from '../outfit/colorRules.js';
import { askJson } from '../../../api/_lib/aiClient.js';

const ALL = JSON.parse(readFileSync(new URL('../../../public/catalog.json', import.meta.url))).products;
const demoIndex = JSON.parse(readFileSync(new URL('../../../public/demo/index.json', import.meta.url)));

describe('사진 분석 결과 정리', () => {
  test('정해진 값만 남기고 종류로 대분류를 정함', () => {
    const { items } = normalizeAnalysis({
      items: [
        { category: 'bottom', articleType: 'tshirts', color: 'navy blue', pattern: 'stripe', fit: 'regular', style: '캐주얼', person: '홍길동' },
        { category: 'hat', articleType: 'Caps' },
        { category: 'shoes', articleType: 'Moon Boots', color: 'Rainbow' },
      ],
    });
    assert.equal(items.length, 2);
    assert.deepEqual(Object.keys(items[0]).sort(), ['articleType', 'brand', 'brandConfidence', 'category', 'color', 'fit', 'logoText', 'pattern', 'style']);
    assert.equal(items[0].category, 'top'); // Tshirts → top
    assert.equal(items[0].articleType, 'Tshirts');
    assert.equal(items[0].color, 'Navy Blue');
    assert.equal(items[1].category, 'shoes');
    assert.equal(items[1].articleType, '');
    assert.equal(items[1].color, '');
    assert.ok(!JSON.stringify(items).includes('홍길동'));
  });

  test('브랜드는 보이는 글자 + 확신이 있을 때만, 아니면 확인 불가', () => {
    const { items } = normalizeAnalysis({
      items: [
        { articleType: 'Tshirts', brand: 'Nike', logoText: 'NIKE', brandConfidence: 'high' },
        { articleType: 'Tshirts', brand: 'Nike', logoText: '', brandConfidence: 'high' },
        { articleType: 'Tshirts', brand: 'Nike', logoText: 'swoosh', brandConfidence: 'low' },
        { articleType: 'Tshirts', brand: 'Ralph Lauren', logoText: 'RL', brandConfidence: 'high' },
        { articleType: 'Tshirts', brand: 'Nike', logoText: 'NIKE', brandConfidence: 'medium' },
      ],
    });
    assert.equal(items[3].brand, BRAND_UNKNOWN); // 글자에 브랜드 이름이 없음
    assert.equal(items[4].brand, BRAND_UNKNOWN); // 확신 부족
    assert.equal(items[0].brand, 'Nike');
    assert.equal(items[1].brand, BRAND_UNKNOWN);
    assert.equal(items[2].brand, BRAND_UNKNOWN);
  });

  test('아이템 수 제한, 이상한 입력에도 빈 목록', () => {
    assert.equal(normalizeAnalysis({ items: Array.from({ length: 20 }, () => ({ articleType: 'Jeans' })) }).items.length, MAX_ITEMS);
    assert.deepEqual(normalizeAnalysis(null).items, []);
    assert.deepEqual(normalizeAnalysis({ items: 'x' }).items, []);
  });

  test('프롬프트에 인물 식별 금지가 들어 있음', () => {
    assert.match(PHOTO_PROMPT, /누구인지 절대 추정/);
    assert.match(PHOTO_PROMPT, /인물 이름/);
  });
});

describe('비슷한 상품 찾기', () => {
  test('같은 종류·색이 먼저, 슬롯이 다른 상품은 제외, 최대 8개', () => {
    const item = manualItem({ category: 'bottom', articleType: 'Jeans', color: 'Blue' });
    const res = similarProducts(item, ALL);
    assert.equal(res.length, 8);
    assert.ok(res.every((p) => p.category === 'bottom'));
    assert.equal(res[0].articleType, 'Jeans');
    assert.equal(res[0].baseColour, 'Blue');
  });

  test('점수가 같으면 내 체형에 잘 맞는 상품 먼저', () => {
    const src = ALL.find((p) => p.articleType === 'Jeans' && p.baseColour === 'Blue');
    const clones = ['a', 'b', 'c'].map((k) => ({ ...src, id: `x-${k}` }));
    const badges = new Map([['x-a', { status: 'tight' }], ['x-b', { status: 'loose' }], ['x-c', { status: 'fit' }]]);
    const item = manualItem({ category: 'bottom', articleType: 'Jeans', color: 'Blue' });
    assert.deepEqual(similarProducts(item, clones, { badges }).map((p) => p.id), ['x-c', 'x-b', 'x-a']);
  });

  test('예시 사진 결과: 아이템마다 상위 3개에 같은 종류·같은 색 계열', () => {
    for (const d of demoIndex.demos) {
      const result = JSON.parse(readFileSync(new URL(`../../../public${d.result}`, import.meta.url)));
      assert.ok(result.items.length >= 2, d.id);
      for (const it of result.items) {
        const top3 = similarProducts(it, ALL, { limit: 3 });
        assert.equal(top3.length, 3, `${d.id} ${it.articleType}`);
        const sameColor = (c) => c === it.color || COLOR_FAMILY[c] === COLOR_FAMILY[it.color];
        if (!it.articleType) continue;
        // 카탈로그에 같은 종류·같은 색 계열이 있으면 상위 3개에 있어야 함, 없으면 같은 종류라도
        const exists = ALL.some((p) => p.articleType === it.articleType && sameColor(p.baseColour));
        const ok = exists ? top3.some((p) => p.articleType === it.articleType && sameColor(p.baseColour)) : top3.some((p) => p.articleType === it.articleType);
        assert.ok(ok, `${d.id} ${it.articleType} ${it.color}`);
      }
    }
  });
  test('예시 1: 사진에 쓴 후드·운동화가 1위', () => {
    const result = JSON.parse(readFileSync(new URL('../../../public/demo/demo-1.json', import.meta.url)));
    const firsts = result.items.map((it) => similarProducts(it, ALL, { gender: 'male', limit: 1 })[0]?.id);
    assert.ok(firsts.includes('dataset-15599'));
    assert.ok(firsts.includes('dataset-21175'));
  });
});

describe('구매처 링크·입어보기', () => {
  test('검색어와 세 쇼핑몰 검색 링크(인코딩)', () => {
    const item = { category: 'top', articleType: 'Shirts', color: 'Navy Blue', pattern: 'stripe', fit: 'oversized', brand: BRAND_UNKNOWN };
    assert.equal(searchQuery(item), '네이비 스트라이프 오버사이즈 셔츠');
    const links = shopLinks(item);
    assert.deepEqual(links.map((l) => l.label), ['무신사', '네이버쇼핑', '쿠팡']);
    for (const l of links) {
      assert.match(l.href, /^https:\/\/(www\.musinsa\.com|search\.shopping\.naver\.com|www\.coupang\.com)\//);
      assert.ok(l.href.includes(encodeURIComponent('네이비 스트라이프')));
    }
    assert.equal(searchQuery({ ...item, brand: 'Nike', pattern: 'solid', fit: 'regular' }), 'Nike 네이비 셔츠');
  });

  test('이 조합 입어보기: 슬롯마다 첫 번째 입어볼 수 있는 상품', () => {
    const results = [
      { item: { category: 'outer' }, matches: [ALL.find((p) => p.articleType === 'Jackets')] },
      { item: { category: 'top' }, matches: [ALL.find((p) => p.articleType === 'Tshirts')] },
      { item: { category: 'bottom' }, matches: [ALL.find((p) => p.articleType === 'Jeans')] },
      { item: { category: 'shoes' }, matches: [] },
    ];
    const sel = tryOnSelection(results);
    assert.deepEqual(Object.keys(sel).sort(), ['bottom', 'top']);
    assert.equal(sel.top.articleType, 'Jackets'); // 같은 슬롯은 앞의 것
  });
});

describe('AI 호출 순서(OpenRouter → Gemini, 재시도 1번)', () => {
  const env = { OPENROUTER_API_KEY: 'k1', GEMINI_API_KEY: 'k2' };
  const fake = (name, behave, log) => ({
    name,
    enabled: (e) => Boolean(e[name === 'openrouter' ? 'OPENROUTER_API_KEY' : 'GEMINI_API_KEY']),
    call: async () => {
      log.push(name);
      return behave();
    },
  });
  const fail = (status) => () => {
    throw Object.assign(new Error(`fail ${status}`), { status });
  };
  const ok = () => ({ text: '{"ok":true}', model: 'm' });

  test('OpenRouter 성공이면 Gemini는 부르지 않음', async () => {
    const log = [];
    const r = await askJson({ prompt: 'p' }, { env, providers: [fake('openrouter', ok, log), fake('gemini', ok, log)] });
    assert.equal(r.provider, 'openrouter');
    assert.deepEqual(log, ['openrouter']);
  });

  test('OpenRouter 실패 → Gemini, Gemini 실패면 한 번만 재시도', async () => {
    const log = [];
    await assert.rejects(askJson({ prompt: 'p' }, { env, providers: [fake('openrouter', fail(500), log), fake('gemini', fail(500), log)] }));
    assert.deepEqual(log, ['openrouter', 'gemini', 'gemini']);
  });

  test('사진 검색처럼 Gemini를 막으면 OpenRouter만, 실패 시 Gemini 동의가 필요하다고 알려 줌', async () => {
    const log = [];
    const err = await askJson({ prompt: 'p' }, { env, allowGemini: false, providers: [fake('openrouter', fail(429), log), fake('gemini', ok, log)] }).catch((e) => e);
    assert.deepEqual(log, ['openrouter']);
    assert.equal(err.geminiAvailable, true);
    assert.equal(err.rateLimited, true);
  });

  test('키가 없으면 noAiKey', async () => {
    const err = await askJson({ prompt: 'p' }, { env: {} }).catch((e) => e);
    assert.equal(err.noAiKey, true);
  });
});
