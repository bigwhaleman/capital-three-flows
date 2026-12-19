import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SCHEMA = 'three-flows-forecast-ledger';
export const SCHEMA_VERSION = 1;
export const RECORD_TYPES = new Set([
  'source',
  'series_snapshot',
  'coverage_snapshot',
  'release_calendar',
  'forecast',
  'outcome',
  'outcome_revision',
  'forecast_revision'
]);

export function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function computeRecordHash(record) {
  const copy = { ...record };
  delete copy.record_sha256;
  return sha256Hex(canonicalize(copy));
}

export function computeConfigHash(ledger) {
  return sha256Hex(canonicalize({
    schema: ledger.schema,
    schema_version: ledger.schema_version,
    ledger_id: ledger.ledger_id,
    created_at: ledger.created_at,
    scope: ledger.scope,
    rolling_protocol: ledger.rolling_protocol
  }));
}

export function readLedger(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeLedgerAtomic(file, ledger) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

export function verifyChain(ledger) {
  const errors = [];
  const records = ledger?.records;
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, errors: ['records 必须是非空数组'], head: null };
  }
  let prev = null;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const where = `records[${i}] (${r?.record_id || '?'})`;
    if (!r || typeof r !== 'object') {
      errors.push(`${where}: 不是对象`);
      continue;
    }
    if (r.prev_record_sha256 !== prev) {
      errors.push(`${where}: prev_record_sha256 与上一条链头不一致`);
    }
    const expected = computeRecordHash(r);
    if (r.record_sha256 !== expected) {
      errors.push(`${where}: record_sha256 不匹配（记录被修改或哈希算法不一致）`);
    }
    prev = r.record_sha256;
  }
  if (ledger.hash?.head_record_sha256 !== prev) {
    errors.push('hash.head_record_sha256 与记录链头不一致');
  }
  return { ok: errors.length === 0, errors, head: prev };
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isIsoDate(v) {
  return isNonEmptyString(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));
}

function isIsoDateTime(v) {
  return isNonEmptyString(v) && Number.isFinite(Date.parse(v));
}

