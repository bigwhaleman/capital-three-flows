#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readLedger,
  writeLedgerAtomic,
  appendRecord,
  validateLedger,
  sha256Hex,
  canonicalize
} from './ledger-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name, fallback = null) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
}
const flag = (name) => args.includes(name);

if (flag('--help') || args.length === 0) {
  console.log(`用法：
  node scripts/append-record.mjs --input new-record.json [--ledger data/forecast-ledger.json]
       [--source-root /path/to/session] [--snapshot-file raw.json] [--dry-run] [--mark-verified]

规则：
  - 只追加，不修改既有记录；脚本会重算链哈希并原子写回。
  - forecast 必须提供原始快照文件与哈希；模型记录会逐字段核对 point/区间。
  - outcome 必须提供官方首发原件；--mark-verified 才写入 verified，否则为 pending。
  - 已存在同目标首发 outcome 时，修订请用 outcome_revision，不要重复 first_release。`);
  process.exit(args.length === 0 ? 1 : 0);
}

const ledgerPath = path.resolve(arg('--ledger', path.join(here, '..', 'data', 'forecast-ledger.json')));
const ledgerDir = path.dirname(ledgerPath);
const inputPath = arg('--input');
if (!inputPath) {
  console.error('必须提供 --input record.json');
  process.exit(2);
}
const sourceRoot = arg('--source-root', null);
const snapshotFileArg = arg('--snapshot-file', null);
const dryRun = flag('--dry-run');
const markVerified = flag('--mark-verified');

const ledger = readLedger(ledgerPath);
const current = validateLedger(ledger, { verifyFiles: true, ledgerDir });
if (!current.ok) {
  console.error('现有账本不合法，拒绝追加：');
  for (const e of current.errors) console.error('  ×', e);
  process.exit(1);
}

const record = JSON.parse(fs.readFileSync(path.resolve(inputPath), 'utf8'));
if (!record.record_type) {
  console.error('新记录缺少 record_type');
  process.exit(2);
}

function resolveFile(p) {
  if (!p) return null;
  if (path.isAbsolute(p)) return p;
  if (snapshotFileArg && record.record_type === 'forecast' && record.method === 'model') return path.resolve(snapshotFileArg);
  if (sourceRoot) return path.resolve(sourceRoot, p);
  return path.resolve(ledgerDir, p);
}

function readFileStrict(p, label) {
  const file = resolveFile(p);
  if (!file || !fs.existsSync(file)) {
    throw new Error(`${label} 文件不存在：${p || '(未提供)'}`);
  }
  const buf = fs.readFileSync(file);
  return { file, buf, sha256: sha256Hex(buf), bytes: buf.length };
}

