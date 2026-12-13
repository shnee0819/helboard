// 판정 로직 (순수 함수: DB·Node 의존 없음 → 서버와 브라우저(데모 모드) 양쪽에서 사용)
// 모든 기준값은 교육용 설정값이다. 실제 운항 기준이 아니다.
import { fitTrend } from './trend.mjs';

export const CONFIG = {
  wind: { caution: 10, nogo: 15 }, // 지상 풍속·순간최대 (m/s)
  vis: { caution: 5000, nogo: 2000 }, // 시정 (m) — 공항 참고
  ceiling: { caution: 1000, nogo: 500 }, // 운고 (ft) — 공항 참고
  sea: { wind: 15, wave: 3 }, // 해상 강풍(m/s)·파고(m) → "주의"
  dist: { observed: 10, max: 35 }, // 관측소 거리 (km)
  stale: {
    // 관측 시각 기준 (분): [지연, 결측]
    aws: [20, 60],
    sea: [90, 180],
    metar: [90, 150],
    beds: [30, 90],
  },
  speedKmh: 220, // 가정 순항속도
  sceneMin: 15, // 가정 현장 처리 시간
  // 운항 시간: 닥터헬기는 주간(일출~일몰)에만 운항 (보건복지부 보도자료 2019, 경기 제외).
  // 운항 종료 = 일몰 − 주기 소요시간(가정값, 운용지침 원문은 확인하지 못함). 종료 후 귀환 예상 시 출동하지 않을 수 있음.
  parkMin: 10, // 가정 주기(계류) 소요시간
  marginMin: 30, // 운항 종료 전 여유 (이보다 적게 남으면 "주의")
  route: { corridorKm: 8 }, // 경로상 기상: 기지→섬 직선 양옆 8km 안 관측소
  trend: { windowMin: 60, horizonMin: 30, defaultBand: 2.5 }, // 최근 60분 변화 설명, 30분 변동폭(데이터 없을 때 기본 2.5 m/s)
  // 병원 추천 점수
  tier: { 권역응급의료센터: 50, 지역응급의료센터: 30, 지역응급의료기관: 10 },
  beds: { many: 30, few: 15, none: 0, over: -30 },
  perKm: 0.5,
};

export const BASE = { name: '가천대길병원 (닥터헬기 기지)', lat: 37.4525, lon: 126.7081 }; // 인계점 "길병원 옥상 헬기장"

const RANK = { go: 0, caution: 1, nogo: 2 };
export const LABEL = { go: 'Go', caution: '주의', nogo: 'No-Go', unknown: '판단 불가' };

