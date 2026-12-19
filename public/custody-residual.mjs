// V2.8 Slice A: TIC Table 5 / Table 1 Custody Valuation-Stripped Residual & Broad Custody Baskets.
// All relative URLs resolve via import.meta.url so both '/' and '/editions/20261130-v28/' work identically.
import { sha256Bytes, sha256Canonical } from './metrics.mjs';

export const DEFAULT_DURATION = 5.2;
export const SENSITIVITY_LOW = 3.5;
export const SENSITIVITY_HIGH = 6.5;
export const DURATION_SLIDER = Object.freeze({
  min: 3.0,
  max: 7.0,
  step: 0.2,
  default: DEFAULT_DURATION,
  sensitivityBand: Object.freeze([SENSITIVITY_LOW, SENSITIVITY_HIGH]),
});

export const DEFAULT_DATA_URL = new URL('./data/custody-residual.json', import.meta.url);

export const BASKET_ORDER = Object.freeze(['cnhk_belu', 'cnhk', 'cnhk_offshore6']);
export const REGION_ORDER = Object.freeze(['cn', 'hk', 'be', 'lu', 'uk', 'ky', 'world']);

const SVG_NS = 'http://www.w3.org/2000/svg';
const RAW_META = Symbol('threeFlowsCustodyRawMeta');
const mounts = new WeakMap();

