'use client';
// 상황판: 지도 + IoT 상태 막대 + 섬 목록/상세 + 데모 모드
// 데모 모드는 브라우저 안에서만 값을 바꿔 판정을 다시 계산한다 (DB 에 저장하지 않음)
import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { judgeAll, nodeHealth, LABEL } from '@/lib/judge.mjs';
import IslandPanel from './island-panel';
import { LINE } from './map-lines.mjs';
import { shortReason } from './summary-text.mjs';

const MapView = dynamic(() => import('./map-view'), { ssr: false, loading: () => <div className="loading">지도를 불러오는 중…</div> });

const DEMOS = {
  breeze: { label: '바람 강해짐 (+5 m/s)', apply: (s) => ({ ...s, nodes: s.nodes.map((n) => (n.source === 'aws' && n.obs ? { ...n, obs: { ...n.obs, ws: (n.obs.ws ?? 0) + 5, gust: (n.obs.gust ?? 0) + 5 } } : n)) }) },
  wind: { label: '강풍 (+12 m/s)', apply: (s) => ({ ...s, nodes: s.nodes.map((n) => (n.source === 'aws' && n.obs ? { ...n, obs: { ...n.obs, ws: (n.obs.ws ?? 0) + 12, gust: (n.obs.gust ?? 0) + 12 } } : n)) }) },
  fog: { label: '해무 (시정 0.8km · 운고 300ft)', apply: (s) => ({ ...s, nodes: s.nodes.map((n) => (n.source === 'metar' && n.obs ? { ...n, obs: { ...n.obs, vis: 800, ceiling: 300 } } : n)) }) },
  noon: { label: '낮 12시로 이동', apply: (s) => {
    const kstDay = new Date(new Date(s.now).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
    return { ...s, now: new Date(`${kstDay}T12:00:00+09:00`).toISOString() };
  } },
};

const REGIONS = ['전체', '서해5도', '옹진 중부', '강화·북도'];

// 'HH:mm' 일몰 − 주기 시간(분) → 'HH:mm'
const opsEndOf = (sunset, park = 10) => {
  const [h, m] = sunset.split(':').map(Number);
  const t = h * 60 + m - park;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

// 이전 응답과 비교해 관측 시각이 바뀐 센서, 그 센서를 판정에 쓰는 섬(또는 판정이 바뀐 섬)을 찾는다
function diffFresh(prev, next) {
  if (!prev) return null;
  const before = new Map(prev.snapshot.nodes.map((n) => [n.id, n.obs?.tm]));
  const nodes = new Set(next.snapshot.nodes.filter((n) => n.obs?.tm && n.obs.tm !== before.get(n.id)).map((n) => n.id));
  const prevStatus = new Map(prev.results.map((r) => [r.id, r.status]));
  const islands = new Set(
    next.results
      .filter((r) => r.status !== prevStatus.get(r.id) || r.factors.some((f) => f.station && nodes.has(f.station.id)))
      .map((r) => r.id)
  );
  if (!nodes.size && !islands.size && prev.snapshot.lastRun === next.snapshot.lastRun) return null;
  return { at: Date.now(), nodes, islands };
}

// 경과 시간: "방금", "N분 전", "N시간 전"
// 선택한 섬의 연결선 범례: 지도에 실제로 그린 선만 견본으로 보여 준다 (마우스를 올리지 않아도 읽히게)
function LineLegend({ result, pick }) {
  const label = (k) => (k === 'hospital' && pick ? `${pick.rank}순위 후보 병원(선택)` : LINE[k].label);
  const short = (k) => (k === 'hospital' && pick ? `${pick.rank}순위 후보` : LINE[k].short);
  const has = (key) => !!result.factors.find((f) => f.key === key)?.station;
  const keys = ['hospital', 'wind', 'sea', 'vis'].filter((k) => (k === 'hospital' ? !!result.hospitals?.[0] : has(k)));
  const route = result.factors.find((f) => f.key === 'route')?.route?.length > 0;
  return (
    <div className="legend-lines">
      <b>{result.name} 연결선</b>
      {[...keys, 'base'].map((k) => (
        <span key={k}>
          <svg width="26" height="8" aria-hidden="true">
            <line x1="1" y1="4" x2="25" y2="4" stroke={LINE[k].color} strokeWidth="2.5" strokeDasharray={LINE[k].dash ? '5 4' : undefined} className={k === 'base' ? 'line-base' : undefined} />
          </svg>
          <span className="lab-long">{label(k)}</span>
          <span className="lab-short">{short(k)}</span>
        </span>
      ))}
      {route && (
        <span>
          <svg width="26" height="14" aria-hidden="true">
            <circle cx="6" cy="7" r="3" fill="#fff" stroke="#475569" strokeWidth="1.5" />
            <circle cx="18" cy="7" r="5" fill="#fed7aa" stroke="#ea580c" strokeWidth="2.5" />
          </svg>
          <span className="lab-long">경로 주변 관측소 · 주황 큰 원은 바람이 가장 센 곳</span>
          <span className="lab-short">경로 관측소(주황=최대 바람)</span>
        </span>
      )}
    </div>
  );
}

function agoText(iso, now) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((now - new Date(iso)) / 1000));
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  return `${Math.floor(s / 3600)}시간 전`;
}