export function validateLedger(ledger, options = {}) {
  const errors = [];
  const warnings = [];
  if (!ledger || typeof ledger !== 'object') return { ok: false, errors: ['账本不是对象'], warnings };
  if (ledger.schema !== SCHEMA) errors.push(`schema 必须为 ${SCHEMA}`);
  if (ledger.schema_version !== SCHEMA_VERSION) errors.push(`schema_version 必须为 ${SCHEMA_VERSION}`);
  if (!isNonEmptyString(ledger.ledger_id)) errors.push('ledger_id 缺失');
  if (!isIsoDateTime(ledger.created_at)) errors.push('created_at 无效');
  if (!isIsoDateTime(ledger.last_appended_at)) errors.push('last_appended_at 无效');
  if (ledger.hash?.algorithm !== 'sha256') errors.push('hash.algorithm 必须为 sha256');
  const chain = verifyChain(ledger);
  errors.push(...chain.errors);
  if (!ledger.config_sha256 || ledger.config_sha256 !== computeConfigHash(ledger)) {
    errors.push('config_sha256 不匹配（schema/ledger_id/created_at/scope/rolling_protocol 被修改）');
  }
  if (!ledger.scope?.target_series?.id) errors.push('scope.target_series.id 缺失');
  if (!Array.isArray(ledger.rolling_protocol?.steps) || ledger.rolling_protocol.steps.length === 0) {
    errors.push('rolling_protocol.steps 缺失');
  }

  const ids = new Set();
  const records = ledger.records || [];
  for (const [i, r] of records.entries()) {
    const where = `records[${i}] (${r?.record_id || '?'})`;
    if (!RECORD_TYPES.has(r.record_type)) errors.push(`${where}: 未知 record_type ${r.record_type}`);
    if (!isNonEmptyString(r.record_id)) errors.push(`${where}: record_id 缺失`);
    else if (ids.has(r.record_id)) errors.push(`${where}: record_id 重复`);
    else ids.add(r.record_id);
    if (!isIsoDateTime(r.captured_at)) warnings.push(`${where}: captured_at 缺失或无效`);
    if (!isIsoDateTime(r.first_seen_at)) warnings.push(`${where}: first_seen_at 缺失或无效`);
  }

  const sourceIds = new Set(records.filter((r) => r.record_type === 'source').map((r) => r.source_id));
  for (const r of records) {
    const where = `record ${r.record_id}`;
    if (r.record_type === 'source') {
      if (!isNonEmptyString(r.source_id)) errors.push(`${where}: source_id 缺失`);
      if (!/^[0-9a-f]{64}$/.test(r.sha256 || '')) errors.push(`${where}: sha256 无效`);
      if (!Number.isInteger(r.bytes) || r.bytes < 0) errors.push(`${where}: bytes 无效`);
      if (r.bundled_path && !isNonEmptyString(r.bundled_path)) errors.push(`${where}: bundled_path 无效`);
    }
    if (r.record_type === 'series_snapshot') {
      if (!Array.isArray(r.periods) || r.periods.length === 0) errors.push(`${where}: periods 缺失`);
      for (const p of r.periods || []) {
        if (!isIsoDate(`${p.period}-01`)) errors.push(`${where}: 期间 ${p.period} 无效`);
        if (!isFiniteNumber(p.raw_millions) || !isFiniteNumber(p.value_100m)) errors.push(`${where}: 期间 ${p.period} 数值无效`);
      }
      if (!sourceIds.has(r.source_id)) errors.push(`${where}: source_id 不存在`);
    }
    if (r.record_type === 'coverage_snapshot') {
      if (!isIsoDateTime(r.as_of)) errors.push(`${where}: as_of 无效`);
      if (!Array.isArray(r.target_periods) || r.target_periods.length === 0) errors.push(`${where}: target_periods 缺失`);
    }
    if (r.record_type === 'release_calendar') {
      if (!/^\d{4}-\d{2}$/.test(r.target_period || '')) errors.push(`${where}: target_period 无效`);
      if (!['scheduled', 'not_announced', 'released'].includes(r.status)) errors.push(`${where}: status 无效`);
      if (r.status === 'scheduled' && !isIsoDate(r.scheduled_release_date)) errors.push(`${where}: scheduled 必须有日期`);
      if (r.evidence_source_id && !sourceIds.has(r.evidence_source_id)) errors.push(`${where}: evidence_source_id 不存在`);
      if (r.actual_release_at && !r.actual_source_id) errors.push(`${where}: 有 actual_release_at 必须有 actual_source_id`);
      if (r.actual_source_id && !sourceIds.has(r.actual_source_id)) errors.push(`${where}: actual_source_id 不存在`);
    }
    if (r.record_type === 'forecast') {
      if (!['model', 'benchmark_last', 'benchmark_mean3'].includes(r.method)) errors.push(`${where}: method 无效`);
      if (!/^\d{4}-\d{2}$/.test(r.target_period || '')) errors.push(`${where}: target_period 无效`);
      if (!isFiniteNumber(r.point)) errors.push(`${where}: point 必须是有限数`);
      if (!isNonEmptyString(r.information_set_id)) errors.push(`${where}: information_set_id 缺失`);
      if (!isNonEmptyString(r.cohort_id)) errors.push(`${where}: cohort_id 缺失`);
      if (r.status !== 'frozen') errors.push(`${where}: status 必须为 frozen`);
      if (!isIsoDateTime(r.observed_at)) errors.push(`${where}: observed_at 无效`);
      if (r.published_at !== null && r.published_at !== undefined && !isIsoDateTime(r.published_at)) errors.push(`${where}: published_at 无效`);
      if (!r.input_cutoff?.date || !isIsoDate(r.input_cutoff.date)) errors.push(`${where}: input_cutoff.date 无效`);
      if (r.interval) {
        if (!isFiniteNumber(r.interval.low) || !isFiniteNumber(r.interval.high)) errors.push(`${where}: interval 无效`);
        else if (r.interval.low > r.point || r.point > r.interval.high) errors.push(`${where}: point 不在 interval 内`);
        if (r.interval.level !== 0.8) warnings.push(`${where}: 区间不是 80%`);
      }
      if (r.method !== 'model' && r.interval !== null) errors.push(`${where}: 基准不应带模型区间`);
      if (!r.provenance?.source_id || !sourceIds.has(r.provenance.source_id)) {
        errors.push(`${where}: provenance.source_id 不存在`);
      }
      if (r.provenance?.raw_snapshot_sha256 && !/^[0-9a-f]{64}$/.test(r.provenance.raw_snapshot_sha256)) errors.push(`${where}: raw_snapshot_sha256 无效`);
    }
    if (r.record_type === 'outcome') {
      if (!/^\d{4}-\d{2}$/.test(r.target_period || '')) errors.push(`${where}: target_period 无效`);
      if (!['first_release', 'revision'].includes(r.vintage_type)) errors.push(`${where}: vintage_type 无效`);
      if (!isFiniteNumber(r.actual)) errors.push(`${where}: actual 必须是有限数`);
      if (!isIsoDateTime(r.release_at)) errors.push(`${where}: release_at 无效`);
      if (!sourceIds.has(r.source_id)) errors.push(`${where}: source_id 不存在`);
      if (!/^[0-9a-f]{64}$/.test(r.source_doc_sha256 || '')) errors.push(`${where}: source_doc_sha256 无效`);
      if(r.status==='verified' && r.vintage_type==='first_release'){
        const src=records.find(x=>x.record_type==='source'&&x.source_id===r.source_id);
        const pub=Date.parse(r.release_at), got=Date.parse(r.captured_at), seen=Date.parse(r.first_seen_at), asOf=Math.min(Date.now(),Date.parse(ledger.last_appended_at));
        if(r.target_series_id!==ledger.scope?.target_series?.id || !src || src.sha256!==r.source_doc_sha256)errors.push(where+': 首发序列或原件指纹不一致');
        if(!(pub<=got && pub<=seen && got<=asOf && seen<=asOf))errors.push(where+': 时间顺序不符，不能提前核验首发');
      }
      if (!['verified', 'pending'].includes(r.status)) errors.push(`${where}: status 无效`);
    }
    if (r.record_type === 'outcome_revision') {
      if (!isFiniteNumber(r.actual)) errors.push(`${where}: actual 必须是有限数`);
      if (!isNonEmptyString(r.supersedes_outcome_id)) errors.push(`${where}: supersedes_outcome_id 缺失`);
      if (!sourceIds.has(r.source_id)) errors.push(`${where}: source_id 不存在`);
    }
    if (r.record_type === 'forecast_revision') {
      if (!isNonEmptyString(r.supersedes_forecast_id)) errors.push(`${where}: supersedes_forecast_id 缺失`);
      if (r.evaluation_eligible !== false) errors.push(`${where}: forecast_revision 必须 evaluation_eligible=false`);
      if (!sourceIds.has(r.source_id)) errors.push(`${where}: source_id 不存在`);
    }
  }

  const outcomes = records.filter((r) => r.record_type === 'outcome' && r.vintage_type === 'first_release' && r.status === 'verified');
  const byTarget = new Map();
  for (const o of outcomes) {
    if (byTarget.has(o.target_period)) errors.push(`target ${o.target_period} 存在多条已核验首发 outcome`);
    byTarget.set(o.target_period, o);
  }
  const forecastsByTarget = new Map();
  for (const f of records.filter((r) => r.record_type === 'forecast')) {
    if (!forecastsByTarget.has(f.target_period)) forecastsByTarget.set(f.target_period, []);
    forecastsByTarget.get(f.target_period).push(f);
  }
  for (const [target, o] of byTarget) {
    const list = forecastsByTarget.get(target) || [];
    for (const f of list) {
      const seen = Date.parse(f.first_seen_at);
      const release = Date.parse(o.release_at);
      if (Number.isFinite(seen) && Number.isFinite(release) && seen > release) {
        warnings.push(`target ${target}: ${f.method} 首次可核验晚于首发，评分时应排除`);
      }
    }
  }

  if (options.verifyFiles) {
    const result = verifySourceFiles(ledger, options.ledgerDir || '.');
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }

  return { ok: errors.length === 0, errors, warnings, chainHead: chain.head };
}