const cleanDec = (val, digits = 8) => {
  const f = 10 ** digits;
  const r = Math.round(val * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);

const fmtNum = (v, digits = 2) => (isFiniteNum(v) ? v.toFixed(digits) : '—');

const fmtSigned = (v, digits = 2) => {
  if (!isFiniteNum(v)) return '—';
  const abs = Math.abs(v).toFixed(digits);
  if (Math.abs(v) < 0.5 * 10 ** -digits) return (0).toFixed(digits);
  return v > 0 ? `+${abs}` : `-${abs}`;
};

const shortSha = (s) => (typeof s === 'string' && s.length >= 12 ? `${s.slice(0, 12)}…` : '—');

/**
 * Decompose a monthly TIC holdings & transactions series into:
 *   - Price valuation effect: V_{i,t}(D) = -D * (Δy_t / 100) * H_{i,t-1}
 *   - Custody/short-bill/duration residual: R_{i,t}(D) = ΔH_{i,t} - T^{UST}_{i,t} - V_{i,t}(D)
 * Strictly satisfies ΔH_{i,t} ≡ T^{UST}_{i,t} + V_{i,t}(D) + R_{i,t}(D).
 */
export function decomposeCustodySeries(series, durationYears = DEFAULT_DURATION) {
  if (!Array.isArray(series)) {
    throw new TypeError('decomposeCustodySeries expects an array of monthly records');
  }
  const D = Number(durationYears);
  if (!Number.isFinite(D) || D < 0) {
    throw new RangeError('durationYears must be a non-negative finite number');
  }

  return series.map((row, idx) => {
    if (!row || typeof row !== 'object') {
      throw new TypeError(`Series row at index ${idx} is not an object`);
    }
    const hPrev = Number(row.h_prev ?? row.H_prev);
    const hCurr = Number(row.h_curr ?? row.h ?? row.H_t);
    const dh = isFiniteNum(row.dh)
      ? row.dh
      : isFiniteNum(row.dH)
        ? row.dH
        : cleanDec(hCurr - hPrev, 6);
    const tUst = Number(row.t_ust ?? row.T_ust);

    const yPrev = isFiniteNum(row.y_prev) ? row.y_prev : null;
    const yCurr = isFiniteNum(row.y_curr)
      ? row.y_curr
      : isFiniteNum(row.y_t)
        ? row.y_t
        : isFiniteNum(row.y)
          ? row.y
          : null;

    let dyPct;
    if (yPrev !== null && yCurr !== null) {
      const diff = cleanDec(yCurr - yPrev, 8);
      dyPct = isFiniteNum(row.dy_pct) && Math.abs(row.dy_pct - diff) < 1e-7 ? row.dy_pct : diff;
    } else if (isFiniteNum(row.dy_pct)) {
      dyPct = row.dy_pct;
    } else if (isFiniteNum(row.dy_bp)) {
      dyPct = row.dy_bp / 100;
    } else {
      throw new RangeError(`Row ${row.period ?? idx} missing benchmark yield change`);
    }

    const dyBp = isFiniteNum(row.dy_bp) && Math.abs(row.dy_bp - dyPct * 100) < 1e-5
      ? row.dy_bp
      : cleanDec(dyPct * 100, 6);

    if (![hPrev, hCurr, dh, tUst, dyPct, dyBp].every(Number.isFinite)) {
      throw new RangeError(`Non-finite numeric field in row ${row.period ?? idx}`);
    }

    const computeAt = (dur) => {
      const rawV = -dur * (dyPct / 100) * hPrev;
      const v = Object.is(rawV, -0) ? 0 : rawV;
      const rawR = dh - tUst - v;
      const r = Object.is(rawR, -0) ? 0 : rawR;
      return { v, r };
    };

    const { v: valuation, r: residual } = computeAt(D);
    const { v: vLow, r: rLow } = computeAt(SENSITIVITY_LOW);
    const { v: vHigh, r: rHigh } = computeAt(SENSITIVITY_HIGH);

    const identitySum = tUst + valuation + residual;
    const rawErr = identitySum - dh;
    const identityError = Object.is(rawErr, -0) ? 0 : rawErr;

    return {
      ...row,
      duration: D,
      h_prev: hPrev,
      h_curr: hCurr,
      dh,
      t_ust: tUst,
      y_prev: yPrev,
      y_curr: yCurr,
      dy_pct: dyPct,
      dy_bp: dyBp,
      valuation,
      residual,
      identity_sum: identitySum,
      identity_error: identityError,
      valuation_35: vLow,
      valuation_65: vHigh,
      valuation_band: [Math.min(vLow, vHigh), Math.max(vLow, vHigh)],
      residual_35: rLow,
      residual_65: rHigh,
      residual_band: [Math.min(rLow, rHigh), Math.max(rLow, rHigh)],
    };
  });
}

export function summarizeCustodySeries(decomposed) {
  if (!Array.isArray(decomposed) || !decomposed.length) {
    return {
      months: 0,
      base_h: null,
      latest_h: null,
      dh: 0,
      t_ust: 0,
      valuation: 0,
      residual: 0,
      valuation_band: [0, 0],
      residual_band: [0, 0],
    };
  }
  const dh = cleanDec(decomposed.reduce((s, r) => s + r.dh, 0), 6);
  const tUst = cleanDec(decomposed.reduce((s, r) => s + r.t_ust, 0), 6);
  const valuation = decomposed.reduce((s, r) => s + r.valuation, 0);
  const residual = decomposed.reduce((s, r) => s + r.residual, 0);
  const v35 = decomposed.reduce((s, r) => s + r.valuation_35, 0);
  const v65 = decomposed.reduce((s, r) => s + r.valuation_65, 0);
  const r35 = decomposed.reduce((s, r) => s + r.residual_35, 0);
  const r65 = decomposed.reduce((s, r) => s + r.residual_65, 0);
  return {
    months: decomposed.length,
    start_period: decomposed[0].period,
    end_period: decomposed.at(-1).period,
    base_h: decomposed[0].h_prev,
    latest_h: decomposed.at(-1).h_curr,
    dh,
    t_ust: tUst,
    valuation,
    residual,
    valuation_35: v35,
    valuation_65: v65,
    valuation_band: [Math.min(v35, v65), Math.max(v35, v65)],
    residual_35: r35,
    residual_65: r65,
    residual_band: [Math.min(r35, r65), Math.max(r35, r65)],
  };
}

function getRegionEntry(regionsMap, key) {
  if (!regionsMap) return null;
  if (regionsMap instanceof Map) return regionsMap.get(key) || null;
  if (typeof regionsMap === 'object') {
    if (key in regionsMap) return regionsMap[key];
    if (regionsMap.regions && typeof regionsMap.regions === 'object' && key in regionsMap.regions) {
      return regionsMap.regions[key];
    }
  }
  return null;
}

/**
 * Aggregate multiple single-region custody series into a composite basket and decompose at durationYears.
 */
export function buildCustodyBasket(regionsMap, memberKeys, durationYears = DEFAULT_DURATION) {
  if (!Array.isArray(memberKeys) || memberKeys.length === 0) {
    throw new RangeError('buildCustodyBasket requires a non-empty array of memberKeys');
  }
  const keys = memberKeys.map((k) => String(k).trim());
  if (new Set(keys).size !== keys.length) {
    throw new RangeError('buildCustodyBasket received duplicate memberKeys');
  }

  const memberSeriesList = keys.map((k) => {
    const entry = getRegionEntry(regionsMap, k);
    const s = Array.isArray(entry) ? entry : entry?.series;
    if (!Array.isArray(s) || s.length === 0) {
      throw new RangeError(`Region "${k}" missing or empty in regionsMap`);
    }
    return s;
  });

  const baseSeries = memberSeriesList[0];
  const mergedRaw = baseSeries.map((baseRow, idx) => {
    let hPrev = 0;
    let hCurr = 0;
    let dh = 0;
    let tUst = 0;
    let t1Pos = 0;
    let t1Val = 0;
    let t1Tot = 0;
    let hasT1Extras = true;

    for (let m = 0; m < memberSeriesList.length; m++) {
      const r = memberSeriesList[m][idx];
      if (!r || r.period !== baseRow.period) {
        throw new RangeError(`Period mismatch in basket member "${keys[m]}" at index ${idx}`);
      }
      hPrev += Number(r.h_prev ?? r.H_prev);
      hCurr += Number(r.h_curr ?? r.h ?? r.H_t);
      const rDh = isFiniteNum(r.dh) ? r.dh : cleanDec(Number(r.h_curr) - Number(r.h_prev), 6);
      dh += rDh;
      tUst += Number(r.t_ust ?? r.T_ust);
      if (isFiniteNum(r.t1_lt_treas_pos) && isFiniteNum(r.t1_lt_treas_valchg) && isFiniteNum(r.t1_lt_total_net)) {
        t1Pos += r.t1_lt_treas_pos;
        t1Val += r.t1_lt_treas_valchg;
        t1Tot += r.t1_lt_total_net;
      } else {
        hasT1Extras = false;
      }
    }

    const out = {
      period: baseRow.period,
      prev_period: baseRow.prev_period,
      quote_date: baseRow.quote_date,
      prev_quote_date: baseRow.prev_quote_date,
      h_prev: cleanDec(hPrev, 6),
      h_curr: cleanDec(hCurr, 6),
      dh: cleanDec(dh, 6),
      t_ust: cleanDec(tUst, 6),
      y_prev: baseRow.y_prev,
      y_curr: baseRow.y_curr,
      dy_pct: baseRow.dy_pct,
      dy_bp: baseRow.dy_bp,
      y5_curr: baseRow.y5_curr,
      y7_curr: baseRow.y7_curr,
      y10_curr: baseRow.y10_curr,
    };
    if (hasT1Extras) {
      out.t1_lt_treas_pos = cleanDec(t1Pos, 6);
      out.t1_lt_treas_valchg = cleanDec(t1Val, 6);
      out.t1_lt_total_net = cleanDec(t1Tot, 6);
    }
    return out;
  });

  const series = decomposeCustodySeries(mergedRaw, durationYears);
  const totals = summarizeCustodySeries(series);

  return {
    key: keys.join('_'),
    kind: 'basket',
    members: keys,
    duration: Number(durationYears),
    base_holding: {
      period: series[0]?.prev_period ?? null,
      h: series[0]?.h_prev ?? null,
    },
    latest_holding: {
      period: series.at(-1)?.period ?? null,
      h: series.at(-1)?.h_curr ?? null,
    },
    latest: series.at(-1) ?? null,
    totals,
    series,
  };
}

export function validateCustodyDataset(data) {
  if (!data || typeof data !== 'object' || data.schema_version !== 1) {
    throw new Error('custody-residual.json schema_version 无效');
  }
  if (!isFiniteNum(data.default_duration) || data.default_duration <= 0) {
    throw new Error('default_duration 缺失或无效');
  }
  const sources = data.sources || {};
  const sourceKeys = Object.keys(sources);
  if (sourceKeys.length < 3) {
    throw new Error('原始输入数据源元数据不完整');
  }
  for (const k of sourceKeys) {
    const s = sources[k];
    if (!s?.url || !/^[0-9a-f]{64}$/.test(s?.sha256 || '')) {
      throw new Error(`数据源 ${k} 缺少合法 URL 或 64 位 SHA-256`);
    }
  }
  for (const rk of REGION_ORDER) {
    const reg = data.regions?.[rk];
    if (!reg || !Array.isArray(reg.series) || reg.series.length < 12) {
      throw new Error(`单域序列 ${rk} 缺失或不足 12 个月`);
    }
  }
  for (const bk of BASKET_ORDER) {
    const b = data.baskets?.[bk];
    if (!b || !Array.isArray(b.members) || !Array.isArray(b.series) || b.series.length < 12) {
      throw new Error(`组合篮子序列 ${bk} 缺失或不足 12 个月`);
    }
  }
  return data;
}

export async function loadCustodyResidual(dataUrl = DEFAULT_DATA_URL, fetchImpl = globalThis.fetch) {
  const resolved = dataUrl instanceof URL ? dataUrl : new URL(String(dataUrl), import.meta.url);
  const href = resolved.href;
  let bytes;
  try {
    if (typeof fetchImpl === 'function' && !href.startsWith('file:')) {
      const resp = await fetchImpl(href, { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      bytes = new Uint8Array(await resp.arrayBuffer());
    } else if (href.startsWith('file:')) {
      const { readFile } = await import('node:fs/promises');
      bytes = new Uint8Array(await readFile(resolved));
    } else if (typeof fetchImpl === 'function') {
      const resp = await fetchImpl(href, { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      bytes = new Uint8Array(await resp.arrayBuffer());
    } else {
      throw new Error('当前环境无可用 fetch 实现');
    }
  } catch (err) {
    if (href.startsWith('file:')) {
      const { readFile } = await import('node:fs/promises');
      bytes = new Uint8Array(await readFile(resolved));
    } else {
      throw err;
    }
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  const parsed = validateCustodyDataset(JSON.parse(text));
  Object.defineProperty(parsed, RAW_META, {
    value: Object.freeze({ sha256: sha256Bytes(bytes), bytes: bytes.byteLength }),
    enumerable: false,
    configurable: true,
  });
  return parsed;
}

export function verifyCustodyResidualIntegrity(data, obs = null) {
  validateCustodyDataset(data);
  const meta = data?.[RAW_META] || null;
  const datasetSha = meta?.sha256 || sha256Canonical(data);
  const t5Sha = data.sources?.tic_table5?.sha256 || null;
  const t1Sha = data.sources?.tic_table1?.sha256 || null;
  const obsT5Sha = obs?.sources?.tic_holdings?.sha256 || null;
  const obsT1Sha = obs?.sources?.tic_transactions?.sha256 || null;
  const t5Match = obsT5Sha ? t5Sha === obsT5Sha : null;
  const t1Match = obsT1Sha ? t1Sha === obsT1Sha : null;

  let maxIdentityErr = 0;
  for (const rk of REGION_ORDER) {
    const dec = decomposeCustodySeries(data.regions[rk].series, data.default_duration);
    for (const r of dec) {
      maxIdentityErr = Math.max(maxIdentityErr, Math.abs(r.identity_error));
    }
  }
  let maxBasketDiff = 0;
  for (const bk of BASKET_ORDER) {
    const bSpec = data.baskets[bk];
    const rebuilt = buildCustodyBasket(data.regions, bSpec.members, data.default_duration);
    const stored = decomposeCustodySeries(bSpec.series, data.default_duration);
    for (let i = 0; i < stored.length; i++) {
      maxBasketDiff = Math.max(
        maxBasketDiff,
        Math.abs(rebuilt.series[i].dh - stored[i].dh),
        Math.abs(rebuilt.series[i].t_ust - stored[i].t_ust),
        Math.abs(rebuilt.series[i].valuation - stored[i].valuation),
        Math.abs(rebuilt.series[i].residual - stored[i].residual)
      );
    }
  }

  return {
    ok: maxIdentityErr < 1e-9 && maxBasketDiff < 1e-9 && t5Match !== false && t1Match !== false,
    dataset_sha256: datasetSha,
    max_identity_error: maxIdentityErr,
    max_basket_additivity_diff: maxBasketDiff,
    tic_table5_sha256: t5Sha,
    tic_table1_sha256: t1Sha,
    obs_table5_match: t5Match,
    obs_table1_match: t1Match,
  };
}

function resolveEntity(data, key, durationYears) {
  if (data.baskets?.[key]) {
    const b = data.baskets[key];
    const computed = buildCustodyBasket(data.regions, b.members, durationYears);
    return {
      key: b.key,
      kind: 'basket',
      name: b.name,
      short_name: b.short_name || b.name,
      role: b.role,
      members: b.members,
      series: computed.series,
      totals: computed.totals,
    };
  }
  if (data.regions?.[key]) {
    const r = data.regions[key];
    const series = decomposeCustodySeries(r.series, durationYears);
    return {
      key: r.key,
      kind: 'region',
      name: r.full_name || r.name,
      short_name: r.short_name || r.name,
      role: r.role,
      members: [r.key],
      series,
      totals: summarizeCustodySeries(series),
    };
  }
  throw new RangeError(`Unknown custody region/basket key: ${key}`);
}

function csvEscape(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCustodyCSV(data, state = {}) {
  validateCustodyDataset(data);
  const primaryKey = state.primaryKey || data.default_view?.primary_key || 'cnhk_belu';
  const compareKey = state.compareKey ?? data.default_view?.compare_key ?? 'cnhk';
  const duration = isFiniteNum(state.durationYears) ? state.durationYears : data.default_duration;

  const primary = resolveEntity(data, primaryKey, duration);
  const compare = compareKey && compareKey !== 'none' ? resolveEntity(data, compareKey, duration) : null;
  const integrity = verifyCustodyResidualIntegrity(data);

  const cols = [
    'period',
    'entity_key',
    'entity_name',
    'duration_years',
    'h_prev_yi_usd',
    'h_curr_yi_usd',
    'dh_yi_usd',
    't_ust_lt_net_yi_usd',
    'y_prev_pct',
    'y_curr_pct',
    'dy_bp',
    'valuation_yi_usd',
    'residual_yi_usd',
    'residual_low_d35_yi_usd',
    'residual_high_d65_yi_usd',
    'compare_key',
    'compare_residual_yi_usd',
    'tic_table5_sha256',
    'tic_table1_sha256',
    'dataset_sha256',
  ];

  const lines = [cols.join(',')];
  primary.series.forEach((r, idx) => {
    const cmpR = compare ? compare.series[idx]?.residual : null;
    lines.push([
      r.period,
      primary.key,
      primary.name,
      duration.toFixed(1),
      r.h_prev.toFixed(2),
      r.h_curr.toFixed(2),
      r.dh.toFixed(2),
      r.t_ust.toFixed(2),
      fmtNum(r.y_prev, 3),
      fmtNum(r.y_curr, 3),
      r.dy_bp.toFixed(1),
      r.valuation.toFixed(4),
      r.residual.toFixed(4),
      r.residual_band[0].toFixed(4),
      r.residual_band[1].toFixed(4),
      compare ? compare.key : '',
      isFiniteNum(cmpR) ? cmpR.toFixed(4) : '',
      integrity.tic_table5_sha256,
      integrity.tic_table1_sha256,
      integrity.dataset_sha256,
    ].map(csvEscape).join(','));
  });
  return '\ufeff' + lines.join('\r\n');
}

export function exportCustodyJSON(data, state = {}, obs = null) {
  validateCustodyDataset(data);
  const primaryKey = state.primaryKey || data.default_view?.primary_key || 'cnhk_belu';
  const compareKey = state.compareKey ?? data.default_view?.compare_key ?? 'cnhk';
  const duration = isFiniteNum(state.durationYears) ? state.durationYears : data.default_duration;

  const primary = resolveEntity(data, primaryKey, duration);
  const compare = compareKey && compareKey !== 'none' ? resolveEntity(data, compareKey, duration) : null;
  const integrity = verifyCustodyResidualIntegrity(data, obs);

  const records = primary.series.map((r, idx) => ({
    period: r.period,
    prev_period: r.prev_period,
    h_prev: r.h_prev,
    h_curr: r.h_curr,
    dh: r.dh,
    t_ust: r.t_ust,
    y_prev: r.y_prev,
    y_curr: r.y_curr,
    dy_bp: r.dy_bp,
    valuation: cleanDec(r.valuation, 6),
    residual: cleanDec(r.residual, 6),
    residual_sensitivity_band_35_65: [cleanDec(r.residual_band[0], 6), cleanDec(r.residual_band[1], 6)],
    compare_residual: compare ? cleanDec(compare.series[idx].residual, 6) : null,
  }));

  const payloadSha = sha256Canonical(records);
  return JSON.stringify({
    schema_version: 1,
    module: 'custody-residual-v28',
    unit: '亿美元',
    generated_at: data.generated_at,
    parameters: {
      primary_key: primary.key,
      primary_name: primary.name,
      members: primary.members,
      compare_key: compare ? compare.key : null,
      duration_years: duration,
      sensitivity_band_years: [SENSITIVITY_LOW, SENSITIVITY_HIGH],
    },
    integrity: {
      ...integrity,
      export_payload_sha256: payloadSha,
    },
    sources: data.sources,
    academic_boundary: data.academic_boundary,
    totals: {
      dh: primary.totals.dh,
      t_ust: primary.totals.t_ust,
      valuation: cleanDec(primary.totals.valuation, 6),
      residual: cleanDec(primary.totals.residual, 6),
      residual_sensitivity_band_35_65: [
        cleanDec(primary.totals.residual_band[0], 6),
        cleanDec(primary.totals.residual_band[1], 6),
      ],
    },
    records,
  }, null, 2);
}

function triggerBrowserDownload(doc, content, filename, mime) {
  const win = doc?.defaultView || globalThis;
  if (typeof win.Blob !== 'function' || !win.URL?.createObjectURL || !doc?.createElement) {
    return { filename, mime, bytes: content.length };
  }
  const blob = new win.Blob([content], { type: mime });
  const url = win.URL.createObjectURL(blob);
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  (doc.body || doc.documentElement)?.appendChild?.(a);
  a.click?.();
  a.remove?.();
  setTimeout(() => win.URL.revokeObjectURL?.(url), 1000);
  return { filename, mime, bytes: content.length };
}

function normalizeRenderOptions(opts) {
  if (!opts) return {};
  if (typeof opts === 'string' || opts instanceof URL) {
    return { dataUrl: opts };
  }
  if (typeof opts === 'object') {
    if (opts.sources && opts.nowcast && !opts.dataUrl && !opts.data) {
      return { obs: opts };
    }
    return opts;
  }
  return {};
}

function buildInteractiveDOM(doc, data, options) {
  const obs = options.obs || null;
  const state = {
    primaryKey: options.defaultKey || data.default_view?.primary_key || 'cnhk_belu',
    compareKey: options.defaultCompare ?? data.default_view?.compare_key ?? 'cnhk',
    durationYears: isFiniteNum(options.durationYears) ? options.durationYears : data.default_duration,
    focusIndex: (data.window?.periods?.length || 12) - 1,
  };

  const el = (tag, cls = '', text = '') => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };

  const svgEl = (tag, attrs = {}) => {
    const node = doc.createElementNS ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
    return node;
  };

  const wrap = el('div', 'cr-wrap');
  wrap.dataset.custodyReady = '1';

  // Live polite announcer for keyboard navigation & screen readers
  const srLive = el('div', 'cr-sr-only');
  srLive.setAttribute('aria-live', 'polite');
  srLive.setAttribute('role', 'status');
  wrap.appendChild(srLive);

  // 1) Mirror phenomenon banner highlighting 2026-09 CN+HK vs Belgium/Luxembourg/Cayman
  const mirrorBanner = el('div', 'cr-mirror-banner');
  const mirrorLead = el('div', 'cr-mirror-lead');
  const mirrorBadges = el('div', 'cr-mirror-badges');
  mirrorBanner.append(mirrorLead, mirrorBadges);
  wrap.appendChild(mirrorBanner);

  // 2) Controls: Segmented region/basket switcher + Effective duration slider
  const controls = el('div', 'cr-controls');
  const switcherGroup = el('div', 'cr-switcher-group');

  const basketRow = el('div', 'cr-group-row');
  basketRow.appendChild(el('span', 'cr-group-label', '广义托管篮子：'));
  const basketSeg = el('div', 'cr-seg');
  basketSeg.setAttribute('role', 'tablist');
  basketSeg.setAttribute('aria-label', '广义托管篮子选择');

  const regionRow = el('div', 'cr-group-row');
  regionRow.appendChild(el('span', 'cr-group-label', '单域口径明细：'));
  const regionSeg = el('div', 'cr-seg');
  regionSeg.setAttribute('role', 'tablist');
  regionSeg.setAttribute('aria-label', '单域托管地区选择');

  const allButtons = new Map();
  const makeSegButton = (key, label, isBasket) => {
    const btn = el('button', `cr-seg-btn${isBasket ? ' is-basket' : ''}`, label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.dataset.custodyKey = key;
    btn.addEventListener('click', () => {
      if (state.primaryKey === key) return;
      const prevPrimary = state.primaryKey;
      state.primaryKey = key;
      if (state.compareKey === key) {
        state.compareKey = key === 'cnhk' ? 'cnhk_belu' : prevPrimary === key ? 'cnhk' : 'cnhk';
        compareSelect.value = state.compareKey;
      }
      refresh(true);
    });
    allButtons.set(key, btn);
    return btn;
  };

  for (const bk of BASKET_ORDER) {
    const b = data.baskets[bk];
    basketSeg.appendChild(makeSegButton(bk, b.short_name || b.name, true));
  }
  for (const rk of REGION_ORDER) {
    const r = data.regions[rk];
    regionSeg.appendChild(makeSegButton(rk, r.short_name || r.name, false));
  }
  basketRow.appendChild(basketSeg);
  regionRow.appendChild(regionSeg);

  const compareRow = el('div', 'cr-compare-row');
  const compareLabel = el('label', '', '同图虚线对照残差：');
  compareLabel.setAttribute('for', 'custody-compare-select');
  const compareSelect = el('select', 'cr-compare-select');
  compareSelect.id = 'custody-compare-select';
  compareSelect.setAttribute('aria-label', '同图对照残差口径');

  const compareOptions = [
    ['cnhk', '中港合计（CN+HK）残差'],
    ['cnhk_belu', '中港+比卢篮子（CN+HK+BE+LU）残差'],
    ['cnhk_offshore6', '广义六地篮子（+UK+KY）残差'],
    ['be', '比利时·Euroclear 单域残差'],
    ['ky', '开曼群岛·离岸基金单域残差'],
    ['cn', '中国内地单域残差'],
    ['none', '不叠加对照虚线'],
  ];
  for (const [val, txt] of compareOptions) {
    const opt = el('option', '', txt);
    opt.value = val;
    compareSelect.appendChild(opt);
  }
  compareSelect.value = state.compareKey;
  compareSelect.addEventListener('change', () => {
    state.compareKey = compareSelect.value;
    refresh(true);
  });
  compareRow.append(compareLabel, compareSelect);
  switcherGroup.append(basketRow, regionRow, compareRow);

  // Duration slider box
  const durBox = el('div', 'cr-duration-box');
  const durHead = el('div', 'cr-duration-head');
  const durLabel = el('label', '', '有效久期 D_eff（中长期美债组合重估锚）');
  durLabel.setAttribute('for', 'custody-duration-slider');
  const durValWrap = el('div', 'cr-duration-val');
  const durReadout = el('span', 'cr-duration-readout');
  const durReset = el('button', 'cr-reset-btn', '重置 5.2 年');
  durReset.type = 'button';
  durReset.dataset.custodyAction = 'reset-duration';
  durValWrap.append(durReadout, durReset);
  durHead.append(durLabel, durValWrap);

  const slider = el('input', 'cr-duration-slider');
  slider.type = 'range';
  slider.id = 'custody-duration-slider';
  slider.min = String(DURATION_SLIDER.min);
  slider.max = String(DURATION_SLIDER.max);
  slider.step = String(DURATION_SLIDER.step);
  slider.value = String(state.durationYears);
  slider.setAttribute('aria-label', '有效久期 D_eff（年）');

  const durTicks = el('div', 'cr-duration-ticks');
  for (const t of ['3.0y', '3.5y(下界)', '5.2y(默认)', '6.5y(上界)', '7.0y']) {
    durTicks.appendChild(el('span', '', t));
  }
  const durNote = el('div', 'cr-duration-note');

  const onDurationInput = () => {
    const next = Number(slider.value);
    if (Number.isFinite(next) && next >= DURATION_SLIDER.min && next <= DURATION_SLIDER.max) {
      state.durationYears = cleanDec(next, 2);
      refresh(true);
    }
  };
  slider.addEventListener('input', onDurationInput);
  slider.addEventListener('change', onDurationInput);
  durReset.addEventListener('click', () => {
    state.durationYears = DEFAULT_DURATION;
    slider.value = String(DEFAULT_DURATION);
    refresh(true);
  });

  durBox.append(durHead, slider, durTicks, durNote);
  controls.append(switcherGroup, durBox);
  wrap.appendChild(controls);

  // 3) 4 KPI Cards for focused month & 12m window
  const kpiGrid = el('div', 'cr-kpi-grid');
  wrap.appendChild(kpiGrid);

  // 4) Interactive 3-color grouped bar + line SVG chart
  const chartCard = el('div', 'cr-chart-card');
  const chartTop = el('div', 'cr-chart-top');
  const legend = el('div', 'cr-legend');
  const legendDefs = [
    ['cr-swatch', 'background:var(--blue,#2563eb)', '表 1 长期美债净买卖 T_UST'],
    ['cr-swatch', 'background:var(--amber,#d97706)', '久期价格重估 V(D)'],
    ['cr-swatch', 'background:var(--cyan,#0d9488)', '估值剥离残差 R(D)（含 [3.5,6.5] 误差线）'],
    ['cr-swatch is-line', '', '表 5 名义存量月变动 ΔH'],
  ];
  for (const [cls, styleStr, txt] of legendDefs) {
    const item = el('span', 'cr-legend-item');
    const sw = el('i', cls);
    if (styleStr) sw.setAttribute('style', styleStr);
    item.append(sw, txt);
    legend.appendChild(item);
  }
  const cmpLegendItem = el('span', 'cr-legend-item');
  const cmpSw = el('i', 'cr-swatch is-dashed');
  const cmpLegendText = el('span', '');
  cmpLegendItem.append(cmpSw, cmpLegendText);
  legend.appendChild(cmpLegendItem);

  const kbdHint = el('span', 'cr-kbd-hint', '悬停柱体或聚焦后按 ← / → 键逐月检视');
  chartTop.append(legend, kbdHint);

  const chartStage = el('div', 'cr-chart-stage');
  chartStage.setAttribute('tabindex', '0');
  chartStage.setAttribute('role', 'group');
  chartStage.setAttribute('aria-label', '美债存量变动三元拆解月度交互图表，按左右方向键切换月份');

  const tooltipBar = el('div', 'cr-tooltip-bar');
  chartStage.addEventListener('keydown', (ev) => {
    const len = data.window?.periods?.length || 12;
    if (ev.key === 'ArrowLeft') {
      ev.preventDefault?.();
      state.focusIndex = Math.max(0, state.focusIndex - 1);
      refresh(true);
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault?.();
      state.focusIndex = Math.min(len - 1, state.focusIndex + 1);
      refresh(true);
    } else if (ev.key === 'Home') {
      ev.preventDefault?.();
      state.focusIndex = 0;
      refresh(true);
    } else if (ev.key === 'End') {
      ev.preventDefault?.();
      state.focusIndex = len - 1;
      refresh(true);
    }
  });

  chartCard.append(chartTop, chartStage, tooltipBar);
  wrap.appendChild(chartCard);

  // 5) Monthly reconciliation table + CSV / SHA-256 JSON export
  const tableSection = el('div', 'cr-table-section');
  const tableHead = el('div', 'cr-table-head');
  const tableTitle = el('div', 'cr-table-title');
  const tableActions = el('div', 'cr-table-actions');

  const btnCsv = el('button', 'cr-export-btn', '↓ 导出对账明细 CSV');
  btnCsv.type = 'button';
  btnCsv.dataset.custodyAction = 'export-csv';
  const btnJson = el('button', 'cr-export-btn', '↓ 导出带 SHA-256 元数据 JSON');
  btnJson.type = 'button';
  btnJson.dataset.custodyAction = 'export-json';

  btnCsv.addEventListener('click', () => {
    const csvText = exportCustodyCSV(data, state);
    const fname = `custody-residual-${state.primaryKey}-D${state.durationYears.toFixed(1)}.csv`;
    const res = triggerBrowserDownload(doc, csvText, fname, 'text/csv;charset=utf-8');
    options.onExport?.({ format: 'csv', content: csvText, ...res });
  });

  btnJson.addEventListener('click', () => {
    const jsonText = exportCustodyJSON(data, state, obs);
    const fname = `custody-residual-${state.primaryKey}-D${state.durationYears.toFixed(1)}-sha256.json`;
    const res = triggerBrowserDownload(doc, jsonText, fname, 'application/json;charset=utf-8');
    options.onExport?.({ format: 'json', content: jsonText, ...res });
  });

  tableActions.append(btnCsv, btnJson);
  tableHead.append(tableTitle, tableActions);

  const tableScroll = el('div', 'cr-table-scroll');
  const tbl = el('table', 'cr-table');
  const thead = el('thead');
  const tbody = el('tbody');
  const tfoot = el('tfoot');
  tbl.append(thead, tbody, tfoot);
  tableScroll.appendChild(tbl);
  tableSection.append(tableHead, tableScroll);
  wrap.appendChild(tableSection);

  // 6) Academic boundary note + SHA-256 provenance strip
  const boundary = el('aside', 'cr-boundary');
  boundary.setAttribute('aria-label', '托管残差学术口径与归因边界说明');
  const bTitle = el('div', 'cr-boundary-title', '严谨学术边界：残差 R_{i,t}(D) 包含什么、不能直接指认什么？');
  const bList = el('ul');
  const bItems = [
    '短期国库券（T-Bills）口径差：TIC 表 5 存量 H_{i,t} 覆盖长期附息国债与短期国库券，而表 1 净买卖 T^{UST}_{i,t} 仅统计长期国债（Bonds & Notes）；短期国库券净增减与到期不续作会直接进入残差 R_{i,t}(D)。',
    '真实久期异质性与曲线非平行移动：线性久期近似 V_{i,t}(D) = -D·(Δy_t/100)·H_{i,t-1} 基于月末 5Y/10Y 平价收益率均值；各经济体真实组合久期偏离与凸性效应留存于残差，故须同步审视 [3.5, 6.5] 年久期敏感性区间。',
    '跨托管地转托管与非单一主权指认铁律：TIC 遵循首次跨境交易对手/托管地原则（比利时 Euroclear、卢森堡 Clearstream、伦敦、开曼均汇聚全球多国官方与私人对冲基金头寸）。中港负残差与比/卢/开曼正残差的镜像收敛仅作为“跨托管中心重分配与短债轮动异动线索”，严禁直接指认为单一主权或官方账户的净买卖金额。',
  ];
  for (const txt of bItems) {
    bList.appendChild(el('li', '', txt));
  }
  boundary.append(bTitle, bList);

  const provenance = el('div', 'cr-provenance');
  provenance.appendChild(el('span', '', '原始官方输入 SHA-256 校验锚：'));
  for (const src of Object.values(data.sources || {})) {
    const chip = el('span', 'cr-sha-chip', `${src.id}: ${shortSha(src.sha256)}`);
    chip.title = `${src.name}\nURL: ${src.url}\nSHA-256: ${src.sha256}`;
    provenance.appendChild(chip);
  }
  wrap.append(boundary, provenance);

  function renderMirrorCallout(dur) {
    const cnhk = resolveEntity(data, 'cnhk', dur);
    const belu = resolveEntity(data, 'cnhk_belu', dur);
    const be = resolveEntity(data, 'be', dur);
    const ky = resolveEntity(data, 'ky', dur);

    const mCnhk = cnhk.series.at(-1);
    const mBelu = belu.series.at(-1);
    const mBe = be.series.at(-1);
    const mKy = ky.series.at(-1);

    mirrorLead.replaceChildren();
    const titleStrong = el('strong', '', `${mCnhk.period} 跨枢纽镜像对照（D_eff = ${dur.toFixed(1)} 年）：`);
    const bodySpan = el(
      'span',
      '',
      `中港名义美债存量单月下降 ${fmtSigned(mCnhk.dh, 1)} 亿美元，但表 1 长期美债实际为净买入 ${fmtSigned(mCnhk.t_ust, 2)} 亿，收益率上行 +${mCnhk.dy_bp.toFixed(0)}bp 带来价格重估 ${fmtSigned(mCnhk.valuation, 2)} 亿，剥离后中港残差为 ${fmtSigned(mCnhk.residual, 2)} 亿；同期比利时 Euroclear（ΔH ${fmtSigned(mBe.dh, 1)} / 残差 ${fmtSigned(mBe.residual, 2)} 亿）与开曼群岛（ΔH ${fmtSigned(mKy.dh, 1)} / 残差 ${fmtSigned(mKy.residual, 2)} 亿）同步正向上升，合并「中港+比卢」后残差收敛至 ${fmtSigned(mBelu.residual, 2)} 亿美元。`
    );
    mirrorLead.append(titleStrong, bodySpan);

    mirrorBadges.replaceChildren(
      el('span', 'cr-pill is-neg', `中港 ${mCnhk.period} 残差 ${fmtSigned(mCnhk.residual, 1)} 亿`),
      el('span', 'cr-pill is-pos', `比利时 Euroclear 残差 ${fmtSigned(mBe.residual, 1)} 亿`),
      el('span', 'cr-pill is-pos', `开曼离岸基金残差 ${fmtSigned(mKy.residual, 1)} 亿`),
      el('span', 'cr-pill is-pos', `中港+比卢合并残差 ${fmtSigned(mBelu.residual, 1)} 亿`)
    );
  }

  function renderSVGChart(primary, compare) {
    const rows = primary.series;
    const cmpRows = compare ? compare.series : null;
    const n = rows.length;
    const W = 920;
    const H = 320;
    const padL = 62;
    const padR = 20;
    const padT = 22;
    const padB = 42;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    let minV = 0;
    let maxV = 0;
    rows.forEach((r, i) => {
      for (const v of [r.t_ust, r.valuation, r.residual, r.dh, r.residual_band[0], r.residual_band[1]]) {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      if (cmpRows && isFiniteNum(cmpRows[i]?.residual)) {
        minV = Math.min(minV, cmpRows[i].residual);
        maxV = Math.max(maxV, cmpRows[i].residual);
      }
    });
    const span = Math.max(50, maxV - minV);
    const yMin = minV - span * 0.1;
    const yMax = maxV + span * 0.1;
    const yScale = (v) => padT + ((yMax - v) / (yMax - yMin)) * plotH;
    const yZero = yScale(0);
    const stepX = plotW / n;

    const svg = svgEl('svg', {
      class: 'cr-svg',
      viewBox: `0 0 ${W} ${H}`,
      role: 'img',
      'aria-label': `${primary.name} 月度存量变动、净交易、久期重估与估值剥离残差图`,
    });

    // Horizontal grid & Y ticks
    const tickCount = 5;
    for (let t = 0; t <= tickCount; t++) {
      const val = yMin + ((yMax - yMin) * t) / tickCount;
      const py = yScale(val);
      svg.appendChild(svgEl('line', {
        x1: padL,
        x2: W - padR,
        y1: py.toFixed(1),
        y2: py.toFixed(1),
        stroke: 'var(--grid-stroke, #e5ecf5)',
        'stroke-width': 1,
      }));
      const lbl = svgEl('text', {
        x: padL - 8,
        y: (py + 4).toFixed(1),
        'text-anchor': 'end',
        fill: 'var(--axis-text, #4a5f7d)',
        'font-size': 11,
        'font-family': 'var(--mono, monospace)',
      });
      lbl.textContent = Math.round(val).toString();
      svg.appendChild(lbl);
    }

    // Focused month highlight band
    const focusIdx = Math.min(Math.max(0, state.focusIndex), n - 1);
    svg.appendChild(svgEl('rect', {
      class: 'cr-cursor-band',
      x: (padL + focusIdx * stepX + 2).toFixed(1),
      y: padT,
      width: Math.max(8, stepX - 4).toFixed(1),
      height: plotH,
      rx: 5,
    }));

    // Zero baseline
    svg.appendChild(svgEl('line', {
      x1: padL,
      x2: W - padR,
      y1: yZero.toFixed(1),
      y2: yZero.toFixed(1),
      stroke: 'var(--zero-stroke, #94a7c0)',
      'stroke-width': 1.4,
    }));

    // 3-color grouped bars + [3.5, 6.5] sensitivity whisker on Residual bar
    const groupW = stepX * 0.74;
    const barW = Math.max(4, (groupW - 4) / 3);
    const dhPoints = [];
    const cmpPoints = [];

    rows.forEach((r, i) => {
      const cx = padL + (i + 0.5) * stepX;
      const xStart = cx - groupW / 2;

      const bars = [
        { val: r.t_ust, fill: 'var(--blue, #2563eb)', off: 0 },
        { val: r.valuation, fill: 'var(--amber, #d97706)', off: barW + 2 },
        { val: r.residual, fill: 'var(--cyan, #0d9488)', off: 2 * (barW + 2) },
      ];

      for (const b of bars) {
        const yVal = yScale(b.val);
        const top = Math.min(yZero, yVal);
        const h = Math.max(1.2, Math.abs(yVal - yZero));
        svg.appendChild(svgEl('rect', {
          x: (xStart + b.off).toFixed(1),
          y: top.toFixed(1),
          width: barW.toFixed(1),
          height: h.toFixed(1),
          rx: 1.5,
          fill: b.fill,
          opacity: i === focusIdx ? '1' : '0.86',
        }));
      }

      // Sensitivity whisker [3.5, 6.5] on residual bar
      const resBarCx = xStart + 2 * (barW + 2) + barW / 2;
      const yLow = yScale(r.residual_band[0]);
      const yHigh = yScale(r.residual_band[1]);
      svg.appendChild(svgEl('line', {
        x1: resBarCx.toFixed(1),
        x2: resBarCx.toFixed(1),
        y1: yHigh.toFixed(1),
        y2: yLow.toFixed(1),
        stroke: 'var(--text-2, #2d415e)',
        'stroke-width': 1.2,
      }));
      for (const yCap of [yHigh, yLow]) {
        svg.appendChild(svgEl('line', {
          x1: (resBarCx - 3).toFixed(1),
          x2: (resBarCx + 3).toFixed(1),
          y1: yCap.toFixed(1),
          y2: yCap.toFixed(1),
          stroke: 'var(--text-2, #2d415e)',
          'stroke-width': 1.2,
        }));
      }

      dhPoints.push([cx, yScale(r.dh)]);
      if (cmpRows && isFiniteNum(cmpRows[i]?.residual)) {
        cmpPoints.push([cx, yScale(cmpRows[i].residual)]);
      }

      // X-axis period label
      const xLbl = svgEl('text', {
        x: cx.toFixed(1),
        y: (H - 14).toFixed(1),
        'text-anchor': 'middle',
        fill: i === focusIdx ? 'var(--blue, #2563eb)' : 'var(--axis-text, #4a5f7d)',
        'font-size': 11,
        'font-weight': i === focusIdx ? '700' : '500',
        'font-family': 'var(--mono, monospace)',
      });
      xLbl.textContent = r.period.slice(2);
      svg.appendChild(xLbl);
    });

    // Comparison residual dashed line
    if (cmpPoints.length > 1) {
      svg.appendChild(svgEl('path', {
        d: cmpPoints.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
        fill: 'none',
        stroke: 'var(--purple, #7c3aed)',
        'stroke-width': 2,
        'stroke-dasharray': '5 4',
      }));
      cmpPoints.forEach(([x, y], idx) => {
        svg.appendChild(svgEl('circle', {
          cx: x.toFixed(1),
          cy: y.toFixed(1),
          r: idx === focusIdx ? 4.2 : 2.8,
          fill: 'var(--purple, #7c3aed)',
        }));
      });
    }

    // Nominal holdings change ΔH solid polyline + markers
    if (dhPoints.length > 1) {
      svg.appendChild(svgEl('path', {
        d: dhPoints.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
        fill: 'none',
        stroke: 'var(--text, #0f1f38)',
        'stroke-width': 2.2,
      }));
      dhPoints.forEach(([x, y], idx) => {
        svg.appendChild(svgEl('circle', {
          cx: x.toFixed(1),
          cy: y.toFixed(1),
          r: idx === focusIdx ? 4.6 : 3.1,
          fill: idx === focusIdx ? 'var(--blue, #2563eb)' : 'var(--panel, #ffffff)',
          stroke: 'var(--text, #0f1f38)',
          'stroke-width': 1.8,
        }));
      });
    }

    // Interactive column hit areas for pointer hover & click
    rows.forEach((r, i) => {
      const hit = svgEl('rect', {
        class: 'cr-hit-col',
        x: (padL + i * stepX).toFixed(1),
        y: padT,
        width: stepX.toFixed(1),
        height: (plotH + 24).toFixed(1),
        'data-period': r.period,
      });
      const activate = () => {
        if (state.focusIndex !== i) {
          state.focusIndex = i;
          refresh(true);
        }
      };
      hit.addEventListener('mouseenter', activate);
      hit.addEventListener('click', activate);
      svg.appendChild(hit);
    });

    chartStage.replaceChildren(svg);
  }

  function refresh(announce = false) {
    const dur = state.durationYears;
    const primary = resolveEntity(data, state.primaryKey, dur);
    const compare = state.compareKey && state.compareKey !== 'none'
      ? resolveEntity(data, state.compareKey, dur)
      : null;

    // Update segmented button active states
    for (const [k, btn] of allButtons.entries()) {
      const active = k === state.primaryKey;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    durReadout.textContent = `D_eff = ${dur.toFixed(1)} 年`;
    const focusIdx = Math.min(Math.max(0, state.focusIndex), primary.series.length - 1);
    const fRow = primary.series[focusIdx];
    const cmpRow = compare ? compare.series[focusIdx] : null;

    durNote.textContent =
      `当前检视月 ${fRow.period}（基准收益率 Δy = ${fmtSigned(fRow.dy_bp, 1)} bp）：` +
      `D ∈ [3.5, 6.5] 年下重估区间 [${fmtSigned(fRow.valuation_band[0], 1)}, ${fmtSigned(fRow.valuation_band[1], 1)}] 亿，` +
      `残差敏感性区间 [${fmtSigned(fRow.residual_band[0], 1)}, ${fmtSigned(fRow.residual_band[1], 1)}] 亿美元。`;

    renderMirrorCallout(dur);

    // Update 4 KPI cards
    kpiGrid.replaceChildren();
    const kpiSpecs = [
      {
        label: `${fRow.period} 表 5 名义存量变动 ΔH`,
        val: `${fmtSigned(fRow.dh, 1)} 亿`,
        cls: fRow.dh >= 0 ? 'is-cyan' : 'is-red',
        sub: `月末存量 ${fmtNum(fRow.h_prev, 1)} → ${fmtNum(fRow.h_curr, 1)} 亿美元`,
      },
      {
        label: `${fRow.period} 表 1 长期美债净买卖 T_UST`,
        val: `${fmtSigned(fRow.t_ust, 2)} 亿`,
        cls: 'is-blue',
        sub: `12 个月累计净买卖 ${fmtSigned(primary.totals.t_ust, 2)} 亿美元`,
      },
      {
        label: `${fRow.period} 久期价格重估 V(${dur.toFixed(1)}y)`,
        val: `${fmtSigned(fRow.valuation, 2)} 亿`,
        cls: 'is-amber',
        sub: `[3.5, 6.5]y 区间：[${fmtSigned(fRow.valuation_band[0], 1)}, ${fmtSigned(fRow.valuation_band[1], 1)}] 亿`,
      },
      {
        label: `${fRow.period} 估值剥离残差 R(${dur.toFixed(1)}y)`,
        val: `${fmtSigned(fRow.residual, 2)} 亿`,
        cls: fRow.residual >= 0 ? 'is-cyan' : 'is-red',
        sub: `[3.5, 6.5]y 区间：[${fmtSigned(fRow.residual_band[0], 1)}, ${fmtSigned(fRow.residual_band[1], 1)}] 亿`,
      },
    ];
    for (const k of kpiSpecs) {
      const card = el('div', 'cr-kpi');
      card.append(
        el('div', 'cr-kpi-label', k.label),
        el('div', `cr-kpi-value ${k.cls}`, k.val),
        el('div', 'cr-kpi-sub', k.sub)
      );
      kpiGrid.appendChild(card);
    }

    // Legend & SVG chart
    cmpLegendItem.hidden = !compare;
    if (compare) {
      cmpLegendText.textContent = `对照：${compare.short_name}残差 R(D)`;
    }
    renderSVGChart(primary, compare);

    // Tooltip bar + aria-live readout
    tooltipBar.replaceChildren();
    const ttTitle = el('strong', '', `${primary.name} · ${fRow.period}（月末 ${fRow.quote_date || fRow.period}）`);
    const ttMetrics = el('div', 'cr-tooltip-metrics');
    const metricTexts = [
      `ΔH = ${fmtSigned(fRow.dh, 2)}`,
      `T_UST = ${fmtSigned(fRow.t_ust, 2)}`,
      `V(${dur.toFixed(1)}y) = ${fmtSigned(fRow.valuation, 2)}`,
      `R(${dur.toFixed(1)}y) = ${fmtSigned(fRow.residual, 2)} [${fmtSigned(fRow.residual_band[0], 1)}, ${fmtSigned(fRow.residual_band[1], 1)}]`,
      `y = ${fmtNum(fRow.y_curr, 3)}% (${fmtSigned(fRow.dy_bp, 1)}bp)`,
    ];
    if (cmpRow) {
      metricTexts.push(`${compare.short_name} R = ${fmtSigned(cmpRow.residual, 2)}`);
    }
    for (const mTxt of metricTexts) {
      ttMetrics.appendChild(el('span', '', mTxt));
    }
    tooltipBar.append(ttTitle, ttMetrics);

    if (announce) {
      srLive.textContent =
        `${primary.name} ${fRow.period}（有效久期 ${dur.toFixed(1)} 年）：` +
        `名义持仓变动 ${fmtSigned(fRow.dh, 1)} 亿美元，` +
        `长期美债净买卖 ${fmtSigned(fRow.t_ust, 2)} 亿，` +
        `价格重估 ${fmtSigned(fRow.valuation, 2)} 亿，` +
        `估值剥离残差 ${fmtSigned(fRow.residual, 2)} 亿美元（3.5 至 6.5 年久期敏感性区间 ${fmtSigned(fRow.residual_band[0], 1)} 至 ${fmtSigned(fRow.residual_band[1], 1)} 亿）。`;
    }

    // Monthly reconciliation table (chronological newest-first for quick audit, with 12m footer)
    tableTitle.textContent = `${primary.name} 月度存量—净买卖—久期重估—残差对账表（单位：亿美元 · D_eff = ${dur.toFixed(1)} 年）`;
    thead.replaceChildren();
    const headTr = el('tr');
    const headers = [
      '统计月',
      '上月末存量 H_{t-1}',
      '月末存量 H_t',
      '存量变动 ΔH_t',
      '基准利率 y_t (Δbp)',
      '长期美债净买 T_UST',
      `价格重估 V(${dur.toFixed(1)}y)`,
      `剥离残差 R(${dur.toFixed(1)}y)`,
      '残差 [3.5, 6.5]y 区间',
    ];
    if (compare) headers.push(`对照：${compare.short_name} R`);
    for (const hTxt of headers) {
      headTr.appendChild(el('th', '', hTxt));
    }
    thead.appendChild(headTr);

    tbody.replaceChildren();
    const numCls = (v) => (v > 0.005 ? 'cr-num-pos' : v < -0.005 ? 'cr-num-neg' : 'cr-num-neutral');

    for (let idx = primary.series.length - 1; idx >= 0; idx--) {
      const r = primary.series[idx];
      const tr = el('tr', idx === focusIdx ? 'is-focused' : '');
      tr.dataset.period = r.period;
      tr.addEventListener('click', () => {
        state.focusIndex = idx;
        refresh(true);
      });

      const cells = [
        ['', r.period],
        ['cr-num-neutral', fmtNum(r.h_prev, 1)],
        ['cr-num-neutral', fmtNum(r.h_curr, 1)],
        [numCls(r.dh), fmtSigned(r.dh, 1)],
        ['cr-num-neutral', `${fmtNum(r.y_curr, 3)}% (${fmtSigned(r.dy_bp, 1)})`],
        [numCls(r.t_ust), fmtSigned(r.t_ust, 2)],
        [numCls(r.valuation), fmtSigned(r.valuation, 2)],
        [numCls(r.residual), fmtSigned(r.residual, 2)],
        ['cr-num-neutral', `[${fmtSigned(r.residual_band[0], 1)}, ${fmtSigned(r.residual_band[1], 1)}]`],
      ];
      if (compare) {
        const cr = compare.series[idx].residual;
        cells.push([numCls(cr), fmtSigned(cr, 2)]);
      }
      for (const [cCls, cTxt] of cells) {
        tr.appendChild(el('td', cCls, cTxt));
      }
      tbody.appendChild(tr);
    }

    tfoot.replaceChildren();
    const footTr = el('tr');
    const tot = primary.totals;
    const footCells = [
      ['', `12 个月合计 (${tot.start_period}→${tot.end_period})`],
      ['cr-num-neutral', fmtNum(tot.base_h, 1)],
      ['cr-num-neutral', fmtNum(tot.latest_h, 1)],
      [numCls(tot.dh), fmtSigned(tot.dh, 1)],
      ['cr-num-neutral', '累计流量/重估'],
      [numCls(tot.t_ust), fmtSigned(tot.t_ust, 2)],
      [numCls(tot.valuation), fmtSigned(tot.valuation, 2)],
      [numCls(tot.residual), fmtSigned(tot.residual, 2)],
      ['cr-num-neutral', `[${fmtSigned(tot.residual_band[0], 1)}, ${fmtSigned(tot.residual_band[1], 1)}]`],
    ];
    if (compare) {
      footCells.push([numCls(compare.totals.residual), fmtSigned(compare.totals.residual, 2)]);
    }
    for (const [cCls, cTxt] of footCells) {
      footTr.appendChild(el('td', cCls, cTxt));
    }
    tfoot.appendChild(footTr);
  }

  refresh(false);
  return { root: wrap, state, refresh };
}

/**
 * Render the Custody Valuation-Stripped Residual & Broad Custody Baskets panel into `container`.
 */
export async function renderCustodyResidual(container, opts = {}) {
  if (!container?.ownerDocument || typeof container.replaceChildren !== 'function') {
    throw new TypeError('renderCustodyResidual requires a valid DOM container element');
  }
  const options = normalizeRenderOptions(opts);
  const doc = container.ownerDocument;
  const token = Symbol('custodyMount');
  mounts.set(container, token);

  const loading = doc.createElement('p');
  loading.setAttribute('role', 'status');
  loading.textContent = '正在加载 TIC 表 5 / 表 1 托管估值剥离残差序列…';
  container.replaceChildren(loading);

  try {
    const data = options.data
      ? validateCustodyDataset(options.data)
      : await loadCustodyResidual(options.dataUrl || DEFAULT_DATA_URL, options.fetchImpl);
    if (mounts.get(container) !== token) return null;
    const view = buildInteractiveDOM(doc, data, options);
    container.replaceChildren(view.root);
    return { data, ...view };
  } catch (err) {
    if (mounts.get(container) !== token) return null;
    const alert = doc.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.textContent = `托管残差模块加载或校验失败，拒绝展示未经核验的替代值：${err?.message || err}`;
    container.replaceChildren(alert);
    throw err;
  }
}
