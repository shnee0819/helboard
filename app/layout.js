import 'leaflet/dist/leaflet.css';
import './globals.css';
import Link from 'next/link';

export const metadata = {
  title: 'HELBOARD · 인천 도서지역 응급헬기 상황판',
  description: '이 섬에서 환자가 생기면, 지금 헬기가 올 수 있을까? — 실시간 기상·해양·공항 관측과 응급실 병상으로 출동 판단을 돕는 교육용 상황판',
};

export const viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="ko">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            <span className="brand-mark">H</span>
            <span>
              <b>HELBOARD</b>
              <small>인천 도서지역 응급헬기 상황판</small>
            </span>
          </Link>
          <nav>
            <Link href="/">상황판</Link>
            <Link href="/analysis">분석</Link>
            <Link href="/about">소개</Link>
          </nav>
        </header>
        {children}
        <footer className="foot">
          교육용 의사결정 지원 시뮬레이션입니다. 실제 운항 허가·출동 결정을 대신하지 않습니다. · 데이터: 기상청 API허브, 국립중앙의료원, 한국천문연구원, 인천광역시 (공공누리 제1유형)
        </footer>
      </body>
    </html>
  );
}
