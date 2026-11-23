import { useState } from 'react';
import { navigate } from '../lib/shop/router.js';
import { DEMO_ACCOUNT, validateCredentials } from '../lib/shop/auth.js';
import { defaultProfile } from '../lib/shop/hooks.js';

/** 로그인 / 회원가입 (mode: 'login' | 'signup') */
export default function LoginPage({ mode, onLogIn, onSignUp }) {
  const signup = mode === 'signup';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [gender, setGender] = useState('male');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (signup) {
      const errors = validateCredentials(username.trim().toLowerCase(), password);
      if (password !== confirm) errors.push('비밀번호 확인이 같지 않습니다.');
      if (errors.length) return setError(errors.join(' '));
    }
    setBusy(true);
    try {
      if (signup) {
        await onSignUp(username, password, defaultProfile(gender));
        navigate('/my/profile', { replace: true });
      } else {
        await onLogIn(username, password);
        navigate('/', { replace: true });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const fillDemo = () => {
    setUsername(DEMO_ACCOUNT.username);
    setPassword(DEMO_ACCOUNT.password);
  };

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-logo">
          <span className="logo-en">ONME</span>
          <span className="logo-ko">온미</span>
        </div>
        <p className="auth-tagline">나에게 맞춰 입어보는 쇼핑</p>
        <h1>{signup ? '회원가입' : '로그인'}</h1>
        <form onSubmit={submit} className="auth-form">
          <label>
            아이디
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required />
          </label>
          <label>
            비밀번호
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={signup ? 'new-password' : 'current-password'} required />
          </label>
          {signup && (
            <>
              <label>
                비밀번호 확인
                <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
              </label>
              <fieldset className="auth-gender">
                <legend>체형 기본 성별 (마이페이지에서 자세히 바꿀 수 있어요)</legend>
                {[
                  ['male', '남성'],
                  ['female', '여성'],
                ].map(([v, l]) => (
                  <label key={v} className={gender === v ? 'on' : ''}>
                    <input type="radio" name="gender" value={v} checked={gender === v} onChange={() => setGender(v)} />
                    {l}
                  </label>
                ))}
              </fieldset>
              <p className="auth-note">아이디는 영문 소문자·숫자·밑줄 3~20자, 비밀번호는 8자 이상. 이 노트북 브라우저에만 저장되고 비밀번호는 해시로만 남습니다.</p>
            </>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? '잠시만요…' : signup ? '가입하고 체형 입력하기' : '로그인'}
          </button>
        </form>
        {signup ? (
          <p className="auth-switch">
            이미 계정이 있나요? <a href="#/login">로그인</a>
          </p>
        ) : (
          <>
            <p className="auth-switch">
              처음이신가요? <a href="#/signup">회원가입</a>
            </p>
            <div className="demo-box">
              <p>
                <strong>시연용 데모 계정</strong> <code>{DEMO_ACCOUNT.username}</code> / <code>{DEMO_ACCOUNT.password}</code>
                <br />
                <small>체형 프로필(남성 · 키 178cm · 어깨 넓음 · 흉통 두꺼움 · 근육질)이 미리 입력되어 있어요.</small>
              </p>
              <button type="button" className="btn-line" onClick={fillDemo}>
                데모 계정 입력
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
