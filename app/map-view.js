'use client';
// Leaflet 지도: 섬(판정 색) · 헬기 기지 · 권역센터 + 토글 레이어(센서 노드·전체 병원·인계점)
// 섬을 고르면 판정에 쓴 관측소·추천 병원·기지를 점선으로 잇는다
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { LABEL } from '@/lib/judge.mjs';

const COLOR = { go: '#1f9d55', caution: '#e0a100', nogo: '#d93a3a', unknown: '#8a94a3' };
const FRESH = { ok: '#1f9d55', late: '#e0a100', missing: '#8a94a3' };
const SOURCE_NAME = { aws: '지상 AWS', sea: '해양 관측', metar: '공항 METAR' };

export default function MapView({ data, view, selected, onSelect, layers }) {
  const box = useRef(null);
  const map = useRef(null);
  const groups = useRef({});

  // 지도 한 번 만들기
  useEffect(() => {
    if (map.current) return;
    const m = L.map(box.current, { zoomControl: true, attributionControl: true }).setView([37.55, 125.75], 8);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 13,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(m);
    for (const k of ['nodes', 'hospitals', 'handover', 'links', 'fixed', 'islands']) groups.current[k] = L.layerGroup().addTo(m);
    map.current = m;
    // 화면 크기가 바뀌면(창 크기, 모바일 회전 등) 지도 크기 다시 계산
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  }, []);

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

  // 섬: 판정 색 원
  useEffect(() => {
    const g = groups.current.islands;
    if (!g) return;
    g.clearLayers();
    for (const r of view.results) {
      const i = data.islands.find((x) => x.id === r.id);
      const sel = r.id === selected;
      L.circleMarker([i.lat, i.lon], {
        radius: sel ? 13 : 10, color: sel ? '#2563eb' : '#fff', weight: sel ? 4 : 2, fillColor: COLOR[r.status], fillOpacity: 0.95,
      })
        .bindTooltip(`${i.name} · ${LABEL[r.status]}${r.warning ? ' ⚠' : ''}`, { permanent: true, direction: 'right', offset: [10, 0], className: 'island-label' })
        .on('click', () => onSelect(r.id))
        .addTo(g);
    }
  }, [data, view, selected, onSelect]);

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
    if (wind?.station) line(nodeById(wind.station.id), '#1f9d55', `지상 바람: ${wind.station.name} (${wind.station.km}km)`);
    if (sea?.station) line(nodeById(sea.station.id), '#0e7490', `해상 상태: ${sea.station.name} (${sea.station.km}km)`);
    if (vis?.station) line(nodeById(vis.station.id), '#64748b', `시정·운고(공항 참고): ${vis.station.name}`);
    if (r.hospitals[0]) line(r.hospitals[0], '#d93a3a', `추천 병원: ${r.hospitals[0].name}`);
    L.polyline([[data.base.lat, data.base.lon], [i.lat, i.lon]], { color: '#13233a', weight: 2, opacity: 0.6 }).bindTooltip('기지 → 섬 (비행 경로, 직선 가정)').addTo(g);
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
