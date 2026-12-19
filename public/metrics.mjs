export const METHOD_ORDER = ['model', 'benchmark_last', 'benchmark_mean3'];

export const METHOD_LABELS = {
  model: '模型（H.4.1 + 拍卖桥接）',
  benchmark_last: '基准：最近一期',
  benchmark_mean3: '基准：最近三期均值'
};

export const METHOD_SHORT_LABELS = {
  model: '模型',
  benchmark_last: '最近一期',
  benchmark_mean3: '三期均值'
};

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

/** 零外部依赖的确定性 FIPS 180-4 SHA-256（浏览器与 Node 同源复算，兼容非 HTTPS 与沙箱环境）。 */
export function sha256Bytes(input) {
  const bytes = input instanceof Uint8Array
    ? input
    : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new TextEncoder().encode(String(input ?? ''));
  const len = bytes.length;
  const totalLen = (len + 9 + 63) & ~63;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  const bitHi = Math.floor((len * 8) / 4294967296);
  const bitLo = (len * 8) >>> 0;
  dv.setUint32(totalLen - 8, bitHi, false);
  dv.setUint32(totalLen - 4, bitLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Int32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < totalLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getInt32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const x15 = w[i - 15], x2 = w[i - 2];
      const s0 = rotr(x15, 7) ^ rotr(x15, 18) ^ (x15 >>> 3);
      const s1 = rotr(x2, 17) ^ rotr(x2, 19) ^ (x2 >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + (SHA256_K[i] | 0) + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

export function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
}

export function sha256Canonical(value) {
  return sha256Bytes(canonicalize(value));
}

export function computeRecordHash(record) {
  const copy = { ...record };
  delete copy.record_sha256;
  return sha256Canonical(copy);
}

export function computeConfigHash(ledger) {
  return sha256Canonical({
    schema: ledger?.schema,
    schema_version: ledger?.schema_version,
    ledger_id: ledger?.ledger_id,
    created_at: ledger?.created_at,
    scope: ledger?.scope,
    rolling_protocol: ledger?.rolling_protocol
  });
}

/** 浏览器/Node 同源的封存预测账哈希链与配置指纹即时核验。 */
export function verifyForecastLedgerIntegrity(ledger) {
  const errors = [];
  if (!ledger || typeof ledger !== 'object') {
    return { ok: false, config_ok: false, chain_ok: false, verified_records: 0, total_records: 0, head_record_sha256: null, expected_config_sha256: null, errors: ['账本对象无效'] };
  }
  const expectedConfig = computeConfigHash(ledger);
  const configOk = Boolean(ledger.config_sha256 && ledger.config_sha256 === expectedConfig);
  if (!configOk) errors.push('config_sha256 与账本配置不匹配');

  const records = Array.isArray(ledger.records) ? ledger.records : [];
  if (!records.length) errors.push('records 为空');
  let prev = null;
  let verifiedRecords = 0;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!r || typeof r !== 'object') {
      errors.push(`records[${i}] 非有效对象`);
      continue;
    }
    const prevOk = r.prev_record_sha256 === prev;
    const expectedRec = computeRecordHash(r);
    const recOk = r.record_sha256 === expectedRec;
    if (!prevOk) errors.push(`records[${i}] (${r.record_id || '?'}) 前驱哈希断裂`);
    if (!recOk) errors.push(`records[${i}] (${r.record_id || '?'}) 记录哈希不匹配`);
    if (prevOk && recOk) verifiedRecords++;
    prev = r.record_sha256;
  }
  const headOk = records.length > 0 && ledger.hash?.head_record_sha256 === prev;
  if (!headOk) errors.push('head_record_sha256 与末条记录哈希不一致');
  const chainOk = errors.filter((e) => !e.includes('config_sha256')).length === 0 && records.length > 0;
  return {
    ok: configOk && chainOk,
    config_ok: configOk,
    chain_ok: chainOk,
    verified_records: verifiedRecords,
    total_records: records.length,
    head_record_sha256: prev,
    declared_head_sha256: ledger.hash?.head_record_sha256 || null,
    config_sha256: ledger.config_sha256 || null,
    expected_config_sha256: expectedConfig,
    errors
  };
}

export function recordsOfType(ledger, type) {
  return (ledger?.records || []).filter((r) => r.record_type === type);
}

export function forecasts(ledger) {
  return recordsOfType(ledger, 'forecast')
    .filter((r) => r.status === 'frozen' && r.evaluation_eligible !== false)
    .slice()
    .sort((a, b) => {
      if (a.target_period !== b.target_period) return a.target_period.localeCompare(b.target_period);
      return METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method);
    });
}

