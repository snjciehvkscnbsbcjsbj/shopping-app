// 상품명·세부 카테고리로 추정하는 값들: 색상, 핏 종류, 어깨 구조, 스타일 태그.
// 등록 화면에서 사람이 고칠 수 있는 '초기값'이라 단순한 키워드 규칙만 씀.

// 상품명에 자주 나오는 색 이름 → 앱 표준 색 이름(colors.js의 이름과 맞춤). 긴 이름부터 검사
const COLOR_WORDS = [
  ['스카이블루', '스카이블루'], ['sky blue', '스카이블루'], ['skyblue', '스카이블루'], ['light blue', '스카이블루'], ['연청', '스카이블루'],
  ['멜란지', '멜란지'], ['melange', '멜란지'], ['heather', '멜란지'],
  ['아이보리', '아이보리'], ['ivory', '아이보리'], ['오프화이트', '아이보리'], ['off white', '아이보리'], ['크림', '크림'], ['cream', '크림'],
  ['차콜', '차콜'], ['charcoal', '차콜'],
  ['에크루', '아이보리'], ['ecru', '아이보리'], ['실버', '그레이'], ['silver', '그레이'], ['머스타드', '옐로우'], ['mustard', '옐로우'], ['코랄', '오렌지'], ['coral', '오렌지'],
  ['네이비', '네이비'], ['navy', '네이비'],
  ['진청', '네이비'], ['인디고', '네이비'], ['indigo', '네이비'], ['중청', '블루'],
  ['버건디', '버건디'], ['burgundy', '버건디'], ['wine', '버건디'], ['와인', '버건디'],
  ['라벤더', '라벤더'], ['lavender', '라벤더'],
  ['베이지', '베이지'], ['beige', '베이지'], ['샌드', '베이지'], ['sand', '베이지'], ['오트밀', '베이지'], ['oatmeal', '베이지'],
  ['카키', '카키'], ['khaki', '카키'], ['올리브', '올리브'], ['olive', '올리브'],
  ['브라운', '브라운'], ['brown', '브라운'], ['모카', '브라운'], ['mocha', '브라운'], ['카멜', '브라운'], ['camel', '브라운'],
  ['화이트', '화이트'], ['white', '화이트'],
  ['블랙', '블랙'], ['black', '블랙'],
  ['그레이', '그레이'], ['gray', '그레이'], ['grey', '그레이'],
  ['블루', '블루'], ['blue', '블루'],
  ['민트', '민트'], ['mint', '민트'], ['그린', '그린'], ['green', '그린'],
  ['레드', '레드'], ['red', '레드'], ['핑크', '핑크'], ['pink', '핑크'],
  ['옐로우', '옐로우'], ['yellow', '옐로우'], ['오렌지', '오렌지'], ['orange', '오렌지'],
  ['퍼플', '퍼플'], ['purple', '퍼플'],
];

/** 여러 글자 후보(색상 칸, 상품명 등)에서 처음 찾은 색 이름 */
export function guessColor(texts) {
  for (const t of texts) {
    const s = String(t ?? '').toLowerCase();
    if (!s) continue;
    let best = null;
    for (const [word, name] of COLOR_WORDS) {
      const i = s.indexOf(word);
      // 상품명 안에서는 가장 앞에 나온 색(보통 대표 색)을 고름
      if (i >= 0 && (!best || i < best.i)) best = { i, name };
    }
    if (best) return best.name;
  }
  return '';
}

export function guessFitType(name) {
  const s = String(name ?? '');
  if (/세미\s*오버|semi[\s-]*over/i.test(s)) return 'semi-over';
  if (/오버\s*(핏|사이즈)|오버|빅\s*사이즈|루즈|와이드|over\s*(fit|size)|oversized|loose|boxy|박시/i.test(s)) return 'oversized';
  if (/슬림|머슬|타이트|slim|muscle|tight|fitted/i.test(s)) return 'slim';
  return 'regular';
}

export function guessShoulderStructure(name, subCategory = '') {
  const s = `${name ?? ''} ${subCategory ?? ''}`;
  return /패드|어깨\s*뽕|블레이저|재킷|자켓|테일러|수트|슈트|pad|blazer|tailored|suit/i.test(s) ? 'structured' : 'soft';
}

const STYLE_RULES = [
  [/오버|루즈|와이드|빅|그래픽|로고|스트릿|over|graphic|logo|street|boxy/i, '스트릿'],
  [/무지|베이직|에센셜|솔리드|basic|essential|solid|plain/i, '미니멀'],
  [/슬랙스|셔츠|니트|블레이저|코튼 팬츠|로퍼|slacks|oxford/i, '오피스'],
  [/스니커즈|데님|맨투맨|후드|티셔츠|sneaker|denim|sweat/i, '캐주얼'],
];

export function guessStyleTags(name, subCategory = '') {
  const s = `${name ?? ''} ${subCategory ?? ''}`;
  const tags = STYLE_RULES.filter(([re]) => re.test(s)).map(([, t]) => t);
  return tags.length ? [...new Set(tags)] : ['캐주얼'];
}
