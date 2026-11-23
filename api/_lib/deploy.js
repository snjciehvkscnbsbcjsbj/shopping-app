// 배포(Vercel) 환경 판별과 그때 끄는 기능.
// 배포판에는 API 키가 없고 파일 시스템도 읽기 전용이라, 서버가 외부 주소를 대신 가져오는 기능과 저장을 끔.

/** Vercel에서 돌고 있는지(Vercel이 VERCEL=1을 넣어 줌) */
export const isHosted = (env = process.env) => Boolean(env.VERCEL);

export const HOSTED_FETCH_OFF =
  '배포판에서는 서버가 외부 페이지·이미지를 대신 가져오지 않아요. 로컬(npm run dev)에서 링크로 불러오거나, 상품 페이지에서 북마클릿을 쓰거나, 실측표 이미지를 직접 올려 주세요.';
export const HOSTED_SAVE_OFF = '배포판은 상품 목록 파일에 저장할 수 없어요. 로컬(npm run dev)에서 등록해 주세요.';
export const NO_AI_KEY = 'AI 키가 없는 환경이라 실측표 AI 읽기는 쉬고 있어요. 실측 값을 표에 직접 입력해 주세요.';

/** AI 키(OpenRouter·Gemini)가 하나라도 있는지 */
export const hasAiKey = (env = process.env) => Boolean(env.OPENROUTER_API_KEY || env.GEMINI_API_KEY);
