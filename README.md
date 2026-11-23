# shopping-app — 온미 (ONME)

나에게 맞춰 입어보는 쇼핑. 노트북에서 시연하는 앱입니다(배포 없음).

- 실행: `npm run dev` → http://localhost:5173 (로그인 안 하면 로그인 화면으로 이동)
- 데모 계정: `demo` / `demo1234` — 체형 프로필(남성 · 178cm · 어깨 넓음 · 흉통 두꺼움 · 근육질)이 미리 들어 있고 관리자 메뉴(상품 등록)가 보입니다.
- 회원가입·로그인·좋아요·장바구니·체형 프로필은 이 브라우저의 localStorage에만 저장합니다. 비밀번호는 계정마다 무작위 salt + SHA-256 해시로만 저장하고 평문은 남기지 않습니다(서버가 없으므로 시연용 수준의 보호).
- 화면: `#/login` · `#/signup` · `#/`(메인) · `#/product/:id`(상세) · `#/tryon/:id`(3D 입어보기) · `#/cart` · `#/my/profile|likes|cart|admin`
- 메인 핏 배지(잘 맞음/여유/작음): 상의는 사이즈별 핏 예측 중 추천 사이즈 판정, 하의는 허리 기준, 신발은 발 길이 정보가 없어 배지 없음.
- 화면 예시: `docs/screenshots/onme-*.jpg`

## 마네킹 3D 모델

- 마네킹 기본 모델: MakeHuman (CC0)
  - MakeHuman 1.3.0으로 내보낸 OBJ(에셋 CC0)를 `scripts/buildMannequin.js`로 변환한 `public/models/male.glb`, `female.glb`를 씁니다.
  - 원본 OBJ는 레포에 넣지 않습니다. 다시 만들 때: `node scripts/buildMannequin.js <OBJ 폴더>` (기본 `C:\dev\makehuman-exports`)

## 개발 서버

- `npm run dev` 하나로 화면과 `/api` 함수가 함께 뜹니다(Vite 미들웨어, Vercel 로그인 불필요). `.env`는 서버 쪽에서만 읽습니다.
- `.env.example`을 `.env`로 복사해 `OPENROUTER_API_KEY`, `GEMINI_API_KEY`를 넣으세요. 실측표 읽기 모델은 `OPENROUTER_VISION_MODEL`, `GEMINI_MODEL`로 바꿀 수 있습니다.

## 상품 데이터

상품 목록은 두 파일을 합쳐 씁니다.

| 파일 | source | 내용 | 화면 표시 |
| --- | --- | --- | --- |
| `data/products.json` | `collected` (+ 개발용 `sample`) | 상품 등록 도우미로 직접 넣은 상품. 실측표를 읽고 사람이 확인 | `실측 확인 상품` 배지 |
| `public/catalog.json` | `dataset` | 공개 데이터셋에서 가져온 상의 200 · 하의 120 · 신발 100개 | 가격 옆 `예시 가격`, 실측 옆 `표준 실측(추정)` |

- `products.json`은 앱 번들에 들어가고, `catalog.json`(약 1MB)은 번들에 넣지 않고 화면이 뜬 뒤 `fetch`로 불러옵니다(그동안 스켈레톤 카드 표시).
- 개발용 샘플 상의 5개(`sample-top-001~005`)는 실측이 있어 핏 예측·3D 테스트에 쓰입니다. 사진이 없어서 앱의 3D 마네킹으로 착장을 렌더한 이미지를 `public/samples/`에 넣었습니다. 쓸모가 없던 샘플 하의 1개는 지웠습니다.

공개 데이터셋 가져오기: `npm run import:catalog`