export function assertValid(ledger, options = {}) {
  const result = validateLedger(ledger, options);
  if (!result.ok) throw new Error(`账本校验失败：\n- ${result.errors.join('\n- ')}`);
  return result;
}

export function appendRecord(ledger, record, options = {}) {
  assertValid(ledger);
  if (!record || typeof record !== 'object') throw new Error('新记录必须是对象');
  if ('record_sha256' in record || 'prev_record_sha256' in record) {
    throw new Error('新记录不得自带 record_sha256 / prev_record_sha256；脚本会计算');
  }
  if (!RECORD_TYPES.has(record.record_type)) throw new Error(`未知 record_type: ${record.record_type}`);
  if (!isNonEmptyString(record.record_id)) throw new Error('新记录必须有 record_id');
  if (ledger.records.some((r) => r.record_id === record.record_id)) throw new Error(`record_id 已存在：${record.record_id}`);
  const now = options.now || new Date().toISOString();
  const next = structuredClone(ledger);
  const copy = structuredClone(record);
  copy.captured_at = copy.captured_at || now;
  copy.first_seen_at = copy.first_seen_at || now;
  if (copy.record_type === 'forecast' && !copy.registered_at) copy.registered_at = now;
  const prev = next.records.length ? next.records[next.records.length - 1].record_sha256 : null;
  copy.prev_record_sha256 = prev;
  copy.record_sha256 = computeRecordHash(copy);
  next.records.push(copy);
  next.last_appended_at = now;
  next.hash.head_record_sha256 = copy.record_sha256;
  assertValid(next);
  return next;
}

