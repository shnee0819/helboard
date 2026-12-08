// 추세 예측 (순수 함수): 최근 N분 관측에 직선(최소제곱 선형회귀)을 맞춰 H분 뒤 값을 예측
// 서버·브라우저 공용. "단순 추세 연장"이며 기상 모델 예보가 아니다.

// 'YYYYMMDDHHmm' (KST) → epoch 분
export function tmToMin(tm) {
  const d = Date.UTC(+tm.slice(0, 4), +tm.slice(4, 6) - 1, +tm.slice(6, 8), +tm.slice(8, 10) - 9, +tm.slice(10, 12));
  return d / 60000;
}

// 실측 변동폭: 관측소별 시계열에서 "H분 뒤 값 − 지금 값"의 절댓값 분포를 모아 q 분위수를 돌려준다.
// 백테스트 결과(12/08) 추세 연장보다 "지금 값 유지"가 더 정확했기 때문에, 예측값 대신 이 폭으로 "기준을 넘을 수 있음"을 경고한다.
// series: [[{tm, v}], ...] (관측소별 배열)
export function changeBand(series, { horizonMin = 30, tol = 5, q = 0.9 } = {}) {
  const diffs = [];
  for (const list of series) {
    const pts = list.filter((p) => Number.isFinite(p.v)).map((p) => ({ t: tmToMin(p.tm), v: p.v })).sort((a, b) => a.t - b.t);
    let j = 0;
    for (let i = 0; i < pts.length; i++) {
      const target = pts[i].t + horizonMin;
      while (j < pts.length && pts[j].t < target - tol) j++;
      if (j < pts.length && Math.abs(pts[j].t - target) <= tol) diffs.push(Math.abs(pts[j].v - pts[i].v));
    }
  }
  if (diffs.length < 30) return null; // 표본이 너무 적으면 쓰지 않음
  diffs.sort((a, b) => a - b);
  return { value: Math.round(diffs[Math.min(diffs.length - 1, Math.floor(q * diffs.length))] * 10) / 10, n: diffs.length, q, horizonMin };
}

// points: [{ tm, v }] (시간순 아니어도 됨), nowMin: 기준 시각(epoch 분)
// 반환: null(데이터 부족) 또는 { n, spanMin, slopePer10, current, predicted, r2 }
export function fitTrend(points, nowMin, { windowMin = 60, horizonMin = 30, minPoints = 3, minSpan = 20 } = {}) {
  const pts = points
    .filter((p) => p.v !== null && p.v !== undefined && Number.isFinite(p.v))
    .map((p) => ({ t: tmToMin(p.tm), v: p.v }))
    .filter((p) => p.t <= nowMin && p.t >= nowMin - windowMin)
    .sort((a, b) => a.t - b.t);
  if (pts.length < minPoints) return null;
  const span = pts[pts.length - 1].t - pts[0].t;
  if (span < minSpan) return null;

  const n = pts.length;
  const mt = pts.reduce((s, p) => s + p.t, 0) / n;
  const mv = pts.reduce((s, p) => s + p.v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const p of pts) {
    sxy += (p.t - mt) * (p.v - mv);
    sxx += (p.t - mt) ** 2;
    syy += (p.v - mv) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0; // 분당 변화
  const last = pts[n - 1];
  const fitAt = (t) => mv + slope * (t - mt);
  // 예측 = 마지막 관측값 + 기울기 × (예측 시각 − 마지막 관측 시각). 음수는 0으로.
  const predicted = Math.max(0, last.v + slope * (nowMin + horizonMin - last.t));
  const r2 = syy ? (sxy * sxy) / (sxx * syy) : 0;
  return {
    n,
    spanMin: Math.round(span),
    slopePer10: Math.round(slope * 100) / 10, // 10분당 변화 (m/s)
    current: last.v,
    predicted: Math.round(predicted * 10) / 10,
    fitNow: Math.round(fitAt(last.t) * 10) / 10,
    r2: Math.round(r2 * 100) / 100,
  };
}