- 원본: Fashion Product Images Dataset (Myntra, MIT License, Kaggle). Hugging Face에 올라온 두 버전을 씁니다.
  - 상품 정보: [`ashraq/fashion-product-images-small`](https://huggingface.co/datasets/ashraq/fashion-product-images-small) — articleType·색상·계절·용도·상품명
  - 상품 이미지: [`ceyda/fashion-products-small`](https://huggingface.co/datasets/ceyda/fashion-products-small) — 같은 원본을 긴 변 최대 512px로 줄인 버전. `id`로 연결
- parquet 원본(합계 약 870MB)은 `.cache/dataset/`, `.cache/dataset-hd/`에 받아 두고 다시 쓰며 git에 올리지 않습니다. 컬럼만 보려면 `npm run import:catalog -- --inspect`.
- 남성·여성만, 상의(티셔츠·셔츠·맨투맨·니트·재킷 등)·하의(청바지·팬츠·반바지·트레이닝 팬츠 등)·신발(스니커즈·운동화·구두·샌들 등). 속옷·액세서리·화장품·전통 의상·아동복은 뺍니다.
- 종류×성별이 고르게 섞이도록 고정 시드로 뽑아 다시 실행해도 같은 결과입니다. 이미지 버전에 없는 id는 같은 종류·성별의 다음 후보로 바꿔 개수를 맞춥니다.
- 이미지는 `public/catalog/{id}.jpg`로 저장합니다: 긴 변 512px(384×512), JPEG 품질 80, 전체 약 5.5MB(한 장 평균 약 13KB). 합계가 60MB를 넘으면 `public/`을 바꾸지 않고 멈춥니다.
- 데이터셋에 없는 값은 id 기반으로 고정 생성합니다.
  - 상품명: 색상·용도·종류를 한국어로("네이비 캐주얼 셔츠"). 원문은 `originalName`
  - 브랜드: 원문 상품명 앞부분
  - 가격: 종류별 현실적인 원화 범위 안의 `예시 가격`
  - 핏 타입: 슬림/레귤러/세미오버/오버
  - 실측: 종류×핏 타입별 표준 사이즈표 S~XL(`표준 실측(추정)`). 상의는 어깨너비·가슴단면·총장·소매길이, 하의는 허리·엉덩이·허벅지·밑단 단면·총장·밑위, 신발은 사이즈(mm)와 발볼
- `season`, `usage`, `baseColour`는 코디 추천·사진 검색용으로 그대로 보관합니다.

> 상품 이미지·정보: Fashion Product Images Dataset (Myntra, MIT License)

## 상품 등록

쇼핑몰을 자동으로 돌아다니며 모으지 않습니다. 사용자가 연 상품 페이지 1개씩만 등록합니다.

1. **북마클릿**: 앱의 `상품 등록` 탭에 있는 `핏 상품 등록` 버튼을 브라우저 즐겨찾기 줄로 끌어다 놓습니다(즐겨찾기 줄이 안 보이면 Ctrl+Shift+B).
   - 끌어 놓기가 안 되면 `주소 복사`를 누른 뒤, 즐겨찾기를 새로 추가하고 URL 칸에 붙여 넣습니다.
   - 쓸 때: 브라우저에서 상품 페이지를 직접 열고, 실측(사이즈) 정보가 화면에 보이게 펼친 뒤, 즐겨찾기를 누릅니다.
   - 그 페이지에 이미 있는 정보(상품명·브랜드·가격·색상·카테고리·링크·실측표 글자 또는 실측표 이미지 주소)만 읽어서 로컬 앱 등록 화면을 새 창으로 열고 넘겨 줍니다. 사이트에 추가 요청을 보내지 않습니다.
   - `npm run dev`가 켜져 있어야 합니다. 앱 주소(포트)가 바뀌면 북마클릿을 다시 설치하세요.
2. **링크 붙여넣기**: 서버가 그 페이지 1개만 한 번 받아 옵니다. 사이트가 막으면 북마클릿을 쓰세요.
3. **실측표 이미지 직접 올리기**: 등록 화면에서 캡처 파일을 올리면 AI가 읽습니다.

실측 상태는 `글자로 읽음` / `이미지라 AI 필요` / `없음`으로 표시합니다.

- 실측표 이미지 AI 읽기는 **상의만** 합니다(하의·신발은 글자 실측만 저장).
- 순서는 OpenRouter 무료 비전 모델 → (실패·한도 시) Gemini이고, 재시도는 최대 1번입니다.
- 이미지는 메모리에서만 다루며, 읽은 결과만 `.cache/`에 저장해 재사용합니다.
- 값을 확인한 뒤 `products.json에 저장`을 누르면 `data/products.json`에 `source: "collected"`로 들어갑니다.
  - 북마클릿으로 불러온 상품은 필요한 값이 다 있으면 확인 없이 바로 저장되고 `저장됨`만 표시됩니다(상의: 상품명·가격·사이즈 이름·실측 4개 / 하의·신발: 상품명·브랜드·가격·색상). 빠진 값이 있을 때만 편집 화면이 뜹니다.
- 상의는 실측 네 항목(어깨·가슴단면·총장·소매길이)이 있으면 핏 예측 대상이고(소매통이 없으면 소매통 판정은 `정보 없음`, 3D 옷의 소매 폭은 가슴단면·핏 타입으로 추정), 아니면 `실측 정보 없음`으로 표시됩니다. 하의·신발은 코디 추천용 목록입니다.
- AI 읽기가 한도에 걸린 채 저장한 상의는 나중에 `npm run read:charts`로 한 번에 최대 30개씩 채울 수 있습니다.
