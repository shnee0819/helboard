'use client';
// 섬 상세: 판정 + 근거 + 항목별 값(관측/참고/지연) + 최근 변화 + 이송 병원 추천(점수 내역)
import { useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';

const ICON = { go: '🟢', caution: '🟡', nogo: '🔴', unknown: '⚪' };
const DIR = { up: '상승 ↗', down: '하락 ↘', flat: '변화 적음 →' };
const LABEL_KO = { go: 'Go', caution: '주의', nogo: 'No-Go', unknown: '판단 불가' };
// 데모 "낮 12시로 이동"이면 관측 시각이 미래가 되어 나이가 음수 → 따로 표시
const ageText = (age) => (age === null || age === undefined ? '' : age < 0 ? ' · 실제 최신 관측값 (데모 시간 이동 중)' : ` · ${age}분 전 관측`);

export default function IslandPanel({ result, demo, onClose }) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    setDetail(null);
    fetch(`/api/island/${result.id}`, { cache: 'no-store' }).then((r) => r.json()).then(setDetail).catch(() => {});
  }, [result.id]);

  const sun = result.factors.find((f) => f.key === 'sun');
  return (
    <>
      <div className="section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0 }}>{result.name}</h2>
          <button onClick={onClose} style={{ border: 0, background: 'none', color: 'var(--muted)' }}>← 목록</button>
        </div>
        <div className="verdict">
          <span className={`badge ${result.status}`} style={{ fontSize: 16, padding: '4px 12px' }}>{result.label}</span>
          {demo && <span className="tag" style={{ background: '#ede9fe', color: '#5b21b6' }}>데모 값</span>}
        </div>
        {result.reasons.length > 0 && (
          <ul className="reasons">{result.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        )}
        {result.status === 'go' && <p className="muted" style={{ margin: 0 }}>설정된 교육용 기준을 모두 충족합니다.</p>}
        {result.warning && (
          <div className="warnbox">⚠ <b>{result.warning.kind === 'mission' ? '임무 구간 전망' : '30분 전망'}:</b> {result.warning.text}</div>
        )}
        {sun?.latestTakeoff && !sun.afterHours && (
          <div className={`takeoff ${sun.slackMin < 0 ? 'over' : sun.slackMin < 30 ? 'tight' : ''}`}>
            <div className="small">이륙 마지노선 (운항 종료 {sun.opsEnd} 전 귀환)</div>
            <div className="big">{sun.latestTakeoff}</div>
            <div className="small">{sun.slackMin >= 0 ? `지금부터 여유 ${sun.slackMin}분` : `이미 ${-sun.slackMin}분 지남`}</div>
          </div>
        )}
        {result.mission && !sun?.afterHours && (
          <div className={`mission ${result.mission.change === 'worse' ? 'risk' : ''}`}>
            <div className="small">임무 구간 전망 (출동 중 중단 위험)</div>
            <div>
              임무 약 <b>{result.mission.minutes}분</b> 동안 {result.mission.where} 바람 최대 약 <b>{result.mission.reach} m/s</b>
              {' → '}<b>{result.mission.change === 'worse' ? `${LABEL_KO[result.mission.status]} 기준을 넘을 수 있음` : '기준 안'}</b>
            </div>
            <div className="small" style={{ opacity: 0.85 }}>지금 {result.mission.base} m/s + 실측 {result.mission.bandHorizon}분 변동폭 ±{result.mission.band}{result.mission.estimated ? '(추정)' : ''} m/s</div>
          </div>
        )}
        {sun?.afterHours && (
          <div className="takeoff night">
            <div className="small">닥터헬기 운항 시간 아님 (일출 {sun.sunrise} ~ 운항 종료 {sun.opsEnd})</div>
            <div style={{ fontWeight: 700, marginTop: 2 }}>119항공대(소방헬기) 연계 대상</div>
          </div>
        )}
      </div>

      <div className="section">
        <h2>판정 근거</h2>
        {result.factors.map((f) => (
          <div className="factor" key={f.key}>
            <span>{ICON[f.status ?? 'unknown']}</span>
            <div>
              <div className="name">
                {f.name}
                {f.station?.label === '관측' && <span className="tag obs">관측 · {f.station.km}km</span>}
                {f.station?.label === '참고' && <span className="tag ref">참고 · {f.station.km}km</span>}
                {f.station?.state === 'late' && <span className="tag late">지연 {f.station.age}분</span>}
              </div>
              <div>{f.text}</div>
              {f.station && <div className="muted small">출처: {f.station.name}{ageText(f.station.age)}</div>}
              {f.substitute && (
                <div className="subst">주 관측소: {f.substitute.from} ({f.substitute.fromState === 'missing' ? '결측' : '지연'}) → 대체: {f.station.name} ({f.station.km}km)</div>
              )}
              {f.key === 'wind' && f.rain !== null && f.rain !== undefined && <div className="muted small">1시간 강수 {f.rain} mm</div>}
              {f.key === 'route' && f.route?.length > 0 && (
                <div className="muted small">
                  바람 센 순: {[...f.route].sort((a, b) => b.wind - a.wind).slice(0, 3).map((r) => `${r.name} ${r.wind}m/s(${r.source === 'aws' ? '지상' : '해상'}·${r.alongKm}km 지점)`).join(' · ')}
                  {' '}· 경로 양옆 8km 안 {f.route.length}곳
                </div>
              )}
              {f.key === 'wind' && f.outlook && (
                <div className="muted small">
                  {f.outlook.recent && <>최근 {f.outlook.recent.spanMin}분 풍속 {DIR[f.outlook.recent.dir]} ({f.outlook.recent.slopePer10 >= 0 ? '+' : ''}{f.outlook.recent.slopePer10} m/s/10분) · </>}
                  30분 뒤 최대 약 {f.outlook.reach} m/s (실측 변동폭 ±{f.outlook.band}{f.outlook.bandFromData ? '' : ', 기본값'})
                </div>
              )}
            </div>
          </div>
        ))}
        {result.notes.length > 0 && <p className="muted small" style={{ marginBottom: 0 }}>※ {result.notes.join(' · ')}</p>}
      </div>

      <div className="section">
        <h2>최근 변화</h2>
        {!detail ? <p className="muted">불러오는 중…</p> : (
          <>
            <Trend title={detail.trend.wind ? `지상 바람 · ${detail.trend.wind.name} (최근 1시간)` : null} points={detail.trend.wind?.points} keys={[['ws', '풍속', '#2563eb'], ['gust', '순간최대', '#d93a3a']]} unit="m/s" ref1={10} ref2={15} />
            <Trend title={detail.trend.sea ? `해상 · ${detail.trend.sea.name} (최근 3시간)` : null} points={detail.trend.sea?.points} keys={[['ws', '해상풍', '#0e7490'], ['wave', '파고(m)', '#7c3aed']]} unit="" />
          </>
        )}
      </div>

      <div className="section">
        <h2>이송 병원 추천</h2>
        {result.islandHospital && (
          <div className="banner-island">🏥 현장 1차 안정화 거점: <b>{result.islandHospital.name}</b> (섬 안, 응급실 {result.islandHospital.bedsText}) — 추천 순위에서는 제외</div>
        )}
        {sun?.flight && <p className="muted small" style={{ marginTop: 0 }}>단순 계산: 기지 → {result.name} → {sun.flight.to} {sun.flight.km}km, 비행 {sun.flight.minutes}분 + 현장 {sun.flight.total - sun.flight.minutes}분 = {sun.flight.total}분</p>}
        {(detail?.hospitals ?? result.hospitals).map((h, idx) => (
          <div className="hosp" key={h.hpid}>
            <div className="top">
              <span><b>{idx + 1}.</b> {h.name}</span>
              <span className="score">{h.score}점</span>
            </div>
            <div className="muted small">{h.level} · {h.km}km · 응급실 <b style={{ color: h.bedsText.includes('과밀') ? 'var(--nogo)' : undefined }}>{h.bedsText}</b>{h.bedsState === 'late' ? ` (${h.bedsAge}분 전)` : ''}</div>
            <div className="calc">등급 +{h.breakdown.tier} · 병상 {h.breakdown.beds >= 0 ? '+' : ''}{h.breakdown.beds} · 거리 {h.breakdown.dist}</div>
          </div>
        ))}
        <p className="muted small" style={{ marginBottom: 0 }}>점수 = 등급 + 병상 − 0.5×거리(km). 교육용 설정값이며 실제 이송 결정 기준이 아닙니다.</p>
      </div>
    </>
  );
}

function Trend({ title, points, keys, unit, ref1, ref2 }) {
  if (!title) return <p className="muted small">관측소 없음</p>;
  if (!points?.length) return <p className="muted small">{title}: 기록 없음</p>;
  const data = points.map((p) => ({ ...p, t: `${p.tm.slice(8, 10)}:${p.tm.slice(10, 12)}` }));
  return (
    <div style={{ marginBottom: 8 }}>
      <div className="muted small">{title}</div>
      <div className="spark">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: -24 }}>
            <XAxis dataKey="t" fontSize={10} interval="preserveStartEnd" />
            <YAxis fontSize={10} />
            <Tooltip formatter={(v, n) => [`${v}${unit ? ' ' + unit : ''}`, n]} />
            {ref1 && <ReferenceLine y={ref1} stroke="#e0a100" strokeDasharray="3 3" />}
            {ref2 && <ReferenceLine y={ref2} stroke="#d93a3a" strokeDasharray="3 3" />}
            {keys.map(([k, name, color]) => <Line key={k} dataKey={k} name={name} stroke={color} dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
