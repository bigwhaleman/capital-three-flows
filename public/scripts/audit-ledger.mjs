#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readLedger,
  validateLedger,
  sha256Hex,
  verifyChain,
  computeConfigHash
} from './ledger-lib.mjs';
import { computeScoreboard, summarizeCoverage, recordsOfType } from '../metrics.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name, fallback = null) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
}
const ledgerPath = path.resolve(arg('--ledger', path.join(here, '..', 'data', 'forecast-ledger.json')));
const ledgerDir = path.resolve(arg('--ledger-dir', path.dirname(ledgerPath)));
const sourceRoot = arg('--source-root', null);
const requireOriginals = args.includes('--require-originals');
const jsonOut = args.includes('--json');
const strict = args.includes('--strict');

const ledger = readLedger(ledgerPath);
const result = validateLedger(ledger, { verifyFiles: true, ledgerDir });
const errors = [...result.errors];
const warnings = [...result.warnings];

if (sourceRoot) {
  for (const s of recordsOfType(ledger, 'source')) {
    if (!s.path) continue;
    const file = path.resolve(sourceRoot, s.path);
    if (!fs.existsSync(file)) {
      const msg = `原始来源不存在：${s.path}`;
      if (requireOriginals) errors.push(msg);
      else warnings.push(msg);
      continue;
    }
    const buf = fs.readFileSync(file);
    if (sha256Hex(buf) !== s.sha256) errors.push(`原始来源 SHA 不匹配：${s.path}`);
    if (buf.length !== s.bytes) errors.push(`原始来源字节数不匹配：${s.path}`);
  }
}

const scoreboard = computeScoreboard(ledger);
const coverage = summarizeCoverage(ledger);
const chain = verifyChain(ledger);
if (ledger.config_sha256 !== computeConfigHash(ledger)) errors.push('config_sha256 不一致');

for (const m of scoreboard.methods) {
  if (scoreboard.status !== 'scored' && m.mae !== null) {
    errors.push(`评分状态为待验，但方法 ${m.method} 出现了 MAE；疑似伪造评分`);
  }
  if (scoreboard.status !== 'scored' && m.coverage_pct !== null) {
    errors.push(`评分状态为待验，但方法 ${m.method} 出现了覆盖率；疑似把无样本写成 0% 或其他数值`);
  }
}
const output = {
  ok: errors.length === 0,
  ledger: ledgerPath,
  schema: ledger.schema,
  schema_version: ledger.schema_version,
  records: ledger.records.length,
  chain_ok: chain.ok,
  chain_head: chain.head,
  config_sha256: ledger.config_sha256,
  coverage: {
    forecast_records: coverage.forecast_records,
    target_periods: coverage.target_periods,
    verified_first_release_outcomes: coverage.verified_first_release_outcomes,
    forecast_revisions: coverage.forecast_revisions,
    outcome_revisions: coverage.outcome_revisions
  },
  scoreboard: {
    status: scoreboard.status,
    n_targets_registered: scoreboard.n_targets_registered,
    n_targets_scored: scoreboard.n_targets_scored,
    message: scoreboard.message,
    methods: scoreboard.methods.map((m) => ({
      method: m.method,
      registered: m.registered,
      scored: m.scored,
      mae: m.mae,
      coverage_pct: m.coverage_pct,
      avg_interval_width: m.avg_interval_width
    }))
  },
  frozen: recordsOfType(ledger, 'forecast').map((f) => ({
    target_period: f.target_period,
    method: f.method,
    point: f.point,
    interval: f.interval ? [f.interval.low, f.interval.high] : null,
    first_seen_at: f.first_seen_at,
    timing_class: f.timing_class,
    published_at: f.published_at
  })),
  release_calendar: recordsOfType(ledger, 'release_calendar').map((r) => ({
    target_period: r.target_period,
    status: r.status,
    scheduled_release_date: r.scheduled_release_date,
    actual_status: r.actual_status
  })),
  errors,
  warnings
};

if (jsonOut) {
  console.log(JSON.stringify(output, null, 2));
} else {
  console.log(`账本：${ledgerPath}`);
  console.log(`记录数：${ledger.records.length}；链：${chain.ok ? 'OK' : 'FAIL'}；链头：${chain.head?.slice(0, 16)}…`);
  console.log(`配置哈希：${ledger.config_sha256?.slice(0, 16)}…`);
  console.log(`冻结预测：${coverage.forecast_records} 条 / ${coverage.target_periods.length} 个目标月；已核验首发：${coverage.verified_first_release_outcomes} 条`);
  for (const f of output.frozen) {
    const ci = f.interval ? ` [${f.interval[0]}, ${f.interval[1]}]` : '';
    console.log(`  ${f.target_period} ${f.method}: ${f.point}${ci}（${f.timing_class}）`);
  }
  for (const r of output.release_calendar) {
    console.log(`  发布日程 ${r.target_period}：${r.status}${r.scheduled_release_date ? ` @ ${r.scheduled_release_date}` : ''}；实测 ${r.actual_status}`);
  }
  console.log(`评分：${scoreboard.status}；共同样本 ${scoreboard.n_targets_scored}；${scoreboard.message}`);
  if (warnings.length) {
    console.log(`警告 ${warnings.length} 条：`);
    for (const w of warnings) console.log(`  ! ${w}`);
  }
  if (errors.length) {
    console.log(`错误 ${errors.length} 条：`);
    for (const e of errors) console.log(`  × ${e}`);
  } else {
    console.log('审计通过：哈希链、随包原件、冻结数值、发布日程与待验评分状态一致。');
  }
}

const fail = errors.length > 0 || (strict && warnings.length > 0);
process.exit(fail ? 1 : 0);