// ── 시간 ──
// 'YYYYMMDDHHmm' (KST) → Date
export function kstToDate(tm) {
  if (!tm || tm.length < 12) return null;
  return new Date(`${tm.slice(0, 4)}-${tm.slice(4, 6)}-${tm.slice(6, 8)}T${tm.slice(8, 10)}:${tm.slice(10, 12)}:00+09:00`);
}
export function ageMin(tm, now) {
  const d = kstToDate(tm);
  return d ? Math.round((now - d) / 60000) : null;
}
export function freshness(kind, tm, now, cfg = CONFIG) {
  const age = ageMin(tm, now);
  if (age === null) return { state: 'missing', age: null };
  const [late, gone] = cfg.stale[kind];
  return { state: age > gone ? 'missing' : age > late ? 'late' : 'ok', age };
}
// 'YYYYMMDD' + 'HH:mm' (KST) → Date
function kstClock(day, hhmm) {
  return hhmm ? new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T${hhmm}:00+09:00`) : null;
}
const hhmm = (d) => d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' });

// ── 거리 (km) ──
export function km(a, b) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const distLabel = (d) => (d <= 10 ? '가까운' : d <= 20 ? '인근' : '원거리');

function level(value, { caution, nogo }, higherIsWorse = true) {
  if (value === null || value === undefined) return null;
  if (higherIsWorse) return value >= nogo ? 'nogo' : value >= caution ? 'caution' : 'go';
  return value < nogo ? 'nogo' : value < caution ? 'caution' : 'go';
}

// 점 p 와 선분 a→b 사이 거리(km)와 선분 위 위치(0=a, 1=b) — 좁은 지역이라 평면 근사
function segmentDist(p, a, b) {
  const kx = 111.32 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const ky = 110.57;
  const ax = a.lon * kx, ay = a.lat * ky, bx = b.lon * kx, by = b.lat * ky, px = p.lon * kx, py = p.lat * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return { km: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t, alongKm: t * Math.sqrt(len2) };
}

// 경로상 관측소: 기지 → 섬 직선 경로 양옆 corridorKm 안, 결측 아닌 지상 AWS·해양 관측
export function routeStations(island, snapshot, cfg = CONFIG, now = new Date(snapshot.now)) {
  return snapshot.nodes
    .filter((n) => (n.source === 'aws' || n.source === 'sea') && n.obs)
    .map((n) => ({ ...n, seg: segmentDist(n, BASE, island), fresh: freshness(n.source, n.obs.tm, now, cfg) }))
    .filter((n) => n.seg.km <= cfg.route.corridorKm && n.fresh.state !== 'missing')
    .map((n) => ({
      id: n.id, name: n.name, source: n.source, lat: n.lat, lon: n.lon,
      offKm: round1(n.seg.km), alongKm: Math.round(n.seg.alongKm), state: n.fresh.state, age: n.fresh.age,
      wind: n.obs.ws === null && n.obs.gust === null ? null : Math.max(n.obs.ws ?? 0, n.obs.gust ?? 0),
    }))
    .filter((n) => n.wind !== null)
    .sort((a, b) => a.alongKm - b.alongKm);
}

// 관측소 후보: 같은 종류, 결측 아님, 거리순
function candidates(snapshot, source, point, now, cfg) {
  return snapshot.nodes
    .filter((n) => n.source === source)
    .map((n) => ({ ...n, km: km(point, n), fresh: freshness(source, n.obs?.tm, now, cfg) }))
    .sort((a, b) => a.km - b.km);
}

// ── 섬 하나 판정 ──
// snapshot = { now, nodes:[{id,source,stn,name,kind,lat,lon,obs:{tm,ws,gust,wd,rn60,ta,wave,vis,ceiling}}], sun:[{locdate,sunrise,sunset,civil_dawn,civil_dusk}], hospitals:[{hpid,name,level,lat,lon,island,beds:{tm,er}}] }
export function judgeIsland(island, snapshot, cfg = CONFIG) {
  const now = new Date(snapshot.now);
  const factors = [];
  const notes = [];

  // 1) 지상 바람·강수 — 지상 AWS만. 가장 가까운 AWS가 결측이면 다음 유효 AWS로 대체
  const aws = candidates(snapshot, 'aws', island, now, cfg).filter((c) => c.km <= cfg.dist.max);
  const primary = aws[0] ?? null;
  const used = aws.find((c) => c.fresh.state !== 'missing' && (c.obs?.ws !== null || c.obs?.gust !== null)) ?? null;
  if (!used) {
    factors.push({ key: 'wind', name: '지상 바람', status: 'unknown', core: true, text: `${cfg.dist.max}km 안에 유효한 지상 관측소 없음` });
  } else {
    const wind = Math.max(used.obs.ws ?? 0, used.obs.gust ?? 0);
    const st = level(wind, cfg.wind);
    const sub = primary && used.id !== primary.id;
    // 최근 60분 변화(설명용): 10분 평균 풍속에 직선을 맞춰 상승/하락만 말한다.
    // 백테스트(12/08)에서 추세 연장 예측은 "지금 값 유지"보다 부정확 → 예측값은 쓰지 않는다.
    const series = (snapshot.trend?.[used.id] ?? []).map((p) => ({ tm: p.tm, v: p.ws }));
    const fit = fitTrend(series, now.getTime() / 60000, { windowMin: cfg.trend.windowMin, horizonMin: cfg.trend.horizonMin });
    const recent = fit
      ? {
          spanMin: fit.spanMin, n: fit.n, slopePer10: fit.slopePer10, r2: fit.r2,
          dir: Math.abs(fit.slopePer10) < 0.3 ? 'flat' : fit.slopePer10 > 0 ? 'up' : 'down',
        }
      : null;
    // 30분 전망: 지금 값 + 실측 30분 변동폭(90%) 이 다음 기준을 넘으면 "넘을 수 있음"
    const band = snapshot.band?.value ?? cfg.trend.defaultBand;
    const reach = wind + band;
    const reachSt = level(reach, cfg.wind);
    const outlook = {
      band, bandN: snapshot.band?.n ?? null, bandFromData: !!snapshot.band,
      reach: Math.round(reach * 10) / 10, status: reachSt, change: RANK[reachSt] > RANK[st] ? 'worse' : 'same', recent,
      text: `최근 실측상 30분 동안 바람은 90%가 ±${band} m/s 안에서 변합니다 → 최대 약 ${Math.round(reach * 10) / 10} m/s`,
    };
    factors.push({
      key: 'wind',
      name: '지상 바람',
      status: st,
      core: true,
      value: wind,
      text: `풍속 ${used.obs.ws ?? '-'} m/s · 순간최대 ${used.obs.gust ?? '-'} m/s`,
      station: { id: used.id, name: used.name, km: round1(used.km), label: used.km <= cfg.dist.observed ? '관측' : '참고', age: used.fresh.age, state: used.fresh.state },
      substitute: sub ? { from: primary.name, fromState: primary.fresh.state, fromKm: round1(primary.km) } : null,
      rain: used.obs.rn60,
      outlook,
    });
    if (used.fresh.state === 'late') notes.push(`지상 관측이 ${used.fresh.age}분 전 값(지연)`);
  }

  // 2) 해상 상태 — 해양 관측만, 별도 항목 (최대 "주의")
  const sea = candidates(snapshot, 'sea', island, now, cfg).filter((c) => c.km <= cfg.dist.max && c.fresh.state !== 'missing');
  const seaWind = sea.find((c) => c.obs?.ws !== null && c.obs?.ws !== undefined);
  const seaWave = sea.find((c) => c.obs?.wave !== null && c.obs?.wave !== undefined);
  if (!seaWind && !seaWave) {
    factors.push({ key: 'sea', name: '해상 상태', status: 'unknown', core: false, text: '근처 해양 관측 없음' });
  } else {
    const strong = (seaWind && seaWind.obs.ws >= cfg.sea.wind) || (seaWave && seaWave.obs.wave >= cfg.sea.wave);
    factors.push({
      key: 'sea',
      name: '해상 상태',
      status: strong ? 'caution' : 'go',
      core: false,
      text: [seaWind && `해상풍 ${seaWind.obs.ws} m/s (${seaWind.name} ${round1(seaWind.km)}km)`, seaWave && `파고 ${seaWave.obs.wave} m (${seaWave.name} ${round1(seaWave.km)}km)`].filter(Boolean).join(' · '),
      station: seaWind ? { id: seaWind.id, name: seaWind.name, km: round1(seaWind.km), age: seaWind.fresh.age, state: seaWind.fresh.state } : null,
      waveStation: seaWave ? { id: seaWave.id, name: seaWave.name, km: round1(seaWave.km) } : null,
    });
    if (strong) notes.push('해상 강풍·높은 파도 주의');
  }

  // 2-1) 경로상 기상 — 기지→섬 직선 경로 주변 관측소. 지상 바람은 판정에 반영(경로에 강풍이면 못 감), 해상 바람은 최대 "주의"
  const route = routeStations(island, snapshot, cfg, now);
  const routeAws = route.filter((r) => r.source === 'aws');
  const routeSea = route.filter((r) => r.source === 'sea');
  const worstAws = routeAws.reduce((w, r) => (!w || r.wind > w.wind ? r : w), null);
  const worstSea = routeSea.reduce((w, r) => (!w || r.wind > w.wind ? r : w), null);
  if (!route.length) {
    factors.push({ key: 'route', name: '경로상 기상', status: 'unknown', core: false, text: `경로 ${cfg.route.corridorKm}km 안에 관측소 없음`, route: [] });
  } else {
    const stAws = worstAws ? level(worstAws.wind, cfg.wind) : 'go';
    const seaStrong = worstSea && worstSea.wind >= cfg.sea.wind;
    const status = RANK[stAws] >= RANK.caution ? stAws : seaStrong ? 'caution' : 'go';
    const worst = [worstAws, worstSea].filter(Boolean).sort((a, b) => b.wind - a.wind)[0];
    factors.push({
      key: 'route',
      name: '경로상 기상',
      status,
      core: false,
      value: worst.wind,
      text: `경로 주변 관측소 ${route.length}곳 중 최대 ${worst.wind} m/s — ${worst.name} (${worst.source === 'aws' ? '지상' : '해상'}, 기지에서 약 ${worst.alongKm}km 지점)`,
      worst,
      route,
    });
  }

  // 3) 시정·운고 — 공항 METAR 참고값만 (섬 직접 관측 없음)
  const metar = candidates(snapshot, 'metar', island, now, cfg).find((c) => c.fresh.state !== 'missing');
  if (!metar) {
    factors.push({ key: 'vis', name: '시정 (공항 참고)', status: 'unknown', core: false, text: '공항 관측 없음' });
    factors.push({ key: 'ceiling', name: '운고 (공항 참고)', status: 'unknown', core: false, text: '공항 관측 없음' });
  } else {
    const st = { id: metar.id, name: metar.name, km: round1(metar.km), age: metar.fresh.age, state: metar.fresh.state };
    factors.push({ key: 'vis', name: '시정 (공항 참고)', status: level(metar.obs.vis, cfg.vis, false), core: false, value: metar.obs.vis, text: metar.obs.vis === null ? '값 없음' : `${(metar.obs.vis / 1000).toFixed(1)} km`, station: st });
    factors.push({ key: 'ceiling', name: '운고 (공항 참고)', status: metar.obs.ceiling === null ? 'go' : level(metar.obs.ceiling, cfg.ceiling, false), core: false, value: metar.obs.ceiling, text: metar.obs.ceiling === null ? '낮은 구름 없음' : `${metar.obs.ceiling} ft`, station: st });
    notes.push('시정·운고는 섬 직접 관측이 아닌 공항 값');
  }

  // 4) 이송 병원 추천 (운항 판정에는 넣지 않음)
  const hospitals = recommendHospitals(island, snapshot, cfg);
  const target = hospitals[0] ?? null;

  // 5) 운항 시간 — 운항 개시 = 일출, 운항 종료 = 일몰 − 주기 시간 (일출~일몰 주간 운항은 복지부 보도자료 기준, 주기 시간은 가정값)
  //    귀환 예정 시각 = 지금 + (기지→섬→병원 거리 ÷ 속도) + 현장 시간
  let afterHours = false;
  const today = snapshot.sun?.find((s) => s.locdate === kstDay(now));
  if (!today || !today.sunset || !today.sunrise) {
    factors.push({ key: 'sun', name: '운항 시간', status: 'unknown', core: true, text: '오늘 일출·일몰 정보 없음' });
  } else {
    const legKm = km(BASE, island) + (target ? km(island, target) : km(island, BASE));
    const flightMin = Math.round((legKm / cfg.speedKmh) * 60);
    const totalMin = flightMin + cfg.sceneMin;
    const back = new Date(now.getTime() + totalMin * 60000);
    const sunrise = kstClock(today.locdate, today.sunrise);
    const sunset = kstClock(today.locdate, today.sunset);
    const opsEnd = new Date(sunset.getTime() - cfg.parkMin * 60000);
    const latestTakeoff = new Date(opsEnd.getTime() - totalMin * 60000);
    const slackMin = Math.round((latestTakeoff - now) / 60000);
    let status;
    let text;
    if (now < sunrise) {
      status = 'nogo';
      afterHours = true;
      text = `운항 시작(일출 ${today.sunrise}) 전 — 119항공대(소방헬기) 연계 대상`;
    } else if (now >= opsEnd) {
      status = 'nogo';
      afterHours = true;
      text = `닥터헬기 운항 시간 종료(${hhmm(opsEnd)}) — 119항공대(소방헬기) 연계 대상`;
    } else {
      const opsEndMinusMargin = new Date(opsEnd.getTime() - cfg.marginMin * 60000);
      status = back <= opsEndMinusMargin ? 'go' : back <= opsEnd ? 'caution' : 'nogo';
      text = slackMin >= 0
        ? `귀환 예정 ${hhmm(back)} · 운항 종료 ${hhmm(opsEnd)} · ${hhmm(latestTakeoff)} 전 이륙 필요 (여유 ${slackMin}분)`
        : `귀환 예정 ${hhmm(back)}이 운항 종료 ${hhmm(opsEnd)}보다 늦음 (이륙 마지노선 ${hhmm(latestTakeoff)} 지남)`;
    }
    factors.push({
      key: 'sun', name: '운항 시간', status, core: true, text,
      flight: { km: round1(legKm), minutes: flightMin, total: totalMin, back: hhmm(back), to: target?.name ?? BASE.name },
      sunrise: today.sunrise, sunset: today.sunset, opsEnd: hhmm(opsEnd),
      latestTakeoff: hhmm(latestTakeoff), slackMin, afterHours,
    });
  }

  // 종합: ① 확실한 No-Go 가 하나라도 있으면 No-Go (데이터가 일부 없어도 결론이 바뀌지 않음, 예: 운항 시간 종료)
  //       ② 아니면 핵심(지상 바람·운항 시간) 중 하나라도 판단 불가면 판단 불가 ③ 아니면 가장 나쁜 상태
  const coreUnknown = factors.filter((f) => f.core && f.status === 'unknown');
  const anyNogo = factors.some((f) => f.status === 'nogo');
  let status;
  if (anyNogo) status = 'nogo';
  else if (coreUnknown.length) status = 'unknown';
  else status = factors.filter((f) => f.status && f.status !== 'unknown').reduce((w, f) => (RANK[f.status] > RANK[w] ? f.status : w), 'go');
  const reasons = status === 'unknown'
    ? coreUnknown.map((f) => `${f.name}: ${f.text}`)
    : factors.filter((f) => f.status === status && status !== 'go').map((f) => `${f.name}: ${f.text}`);
  if (status === 'nogo' && coreUnknown.length) notes.push(`${coreUnknown.map((f) => f.name).join(', ')} 데이터 없음 (결론에는 영향 없음)`);
  // 원인 분류(분석용): 기상 vs 일몰
  const cause = status === 'go' || status === 'unknown' ? null : factors.some((f) => f.status === status && f.key === 'sun') ? (factors.some((f) => f.status === status && f.key !== 'sun') ? 'both' : 'sun') : 'weather';

  // 임무 구간 전망(출동 중 중단 위험): 임무 시간(비행+현장) 동안의 실측 변동폭으로
  // "섬·경로 지상 바람이 임무 중 다음 기준을 넘을 수 있는지" (판정은 바꾸지 않음)
  const windF = factors.find((f) => f.key === 'wind');
  const routeF = factors.find((f) => f.key === 'route');
  const sunF = factors.find((f) => f.key === 'sun');
  const mission = missionOutlook(windF, routeF, sunF, snapshot, cfg);

  // 악화 경고 (운항 시간 밖은 제외): 임무 구간 전망이 있으면 그것, 없으면 30분 전망
  const windOutlook = windF?.outlook ?? null;
  let warning = null;
  if (!afterHours && (status === 'go' || status === 'caution')) {
    if (mission && mission.change === 'worse' && RANK[mission.status] > RANK[status]) {
      warning = { level: mission.status, kind: 'mission', text: `출동 중 중단 위험 — 임무 약 ${mission.minutes}분 동안 ${mission.where} 바람이 ${LABEL[mission.status]} 기준을 넘을 수 있습니다. ${mission.text}` };
    } else if (windOutlook?.change === 'worse' && RANK[windOutlook.status] > RANK[status]) {
      warning = { level: windOutlook.status, kind: '30min', text: `${cfg.trend.horizonMin}분 안에 바람이 ${LABEL[windOutlook.status]} 기준을 넘을 수 있습니다. ${windOutlook.text}` };
    }
  }

  return { id: island.id, name: island.name, status, label: LABEL[status], reasons, cause, afterHours, warning, mission, factors, notes, hospitals: hospitals.slice(0, 3), islandHospital: islandHospitalFor(island, snapshot) };
}

// 임무 시간 H분 동안의 바람 변동폭: snapshot.bands 에서 H 이상인 가장 짧은 구간(최대 120분).
// 해당 구간 표본이 없으면 30분 폭 × √(H/30) 로 추정하고 estimated 표시.
function bandFor(minutes, snapshot, cfg) {
  const hs = Object.keys(snapshot.bands ?? {}).map(Number).sort((a, b) => a - b);
  const h = hs.find((x) => x >= minutes) ?? hs[hs.length - 1];
  if (h && (h >= minutes || h === 120)) return { value: snapshot.bands[h].value, horizon: h, n: snapshot.bands[h].n, estimated: false };
  const base = snapshot.bands?.[30]?.value ?? cfg.trend.defaultBand;
  return { value: Math.round(base * Math.sqrt(Math.max(minutes, 30) / 30) * 10) / 10, horizon: minutes, n: null, estimated: true };
}

function missionOutlook(windF, routeF, sunF, snapshot, cfg) {
  const minutes = sunF?.flight?.total;
  if (!minutes || windF?.value === undefined) return null;
  const routeWind = routeF?.worst?.source === 'aws' ? routeF.worst.wind : null;
  const base = Math.max(windF.value, routeWind ?? 0);
  const where = routeWind !== null && routeWind > windF.value ? `경로(${routeF.worst.name})` : '섬';
  const band = bandFor(minutes, snapshot, cfg);
  const reach = Math.round((base + band.value) * 10) / 10;
  const nowSt = level(base, cfg.wind);
  const st = level(reach, cfg.wind);
  return {
    minutes, where, base, band: band.value, bandHorizon: band.horizon, bandN: band.n, estimated: band.estimated,
    reach, status: st, change: RANK[st] > RANK[nowSt] ? 'worse' : 'same',
    text: `최근 실측상 ${band.horizon}분 동안 바람은 90%가 ±${band.value} m/s 안에서 변합니다${band.estimated ? '(추정)' : ''} → 최대 약 ${reach} m/s`,
  };
}

// ── 이송 병원 추천 ──
export function bedsScore(er, cfg = CONFIG) {
  if (er === null || er === undefined) return { pts: 0, text: '병상 정보 없음' };
  if (er < 0) return { pts: cfg.beds.over, text: `0석 (과밀 +${-er})` };
  if (er >= 3) return { pts: cfg.beds.many, text: `${er}석` };
  if (er >= 1) return { pts: cfg.beds.few, text: `${er}석` };
  return { pts: cfg.beds.none, text: '0석' };
}

// 거리 감점은 "가장 가까운 후보보다 더 먼 거리"에만 준다 (12/09 변경).
// 먼 섬은 어느 병원이든 170km+ 라 전체 거리로 감점하면 1순위도 음수 점수가 되어 오해를 부름. 순위는 같고 점수만 직관적.
export function recommendHospitals(island, snapshot, cfg = CONFIG) {
  const now = new Date(snapshot.now);
  const pool = snapshot.hospitals
    .filter((h) => !h.island && cfg.tier[h.level] !== undefined)
    .map((h) => ({ h, d: km(island, h) }));
  const nearest = pool.reduce((m, x) => Math.min(m, x.d), Infinity);
  return pool
    .map(({ h, d }) => {
      const fresh = h.beds ? freshness('beds', h.beds.tm, now, cfg) : { state: 'missing', age: null };
      const er = fresh.state === 'missing' ? null : h.beds?.er ?? null;
      const b = bedsScore(er, cfg);
      const tierPts = cfg.tier[h.level];
      const extraKm = d - nearest;
      const distPts = -Math.round(extraKm * cfg.perKm);
      return {
        hpid: h.hpid, name: h.name, level: h.level, lat: h.lat, lon: h.lon,
        km: round1(d), extraKm: round1(extraKm), score: tierPts + b.pts + distPts,
        breakdown: { tier: tierPts, beds: b.pts, dist: distPts },
        bedsText: b.text, bedsAge: fresh.age, bedsState: fresh.state,
      };
    })
    .sort((a, b) => b.score - a.score);
}

function islandHospitalFor(island, snapshot) {
  const h = snapshot.hospitals.find((x) => x.island && km(island, x) <= 10);
  if (!h) return null;
  return { name: h.name, km: round1(km(island, h)), bedsText: bedsScore(h.beds?.er ?? null).text };
}

const round1 = (x) => Math.round(x * 10) / 10;
function kstDay(d) {
  return new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
}

// ── 노드 상태 요약 (IoT 강조) ──
export function nodeHealth(snapshot, cfg = CONFIG) {
  const now = new Date(snapshot.now);
  const nodes = snapshot.nodes.map((n) => ({ id: n.id, ...freshness(n.source, n.obs?.tm, now, cfg) }));
  return {
    total: nodes.length,
    ok: nodes.filter((n) => n.state === 'ok').length,
    late: nodes.filter((n) => n.state === 'late').length,
    missing: nodes.filter((n) => n.state === 'missing').length,
    byId: Object.fromEntries(nodes.map((n) => [n.id, n])),
  };
}

export function judgeAll(islands, snapshot, cfg = CONFIG) {
  return islands.map((i) => judgeIsland(i, snapshot, cfg));
}