function parseTicGrandTotal(text) {
  const rows = new Map();
  for (const line of text.split(/\r?\n/)) {
    const c = line.split('\t');
    if (c[0] === 'Grand Total' && /^\d{4}-\d{2}$/.test(c[2] || '')) {
      rows.set(c[2], { raw_millions: Number(c[4]), raw_position: Number(c[3]) });
    }
  }
  return rows;
}

export function verifySourceFiles(ledger, ledgerDir) {
  const errors = [];
  const warnings = [];
  const sources = (ledger.records || []).filter((r) => r.record_type === 'source');
  const loaded = new Map();
  for (const s of sources) {
    if (!s.bundled_path) {
      warnings.push(`source ${s.source_id}: 无随包副本，跳过字节校验`);
      continue;
    }
    const file = path.resolve(ledgerDir, s.bundled_path);
    if (!fs.existsSync(file)) {
      errors.push(`source ${s.source_id}: 找不到随包副本 ${s.bundled_path}`);
      continue;
    }
    const buf = fs.readFileSync(file);
    const hash = sha256Hex(buf);
    if (buf.length !== s.bytes) errors.push(`source ${s.source_id}: 字节数 ${buf.length} != ${s.bytes}`);
    if (hash !== s.sha256) errors.push(`source ${s.source_id}: SHA-256 不匹配`);
    loaded.set(s.source_id, { file, buf, text: buf.toString('utf8'), hash, bytes: buf.length });
  }

  const fresh = [...loaded.entries()].find(([id, v]) => id.includes('fresh'));
  if (fresh) {
    try {
      const json = JSON.parse(fresh[1].text);
      const forecastModels = (ledger.records || []).filter(
        (r) => r.record_type === 'forecast' && r.method === 'model' && r.provenance?.source_id === fresh[0]
      );
      for (const f of forecastModels) {
        const month = (json?.nowcast?.months || []).find((m) => m.period === f.target_period);
        if (!month) {
          errors.push(`forecast ${f.record_id}: 原始快照缺少 ${f.target_period}`);
          continue;
        }
        if (f.point !== month.total) errors.push(`forecast ${f.record_id}: point ${f.point} != 原始 total ${month.total}`);
        if (f.interval?.low !== month.total_low80) errors.push(`forecast ${f.record_id}: low != 原始 ${month.total_low80}`);
        if (f.interval?.high !== month.total_high80) errors.push(`forecast ${f.record_id}: high != 原始 ${month.total_high80}`);
        if (Date.parse(f.observed_at) !== Date.parse(json.generated_at)) errors.push(`forecast ${f.record_id}: observed_at 与快照 generated_at 不是同一时刻`);
        if (f.provenance.raw_object_sha256 !== sha256Hex(canonicalize(month))) errors.push(`forecast ${f.record_id}: 原始 month 对象哈希不匹配`);
        if (f.provenance.raw_snapshot_sha256 !== fresh[1].hash) errors.push(`forecast ${f.record_id}: raw_snapshot_sha256 与随包快照不一致`);
      }
      const fingerprint = sha256Hex(canonicalize({
        site_version: json.site_version,
        methodology: json?.nowcast?.methodology,
        validation: json?.nowcast?.validation
      }));
      for (const f of forecastModels) {
        if (f.model?.model_fingerprint_sha256 !== fingerprint) errors.push(`forecast ${f.record_id}: 模型指纹不匹配`);
        if (f.model?.model_version !== json.site_version) warnings.push(`forecast ${f.record_id}: 模型版本 ${f.model?.model_version} 与快照 site_version ${json.site_version} 不同`);
      }
      if (Date.parse(json.generated_at) !== Date.parse('2026-11-30T04:28:33+08:00')) {
        warnings.push(`快照 generated_at 为 ${json.generated_at}，不是登记的 2026-11-30 04:28（北京）`);
      }
    } catch (err) {
      errors.push(`解析 src_fresh 失败：${err.message}`);
    }
  }

  const tic = [...loaded.entries()].find(([id]) => id.includes('tic'));
  if (tic) {
    const rows = parseTicGrandTotal(tic[1].text);
    for (const s of (ledger.records || []).filter((r) => r.record_type === 'series_snapshot')) {
      if (s.source_id !== tic[0]) continue;
      for (const p of s.periods || []) {
        const row = rows.get(p.period);
        if (!row) errors.push(`series ${s.record_id}: 原始表缺少 ${p.period}`);
        else if (row.raw_millions !== p.raw_millions) errors.push(`series ${s.record_id}: ${p.period} ${p.raw_millions} != 原始 ${row.raw_millions}`);
        else if (Math.abs(p.value_100m - p.raw_millions / 100) > 0.050000001) errors.push(`series ${s.record_id}: ${p.period} value_100m 与 raw/100 的 1 位小数舍入不一致`);
      }
    }
    for (const b of (ledger.records || []).filter((r) => r.record_type === 'forecast' && r.method !== 'model' && r.provenance?.source_id === tic[0])) {
      const comps = b.benchmark?.components || [];
      for (const c of comps) {
        const row = rows.get(c.period);
        if (!row) errors.push(`benchmark ${b.record_id}: 原始表缺少 ${c.period}`);
        else if (row.raw_millions !== c.raw_millions) errors.push(`benchmark ${b.record_id}: ${c.period} raw ${c.raw_millions} != 原始 ${row.raw_millions}`);
        if (Math.abs(c.value_100m - c.raw_millions / 100) > 0.050000001) errors.push(`benchmark ${b.record_id}: ${c.period} value_100m 与 raw/100 的 1 位小数舍入不一致`);
      }
      const expected = b.method === 'benchmark_last'
        ? (comps[0]?.value_100m ?? NaN)
        : comps.reduce((a, c) => a + c.value_100m, 0) / comps.length;
      if (!Number.isFinite(expected) || Math.abs(b.point - Math.round(expected * 10) / 10) > 1e-9) {
        errors.push(`benchmark ${b.record_id}: point ${b.point} 与按原始成分计算的 ${Number.isFinite(expected) ? Math.round(expected * 10) / 10 : 'NaN'} 不一致`);
      }
    }
  }

  const release = [...loaded.entries()].find(([id]) => id.includes('release'));
  if (release) {
    const text = release[1].text;
    if (!text.includes('scheduled for December 15, 2026')) errors.push('发布日程：原始新闻稿未找到 12/15 预告');
    if (!text.includes('Treasury International Capital Data for September')) warnings.push('发布日程：原始新闻稿未找到 9 月数据标题');
    for (const cal of (ledger.records || []).filter((r) => r.record_type === 'release_calendar' && r.target_period === '2026-10')) {
      if (cal.evidence_quote && !text.replace(/\s+/g, ' ').includes(cal.evidence_quote.replace(/\s+/g, ' '))) {
        errors.push('发布日程：10 月 evidence_quote 未在原始新闻稿中找到');
      }
      if (cal.scheduled_release_date !== '2026-12-15') errors.push('发布日程：10 月预告日期不是 2026-12-15');
    }
  }

  const archive = [...loaded.entries()].find(([id]) => id.includes('archive'));
  if (archive) {
    try {
      const json = JSON.parse(archive[1].text);
      const row = (json.rows || []).find((r) => r.observation_period === '2026-08' && r.indicator === 'us_nonresident_longterm_purchases');
      if (!row || row.value !== '3007') warnings.push('二次归档：未找到 2026-08 的 3007 二次记录，vintage 候选说明失去依据');
    } catch (err) {
      errors.push(`解析 src_archive 失败：${err.message}`);
    }
  }

  return { errors, warnings, loaded };
}
