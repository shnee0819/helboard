'use client';
// 다크/라이트 전환 버튼. 처음엔 컴퓨터 설정을 따르고, 고른 테마는 브라우저에 저장한다.
import { useEffect, useState } from 'react';

export default function ThemeToggle() {
  const [theme, setTheme] = useState(null);
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme || 'light');
  }, []);
  if (!theme) return <span className="theme-toggle" aria-hidden style={{ visibility: 'hidden' }}>☀️ 라이트</span>;
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      className="theme-toggle"
      aria-label={`${next === 'dark' ? '다크' : '라이트'} 테마로 바꾸기`}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem('helboard-theme', next); } catch {}
        setTheme(next);
      }}
    >
      {theme === 'dark' ? '🌙' : '☀️'}<span className="tt-text">{theme === 'dark' ? '다크' : '라이트'}</span>
    </button>
  );
}
