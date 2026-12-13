import Link from 'next/link';
import { CONFIG, LABEL, judgeAll, nodeHealth } from '@/lib/judge.mjs';
import { buildSnapshot, collectTotals, islands } from '@/lib/snapshot.mjs';
import { cached } from '@/lib/cache.mjs';
import { buildAnalysis } from '@/lib/analysis.mjs';

export const metadata = { title: 'HELBOARD · 소개' };
export const dynamic = 'force-dynamic';

// 소개 첫 화면용 "지금 상태" (30초 캐시). DB 를 못 읽으면 null → 숫자 없이 소개만 보여 준다
function liveNow() {
  try {
    return cached('about-live', 30_000, () => {
      const s = buildSnapshot();
      const results = judgeAll(islands, s);
      const h = nodeHealth(s);
      const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
      const sun = s.sun.find((x) => x.locdate === today) ?? null;
      const beds = s.hospitals.filter((x) => x.beds);
      const counts = results.reduce((c, r) => ({ ...c, [r.status]: (c[r.status] ?? 0) + 1 }), {});
      // 운항 시간 카드에 붙일 오늘 날짜 (한국 시간, 예: 12월 9일 (수))
      const kst = new Date(Date.now() + 9 * 3600e3);
      const dateLabel = `${kst.getUTCMonth() + 1}월 ${kst.getUTCDate()}일(${'일월화수목금토'[kst.getUTCDay()]})`;
      const opsEnd = sun ? (() => { const [hh, mm] = sun.sunset.split(':').map(Number); const t = hh * 60 + mm - CONFIG.parkMin; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; })() : null;
      return {
        ok: h.ok, total: h.total, counts, warn: results.filter((r) => r.warning).length,
        sun: sun ? { start: sun.sunrise, end: opsEnd } : null,
        dateLabel,
        beds: beds.length, over: beds.filter((x) => x.beds.er < 0).length,
        lastRun: s.lastRun,
        totals: collectTotals(),
      };
    });
  } catch {
    return null;
  }
}

// 데이터 가공·분석 카드용 숫자 — 분석 화면(/api/analysis)과 같은 계산·같은 캐시를 써서 두 화면 숫자가 항상 같다
function liveAnalysis() {
  try {
    const a = cached('analysis', 300_000, () => buildAnalysis(48));
    const b = a.backtest;
    if (!b?.n) return null;
    const pct = (x, n) => (n ? Math.round((100 * x) / n) : 0);
    return {
      from: b.from, // 백테스트에 쓴 첫 관측 (수집 시작)
      maeTrend: b.maeTrend,
      maePersist: b.maePersist,
      horizons: b.horizons.filter((h) => h.band !== null).map((h) => ({
        horizon: h.horizon,
        band: h.band,
        events: h.tp + h.fn, // 실제로 기준을 넘은 순간
        caught: h.tp, // 그중 미리 경고한 횟수
        hitPct: pct(h.tp, h.tp + h.fp), // 경고 중 실제로 기준을 넘은 비율 (나머지는 헛경보)
      })),
    };
  } catch {
    return null;
  }
}

// 관측소 거리 막대에서 "판단 불가" 구간을 그릴 폭(km 환산, 표시용)
const DIST_TAIL = 12;

const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' }) : '-');

