'use client';
// Leaflet 지도: 섬(판정 색) · 헬기 기지 · 권역센터 + 토글 레이어(센서 노드·전체 병원·인계점)
// 섬을 고르면 판정에 쓴 관측소·참고 병원·기지를 점선으로 잇는다 (위치 관계 참고선, 실제 비행 경로 아님)
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { LABEL } from '@/lib/judge.mjs';
import { LINE } from './map-lines.mjs';

// 차분한 회색 지도(Esri Canvas, 키 불필요, 지명 없음 → 섬 이름표가 잘 보임). CARTO 는 API 키가 필요해져 교체
const TILE = {
  light: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
  dark: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
};
// 이웃 섬과 이름표가 겹치는 섬은 왼쪽에 표시
// 긴급 상황용: 축소해도 15곳 이름은 모두 표시. 붙어 있는 섬끼리 이름표 방향을 나눠 겹침을 줄인다 (기본 오른쪽)
const LABEL_DIR = {
  socheong: 'bottom', soyeonpyeong: 'left', deokjeok: 'left', mungap: 'bottom', daeijak: 'bottom',
  jawol: 'top', seungbong: 'right', bolum: 'left', seongmo: 'right', gyodong: 'top',
};
const COLOR = { go: '#1e9655', caution: '#d99a00', nogo: '#d63838', unknown: '#8793a1' };
const FRESH = { ok: '#1f9d55', late: '#e0a100', missing: '#8a94a3' };
const SOURCE_NAME = { aws: '지상 AWS', sea: '해양 관측', metar: '공항 METAR' };

