import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { colorHarmony, usageMatch, seasonMatch, pairScore, effectiveColour, effectiveUsage, josa } from './colorRules.js';
import { buildOutfitSets, ruleRecommendations, applyAiRanking, companionSlots, slotCandidates } from './outfitRules.js';
import { fitBadges } from '../shop/shopFit.js';
import { resolveBody } from '../bodyMeasurements.js';
import { DEMO_PROFILE } from '../shop/userData.js';

const axes = JSON.parse(readFileSync(new URL('../../../data/bodyAxes.json', import.meta.url)));
const ALL = JSON.parse(readFileSync(new URL('../../../public/catalog.json', import.meta.url))).products;
const byId = (id) => ALL.find((p) => p.id === id);
const demoBadges = fitBadges(resolveBody(axes, DEMO_PROFILE.input, DEMO_PROFILE.overrides).body, ALL);

describe('색·상황·계절 규칙', () => {
  test('기본색 + 포인트색이 가장 잘 어울리고, 보색 충돌은 낮음', () => {
    assert.equal(colorHarmony('Red', 'Black').kind, 'accent');
    assert.ok(colorHarmony('Red', 'Black').score > colorHarmony('Red', 'Green').score);
    assert.equal(colorHarmony('Red', 'Green').kind, 'clash');
    assert.equal(colorHarmony('Blue', 'Navy Blue').kind, 'accent'); // 네이비는 기본색
    assert.equal(colorHarmony('Pink', 'Purple').kind, 'contrast');
    assert.equal(colorHarmony('Purple', 'Lavender').kind, 'tonal');
  });
  test('파란 청바지는 데님(기본색)으로 봄', () => {
    assert.equal(effectiveColour({ articleType: 'Jeans', baseColour: 'Blue' }), 'Denim');
    assert.equal(effectiveColour({ articleType: 'Trousers', baseColour: 'Blue' }), 'Blue');
    assert.equal(colorHarmony('Purple', 'Denim').kind, 'accent');
  });
  test('신발·트레이닝 팬츠는 종류로 상황을 정함', () => {
    assert.equal(effectiveUsage({ articleType: 'Formal Shoes', usage: 'Casual' }), 'Formal');
    assert.equal(effectiveUsage({ articleType: 'Track Pants', usage: 'Casual' }), 'Sports');
    assert.ok(usageMatch('Formal', 'Sports') < 0.1);
    assert.equal(usageMatch('Casual', 'Casual'), 1);
    assert.ok(seasonMatch('Summer', 'Winter') < seasonMatch('Summer', 'Spring'));
  });
  test('니트 + 반바지처럼 계절이 안 맞는 종류는 감점', () => {
    const knit = { articleType: 'Sweaters', baseColour: 'Grey', usage: 'Casual', season: 'Fall' };
    const shorts = { articleType: 'Shorts', baseColour: 'Black', usage: 'Casual', season: 'Fall' };
    const jeans = { articleType: 'Jeans', baseColour: 'Black', usage: 'Casual', season: 'Fall' };
    assert.ok(pairScore(knit, shorts).score < pairScore(knit, jeans).score);
  });
  test('조사', () => {
    assert.equal(josa('그린', '와/과'), '그린과');
    assert.equal(josa('블루', '와/과'), '블루와');
    assert.equal(josa('신발', '로/으로'), '신발로');
    assert.equal(josa('하의', '로/으로'), '하의로');
    assert.equal(josa('네이비 상의', '로/으로'), '네이비 상의로');
  });
});

describe('코디 세트(규칙)', () => {
  test('상의 → 하의+신발, 하의 → 상의+신발, 신발은 없음', () => {
    assert.deepEqual(companionSlots(byId('dataset-15599')), ['bottom', 'shoes']);
    assert.deepEqual(companionSlots(byId('dataset-9177')), ['top', 'shoes']);
    assert.equal(companionSlots(byId('dataset-21175')), null);
  });

  test('3세트, 같은 상품 중복 없음, 성별 일치, 내 체형에 작은 상품 제외', () => {
    const base = byId('dataset-15599'); // 남성 블랙 맨투맨
    const sets = buildOutfitSets(base, ALL, { badges: demoBadges });
    assert.equal(sets.length, 3);
    const ids = sets.flatMap((s) => Object.values(s.items).map((p) => p.id));
    assert.equal(new Set(ids).size, ids.length);
    for (const s of sets) {
      assert.ok(s.items.bottom && s.items.shoes);
      for (const p of Object.values(s.items)) {
        assert.ok(p.gender === base.gender || p.gender === 'unisex', `${p.id} 성별`);
        assert.notEqual(demoBadges.get(p.id)?.status, 'tight', `${p.id} 작음`);
      }
    }
  });

  test('포멀 셔츠에는 포멀 하의·구두가 먼저', () => {
    const sets = buildOutfitSets(byId('dataset-12360'), ALL, { badges: demoBadges });
    assert.equal(effectiveUsage(sets[0].items.bottom), 'Formal');
    assert.equal(sets[0].items.shoes.articleType, 'Formal Shoes');
  });

  test('작음 배지 상품은 후보에서 빠짐', () => {
    const base = byId('dataset-15599');
    const all = slotCandidates(base, ALL, 'bottom', { limit: 999 });
    const tightOne = all[0].p;
    const badges = new Map([[tightOne.id, { status: 'tight' }]]);
    assert.ok(!slotCandidates(base, ALL, 'bottom', { badges, limit: 999 }).some((c) => c.p.id === tightOne.id));
  });

  test('맞는 후보가 없으면 빈 목록(에러 없음)', () => {
    const base = byId('dataset-1991'); // 여성 상의
    const allTight = new Map(ALL.map((p) => [p.id, { status: 'tight' }]));
    assert.deepEqual(buildOutfitSets(base, ALL, { badges: allTight }), []);
  });

  test('규칙 추천에는 한국어 한 줄 이유가 붙음', () => {
    const recs = ruleRecommendations(byId('dataset-9177'), ALL, { badges: demoBadges });
    assert.equal(recs.length, 3);
    for (const r of recs) {
      assert.equal(r.by, 'rule');
      assert.match(r.reason, /[가-힣]/);
      assert.ok(r.reason.endsWith('.'));
    }
  });
});

describe('AI 순위 적용', () => {
  const sets = ruleRecommendations(byId('dataset-15599'), ALL, { badges: demoBadges, count: 6 });
  test('AI 순서·이유를 따르고, 후보에 없는 세트는 무시', () => {
    const out = applyAiRanking(sets, [
      { set: 's4', reason: 'AI 이유 하나' },
      { set: 'x99', reason: '지어낸 세트' },
      { set: 's2', reason: '' },
      { set: 's4', reason: '중복' },
    ]);
    assert.equal(out.length, 3);
    assert.deepEqual(out.map((s) => s.id), ['s4', 's2', 's1']);
    assert.equal(out[0].reason, 'AI 이유 하나');
    assert.equal(out[0].by, 'ai');
    assert.equal(out[1].reason, sets[1].reason); // 빈 이유는 규칙 이유로
    assert.equal(out[2].by, 'rule'); // 모자라면 규칙 순서로 채움
  });
  test('AI 답이 이상하면 규칙 결과 그대로', () => {
    assert.deepEqual(applyAiRanking(sets, null).map((s) => s.id), ['s1', 's2', 's3']);
    assert.deepEqual(applyAiRanking(sets, [{ foo: 1 }, 'x']).map((s) => s.id), ['s1', 's2', 's3']);
  });
});