export function firstReleaseOutcomes(ledger, asOf = Date.now()) {
  const observedAt = Math.min(Number(asOf), Date.parse(ledger?.last_appended_at));
  const sources = new Map(recordsOfType(ledger, 'source').map((x) => [x.source_id, x]));
  return recordsOfType(ledger, 'outcome').filter((r) => {
    const release = Date.parse(r.release_at), captured = Date.parse(r.captured_at), seen = Date.parse(r.first_seen_at);
    const src = sources.get(r.source_id);
    return r.vintage_type === 'first_release' && r.status === 'verified' && isFiniteNumber(r.actual)
      && r.target_series_id === ledger.scope?.target_series?.id && /^[a-f0-9]{64}$/.test(r.source_doc_sha256 || '') && src?.sha256 === r.source_doc_sha256
      && release <= captured && release <= seen && captured <= observedAt && seen <= observedAt;
  });
}

export function outcomeRevisions(ledger) {
  return recordsOfType(ledger, 'outcome_revision');
}

export function forecastRevisions(ledger) {
  return recordsOfType(ledger, 'forecast_revision');
}

export function outcomeMap(ledger, asOf = Date.now()) {
  const map = new Map();
  for (const o of firstReleaseOutcomes(ledger, asOf)) {
    if (!map.has(o.target_period)) map.set(o.target_period, o);
  }
  return map;
}

export function releaseCalendarMap(ledger) {
  const map = new Map();
  for (const r of recordsOfType(ledger, 'release_calendar')) {
    map.set(r.target_period, r);
  }
  return map;
}

export function latestCoverageSnapshot(ledger) {
  const list = recordsOfType(ledger, 'coverage_snapshot');
  return list.length ? list[list.length - 1] : null;
}