export default function MapView({ data, view, selected, onSelect, layers, pulse, handovers, highlight, hospitalPick }) {
  const box = useRef(null);
  const map = useRef(null);
  const groups = useRef({});
  const fitted = useRef(false);
  const [zoom, setZoom] = useState(8);

  // 지도 한 번 만들기 — 테마에 맞는 차분한 지도(CARTO), 테마가 바뀌면 지도 그림도 교체
  useEffect(() => {
    if (map.current) return;
    // minZoom 6: 한반도 전체가 보이는 정도까지만 축소 (세계 지도까지 줄어들지 않게)
    const m = L.map(box.current, { zoomControl: true, attributionControl: true, zoomSnap: 0.25, minZoom: 6 }).setView([37.55, 125.75], 8);
    const theme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
    const tiles = L.tileLayer(TILE[theme()], {
      maxZoom: 16,
      attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
    }).addTo(m);
    const mo = new MutationObserver(() => tiles.setUrl(TILE[theme()]));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    // 항공 차트 격자: 0.5° 간격 위도·경도 눈금선(얇은 점선) + 가장자리 눈금 표시, km 축척
    const grat = L.layerGroup().addTo(m);
    const deg = (v, pos, neg) => {
      const d = Math.floor(Math.abs(v));
      const mm = Math.round((Math.abs(v) - d) * 60);
      return `${d}°${mm ? `${String(mm).padStart(2, '0')}′` : ''}${v >= 0 ? pos : neg}`;
    };
    // 격자는 지도를 움직일 때마다 "지금 보이는 범위(+여유)"에 맞춰 다시 그린다 → 축소해도 화면 끝까지 이어짐
    // 눈금 표시는 보이는 화면의 왼쪽(위도)·아래쪽(경도) 가장자리에 붙인다
    let alive = true;
    const placeLabels = () => {
      if (!alive) return; // 지도가 정리된 뒤에는 계산하지 않음
      grat.clearLayers();
      const b = m.getBounds();
      const p = b.pad(0.5); // 끌어서 움직이는 동안에도 끊겨 보이지 않게 여유를 둠
      const step = m.getZoom() >= 7 ? 0.5 : 1; // 많이 축소하면 간격을 넓혀 촘촘해지지 않게
      const from = (v) => Math.floor(v / step) * step;
      for (let lat = from(p.getSouth()); lat <= p.getNorth(); lat += step) {
        L.polyline([[lat, p.getWest()], [lat, p.getEast()]], { className: 'graticule', interactive: false }).addTo(grat);
        L.marker([lat, b.getWest()], { icon: L.divIcon({ className: 'grat-label', html: deg(lat, 'N', 'S'), iconSize: [48, 12], iconAnchor: [-4, 14] }), interactive: false, keyboard: false }).addTo(grat);
      }
      for (let lon = from(p.getWest()); lon <= p.getEast(); lon += step) {
        L.polyline([[p.getSouth(), lon], [p.getNorth(), lon]], { className: 'graticule', interactive: false }).addTo(grat);
        L.marker([b.getSouth(), lon], { icon: L.divIcon({ className: 'grat-label', html: deg(lon, 'E', 'W'), iconSize: [52, 12], iconAnchor: [-3, 16] }), interactive: false, keyboard: false }).addTo(grat);
      }
    };
    m.on('moveend zoomend resize', placeLabels);
    const placeTimer = setTimeout(placeLabels, 0);
    L.control.scale({ metric: true, imperial: false, position: 'bottomright', maxWidth: 120 }).addTo(m);
    for (const k of ['nodes', 'hospitals', 'handover', 'links', 'hosp', 'fixed', 'islands', 'hl', 'pulse']) groups.current[k] = L.layerGroup().addTo(m);
    map.current = m;
    m.on('zoomend', () => setZoom(m.getZoom()));
    // 화면 크기가 바뀌면(창 크기, 모바일 회전 등) 지도 크기 다시 계산
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current);
    return () => {
      alive = false;
      clearTimeout(placeTimer);
      m.off('moveend zoomend resize', placeLabels);
      mo.disconnect();
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // 처음 한 번: 섬 15곳 + 기지가 화면에 딱 들어오게
  useEffect(() => {
    if (fitted.current || !map.current) return;
    const pts = [...data.islands.map((i) => [i.lat, i.lon]), [data.base.lat, data.base.lon]];
    const fit = () => {
      if (!map.current) return;
      map.current.invalidateSize();
      map.current.fitBounds(L.latLngBounds(pts), { padding: [36, 36] });
    };
    fit();
    // 지도 상자 크기가 막 정해지는 순간(특히 폰)에 한 번 더 맞춤
    setTimeout(fit, 300);
    fitted.current = true;
  }, [data]);

  // 고정 마커: 기지 + 권역센터
  useEffect(() => {
    const g = groups.current.fixed;
    if (!g) return;
    g.clearLayers();
    L.marker([data.base.lat, data.base.lon], { icon: L.divIcon({ className: '', html: '<div class="mk-base" style="width:28px;height:28px">H</div>', iconSize: [28, 28], iconAnchor: [14, 14] }) })
      .bindTooltip(data.base.name).addTo(g);
    for (const h of view.snapshot.hospitals.filter((x) => x.level === '권역응급의료센터')) {
      L.marker([h.lat, h.lon], { icon: L.divIcon({ className: '', html: '<div class="mk-hosp" style="width:22px;height:22px">+</div>', iconSize: [22, 22], iconAnchor: [11, 11] }) })
        .bindTooltip(`${h.name}<br>권역응급의료센터 · 응급실 ${bedsText(h)}`).addTo(g);
    }
  }, [data, view]);

  // 섬: 판정 색 원 — 축소할수록 작게. 이름표는 항상 15곳 모두 표시(축소 시 글자만 작게)
  useEffect(() => {
    const g = groups.current.islands;
    if (!g) return;
    g.clearLayers();
    const base = zoom <= 8 ? 6 : zoom < 9.5 ? 7.5 : zoom < 10.5 ? 9 : 11;
    const gap = base + 2;
    const OFFSET = { right: [gap, 0], left: [-gap, 0], top: [0, -gap], bottom: [0, gap] };
    for (const r of view.results) {
      const i = data.islands.find((x) => x.id === r.id);
      const sel = r.id === selected;
      const dir = LABEL_DIR[i.id] ?? 'right';
      L.circleMarker([i.lat, i.lon], {
        radius: sel ? base + 3 : base,
        color: sel ? '#e8590c' : '#fff', // 선택 = 구조 오렌지 테두리 (SVG 속성이라 CSS 변수 대신 색값)
        weight: sel ? 3 : base <= 6 ? 1.5 : 2,
        fillColor: COLOR[r.status],
        fillOpacity: 0.95,
      })
        // 이름표는 섬 이름만 (판정은 원 색으로)
        .bindTooltip(`${i.name}${r.warning ? ' ⚠' : ''}`, {
          permanent: true,
          direction: dir,
          offset: OFFSET[dir],
          className: `island-label${zoom < 9 ? ' compact' : ''}`,
        })
        .on('click', () => onSelect(r.id))
        .addTo(g);
    }
  }, [data, view, selected, onSelect, zoom]);

  // 실시간 갱신: 새 관측이 들어온 섬에 퍼지는 고리를 잠깐 표시
  useEffect(() => {
    const g = groups.current.pulse;
    if (!g) return;
    g.clearLayers();
    if (!pulse?.islands?.size) return;
    for (const id of pulse.islands) {
      const i = data.islands.find((x) => x.id === id);
      if (!i) continue;
      L.marker([i.lat, i.lon], { icon: L.divIcon({ className: 'pulse-ring', html: '', iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(g);
    }
    const t = setTimeout(() => g.clearLayers(), 4000);
    return () => clearTimeout(t);
  }, [pulse, data]);

  // 토글 레이어
  useEffect(() => {
    const { nodes, hospitals, handover } = groups.current;
    if (!nodes) return;
    nodes.clearLayers();
    hospitals.clearLayers();
    handover.clearLayers();
    if (layers.nodes) {
      for (const n of view.snapshot.nodes) {
        const st = view.health.byId[n.id] ?? { state: 'missing' };
        const shape = n.source === 'aws' ? 6 : n.source === 'sea' ? 5 : 8;
        L.circleMarker([n.lat, n.lon], { radius: shape, color: n.source === 'sea' ? '#0e7490' : n.source === 'metar' ? '#13233a' : '#fff', weight: 2, fillColor: FRESH[st.state], fillOpacity: 0.9 })
          .bindTooltip(nodeTip(n, st))
          .addTo(nodes);
      }
    }
    if (layers.hospitals) {
      for (const h of view.snapshot.hospitals) {
        L.circleMarker([h.lat, h.lon], { radius: 5, color: '#d93a3a', weight: 2, fillColor: '#fff', fillOpacity: 1 })
          .bindTooltip(`${h.name}<br>${h.level} · 응급실 ${bedsText(h)}`).addTo(hospitals);
      }
    }
    if (layers.handover) {
      for (const h of data.handover) {
        L.circleMarker([h.lat, h.lon], { radius: 4, color: '#2563eb', weight: 2, fillColor: '#dbeafe', fillOpacity: 1 })
          .bindTooltip(`인계점 · ${h.name}`).addTo(handover);
      }
    }
  }, [data, view, layers]);

  // 선택한 섬: 판정에 쓴 관측소·병원·기지를 점선으로 연결
  useEffect(() => {
    const g = groups.current.links;
    if (!g) return;
    g.clearLayers();
    const r = view.results.find((x) => x.id === selected);
    if (!r) return;
    const i = data.islands.find((x) => x.id === r.id);
    const nodeById = (id) => view.snapshot.nodes.find((n) => n.id === id);
    const line = (to, color, tip) => {
      if (!to) return;
      L.polyline([[i.lat, i.lon], [to.lat, to.lon]], { color, weight: 2.5, dashArray: '6 6', opacity: 0.9 }).bindTooltip(tip).addTo(g);
      L.circleMarker([to.lat, to.lon], { radius: 7, color, weight: 3, fillOpacity: 0 }).addTo(g);
    };
    const wind = r.factors.find((f) => f.key === 'wind');
    const sea = r.factors.find((f) => f.key === 'sea');
    const vis = r.factors.find((f) => f.key === 'vis');
    if (wind?.station) line(nodeById(wind.station.id), LINE.wind.color, `지상 바람: ${wind.station.name} (${wind.station.km}km)`);
    if (sea?.station) line(nodeById(sea.station.id), LINE.sea.color, `해상 상태: ${sea.station.name} (${sea.station.km}km)`);
    if (vis?.station) line(nodeById(vis.station.id), LINE.vis.color, `시정·운고(공항 참고): ${vis.station.name}`);
    L.polyline([[data.base.lat, data.base.lon], [i.lat, i.lon]], { color: LINE.base.color, weight: 2, opacity: 0.6, className: 'line-base' }).bindTooltip('기지 → 섬 위치 관계 참고선 (실제 비행 경로 아님)').addTo(g);
    // 경로상 기상: 경로 양옆 8km 안 관측소, 가장 바람 센 곳 강조
    const routeF = r.factors.find((f) => f.key === 'route');
    for (const st of routeF?.route ?? []) {
      const worst = routeF.worst && st.id === routeF.worst.id;
      const m = L.circleMarker([st.lat, st.lon], {
        radius: worst ? 8 : 4, color: worst ? '#ea580c' : '#475569', weight: worst ? 3 : 1.5,
        fillColor: worst ? '#fed7aa' : '#fff', fillOpacity: 1,
      }).bindTooltip(`경로 ${st.alongKm}km 지점 · ${st.name} (${st.source === 'aws' ? '지상' : '해상'}) ${st.wind} m/s`, worst ? { permanent: true, direction: 'top', offset: [0, -8] } : undefined);
      m.addTo(g);
    }
    // 지도 상자 크기가 바뀐 뒤 이동하면 중심이 어긋나므로 먼저 크기를 다시 계산하고, 섬으로 확대 이동
    if (map.current) {
      map.current.invalidateSize();
      map.current.flyTo([i.lat, i.lon], Math.max(map.current.getZoom(), 9), { duration: 0.8 });
    }
  }, [data, view, selected]);

  // 섬 → 병원 연결선: 기본은 참고 1순위, 패널에서 다른 후보를 누르면 그 병원으로 같은 모양의 선을 그림
  useEffect(() => {
    const g = groups.current.hosp;
    if (!g) return;
    g.clearLayers();
    const r = view.results.find((x) => x.id === selected);
    if (!r) return;
    const i = data.islands.find((x) => x.id === r.id);
    const to = hospitalPick ?? r.hospitals[0];
    if (!to) return;
    const tip = hospitalPick ? `${hospitalPick.rank}순위 후보 병원(선택): ${to.name}` : `병상·거리 기준 참고 병원: ${to.name}`;
    L.polyline([[i.lat, i.lon], [to.lat, to.lon]], { color: LINE.hospital.color, weight: 2.5, dashArray: '6 6', opacity: 0.9 }).bindTooltip(tip).addTo(g);
    L.circleMarker([to.lat, to.lon], { radius: 7, color: LINE.hospital.color, weight: 3, fillOpacity: 0 })
      .bindTooltip(to.name, hospitalPick ? { permanent: true, direction: 'top', offset: [0, -8] } : undefined)
      .addTo(g);
    // 후보를 고르면 섬과 병원이 함께 보이도록 맞춤
    // 아래쪽 범례·오른쪽 위 레이어 상자에 가리지 않도록 그만큼 여백을 둠
    if (hospitalPick && map.current) {
      const box = map.current.getContainer();
      const wrap = box.closest('.mapwrap');
      const legendH = wrap?.querySelector('.legend')?.offsetHeight ?? 0;
      const layersEl = wrap?.querySelector('.layers');
      const layersBottom = layersEl ? layersEl.offsetTop + layersEl.offsetHeight : 0;
      map.current.invalidateSize();
      map.current.flyToBounds([[i.lat, i.lon], [to.lat, to.lon]], { paddingTopLeft: [50, Math.max(50, layersBottom + 24)], paddingBottomRight: [50, legendH + 40], maxZoom: 11, duration: 0.6 });
    }
  }, [data, view, selected, hospitalPick]);

  // 선택한 섬의 공개 인계점 데이터(◆) — 레이어 토글과 무관하게 표시, 목록에서 고른 지점은 크게 강조
  useEffect(() => {
    const g = groups.current.hl;
    if (!g) return;
    g.clearLayers();
    for (const h of handovers ?? []) {
      const on = highlight?.name === h.name;
      const size = on ? 22 : 14;
      L.marker([h.lat, h.lon], {
        icon: L.divIcon({ className: '', html: `<div class="mk-handover${on ? ' on' : ''}" style="width:${size}px;height:${size}px"></div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }),
        zIndexOffset: on ? 1000 : 500,
      })
        .bindTooltip(`공개 인계점 데이터 · ${h.name}`, on ? { permanent: true, direction: 'top', offset: [0, -12] } : undefined)
        .addTo(g);
    }
    if (highlight && map.current) map.current.panTo([highlight.lat, highlight.lon], { animate: true });
  }, [handovers, highlight]);

  return <div ref={box} className="map" />;
}

function bedsText(h) {
  if (!h.beds || h.beds.er === null || h.beds.er === undefined) return '정보 없음';
  return h.beds.er < 0 ? `0석 (과밀 +${-h.beds.er})` : `${h.beds.er}석`;
}

function nodeTip(n, st) {
  const o = n.obs;
  const state = st.state === 'ok' ? '정상' : st.state === 'late' ? `지연 (${st.age}분 전)` : '결측';
  const vals = !o ? '값 없음' : [
    o.ws !== null && o.ws !== undefined && `풍속 ${o.ws}m/s`,
    o.gust !== null && o.gust !== undefined && `순간 ${o.gust}m/s`,
    o.wave !== null && o.wave !== undefined && `파고 ${o.wave}m`,
    o.vis !== null && o.vis !== undefined && `시정 ${(o.vis / 1000).toFixed(1)}km`,
    o.ceiling !== null && o.ceiling !== undefined && `운고 ${o.ceiling}ft`,
  ].filter(Boolean).join(' · ');
  return `<b>${n.name}</b> · ${SOURCE_NAME[n.source]}<br>${state}<br>${vals}`;
}
