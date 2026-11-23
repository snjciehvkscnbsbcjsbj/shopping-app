// 온미(ONME) 로그인·회원가입. 노트북 시연용이라 서버 없이 브라우저 localStorage에 저장.
// 비밀번호는 평문으로 저장하지 않음: 계정마다 무작위 salt + SHA-256(salt:비밀번호) 해시만 저장.
// (서버가 없으므로 진짜 보안 경계는 아님. 같은 브라우저를 쓰는 사람에게서 비밀번호 원문을 숨기는 정도)

export const USERS_KEY = 'onme.users';
export const SESSION_KEY = 'onme.session';

/** 시연용 데모 계정. 체형 프로필이 미리 들어 있고 관리자 메뉴(상품 등록)를 볼 수 있음 */
export const DEMO_ACCOUNT = { username: 'demo', password: 'demo1234' };

export const USERNAME_RULE = /^[a-z0-9_]{3,20}$/;
export const PASSWORD_MIN = 8;

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export function randomSalt(bytes = 16) {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  return toHex(a);
}

/** SHA-256(salt + ':' + 비밀번호) → 16진수 */
export async function hashPassword(password, salt) {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  return toHex(await globalThis.crypto.subtle.digest('SHA-256', data));
}

/** 입력 검사. 오류 문장 배열(빈 배열이면 통과) */
export function validateCredentials(username, password) {
  const errors = [];
  if (!USERNAME_RULE.test(String(username ?? ''))) errors.push('아이디는 영문 소문자·숫자·밑줄(_) 3~20자로 입력해 주세요.');
  if (String(password ?? '').length < PASSWORD_MIN) errors.push(`비밀번호는 ${PASSWORD_MIN}자 이상으로 입력해 주세요.`);
  return errors;
}

/** 메모리 저장소 (테스트·localStorage를 못 쓰는 환경용) */
export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

/** localStorage가 막힌 브라우저(사생활 보호 모드 등)면 메모리 저장소로 대체 */
export function browserStorage() {
  try {
    const s = globalThis.localStorage;
    const k = '__onme_test__';
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    return memoryStorage();
  }
}

function readJson(storage, key, fallback) {
  try {
    const v = storage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 계정 저장소. storage는 getItem/setItem/removeItem을 가진 객체(localStorage 또는 memoryStorage)
 */
export function createAuth(storage) {
  const users = () => readJson(storage, USERS_KEY, {});
  const saveUsers = (u) => storage.setItem(USERS_KEY, JSON.stringify(u));

  async function signUp(username, password, { role = 'user' } = {}) {
    const name = String(username ?? '').trim().toLowerCase();
    const errors = validateCredentials(name, password);
    if (errors.length) throw new Error(errors.join(' '));
    const all = users();
    if (all[name]) throw new Error('이미 있는 아이디입니다.');
    const salt = randomSalt();
    all[name] = { salt, hash: await hashPassword(password, salt), role, createdAt: new Date().toISOString() };
    saveUsers(all);
    return { username: name, role };
  }

  async function logIn(username, password) {
    const name = String(username ?? '').trim().toLowerCase();
    const u = users()[name];
    // 아이디가 없을 때와 비밀번호가 틀릴 때 같은 문장(어느 쪽이 틀렸는지 알려 주지 않음)
    if (!u || (await hashPassword(String(password ?? ''), u.salt)) !== u.hash) throw new Error('아이디 또는 비밀번호가 맞지 않습니다.');
    const session = { username: name, role: u.role ?? 'user', at: new Date().toISOString() };
    storage.setItem(SESSION_KEY, JSON.stringify(session));
    return { username: name, role: session.role };
  }

  function logOut() {
    storage.removeItem(SESSION_KEY);
  }

  /** 로그인한 사용자 { username, role } 또는 null. 세션이 가리키는 계정이 없으면 null */
  function currentUser() {
    const s = readJson(storage, SESSION_KEY, null);
    const u = s && users()[s.username];
    return u ? { username: s.username, role: u.role ?? 'user' } : null;
  }

  /** 데모 계정이 없으면 만들기(관리자). 만들었으면 true */
  async function ensureDemo() {
    if (users()[DEMO_ACCOUNT.username]) return false;
    await signUp(DEMO_ACCOUNT.username, DEMO_ACCOUNT.password, { role: 'admin' });
    return true;
  }

  return { signUp, logIn, logOut, currentUser, ensureDemo, users };
}
