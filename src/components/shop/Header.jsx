import { useEffect, useState } from 'react';
import { navigate } from '../../lib/shop/router.js';

/** 온미 상단 헤더: 로고, 검색창, 사진 검색, 입어보기, 장바구니, 마이페이지 */
export default function Header({ user, cartCount, query, onSearch }) {
  const [text, setText] = useState(query ?? '');
  useEffect(() => setText(query ?? ''), [query]);

  const submit = (e) => {
    e.preventDefault();
    onSearch(text.trim());
    navigate('/');
  };

  return (
    <header className="onme-header">
      <div className="onme-header-inner">
        <a href="#/" className="logo" aria-label="온미 홈">
          <span className="logo-en">ONME</span>
          <span className="logo-ko">온미</span>
        </a>
        <form className="search" role="search" onSubmit={submit}>
          <input
            type="search"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) onSearch('');
            }}
            placeholder="브랜드, 상품명, 색상 검색 (예: 네이비 셔츠)"
            aria-label="상품 검색"
          />
          <button type="submit" className="icon-btn" aria-label="검색">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-4-4" />
            </svg>
          </button>
        </form>
        <nav className="header-actions" aria-label="내 메뉴">
          <a href="#/photo" className="header-link photo" title="사진으로 비슷한 옷 찾기" aria-label="사진으로 비슷한 옷 찾기">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 8h3l2-2.5h6L17 8h3v11H4z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
            <span>사진검색</span>
          </a>
          <a href="#/tryon" className="header-link tryon-link" title="코디 입어보기 — 상의·하의·신발을 내 체형 마네킹에 같이 입혀 봐요" aria-label="코디 입어보기">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 6.5a1.8 1.8 0 1 1 1.8-1.8c0 1-1.8 1.4-1.8 2.6l8.3 6.2a1.3 1.3 0 0 1-.8 2.4H4.5a1.3 1.3 0 0 1-.8-2.4z" />
            </svg>
            <span>입어보기</span>
          </a>
          <a href="#/cart" className="header-link">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 7h14l-1.2 12.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8z" />
              <path d="M9 7V6a3 3 0 0 1 6 0v1" />
            </svg>
            <span>장바구니</span>
            {cartCount > 0 && <b className="count">{cartCount}</b>}
          </a>
          <a href="#/my" className="header-link">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="8.5" r="3.8" />
              <path d="M4.5 20c1.2-4 4.2-5.8 7.5-5.8s6.3 1.8 7.5 5.8" />
            </svg>
            <span>{user ? user.username : '마이'}</span>
          </a>
        </nav>
      </div>
    </header>
  );
}