const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' }) : '-');

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [layers, setLayers] = useState({ nodes: false, hospitals: false, handover: false });
  const [demo, setDemo] = useState(null); // null = 실제 데이터, {} = 데모 켜짐
  const [layersOpen, setLayersOpen] = useState(true);
  // 섬 검색·권역 필터 (기존 섬 선택 state 를 그대로 사용)
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState('전체');
  const [activeIdx, setActiveIdx] = useState(0);
  const searchRef = useRef(null);
  // 인계점 목록에서 고른 지점 (지도 강조용)
  const [hl, setHl] = useState(null);
  useEffect(() => setHl(null), [selected]);
  // 패널에서 고른 후보 병원(지도 연결선만 바꿈, 추천·복사 내용은 그대로) — 섬을 바꾸면 초기화
  const [pickH, setPickH] = useState(null);
  useEffect(() => setPickH(null), [selected]);
  // Ctrl/Cmd + K: 검색창으로 이동 (이미 검색창에 있으면 아무것도 하지 않음)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (document.activeElement !== searchRef.current) searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // 실시간 갱신 표시: 새로 들어온 관측(관측 시각이 바뀐 센서)과 그 센서를 쓰는 섬
  const [fresh, setFresh] = useState(null); // { at, nodes:Set, islands:Set }
  const [tick, setTick] = useState(() => Date.now());
  const prevRef = useRef(null);
  // 폰에서는 레이어 상자를 접힌 채 시작 (지도를 가리지 않게)
  useEffect(() => { if (window.matchMedia('(max-width: 600px)').matches) setLayersOpen(false); }, []);
  // "N분 전" 표시를 위해 1초마다 갱신
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/dashboard', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d) => {
          if (!alive) return;
          if (d.error) { setError(d.error); return; }
          const changed = diffFresh(prevRef.current, d);
          if (changed) {
            setFresh(changed);
            setTimeout(() => alive && setFresh((f) => (f === changed ? null : f)), 6000);
          }
          prevRef.current = d;
          setData(d);
          setError(null);
        })
        .catch((e) => alive && setError(e.message));
    load();
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // 데모 모드면 브라우저에서 값을 바꿔 다시 판정
  const view = useMemo(() => {
    if (!data) return null;
    if (!demo) return { snapshot: data.snapshot, results: data.results, health: data.health };
    let s = data.snapshot;
    for (const k of Object.keys(demo)) if (demo[k]) s = DEMOS[k].apply(s);
    return { snapshot: s, results: judgeAll(data.islands, s), health: nodeHealth(data.snapshot) };
  }, [data, demo]);

  if (error && !data) return <div className="loading">데이터를 불러오지 못했습니다: {error}</div>;
  if (!data || !view) return <div className="loading">실시간 데이터를 불러오는 중…</div>;

  const { health } = view;
  const counts = view.results.reduce((c, r) => ({ ...c, [r.status]: (c[r.status] ?? 0) + 1 }), {});
  // 오늘(KST) 일출·일몰 — sun 은 최신 날짜순이라 [0] 은 내일일 수 있다
  const todayKst = new Date(new Date(view.snapshot.now).getTime() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
  const sunToday = data.snapshot.sun?.find((s) => s.locdate === todayKst) ?? null;
  const er = data.snapshot.hospitals.filter((h) => h.beds);
  const over = er.filter((h) => h.beds.er < 0).length;
  const result = view.results.find((r) => r.id === selected) ?? null;
  const islandOf = (id) => data.islands.find((i) => i.id === id);
  // 권역 필터 + 이름 검색 (공백 무시, 부분 일치)
  const q = query.replace(/\s/g, '');
  const filtered = view.results.filter((r) => (region === '전체' || islandOf(r.id)?.group === region) && (!q || r.name.includes(q)));
  const selectIsland = (id) => {
    setSelected(id);
    setQuery('');
    setActiveIdx(0);
    searchRef.current?.blur();
  };
  // 선택한 섬의 공개 인계점 데이터 (islands.json 의 이름 → dashboard 의 좌표)
  const handovers = result ? (islandOf(result.id)?.handover ?? []).map((n) => data.handover.find((h) => h.name === n)).filter(Boolean) : [];

  return (
    <main>
      {demo && (
        <div className="demo-banner">
          <span>⚠ 데모 모드 — 화면에서만 바꾼 가상 값입니다 (저장되지 않음)</span>
          {Object.entries(DEMOS).map(([k, d]) => (
            <button key={k} className={demo[k] ? 'on' : ''} onClick={() => setDemo({ ...demo, [k]: !demo[k] })}>{d.label}</button>
          ))}
          <button onClick={() => setDemo(null)}>데모 끄기</button>
        </div>
      )}
      <div className="statusbar">
        {/* ① 데이터 상태 */}
        <div
          className="sb-group"
          title={`지상 AWS·해양 관측·공항 METAR 센서 노드 ${health.total}곳 — 정상 ${health.ok}, 지연 ${health.late}, 결측 ${health.missing} · 응급실 ${er.length}곳 병상 수신${over ? ` (과밀 ${over}곳)` : ''}`}
        >
          <span className="dot pulse" style={{ background: health.ok === health.total ? 'var(--go)' : health.ok >= health.total * 0.8 ? 'var(--caution)' : 'var(--nogo)' }} />
          <span>센서 <b>{health.ok}</b>/{health.total} 정상</span>
          <span className="sb-title">수집 {timeOf(data.snapshot.lastRun)} · {agoText(data.snapshot.lastRun, tick)}</span>
          {fresh && (
            <span key={fresh.at} className="fresh-chip" title={`관측값이 새로 들어온 센서 ${fresh.nodes.size}곳`}>
              방금 갱신{fresh.nodes.size ? ` ${fresh.nodes.size}곳` : ''}
            </span>
          )}
        </div>
        {/* ② 판정 요약 */}
        <div className="sb-group">
          <span className="counts">
            {['go', 'caution', 'nogo', 'unknown'].map((s) => counts[s] ? <span key={s} className={`badge ${s}`}>{LABEL[s]} {counts[s]}</span> : null)}
          </span>
          {view.results.some((r) => r.warning) && (
            <span className="risk-chip" title="임무 시간(또는 30분) 동안 실측 변동폭을 더하면 섬·경로 바람이 다음 기준을 넘는 섬">
              ⚠ 악화·중단 위험 {view.results.filter((r) => r.warning).length}곳
            </span>
          )}
        </div>
        {/* ③ 운항 시간·병상 */}
        <div className="sb-group" title={sunToday ? `일출 ${sunToday.sunrise} · 일몰 ${sunToday.sunset} · 운항 종료 = 일몰 − 주기 ${data.config.parkMin}분` : ''}>
          {sunToday && <span>운항 <b>{sunToday.sunrise}–{opsEndOf(sunToday.sunset, data.config.parkMin)}</b></span>}
          {over > 0 && <span className="sb-title" style={{ color: 'var(--nogo)' }}>응급실 과밀 {over}곳</span>}
        </div>
        <div className="sb-spacer" />
        <div className="sb-group right">
          {!demo && <button className="demo-toggle" onClick={() => setDemo({})}>데모 모드</button>}
        </div>
      </div>
      {!demo && view.results.length > 0 && view.results.every((r) => r.afterHours) && (
        <div className="night-banner">
          <span>
            🌙 지금은 <b>닥터헬기 운항 시간(일출 ~ 일몰 전)</b>이 아닙니다. 따라서 모든 섬이 No-Go이며, 이 시간대 응급 이송은 <b>119항공대(소방헬기) 연계 대상</b>입니다.
            <span className="small" style={{ opacity: 0.8 }}> (보건복지부 발표 기준 주간 운항 · 기상 관측은 계속 실시간 수집 중)</span>
          </span>
          <button onClick={() => setDemo({ noon: true })}>낮 12시 기준으로 보기</button>
        </div>
      )}

      {/* 섬 검색 · 권역 필터 */}
      <div className="searchbar">
        <div className="search-box">
          <input
            ref={searchRef}
            type="search"
            className="search-input"
            placeholder="섬 이름 검색  (Ctrl+K)"
            aria-label="섬 이름 검색"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveIdx(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx((i) => Math.min(i + 1, filtered.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx((i) => Math.max(i - 1, 0)); }
              else if (e.key === 'Enter' && filtered[activeIdx]) { e.preventDefault(); selectIsland(filtered[activeIdx].id); }
              else if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur(); }
            }}
          />
          {q && (
            <ul className="search-results" role="listbox" aria-label="검색 결과">
              {filtered.length === 0 ? (
                <li className="search-empty">일치하는 섬이 없습니다. 권역 필터가 "{region}"인지 확인해 주세요.</li>
              ) : (
                filtered.map((r, idx) => (
                  <li key={r.id}>
                    <button
                      role="option"
                      aria-selected={idx === activeIdx}
                      className={`search-item${idx === activeIdx ? ' active' : ''}`}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => selectIsland(r.id)}
                    >
                      <span>{r.name}<span className="tag">{islandOf(r.id)?.group}</span></span>
                      <span className={`badge ${r.status}`}>{r.label}</span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
        <div className="region-chips" role="group" aria-label="권역 필터">
          {REGIONS.map((g) => (
            <button key={g} className={`region-chip${region === g ? ' on' : ''}`} aria-pressed={region === g} onClick={() => setRegion(g)}>{g}</button>
          ))}
        </div>
      </div>

      <div className={`board${result ? ' has-sel' : ''}`}>
        <div className="mapwrap">
          <MapView data={data} view={view} selected={selected} onSelect={setSelected} layers={layers} pulse={fresh} handovers={handovers} highlight={hl} hospitalPick={pickH} />
          <details className="layers" open={layersOpen} onToggle={(e) => setLayersOpen(e.currentTarget.open)}>
            <summary>레이어 {layersOpen ? '−' : '+'}</summary>
            <label><input type="checkbox" checked={layers.nodes} onChange={(e) => setLayers({ ...layers, nodes: e.target.checked })} /> 센서 노드 {health.total}곳</label>
            <label><input type="checkbox" checked={layers.hospitals} onChange={(e) => setLayers({ ...layers, hospitals: e.target.checked })} /> 전체 응급의료기관 {data.snapshot.hospitals.length}곳</label>
            <label><input type="checkbox" checked={layers.handover} onChange={(e) => setLayers({ ...layers, handover: e.target.checked })} /> 닥터헬기 인계점 {data.handover.length}곳</label>
          </details>
          <div className="legend">
            {['go', 'caution', 'nogo', 'unknown'].map((s) => <span key={s}><span className="dot" style={{ background: `var(--${s})` }} />{LABEL[s]}</span>)}
            <span><b>H</b> 헬기 기지</span>
            <span><b style={{ color: 'var(--nogo)' }}>+</b> 권역응급의료센터</span>
            <span><b style={{ color: 'var(--link)' }}>◆</b> 공개 인계점 데이터</span>
            {result && <LineLegend result={result} pick={pickH} />}
            {layers.nodes && <span className="legend-nodes">센서 노드: 흰 테두리 지상 AWS · 청록 테두리 해양 관측 · 남색 테두리(큰 원) 공항 METAR — 채움 색 초록 정상 · 노랑 지연 · 회색 결측</span>}
          </div>
        </div>

        <aside className="side">
          {result ? (
            <IslandPanel
              result={result}
              island={islandOf(result.id)}
              demo={!!demo}
              checkedAt={view.snapshot.now}
              handovers={handovers}
              highlight={hl}
              onHandover={setHl}
              picked={pickH}
              onHospital={setPickH}
              onClose={() => setSelected(null)}
              freshNodes={fresh?.nodes}
              freshAt={fresh?.at}
            />
          ) : (
            <div className="section">
              <h2>섬 선택</h2>
              <ol className="steps" aria-label="사용 순서">
                <li><b>섬 고르기</b><span>검색·지도·목록</span></li>
                <li><b>판정·이유</b><span>시간 여유·바람</span></li>
                <li><b>병원·공유</b><span>후보·요약 복사</span></li>
              </ol>
              {filtered.length === 0 && <p className="muted">"{region}" 권역에 일치하는 섬이 없습니다.</p>}
              <div className="island-list">
                {filtered.map((r) => {
                  const why = shortReason(r);
                  return (
                    <button key={r.id} className="island-btn" onClick={() => selectIsland(r.id)}>
                      <span>{r.name}{data.islands.find((i) => i.id === r.id)?.bridge && <span className="tag">다리</span>}{r.warning && <span className="warn-dot" title={r.warning.text}>⚠</span>}</span>
                      <span className={`badge ${r.status}`}>{r.label}</span>
                      {why && <span className={`isl-why ${r.status}`}>{why}</span>}
                    </button>
                  );
                })}
              </div>
              <p className="muted small" style={{ marginTop: 12 }}>
                판정 기준은 교육용 설정값입니다. 시정·운고는 섬 직접 관측이 아닌 공항(인천·김포) 값을 참고합니다. 자세한 기준은 <a href="/about">소개</a>에서 확인할 수 있습니다.
              </p>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}
