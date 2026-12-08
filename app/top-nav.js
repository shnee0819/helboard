'use client';
// 상단 메뉴: 지금 보고 있는 페이지를 강조 표시 (화면 읽기 프로그램에는 aria-current 로 알림)
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/', label: '상황판' },
  { href: '/analysis', label: '분석' },
  { href: '/about', label: '소개' },
];

export default function TopNav() {
  const path = usePathname() || '/';
  return (
    <nav>
      {ITEMS.map(({ href, label }) => {
        const on = href === '/' ? path === '/' : path.startsWith(href);
        return (
          <Link key={href} href={href} className={on ? 'on' : undefined} aria-current={on ? 'page' : undefined}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