function parseTicGrandTotal(text) {
  const rows = new Map();
  for (const line of text.split(/\r?\n/)) {
    const c = line.split('\t');
    if (c[0] === 'Grand Total' && /^\d{4}-\d{2}$/.test(c[2] || '')) {
      rows.set(c[2], { raw_millions: Number(c[4]) });
    }
  }
  return rows;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function checkForecast(rec) {
  if (!rec.target_period || !rec.method) throw new Error('forecast 缺少 target_period 或 method');
  if (!rec.provenance?.raw_snapshot_path && rec.method === 'model') throw new Error('模型 forecast 缺少 provenance.raw_snapshot_path');
  if (rec.method === 'model') {
    const snap = readFileStrict(rec.provenance.raw_snapshot_path, '模型原始快照');
    if (rec.provenance.raw_snapshot_sha256 && rec.provenance.raw_snapshot_sha256 !== snap.sha256) {
      throw new Error(`模型快照 SHA 不匹配：${snap.sha256} != ${rec.provenance.raw_snapshot_sha256}`);
    }
    rec.provenance.raw_snapshot_sha256 = snap.sha256;
    const json = JSON.parse(snap.buf.toString('utf8'));
    const month = (json?.nowcast?.months || []).find((m) => m.period === rec.target_period);
    if (!month) throw new Error(`快照中找不到 ${rec.target_period}`);
    if (rec.point !== month.total) throw new Error(`point ${rec.point} != 快照 total ${month.total}`);
    if (rec.interval?.low !== month.total_low80) throw new Error(`区间下限 ${rec.interval?.low} != ${month.total_low80}`);
    if (rec.interval?.high !== month.total_high80) throw new Error(`区间上限 ${rec.interval?.high} != ${month.total_high80}`);
    rec.observed_at = rec.observed_at || json.generated_at;
    rec.provenance.raw_object_sha256 = sha256Hex(canonicalize(month));
    rec.provenance.source_id = rec.provenance.source_id || 'src_fresh_20261130';
    rec.model = rec.model || {};
    rec.model.model_fingerprint_sha256 = rec.model.model_fingerprint_sha256 || sha256Hex(canonicalize({
      site_version: json.site_version,
      methodology: json?.nowcast?.methodology,
      validation: json?.nowcast?.validation
    }));
    rec.model.model_version = rec.model.model_version || json.site_version;
  } else {
    if (rec.interval !== null && rec.interval !== undefined) throw new Error('基准 forecast 不得带预测区间');
    rec.interval = null;
    rec.interval_status = 'not_applicable';
    const basisPath = rec.provenance?.raw_snapshot_path;
    if (!basisPath) throw new Error('基准 forecast 缺少 provenance.raw_snapshot_path（TIC 表 1）');
    const basis = readFileStrict(basisPath, 'TIC 原始表');
    const rows = parseTicGrandTotal(basis.buf.toString('utf8'));
    const components = rec.benchmark?.components || [];
    if (!components.length) throw new Error('基准 forecast 缺少 benchmark.components');
    for (const c of components) {
      const row = rows.get(c.period);
      if (!row) throw new Error(`TIC 表找不到 ${c.period}`);
      if (row.raw_millions !== c.raw_millions) throw new Error(`${c.period} raw ${c.raw_millions} != TIC ${row.raw_millions}`);
      c.value_100m = row.raw_millions / 100;
    }
    const expected = rec.method === 'benchmark_last'
      ? components[0].value_100m
      : components.reduce((a, c) => a + c.value_100m, 0) / components.length;
    if (Math.abs(rec.point - round1(expected)) > 1e-9) {
      throw new Error(`基准点估 ${rec.point} 与按原始表计算 ${round1(expected)} 不一致`);
    }
    rec.point_unrounded = expected;
    rec.provenance.source_id = rec.provenance.source_id || 'src_tic_20261130';
  }
  if (!rec.first_seen_at) throw new Error('forecast 必须提供 first_seen_at（首次可核验时间）');
  if (rec.published_at === undefined) rec.published_at = null;
}

function checkOutcome(rec) {
  if (!rec.target_period) throw new Error('outcome 缺少 target_period');
  if (!['first_release', 'revision'].includes(rec.vintage_type)) throw new Error('vintage_type 必须是 first_release 或 revision');
  const docPath = rec.source_file || rec.source_path;
  if (!docPath) throw new Error('outcome 必须提供官方原件 source_file');
  const doc = readFileStrict(docPath, '首发原件');
  rec.source_doc_sha256 = doc.sha256;
  delete rec.source_file;
  delete rec.source_path;
  rec.source_id = rec.source_id || null;
  if (!rec.source_id) throw new Error('outcome 必须提供 source_id，并先用 source 记录登记原件');
  const src = ledger.records.find((s) => s.record_type === 'source' && s.source_id === rec.source_id);
  if (!src) throw new Error(`source_id 不存在：${rec.source_id}`);
  if (src.sha256 !== doc.sha256) {
    throw new Error(`outcome 原件 SHA 与 source 记录不一致：${doc.sha256} != ${src.sha256}；请先追加 source 记录`);
  }
  if (!rec.release_at) throw new Error('outcome 必须提供 release_at（官方发布时间）');
  rec.status = markVerified ? 'verified' : 'pending';
  if (rec.vintage_type === 'first_release') {
    const existing = ledger.records.find((r) => r.record_type === 'outcome' && r.vintage_type === 'first_release' && r.target_period === rec.target_period);
    if (existing) throw new Error(`target ${rec.target_period} 已有 first_release outcome；修订请用 outcome_revision`);
  }
}

function checkSource(rec) {
  if (!rec.source_file) throw new Error('source 记录必须提供 source_file');
  const file = readFileStrict(rec.source_file, '来源原件');
  rec.bytes = file.bytes;
  rec.sha256 = file.sha256;
  delete rec.source_file;
}

try {
  if (record.record_type === 'source') checkSource(record);
  else if (record.record_type === 'forecast') checkForecast(record);
  else if (record.record_type === 'outcome') checkOutcome(record);
  else if (record.record_type === 'outcome_revision') {
    if (!record.supersedes_outcome_id) throw new Error('outcome_revision 必须 supersedes_outcome_id');
    if (!ledger.records.some((r) => r.record_id === record.supersedes_outcome_id)) throw new Error('被修订的 outcome 不存在');
    if (!record.source_id) throw new Error('outcome_revision 必须提供 source_id');
    if (!record.release_at) throw new Error('outcome_revision 必须提供 release_at');
  } else if (record.record_type === 'forecast_revision') {
    if (!record.supersedes_forecast_id) throw new Error('forecast_revision 必须 supersedes_forecast_id');
    if (!ledger.records.some((r) => r.record_id === record.supersedes_forecast_id)) throw new Error('被修订的 forecast 不存在');
    record.evaluation_eligible = false;
  }

  const next = appendRecord(ledger, record);
  const added = next.records[next.records.length - 1];
  if (dryRun) {
    console.log(JSON.stringify({ dry_run: true, added, next_head: next.hash.head_record_sha256 }, null, 2));
    process.exit(0);
  }
  writeLedgerAtomic(ledgerPath, next);
  console.log(`已追加 ${added.record_id}（${added.record_type}）`);
  console.log(`链头：${next.hash.head_record_sha256}`);
  console.log(`记录数：${next.records.length}`);
} catch (err) {
  console.error(`追加失败：${err.message}`);
  process.exit(1);
}
