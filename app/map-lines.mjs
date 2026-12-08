// 섬을 골랐을 때 지도에 그리는 연결선 — 지도(map-view)와 범례(dashboard)가 같은 색·모양을 쓰도록 한곳에 모음
// color 는 SVG 속성이라 색값으로 둔다. base 는 CSS(.line-base)로 테마에 맞춰 색을 바꾼다.
// short 는 좁은 화면(모바일) 범례용 짧은 설명
export const LINE = {
  hospital: { color: '#d93a3a', dash: true, label: '병상·거리 기준 참고 병원', short: '참고 병원' },
  wind: { color: '#1f9d55', dash: true, label: '지상 바람 관측소(AWS)', short: '지상 바람' },
  sea: { color: '#0e7490', dash: true, label: '해상 관측소', short: '해상' },
  vis: { color: '#64748b', dash: true, label: '시정·운고 참고 공항(METAR)', short: '공항 METAR' },
  base: { color: '#13233a', dash: false, label: '기지 → 섬 위치 관계 참고선(실제 비행 경로 아님)', short: '기지→섬 참고선' },
};