function toTime(value) {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function roundMetric(value, digits = 6) {
  if (!isFiniteNumber(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

export function buildTargetGroups(ledger) {
  const byTarget = new Map();
  for (const f of forecasts(ledger)) {
    if (!byTarget.has(f.target_period)) byTarget.set(f.target_period, []);
    byTarget.get(f.target_period).push(f);
  }
  return byTarget;
}

function cohortProblem(records) {
  const info = new Set(records.map((r) => r.information_set_id));
  const cohorts = new Set(records.map((r) => r.cohort_id));
  const scopes = new Set(records.map((r) => r.scope_id));
  const series = new Set(records.map((r) => r.target_series_id));
  if (records.length !== METHOD_ORDER.length || new Set(records.map((r) => r.timing_class)).size !== 1) return '重复方法或不同预测时点，不合并评分。';
  if (info.size !== 1 || cohorts.size !== 1 || scopes.size !== 1 || series.size !== 1) {
    return '同一目标月的方法声明了不同 information_set_id、cohort_id、scope_id 或 target_series_id，不能同口径比较。';
  }
  return null;
}

function scoreOne(ledger, asOf) {
  const groups = buildTargetGroups(ledger);
  const outcomes = outcomeMap(ledger, asOf);
  const registeredTargets = [...groups.keys()].sort();

  const commonTargets = [];
  const pendingTargets = [];
  const excluded = [];

  for (const target of registeredTargets) {
    const records = groups.get(target);
    const methodSet = new Set(records.map((r) => r.method));
    const missing = METHOD_ORDER.filter((m) => !methodSet.has(m));
    const problem = cohortProblem(records);
    const outcome = outcomes.get(target);

    if (!outcome) {
      pendingTargets.push({ target_period: target, reason: '尚无经原件核验的首发实测。' });
      continue;
    }
    if (missing.length) {
      excluded.push({ target_period: target, reason: `缺少方法记录：${missing.join(', ')}` });
      continue;
    }
    if (problem) {
      excluded.push({ target_period: target, reason: problem });
      continue;
    }
    const late = records.filter((r) => {
      const seen = toTime(r.first_seen_at);
      const release = toTime(outcome.release_at) || toTime(outcome.first_seen_at);
      const frozen = toTime(r.registered_at);
      return seen === null || frozen === null || release === null || seen >= release || frozen >= release || r.target_series_id !== outcome.target_series_id;
    });
    if (late.length) {
      excluded.push({
        target_period: target,
        reason: `记录首次可核验时间晚于首发时间，不能作为前瞻证据：${late.map((r) => r.method).join(', ')}`
      });
      continue;
    }
    commonTargets.push({ target_period: target, outcome, records });
  }

  const methodRows = METHOD_ORDER.map((method) => {
    const all = forecasts(ledger).filter((r) => r.method === method);
    const scoredRecords = [];
    for (const cohort of commonTargets) {
      const rec = cohort.records.find((r) => r.method === method);
      if (rec) scoredRecords.push({ rec, actual: cohort.outcome.actual });
    }
    const errors = scoredRecords.map(({ rec, actual }) => Math.abs(rec.point - actual));
    const intervalRecords = scoredRecords.filter(({ rec }) => rec.interval && isFiniteNumber(rec.interval.low) && isFiniteNumber(rec.interval.high));
    const hits = intervalRecords.filter(({ rec, actual }) => actual >= rec.interval.low && actual <= rec.interval.high);
    const widths = intervalRecords.map(({ rec }) => rec.interval.high - rec.interval.low);
    const n = scoredRecords.length;
    return {
      method,
      label: METHOD_LABELS[method] || method,
      short_label: METHOD_SHORT_LABELS[method] || method,
      registered: all.length,
      scored: n,
      mae: n ? roundMetric(mean(errors)) : null,
      coverage_pct: intervalRecords.length ? roundMetric((100 * hits.length) / intervalRecords.length) : null,
      coverage_hits: intervalRecords.length ? hits.length : null,
      coverage_total: intervalRecords.length || null,
      avg_interval_width: widths.length ? roundMetric(mean(widths)) : null,
      interval_records: intervalRecords.length,
      status: n ? 'scored' : 'pending',
      note: n
        ? intervalRecords.length
          ? '按同 cohort 已核验首发样本计算。'
          : '该方法没有预测区间，覆盖率与平均区间宽度不适用。'
        : '待验：没有可计入的同口径首发样本；不以 0% 代替。'
    };
  });

  const scoredTargets = commonTargets.map((c) => c.target_period);
  const pendingAll = pendingTargets.length > 0 && scoredTargets.length === 0;
  const anyScored = scoredTargets.length > 0;
  return {
    status: anyScored ? 'scored' : 'pending_first_release',
    n_targets_registered: registeredTargets.length,
    n_targets_scored: scoredTargets.length,
    common_targets: scoredTargets,
    pending_targets: pendingTargets,
    excluded_targets: excluded,
    methods: methodRows,
    comparison: anyScored && methodRows.every((m) => m.scored > 0) ? 'computed_no_winner' : 'not_evaluated',
    message: anyScored
      ? `已按 ${scoredTargets.length} 个同口径目标月计算；本账只报告误差与区间表现，不选“胜者”。`
      : pendingAll
        ? '待验（n=0）：尚无经原件核验的首发实测；不计算 0% 覆盖率，也不作优劣裁定。'
        : '暂无可比较的同口径共同样本；不计算指标，也不作优劣裁定。'
  };
}

export function computeScoreboard(ledger, asOf = Date.now()) {
  const sb = scoreOne(ledger, asOf);
  const groups = [...new Set(forecasts(ledger).map((r) => r.timing_class))];
  sb.by_timing = groups.map((timing_class) => ({
    timing_class,
    ...scoreOne({ ...ledger, records: ledger.records.filter((r) => r.record_type !== 'forecast' || r.timing_class === timing_class) }, asOf)
  }));
  if (sb.by_timing.filter((group) => group.n_targets_scored).length > 1) {
    sb.message = '期内估算与期末后首发前估算分组展示，不汇总两类误差或覆盖率。';
    sb.comparison = 'separate_timing_groups';
    sb.methods = sb.methods.map((m) => ({ ...m, mae: null, coverage_pct: null, avg_interval_width: null, coverage_hits: null, coverage_total: null, note: sb.message }));
  }
  return sb;
}

export function buildReleaseStatus(ledger) {
  const groups = buildTargetGroups(ledger);
  const calendars = releaseCalendarMap(ledger);
  const outcomes = outcomeMap(ledger);
  const revisions = outcomeRevisions(ledger);
  return [...groups.keys()].sort().map((target) => {
    const calendar = calendars.get(target) || null;
    const outcome = outcomes.get(target) || null;
    const revs = revisions.filter((r) => r.target_period === target);
    let status = 'pending';
    let label = '待首发';
    if (outcome) {
      status = 'released_verified';
      label = '已首发（原件已核验）';
    } else if (calendar?.status === 'scheduled' && calendar.scheduled_release_date) {
      status = 'scheduled';
      label = `待首发（官方预告 ${calendar.scheduled_release_date}）`;
    } else if (calendar?.status === 'not_announced') {
      status = 'not_announced';
      label = '待首发（官方未预告具体日期）';
    }
    return {
      target_period: target,
      calendar,
      outcome,
      revisions: revs,
      status,
      label
    };
  });
}

export function summarizeCoverage(ledger) {
  const snapshot = latestCoverageSnapshot(ledger);
  const fs = forecasts(ledger);
  const targets = [...new Set(fs.map((r) => r.target_period))].sort();
  return {
    screen: snapshot,
    forecast_records: fs.length,
    target_periods: targets,
    verified_first_release_outcomes: firstReleaseOutcomes(ledger).length,
    forecast_revisions: forecastRevisions(ledger).length,
    outcome_revisions: outcomeRevisions(ledger).length
  };
}

export function formatSigned(value, digits = 1) {
  if (!isFiniteNumber(value)) return '—';
  const s = Math.abs(value).toFixed(digits);
  if (value > 0) return `+${s}`;
  if (value < 0) return `-${s}`;
  return s;
}

export function formatNumber(value, digits = 1) {
  if (!isFiniteNumber(value)) return '—';
  return value.toFixed(digits);
}

export function formatPct(value, digits = 1) {
  if (!isFiniteNumber(value)) return '待验';
  return `${value.toFixed(digits)}%`;
}