export default function About() {
  const c = CONFIG;
  const live = liveNow();
  const an = liveAnalysis();
  return (
    <div className="page prose">
      <section className="hero">
        <h1>HELBOARD 소개</h1>
        <p className="hero-q">"이 섬에서 환자가 생기면, 지금 헬기가 올 수 있을까?"</p>
        {live && (
          <>
            <div className="readouts">
              <div className="readout">
                <div className="r-k">센서 노드 수신</div>
                <div className="r-v">{live.ok}<span className="r-unit">/{live.total}</span></div>
                <div className="r-s">지상 AWS·해양 관측·공항 METAR</div>
              </div>
              <div className="readout">
                <div className="r-k">섬 15곳 판정</div>
                <div className="r-v r-badges">
                  {['go', 'caution', 'nogo', 'unknown'].map((s) => live.counts[s] ? <span key={s} className={`badge ${s}`}>{LABEL[s]} {live.counts[s]}</span> : null)}
                </div>
                <div className="r-s">{live.warn ? `악화·중단 위험 ${live.warn}곳` : '악화·중단 위험 없음'}</div>
              </div>
              <div className="readout">
                <div className="r-k">오늘 · {live.dateLabel} 닥터헬기 운항 시간</div>
                <div className="r-v">{live.sun ? `${live.sun.start}–${live.sun.end}` : '-'}</div>
                <div className="r-s">일출 ~ 일몰 − 주기 시간</div>
              </div>
              <div className="readout">
                <div className="r-k">응급실 병상 수신</div>
                <div className="r-v">{live.beds}<span className="r-unit">곳</span></div>
                <div className="r-s">{live.over ? `과밀 ${live.over}곳` : '과밀 없음'}</div>
              </div>
            </div>
            {live.totals && (
              <p className="hero-tally">
                <b>{+new Date(new Date(live.totals.first).getTime() + 9 * 3600e3).toISOString().slice(5, 7)}월 {+new Date(new Date(live.totals.first).getTime() + 9 * 3600e3).toISOString().slice(8, 10)}일부터 {live.totals.day}일째 수집 중</b>
                <span>관측 <b>{live.totals.obs.toLocaleString()}</b>건</span>
                <span>병상 <b>{live.totals.beds.toLocaleString()}</b>건</span>
                <span>수집 <b>{live.totals.runs.toLocaleString()}</b>회 (빠진 회차 <b>{live.totals.missed}</b>회)</span>
              </p>
            )}
            <p className="hero-foot">마지막 수집 {hhmm(live.lastRun)} · 10분마다 자동 수집 중입니다. <Link href="/" className="hero-cta">상황판 열기</Link></p>
          </>
        )}
      </section>

      <div className="panel">
        <h2>만든 이유</h2>
        <div className="why-cards">
          <div className="why-card">
            <span className="why-step">01 · 문제</span>
            <b>섬에서는 헬기가 사실상 유일한 빠른 이송 수단입니다</b>
            <p>인천에는 배로 몇 시간 걸리는 섬이 많아, 중증 환자를 빨리 옮길 방법이 헬기뿐인 경우가 많습니다.</p>
          </div>
          <div className="why-card">
            <span className="why-step">02 · 현재</span>
            <b>판단에 필요한 정보가 여러 시스템에 흩어져 있습니다</b>
            <p>기상, 해상 상태, 일몰, 착륙 지점(인계점), 병원 병상을 기관마다 따로 확인해야 합니다. 기상청 LAMIS-A 같은 항공기상 서비스는 날씨 위주입니다.</p>
          </div>
          <div className="why-card accent">
            <span className="why-step">03 · HELBOARD</span>
            <b>한 화면에 모아 보여 주는 교육용 상황판입니다</b>
            <p><b>기상 + 해양 + 일몰 + 인계점 + 응급실 병상</b>을 함께 보고, 판정 근거와 데이터 상태까지 확인합니다.</p>
          </div>
        </div>

        <div className="compare" aria-label="지금 방식과 HELBOARD 비교">
          <div className="cmp-col">
            <span className="cmp-k">지금 방식</span>
            <b className="cmp-big">6가지 정보를 따로 확인 + 직접 계산</b>
            <ul>
              <li><b>지상 바람</b> 기상청 지상 관측(AWS)</li>
              <li><b>해상 바람·파고</b> 기상청 해양 관측</li>
              <li><b>시정·운고</b> 공항 기상 관측(METAR)</li>
              <li><b>응급실 병상</b> 국립중앙의료원</li>
              <li><b>일출·일몰</b> 한국천문연구원</li>
              <li><b>헬기 인계점</b> 인천광역시 공개 데이터</li>
            </ul>
            <p className="cmp-note">+ 거리·비행 시간과 운항 종료까지 남은 여유는 사람이 직접 계산</p>
          </div>
          <div className="cmp-arrow" aria-hidden="true">→</div>
          <div className="cmp-col accent">
            <span className="cmp-k">HELBOARD</span>
            <b className="cmp-big">섬 하나 클릭</b>
            <ul>
              <li>Go · 주의 · No-Go 판정과 <b>이유</b></li>
              <li>운항 종료까지 <b>남은 여유</b>와 참고 시각</li>
              <li>임무 시간 동안의 <b>바람 전망</b></li>
              <li>참고 병원 · 응급실 병상 · <b>비행 약 N분</b></li>
              <li>관계 기관 공유용 <b>상황 요약 복사</b></li>
            </ul>
            <p className="cmp-note">10분마다 자동으로 다시 계산됩니다.</p>
          </div>
        </div>
      </div>

      <div className="panel">
        <h2>IoT 데이터 구조</h2>
        <div className="iot-grid">
          <div>
            <p>공공 센서망을 "센서 노드"로 묶어 10분마다 수집하고, 노드마다 마지막 수신 시각으로 <b>정상·지연·결측</b>을 표시합니다.</p>
            <ul>
              <li><b>지상 AWS 26곳</b> — 지상 바람·강수 (1분 관측)</li>
              <li><b>해양 관측 20곳</b> — 해상 바람·파고 (파고부이·등표·조위관측소)</li>
              <li><b>공항 METAR 2곳</b> — 시정·운고 (섬 직접 관측이 아닌 참고값)</li>
              <li><b>응급실 가용병상 21곳</b> · <b>응급의료기관 28곳</b> 위치·등급</li>
              <li><b>일출·일몰·시민박명</b> · <b>닥터헬기 인계점</b></li>
            </ul>
            <p className="muted small">API가 느리거나 끊기면 짧은 대기와 재시도, 지점별 재요청으로 받을 수 있는 만큼 받고, 요청 수와 성공률을 기록합니다.</p>

            <h3 className="proc-title">수집한 데이터를 이렇게 가공·분석합니다{an?.from ? <span className="rule-tag">수집 시작({+an.from.slice(4, 6)}월 {+an.from.slice(6, 8)}일)부터 전체 데이터 기준</span> : null}</h3>
            <div className="proc-cards">
              <div className="proc">
                <span className="proc-step">① 정제 · 신선도</span>
                <p>값 없음(null)과 0을 구분하고, 칸이 밀린 관측 행과 좌표가 틀린 인계점 3곳은 고쳐 쓰지 않고 제외합니다. 센서마다 관측 시각으로 정상·지연·결측을 나눕니다.</p>
                {live && <p className="proc-num">지금 센서 <b>{live.ok}/{live.total}</b> 정상</p>}
              </div>
              <div className="proc">
                <span className="proc-step">② 시계열 변동폭</span>
                <p>지상 AWS 실측 바람으로 "N분 뒤 바람이 얼마나 바뀌는지"를 90% 분위로 계산해 임무 구간 전망에 씁니다.</p>
                {an && (
                  <div className="proc-chips">
                    {an.horizons.map((h) => <span key={h.horizon}>{h.horizon}분 <b>±{h.band}</b></span>)}
                    <span className="muted">m/s</span>
                  </div>
                )}
              </div>
              <div className="proc">
                <span className="proc-step">③ 예측 방식 검증 (백테스트)</span>
                <p>30분 뒤 바람을 두 방식으로 예측해 실제 값과 비교했습니다. 추세 연장이 더 부정확해 <b>"지금 값 + 변동폭"</b> 방식을 택했습니다.</p>
                {an && (
                  <>
                    <div className="mae">
                      <div className="mae-row"><span>지금 값 유지 (채택)</span><span className="mae-bar"><i className="good" style={{ width: `${(100 * an.maePersist) / Math.max(an.maePersist, an.maeTrend)}%` }} /></span><b>{an.maePersist}</b></div>
                      <div className="mae-row"><span>추세 연장</span><span className="mae-bar"><i style={{ width: `${(100 * an.maeTrend) / Math.max(an.maePersist, an.maeTrend)}%` }} /></span><b>{an.maeTrend}</b></div>
                      <p className="mae-note">평균 오차(m/s), 짧을수록 정확</p>
                    </div>
                    <p className="proc-num">
                      기준 초과를 미리 경고한 비율:{' '}
                      {an.horizons.map((h, i) => (
                        <span key={h.horizon}>{i ? ' · ' : ''}{h.horizon}분 <b>{h.events ? `${h.caught}/${h.events}` : '사례 없음'}</b></span>
                      ))}
                      <br />
                      <span className="muted">경고 중 실제로 기준을 넘은 비율 {an.horizons.map((h) => `${h.horizon}분 ${h.hitPct}%`).join(' · ')} — 놓치지 않기를 우선해 헛경보가 많습니다. 그래서 이 경고는 판정에 넣지 않고, 판정과 분리된 "전망"으로만 보여 줍니다.</span>
                    </p>
                  </>
                )}
              </div>
            </div>
            <p className="small"><Link href="/analysis">분석 화면에서 그래프로 자세히 보기 →</Link></p>
          </div>
          <figure className="flow" aria-label="데이터 흐름: 공공 API에서 수집기, SQLite DB, Next.js 웹 순서">
            <div className="flow-box">
              <span className="flow-k">공공 API</span>
              <ul className="flow-src">
                <li><b>기상청 API허브</b> 지상 AWS 26 · 해양 20 · METAR 2</li>
                <li><b>국립중앙의료원</b> 응급실 병상 21 · 기관 28</li>
                <li><b>한국천문연구원</b> 일출·일몰·시민박명</li>
                <li><b>인천광역시</b> 닥터헬기 인계점</li>
              </ul>
            </div>
            <div className="flow-arrow"><span>10분마다 수집 · 실패 시 재시도</span></div>
            <div className="flow-box"><span className="flow-k">수집기</span><b>Node.js + node-cron</b><span className="flow-s">AWS EC2 (pm2 상시 실행)</span></div>
            <div className="flow-arrow"><span>관측값·수집 기록 저장</span></div>
            <div className="flow-box"><span className="flow-k">데이터베이스</span><b>SQLite</b><span className="flow-s">관측값 · 수집 기록 · 병상 · 일출몰</span></div>
            <div className="flow-arrow"><span>판정·병원 순위 계산</span></div>
            <div className="flow-box accent"><span className="flow-k">웹 서비스</span><b>Next.js</b><span className="flow-s">상황판 · 분석 · 소개</span></div>
          </figure>
        </div>
      </div>

      <div className="panel">
        <h2>판정 기준 (교육용 설정값)</h2>
        <p>하나라도 No-Go이면 최종 No-Go입니다. 핵심 데이터(지상 바람, 운항 시간)가 없거나 오래되면 <b>판단 불가</b>로 표시하고 억지로 판정하지 않습니다.</p>
        <table className="t">
          <thead><tr><th>항목</th><th>Go</th><th>주의</th><th>No-Go</th></tr></thead>
          <tbody>
            <tr><td>지상 바람 (풍속·순간최대 중 큰 값)</td><td>&lt; {c.wind.caution} m/s</td><td>{c.wind.caution}~{c.wind.nogo} m/s</td><td>≥ {c.wind.nogo} m/s</td></tr>
            <tr><td>경로상 지상 바람</td><td>&lt; {c.wind.caution} m/s</td><td>{c.wind.caution}~{c.wind.nogo} m/s</td><td>≥ {c.wind.nogo} m/s</td></tr>
            <tr><td>시정 (공항 참고)</td><td>≥ {c.vis.caution / 1000} km</td><td>{c.vis.nogo / 1000}~{c.vis.caution / 1000} km</td><td>&lt; {c.vis.nogo / 1000} km</td></tr>
            <tr><td>운고 (공항 참고)</td><td>≥ {c.ceiling.caution} ft</td><td>{c.ceiling.nogo}~{c.ceiling.caution} ft</td><td>&lt; {c.ceiling.nogo} ft</td></tr>
            <tr><td>귀환 예정 시각 (단순 계산)</td><td>운항 종료 {c.marginMin}분 전까지</td><td>운항 종료 {c.marginMin}분 전 ~ 운항 종료</td><td>운항 종료 이후 · 일출 전</td></tr>
            <tr><td>해상 상태 (별도 항목)</td><td>—</td><td>해상풍 ≥ {c.sea.wind} m/s 또는 파고 ≥ {c.sea.wave} m</td><td>—</td></tr>
          </tbody>
        </table>
        <div className="rule-grid">
          <div className="rule">
            <h3>운항 시간</h3>
            <p className="rule-key">일출 ~ 일몰 − 주기 소요시간 {c.parkMin}분</p>
            <p>보건복지부 발표 기준으로 닥터헬기는 주간(일출~일몰)에만 운항합니다. 운항 종료를 일몰보다 {c.parkMin}분 앞당긴 주기 소요시간과 여유 {c.marginMin}분은 교육용 가정값입니다.</p>
            <p>운항 시간 밖에는 "119항공대(소방헬기) 연계 대상"으로 안내합니다 (24시간 닥터헬기는 경기도만 운영).</p>
          </div>
          <div className="rule">
            <h3>귀환 예정 시각 · 교육용 계산상 참고 시각</h3>
            <p className="rule-formula"><span>귀환 예정</span> = 지금 + 직선거리 ÷ {c.speedKmh} km/h + 현장 {c.sceneMin}분</p>
            <p className="rule-formula"><span>참고 시각</span> = 운항 종료 − (비행 + 현장 시간)</p>
            <p>직선거리는 기지 → 섬 → 병원입니다. 순항속도와 현장 처리 시간은 가정값이며, 실제 운항·귀환 시간을 보장하지 않습니다.</p>
          </div>
          <div className="rule">
            <h3>경로상 기상</h3>
            <p className="rule-key">기지 → 섬 직선 경로 양옆 {c.route.corridorKm} km 안에서 가장 센 바람</p>
            <p>경로의 <b>지상 바람은 판정에 반영</b>합니다(가는 길에 강풍이면 출동이 어렵기 때문). 해상 바람은 "주의"까지만 반영합니다.</p>
          </div>
          <div className="rule">
            <h3>관측소 거리</h3>
            <div className="dist-bar" role="img" aria-label={`${c.dist.observed}km 이내 관측, ${c.dist.max}km까지 참고, 그 밖은 판단 불가`}>
              <span className="d-obs" style={{ flex: c.dist.observed }}>관측</span>
              <span className="d-ref" style={{ flex: c.dist.max - c.dist.observed }}>참고</span>
              <span className="d-none" style={{ flex: DIST_TAIL }}>판단 불가</span>
            </div>
            <div className="dist-scale">
              <span style={{ left: 0 }}>0</span>
              <span style={{ left: `${(100 * c.dist.observed) / (c.dist.max + DIST_TAIL)}%` }}>{c.dist.observed} km</span>
              <span style={{ left: `${(100 * c.dist.max) / (c.dist.max + DIST_TAIL)}%` }}>{c.dist.max} km</span>
            </div>
            <p>섬 AWS가 끊기면 다음으로 가까운 지상 AWS로 대체하고 화면에 표시합니다. 해양 관측은 지상 바람을 대신하지 않습니다.</p>
          </div>
          <div className="rule">
            <h3>임무 구간 전망 <span className="rule-tag">판정과 별도</span></h3>
            <p className="rule-key">임무 중에 바람이 기준을 넘을 수 있는지 경고</p>
            <p>섬마다 임무 시간(비행 + 현장)이 다르므로, 그 시간(30·60·90·120분) 동안의 실측 바람 변동폭으로 계산합니다. 국회 자료 보도에 따르면 닥터헬기 출동이 도중에 중단된 사례가 있었습니다.</p>
          </div>
          <div className="rule">
            <h3>30분 전망 <span className="rule-tag">판정과 별도</span></h3>
            <p className="rule-key">지금 바람 + 30분 변동폭(90%)이 다음 기준을 넘으면 경고</p>
            <p>"30분 내 악화 가능"으로 표시합니다. 직선 추세 연장은 검증 결과 "지금 값 유지"보다 부정확하여 사용하지 않습니다 (분석 화면에서 확인).</p>
          </div>
          <div className="rule wide">
            <h3>데이터 지연 기준 <span className="rule-tag">관측 시각 기준</span></h3>
            <table className="t stale-t">
              <thead><tr><th>데이터</th><th>지연 표시</th><th>결측 처리</th></tr></thead>
              <tbody>
                <tr><td>지상 AWS</td><td>{c.stale.aws[0]}분 초과</td><td>{c.stale.aws[1]}분 초과</td></tr>
                <tr><td>해양 관측</td><td>{c.stale.sea[0]}분 초과</td><td>{c.stale.sea[1]}분 초과</td></tr>
                <tr><td>공항 METAR</td><td>{c.stale.metar[0]}분 초과</td><td>{c.stale.metar[1]}분 초과</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel">
        <h2>이송 병원 추천 (교육용 점수)</h2>
        <p>점수 = 등급 점수 + 병상 점수 − {c.perKm} × (가장 가까운 후보보다 더 먼 거리 km). 먼 섬은 어느 병원이든 거리가 멀기 때문에, 후보끼리의 거리 차이만 감점합니다. 화면에 계산 내역을 그대로 보여 줍니다.</p>
        <ul className="small">
          <li>등급: 권역응급의료센터 {c.tier['권역응급의료센터']} · 지역응급의료센터 {c.tier['지역응급의료센터']} · 지역응급의료기관 {c.tier['지역응급의료기관']} (응급실운영신고기관 제외)</li>
          <li>응급실 병상: 3석 이상 +{c.beds.many} · 1~2석 +{c.beds.few} · 0석 0 · 음수(과밀) {c.beds.over}. 음수는 "0석 (과밀 +N)"으로 표시합니다.</li>
          <li>섬 안 병원(인천의료원 백령병원)은 순위에서 빼고 "현장 1차 안정화 거점"으로 따로 안내합니다.</li>
        </ul>
      </div>

      <div className="panel">
        <h2>한계</h2>
        <ul>
          <li>실제 운항 허가·출동 결정을 대신하지 않는 <b>교육용 시뮬레이션</b>입니다. 기준값은 학습용으로 정한 값입니다.</li>
          <li>섬에는 시정·운고 관측이 없어 공항 값을 참고로만 보여 줍니다. 비행시간은 직선거리 기반 단순 계산입니다.</li>
          <li>인계점 원본 데이터 중 좌표 오류 3곳(초 값이 60 이상, 다른 지역 좌표 복사)은 고쳐 쓰지 않고 지도에서 제외했습니다. 백령·대청·소청도는 공개된 인계점 데이터가 없습니다.</li>
          <li>데모 모드의 강풍·해무·시간 이동 값은 화면에서만 바뀌며 저장되지 않습니다.</li>
        </ul>
      </div>

      <div className="panel">
        <h2>데이터 출처</h2>
        <p className="small">기상청 API허브(지상 AWS, 해양 관측, 공항 METAR, 지점정보) · 공공데이터포털: 국립중앙의료원 전국 응급의료기관 정보 조회서비스, 한국천문연구원 출몰시각 정보, 인천광역시 응급의료 전용헬기 인계점 현황 · 지도: Esri(지도 데이터 Esri, HERE, Garmin, OpenStreetMap contributors). 공공누리 제1유형(출처 표시).</p>
        <p className="small">소스 코드: <a href="https://github.com/shnee0819/helboard" style={{ textDecoration: 'underline' }}>github.com/shnee0819/helboard</a></p>
      </div>
    </div>
  );
}
