// Static research evidence ledger (V2.7). All asset paths are relative to this module, not the mount page.
import { sha256Bytes, sha256Canonical } from './metrics.mjs';

export const LEDGER_STYLE_ID = 'three-flows-ledger-part-styles';

const asset = (path) => new URL(path, import.meta.url);
const jsonUrl = asset('./data/evidence-ledger.json');
const codes = ['99990', '99991', '99996'];
const names = ['外国官方', '外国非官方', '全球外国居民合计'];
const fields = [
  ['total', '长期证券合计'],
  ['treasury', '长期国债'],
  ['agency', '机构债'],
  ['corporate', '公司及其他债'],
  ['equity', '股票']
];
const hosts = new Set(['home.treasury.gov', 'ticdata.treasury.gov', 'api.imf.org', 'www.safe.gov.cn', 'www.news.cn', 'www.cet.com.cn']);
const mounts = new WeakMap();
const RAW_META = Symbol('threeFlowsEvidenceRawMeta');

const n2 = new Intl.NumberFormat('zh-CN', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (n) => (Number.isFinite(n) ? n2.format(n) : '缺测');
const dateBJ = (s) => {
  const d = new Date(s);
  return !s || !Number.isFinite(+d)
    ? '未记录'
    : new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      }).format(d) + ' 北京时间';
};
const shortHash = (h) => (typeof h === 'string' && h.length >= 12 ? `${h.slice(0, 12)}…` : '—');

const LEDGER_CSS = `
.ledger-stack{display:flex;flex-direction:column;gap:14px;min-width:0}
.lg-verify-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;padding:10px 13px;border-radius:10px;border:1px solid var(--cyan-border,#a7f3d0);background:var(--cyan-bg,#ecfdf5);color:var(--text,#0f1f38);font-size:12px;line-height:1.55}
.lg-verify-bar.is-warn{border-color:var(--amber-border,#fde68a);background:var(--amber-bg,#fffbeb)}
.lg-verify-bar.is-bad{border-color:var(--red-border,#fecdd3);background:var(--red-bg,#fff1f2)}
.lg-verify-items{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-width:0}
.lg-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;border:1px solid var(--line-strong,#c6d4e7);background:var(--panel,#fff);color:var(--text-2,#334766);font-size:11.5px;font-weight:600;max-width:100%;overflow-wrap:anywhere}
.lg-pill.ok{border-color:var(--cyan-border,#a7f3d0);color:var(--cyan,#0d9488)}
.lg-pill.warn{border-color:var(--amber-border,#fde68a);color:var(--amber,#d97706)}
.lg-pill.bad{border-color:var(--red-border,#fecdd3);color:var(--red,#e11d48)}
.lg-toolbar{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:10px 14px;padding:11px 13px;border-radius:10px;border:1px solid var(--line,#dde6f2);background:var(--panel-alt,#f8fafd)}
.lg-filters{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 12px;min-width:0;flex:1 1 320px}
.lg-field{display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:var(--muted,#607491);min-width:0}
.lg-field select,.lg-field input{min-height:34px;padding:4px 9px;border:1px solid var(--line-strong,#c6d4e7);border-radius:7px;background:var(--panel,#fff);color:var(--text,#0f1f38);font-size:12.5px;max-width:100%}
.lg-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.lg-btn{min-height:34px;padding:5px 11px;border-radius:7px;border:1px solid var(--line-strong,#c6d4e7);background:var(--panel,#fff);color:var(--blue,#2563eb);font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
.lg-btn:hover{background:var(--bg-soft,#edf2f9);border-color:var(--blue,#2563eb)}
.lg-btn.quiet{color:var(--text-2,#334766);font-weight:500}
.lg-filter-meta{font-size:11.5px;color:var(--muted,#607491);width:100%}
.ledger-stack .table-scroll{width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
.ledger-stack table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.ledger-stack th,.ledger-stack td{padding:7px 9px;border-bottom:1px solid var(--line,#dde6f2);text-align:left;vertical-align:top}
.ledger-stack th.num,.ledger-stack td.num{text-align:right;white-space:nowrap;font-family:var(--mono,monospace);font-size:12.5px}
.lg-sha{font-family:var(--mono,monospace);font-size:11.5px;padding:1px 5px;border-radius:4px;background:var(--panel-alt,#f8fafd);border:1px solid var(--line,#dde6f2);word-break:break-all}
.lg-src-tag{display:inline-block;margin-right:6px;padding:1px 6px;border-radius:5px;font-size:11px;font-weight:600;border:1px solid var(--line,#dde6f2);background:var(--panel-alt,#f8fafd);color:var(--muted,#607491)}
.lg-src-tag.ok{border-color:var(--cyan-border,#a7f3d0);background:var(--cyan-bg,#ecfdf5);color:var(--cyan,#0d9488)}
.lg-src-tag.warn{border-color:var(--amber-border,#fde68a);background:var(--amber-bg,#fffbeb);color:var(--amber,#d97706)}
.lg-month-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:8px 0}
.lg-month-bar select{min-height:34px;padding:4px 9px;border-radius:7px;border:1px solid var(--line-strong,#c6d4e7);background:var(--panel,#fff);color:var(--text,#0f1f38)}
.lg-empty{padding:10px 12px;border-radius:8px;border:1px dashed var(--line-strong,#c6d4e7);color:var(--muted,#607491);font-size:12.5px;margin:8px 0}
@media (max-width:640px){
  .lg-toolbar,.lg-verify-bar{padding:9px 10px}
  .lg-filters{flex-direction:column;align-items:stretch}
  .lg-field select,.lg-field input{width:100%}
  .lg-actions{width:100%}
  .lg-actions .lg-btn{flex:1 1 auto;text-align:center}
  .ledger-stack th,.ledger-stack td{padding:6px 6px;font-size:12px}
}
`;

function ensureStyles(doc) {
  const head = doc?.head || doc?.body || doc?.documentElement;
  if (!head || typeof doc.createElement !== 'function') return;
  const existing = typeof doc.getElementById === 'function' ? doc.getElementById(LEDGER_STYLE_ID) : null;
  if (existing) return;
  const style = doc.createElement('style');
  style.id = LEDGER_STYLE_ID;
  style.textContent = LEDGER_CSS;
  head.appendChild(style);
}

function publicURL(s) {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.has(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

function guard(ok) {
  if (!ok) throw new Error('账本字段、期别或金额校验未通过');
}

function series(x, key, rx, allowEmpty = false) {
  guard(x?.unit === '亿美元' && Array.isArray(x[key]) && (allowEmpty || x[key].length > 0));
  let prev = '';
  for (const r of x[key]) {
    guard(rx.test(r.period) && r.period > prev);
    prev = r.period;
  }
  guard(x.latest_period === (prev || null));
}

function validate(d) {
  guard(d?.schema_version === 1 && d.auto_refresh === false && d.sources);
  const month = /^\d{4}-(?:0[1-9]|1[0-2])$/;
  series(d.US, 'months', month);
  series(d.CN?.portfolio, 'quarters', /^\d{4}-Q[1-4]$/);
  series(d.CN?.bank, 'months', month, true);
  for (const r of d.US.months) {
    for (const c of codes) {
      const a = r.actors?.[c];
      guard(Number.isInteger(a?.line) && a.line > 0 && fields.every(([f]) => Number.isFinite(a.net?.[f]) && Number.isFinite(a.holdings?.[f])));
      for (const [k] of fields) guard(Math.abs(r.actors['99990'].net[k] + r.actors['99991'].net[k] - r.actors['99996'].net[k]) < 0.000001);
    }
  }
  for (const r of d.CN.portfolio.quarters) {
    guard(
      [r.asset_acquisition, r.liability_incurrence, r.net_inflow].every(Number.isFinite) &&
      Math.abs(r.liability_incurrence - r.asset_acquisition - r.net_inflow) < 0.000001
    );
  }
  for (const r of d.CN.bank.months) {
    guard(
      [r.receipts, r.payments, r.net_receipts].every(Number.isFinite) &&
      r.payments >= 0 &&
      r.receipts >= 0 &&
      r.receipts - r.payments === r.net_receipts &&
      Array.isArray(r.source_ids) &&
      r.source_ids.length &&
      r.source_ids.every((k) => d.sources[k])
    );
  }
  guard(d.sources[d.US.source_id] && d.sources[d.CN.portfolio.source_id] && Array.isArray(d.CN.archive?.rows));
  return d;
}

export async function loadLedger(url = jsonUrl) {
  const href = url instanceof URL ? url.href : String(url);
  let bytes;
  try {
    const r = await fetch(href, { cache: 'no-cache' });
    if (!r.ok) throw new Error('账本文件读取失败：HTTP ' + r.status);
    bytes = new Uint8Array(await r.arrayBuffer());
  } catch (err) {
    if (href.startsWith('file:')) {
      const { readFile } = await import('node:fs/promises');
      bytes = new Uint8Array(await readFile(new URL(href)));
    } else {
      throw err;
    }
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  const data = validate(JSON.parse(text));
  Object.defineProperty(data, RAW_META, {
    value: Object.freeze({ sha256: sha256Bytes(bytes), bytes: bytes.byteLength }),
    enumerable: false,
    configurable: true
  });
  return data;
}

// Safe home-card extraction. The three periods and evidence classes are intentionally independent.
export function ledgerHeadline(d) {
  validate(d);
  const u = d.US.months.at(-1), q = d.CN.portfolio.quarters.at(-1), b = d.CN.bank.months.at(-1);
  return {
    US: {
      period: u.period,
      official: u.actors['99990'].net.total,
      nonofficial: u.actors['99991'].net.total,
      total: u.actors['99996'].net.total,
      source: d.sources[d.US.source_id]
    },
    CN: {
      portfolio: { ...q, source: d.sources[d.CN.portfolio.source_id] },
      bank: b ? { ...b, primary: d.sources[b.primary_source_id], evidence: b.source_ids.map((k) => d.sources[k]) } : null
    },
    unit: '亿美元',
    auto_refresh: false
  };
}

/** 校验本版证据账的字节哈希、分项恒等式及与主站观测快照的 TIC 源指纹一致性。 */
export function verifyEvidenceIntegrity(d, obs = null, rawMeta = null) {
  validate(d);
  const meta = rawMeta || d?.[RAW_META] || null;
  const ledgerSha = meta?.sha256 || sha256Canonical(d);
  const ledgerBytes = meta?.bytes ?? null;
  const ticSha = d.sources?.[d.US.source_id]?.sha256 || null;
  const obsTicSha = obs?.sources?.tic_transactions?.sha256 || null;
  const ticCrossMatch = obsTicSha ? ticSha === obsTicSha : null;
  const gzSources = Object.entries(d.sources || {})
    .filter(([, s]) => /^[0-9a-f]{64}$/.test(s?.sha256 || ''))
    .map(([id, s]) => ({
      source_id: id,
      name: s.name,
      sha256: s.sha256,
      representation: s.representation || 'full',
      status: s.status
    }));
  const ok = Boolean(ticCrossMatch !== false && /^[0-9a-f]{64}$/.test(ledgerSha));
  return {
    ok,
    ledger_sha256: ledgerSha,
    ledger_bytes: ledgerBytes,
    digest_basis: meta?.sha256 ? 'raw_file_bytes' : 'canonical_json',
    additivity_ok: true,
    us_months: d.US.months.length,
    cn_quarters: d.CN.portfolio.quarters.length,
    cn_bank_months: d.CN.bank.months.length,
    tic_sha256: ticSha,
    obs_tic_sha256: obsTicSha,
    tic_cross_match: ticCrossMatch,
    gz_sources: gzSources
  };
}

function normalizeFilters(raw = {}) {
  const scope = ['all', 'us_tic', 'cn_bop', 'cn_bank', 'archive'].includes(raw.scope) ? raw.scope : 'all';
  const win = ['all', '12', '24'].includes(String(raw.window)) ? String(raw.window) : 'all';
  const query = typeof raw.query === 'string' ? raw.query.trim() : '';
  const usMonth = typeof raw.usMonth === 'string' && /^\d{4}-\d{2}$/.test(raw.usMonth) ? raw.usMonth : null;
  return { scope, window: win, query, usMonth };
}

function applyWindow(arr, win) {
  if (win === '12') return arr.slice(-12);
  if (win === '24') return arr.slice(-24);
  return arr;
}

/** 按范围、时间窗口与检索词提取标准化可导出记录（严禁跨账本合并相加）。 */
export function filterEvidenceRecords(d, rawFilters = {}) {
  validate(d);
  const f = normalizeFilters(rawFilters);
  const q = f.query.toLowerCase();
  const rows = [];
  const matchRow = (r) => {
    if (!q) return true;
    return [r.account_book, r.jurisdiction, r.period, r.actor_or_item, r.metric, String(r.value ?? ''), r.source_id]
      .some((x) => String(x || '').toLowerCase().includes(q));
  };

  if (f.scope === 'all' || f.scope === 'us_tic') {
    const ticSrc = d.sources[d.US.source_id] || {};
    const usMonths = applyWindow(d.US.months, f.window);
    for (const m of [...usMonths].reverse()) {
      codes.forEach((code, idx) => {
        const actor = m.actors[code];
        for (const [fieldKey, fieldName] of fields) {
          const isSelectedMonth = f.usMonth ? m.period === f.usMonth : m.period === d.US.latest_period;
          if (fieldKey !== 'total' && !isSelectedMonth && f.scope === 'all' && !q) continue;
          const netRow = {
            account_book: 'us_tic_table1_net',
            jurisdiction: '美国',
            period: m.period,
            frequency: 'month',
            code_or_id: code,
            actor_or_item: `${names[idx]} (${code})`,
            metric: `${fieldName}·月度净买卖`,
            value: actor.net[fieldKey],
            unit: '亿美元',
            source_id: d.US.source_id,
            source_sha256: ticSrc.sha256 || '',
            source_line: actor.line,
            evidence_status: ticSrc.status || 'ok',
            scope_note: 'TIC 表1 月度长期证券净交易（正=外国居民净买入）；非全口径资本流入，不能识别中美双边直连'
          };
          if (matchRow(netRow)) rows.push(netRow);
          if (isSelectedMonth) {
            const posRow = {
              account_book: 'us_tic_table1_holdings',
              jurisdiction: '美国',
              period: m.period,
              frequency: 'month_end',
              code_or_id: code,
              actor_or_item: `${names[idx]} (${code})`,
              metric: `${fieldName}·月末持仓存量`,
              value: actor.holdings[fieldKey],
              unit: '亿美元',
              source_id: d.US.source_id,
              source_sha256: ticSrc.sha256 || '',
              source_line: actor.line,
              evidence_status: ticSrc.status || 'ok',
              scope_note: 'TIC 表1 月末存量（*_pos），受价格重估等非交易因素影响，持仓差额不等于净买卖'
            };
            if (matchRow(posRow)) rows.push(posRow);
          }
        }
      });
    }
  }

  if (f.scope === 'all' || f.scope === 'cn_bop') {
    const imfSrc = d.sources[d.CN.portfolio.source_id] || {};
    const qtrs = applyWindow(d.CN.portfolio.quarters, f.window);
    for (const r of [...qtrs].reverse()) {
      for (const [metricKey, label] of [
        ['asset_acquisition', '对外证券投资资产净获得（净增持为正）'],
        ['liability_incurrence', '来华证券投资负债净发生（净增加为正）'],
        ['net_inflow', '证券投资净流入（负债净发生−资产净获得）']
      ]) {
        const item = {
          account_book: 'cn_bop_portfolio_quarterly',
          jurisdiction: '中国内地',
          period: r.period,
          frequency: 'quarter',
          code_or_id: metricKey,
          actor_or_item: '国际收支证券投资（居民口径）',
          metric: label,
          value: r[metricKey],
          unit: '亿美元',
          source_id: d.CN.portfolio.source_id,
          source_sha256: imfSrc.sha256 || '',
          source_line: r.source_lines?.[metricKey] ?? r.source_lines?.assets_minus_liabilities ?? null,
          evidence_status: imfSrc.status || 'ok',
          scope_note: 'IMF BOP 季度居民对全球证券投资交易；保留季度原值，不折算月均，不能对减美国 TIC'
        };
        if (matchRow(item)) rows.push(item);
      }
    }
  }

  if (f.scope === 'all' || f.scope === 'cn_bank') {
    const bMonths = applyWindow(d.CN.bank.months, f.window);
    for (const r of [...bMonths].reverse()) {
      const shaList = r.source_ids.map((id) => d.sources[id]?.sha256).filter(Boolean).join('|');
      for (const [metricKey, label] of [
        ['receipts', '银行代客涉外收入'],
        ['payments', '银行代客对外付款'],
        ['net_receipts', '银行代客涉外收付净额']
      ]) {
        const item = {
          account_book: 'cn_bank_crossborder_monthly',
          jurisdiction: '中国内地',
          period: r.period,
          frequency: 'month',
          code_or_id: metricKey,
          actor_or_item: '非银行部门经银行涉外收付款',
          metric: label,
          value: r[metricKey],
          unit: '亿美元',
          source_id: r.source_ids.join('+'),
          source_sha256: shaList,
          source_line: null,
          evidence_status: r.evidence_level,
          scope_note: '含货物贸易、服务贸易等非证券款项；独立月度收付账，不可当作证券净买入或与 BOP 叠加'
        };
        if (matchRow(item)) rows.push(item);
      }
    }
  }

  if (f.scope === 'all' || f.scope === 'archive') {
    const archSha = d.sources.archive?.sha256 || '';
    const allArch = [...(d.US.archive?.rows || []), ...(d.CN.archive?.rows || [])];
    for (const r of allArch) {
      const numVal = Number(r.value);
      const item = {
        account_book: 'historical_sealed_archive',
        jurisdiction: r.jurisdiction,
        period: r.observation_period,
        frequency: 'archived_vintage',
        code_or_id: r.indicator,
        actor_or_item: r.source_id,
        metric: r.label,
        value: Number.isFinite(numVal) ? numVal : r.value,
        unit: r.unit,
        source_id: r.source_id,
        source_sha256: archSha,
        source_line: null,
        evidence_status: `archived_verified_${d.CN.archive?.original_last_verified || '2026-11-13'}`,
        scope_note: `${r.sign_convention}；${r.scope_and_limitations}（历史封存对照，不与当期表拼接）`
      };
      if (matchRow(item)) rows.push(item);
    }
  }

  return { filters: f, rows };
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportEvidenceCSV(d, rawFilters = {}, obs = null) {
  const { rows } = filterEvidenceRecords(d, rawFilters);
  const integrity = verifyEvidenceIntegrity(d, obs);
  const cols = [
    'account_book',
    'jurisdiction',
    'period',
    'frequency',
    'code_or_id',
    'actor_or_item',
    'metric',
    'value',
    'unit',
    'source_id',
    'source_sha256',
    'source_line',
    'evidence_status',
    'ledger_sha256',
    'scope_note'
  ];
  const lines = [cols.join(',')];
  for (const r of rows) {
    lines.push(
      cols
        .map((c) => csvCell(c === 'ledger_sha256' ? integrity.ledger_sha256 : r[c]))
        .join(',')
    );
  }
  return '\ufeff' + lines.join('\r\n');
}

export function exportEvidenceJSON(d, rawFilters = {}, obs = null) {
  const { filters, rows } = filterEvidenceRecords(d, rawFilters);
  const integrity = verifyEvidenceIntegrity(d, obs);
  const payloadSha = sha256Canonical(rows);
  return JSON.stringify(
    {
      export_schema: 'three-flows-evidence-export/v2.7',
      schema_version: d.schema_version,
      unit: '亿美元',
      integrity: {
        ok: integrity.ok,
        ledger_sha256: integrity.ledger_sha256,
        ledger_bytes: integrity.ledger_bytes,
        digest_basis: integrity.digest_basis,
        additivity_ok: integrity.additivity_ok,
        tic_sha256: integrity.tic_sha256,
        obs_tic_sha256: integrity.obs_tic_sha256,
        tic_cross_match: integrity.tic_cross_match,
        export_payload_sha256: payloadSha
      },
      filters,
      boundary_redlines: [
        '美国 TIC 表 1（月度长期证券交易）、中国 BOP 证券投资（季度居民口径）、中国银行代客涉外收付款（月度全口径收付）三本账独立核算，严禁跨账相加或直接相减判向。',
        'TIC 期末存量变动不等于当月净买卖；美联储托管余额增减不等同于外国央行净卖出或久期缩短。'
      ],
      record_count: rows.length,
      records: rows
    },
    null,
    2
  );
}

function triggerDownload(doc, content, filename, mime) {
  const win = doc?.defaultView || globalThis;
  if (!win?.Blob || !win?.URL?.createObjectURL || !doc?.body) return false;
  const url = win.URL.createObjectURL(new win.Blob([content], { type: mime }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => win.URL.revokeObjectURL(url), 1500);
  return true;
}

async function verifyBundledGzArchives(d) {
  const entries = Object.entries(d.sources || {}).filter(([, s]) => /^[0-9a-f]{64}$/.test(s?.sha256 || ''));
  if (!entries.length) return { supported: true, verified: 0, total: 0, mismatches: [] };
  if (typeof globalThis.DecompressionStream !== 'function' || typeof globalThis.fetch !== 'function') {
    return { supported: false, verified: 0, total: entries.length, mismatches: [] };
  }
  let verified = 0;
  const mismatches = [];
  for (const [id, s] of entries) {
    try {
      const gzUrl = asset(`./data/sources/${s.sha256}.gz`);
      const res = await fetch(gzUrl.href, { cache: 'no-cache' });
      if (!res.ok) {
        mismatches.push(`${id}: HTTP ${res.status}`);
        continue;
      }
      const fetched = new Uint8Array(await res.arrayBuffer());
      let rawBuf;
      if (fetched.length >= 2 && fetched[0] === 0x1f && fetched[1] === 0x8b) {
        const stream = new Blob([fetched]).stream().pipeThrough(new DecompressionStream('gzip'));
        rawBuf = await new Response(stream).arrayBuffer();
      } else {
        rawBuf = fetched;
      }
      const digest = sha256Bytes(rawBuf);
      if (digest === s.sha256) verified++;
      else mismatches.push(`${id}: 解压哈希不匹配`);
    } catch {
      return { supported: false, verified, total: entries.length, mismatches };
    }
  }
  return { supported: true, verified, total: entries.length, mismatches };
}

function paint(doc, d, obs) {
  ensureStyles(doc);
  const el = (tag, txt, cls) => {
    const n = doc.createElement(tag);
    if (txt != null) n.textContent = String(txt);
    if (cls) n.className = cls;
    return n;
  };
  const root = el('div', null, 'analysis-stack ledger-stack');
  const add = (p, tag, txt, cls) => {
    const n = el(tag, txt, cls);
    p.append(n);
    return n;
  };
  const paragraph = (p, txt, cls = 'micro') => add(p, 'p', txt, cls);
  const panel = (t, sub, scopeTag = 'all') => {
    const p = add(root, 'section', null, 'panel');
    p.dataset.ledgerPanel = scopeTag;
    const h = add(p, 'header', null, 'panel-head');
    const x = add(h, 'div');
    add(x, 'h3', t);
    add(x, 'p', sub);
    return p;
  };
  const link = (label, url) => {
    const a = el('a', label);
    if (url) {
      a.href = url;
      a.rel = 'noopener noreferrer';
      a.target = '_blank';
    }
    return a;
  };
  const ext = (label, url) => link(label, publicURL(url));
  const rel = (label, path) => {
    const a = el('a', label);
    a.href = asset(path).href;
    a.rel = 'noopener noreferrer';
    a.target = '_blank';
    return a;
  };
  const details = (p, t) => {
    const x = add(p, 'details');
    add(x, 'summary', t);
    return x;
  };
  const table = (p, cap, headers, rows, numericCols = new Set()) => {
    const box = add(p, 'div', null, 'table-scroll');
    box.tabIndex = 0;
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', cap);
    const t = add(box, 'table');
    const c = add(t, 'caption', cap);
    c.style.textAlign = 'left';
    c.style.padding = '0.6em 0';
    const head = add(add(t, 'thead'), 'tr');
    headers.forEach((h, i) => {
      const th = add(head, 'th', h, numericCols.has(i) ? 'num' : '');
      th.scope = 'col';
    });
    const body = add(t, 'tbody');
    for (const row of rows) {
      const tr = add(body, 'tr');
      row.forEach((v, i) => {
        const cell = add(tr, i === 0 ? 'th' : 'td', null, numericCols.has(i) ? 'num' : '');
        if (i === 0) cell.scope = 'row';
        if (v && typeof v === 'object' && v.nodeType) cell.append(v);
        else cell.textContent = v == null ? '缺测' : String(v);
      });
    }
    return box;
  };
  const source = (p, k) => {
    const s = d.sources[k];
    if (!s) return;
    const line = paragraph(p, '');
    line.style.overflowWrap = 'anywhere';
    const badgeCls = s.status === 'ok' ? 'lg-src-tag ok' : s.status === 'archived' ? 'lg-src-tag' : 'lg-src-tag warn';
    const badgeTxt = s.status === 'ok' ? '已核验' : s.status === 'archived' ? '封存归档' : s.status === 'failed' ? '原站未达·保留旁证' : '未重抓';
    line.append(el('span', badgeTxt, badgeCls));
    if (s.url) line.append(ext(s.name, s.url));
    else line.append(s.name);
    if (s.status === 'ok') {
      line.append(' · 上次成功核对 ' + dateBJ(s.last_success_at));
      const age = Math.floor((Date.now() - Date.parse(s.last_success_at)) / 86400000);
      if (age > 31) line.append(' · 已超过 31 天未复核，快照可能过期');
    } else if (s.status === 'failed') {
      line.append(' · 来源核对失败（' + dateBJ(s.last_attempt_at) + '）：' + (s.error || '原因未记录'));
      if (s.last_success_at) line.append('；沿用上次成功值 ' + dateBJ(s.last_success_at));
    } else if (s.status === 'archived') {
      line.append(' · 原档核验日 ' + s.original_last_verified + '，不是本次官网复核');
    } else {
      line.append(' · 本轮未复核原件');
    }
    if (s.publication_date) line.append(' · 发布 ' + s.publication_date);
  };

  // 1) Browser-side instant integrity & cross-ledger hash verification status bar
  const integrity = verifyEvidenceIntegrity(d, obs);
  const verifyBar = add(root, 'div', null, `lg-verify-bar${integrity.ok ? '' : ' is-bad'}`);
  verifyBar.setAttribute('role', 'status');
  verifyBar.setAttribute('aria-live', 'polite');
  verifyBar.dataset.ledgerVerifyBar = '1';
  const verifyLeft = add(verifyBar, 'div', null, 'lg-verify-items');
  add(
    verifyLeft,
    'span',
    integrity.ok ? '✓ 证据账封存与恒等式校验通过' : '⚠ 证据账与当前快照指纹不匹配',
    `lg-pill ${integrity.ok ? 'ok' : 'bad'}`
  );
  const shaPill = add(verifyLeft, 'span', `账本 SHA-256: ${shortHash(integrity.ledger_sha256)}`, 'lg-pill');
  shaPill.title = integrity.ledger_sha256;
  add(
    verifyLeft,
    'span',
    `恒等式：美 ${integrity.us_months} 月 / 中 ${integrity.cn_quarters} 季 / 代客 ${integrity.cn_bank_months} 月 全通过`,
    'lg-pill ok'
  );
  if (integrity.tic_cross_match !== null) {
    const crossPill = add(
      verifyLeft,
      'span',
      integrity.tic_cross_match ? `TIC 表1 跨表指纹一致 (${shortHash(integrity.tic_sha256)})` : 'TIC 表1 跨表指纹不一致',
      `lg-pill ${integrity.tic_cross_match ? 'ok' : 'bad'}`
    );
    if (integrity.tic_sha256) crossPill.title = integrity.tic_sha256;
  }
  const gzPill = add(verifyLeft, 'span', `随包 .gz 原件：${integrity.gz_sources.length} 份待核验`, 'lg-pill');
  gzPill.dataset.ledgerGzStatus = 'pending';
  const reverifyBtn = add(verifyBar, 'button', '↻ 复核源哈希', 'lg-btn quiet');
  reverifyBtn.type = 'button';
  reverifyBtn.dataset.ledgerReverify = '1';

  const runGzCheck = async () => {
    gzPill.textContent = `正在解压核验 ${integrity.gz_sources.length} 份 .gz 原件…`;
    gzPill.className = 'lg-pill';
    const res = await verifyBundledGzArchives(d);
    if (!res.supported) {
      gzPill.textContent = `随包 .gz 原件：已登记 ${res.total} 份 SHA-256（离线可用 update-ledger.py --check 复算）`;
      gzPill.className = 'lg-pill';
      gzPill.dataset.ledgerGzStatus = 'recorded';
    } else if (res.mismatches.length === 0 && res.verified === res.total) {
      gzPill.textContent = `随包 .gz 原件：${res.verified}/${res.total} 解压 SHA-256 吻合`;
      gzPill.className = 'lg-pill ok';
      gzPill.dataset.ledgerGzStatus = 'verified';
    } else {
      gzPill.textContent = `随包 .gz 原件异常：${res.verified}/${res.total} 通过`;
      gzPill.className = 'lg-pill bad';
      gzPill.dataset.ledgerGzStatus = 'mismatch';
    }
  };
  reverifyBtn.addEventListener?.('click', () => { runGzCheck(); });
  Promise.resolve().then(runGzCheck).catch(() => {});

  // 2) Filter & Browser One-Click Export Toolbar (CSV & SHA-256 Metadata JSON)
  const toolbar = add(root, 'div', null, 'lg-toolbar');
  toolbar.setAttribute('role', 'region');
  toolbar.setAttribute('aria-label', '证据账筛选与导出工具栏');
  const filterGroup = add(toolbar, 'div', null, 'lg-filters');

  const scopeField = add(filterGroup, 'label', '账本范围', 'lg-field');
  const scopeSel = add(scopeField, 'select');
  scopeSel.dataset.ledgerFilter = 'scope';
  scopeSel.setAttribute('aria-label', '筛选证据账范围');
  for (const [val, txt] of [
    ['all', '全部三本账与封存对照'],
    ['us_tic', '仅美国 TIC 表 1（主体交易与存量）'],
    ['cn_bop', '仅中国国际收支证券投资（季度）'],
    ['cn_bank', '仅中国银行代客涉外收付（月度）'],
    ['archive', '仅历史封存对照记录']
  ]) {
    const op = add(scopeSel, 'option', txt);
    op.value = val;
  }
  scopeSel.value = 'all';

  const winField = add(filterGroup, 'label', '期数窗口', 'lg-field');
  const winSel = add(winField, 'select');
  winSel.dataset.ledgerFilter = 'window';
  winSel.setAttribute('aria-label', '筛选期数窗口');
  for (const [val, txt] of [
    ['all', '全部收录期'],
    ['12', '最近 12 期'],
    ['24', '最近 24 期']
  ]) {
    const op = add(winSel, 'option', txt);
    op.value = val;
  }
  winSel.value = 'all';

  const qField = add(filterGroup, 'label', '期别/科目检索', 'lg-field');
  const qInput = add(qField, 'input');
  qInput.type = 'search';
  qInput.value = '';
  qInput.placeholder = '如 2026-09 / 官方 / 2026-Q2';
  qInput.dataset.ledgerFilter = 'query';
  qInput.setAttribute('aria-label', '检索证据账期别或主体');

  const actionGroup = add(toolbar, 'div', null, 'lg-actions');
  const btnCsv = add(actionGroup, 'button', '↓ 导出当前筛选 CSV', 'lg-btn');
  btnCsv.type = 'button';
  btnCsv.id = 'ledger-export-csv';
  btnCsv.dataset.ledgerExport = 'csv';
  const btnJson = add(actionGroup, 'button', '↓ 导出带 SHA-256 JSON', 'lg-btn');
  btnJson.type = 'button';
  btnJson.id = 'ledger-export-json';
  btnJson.dataset.ledgerExport = 'json';

  const filterMeta = add(toolbar, 'div', '', 'lg-filter-meta');
  filterMeta.setAttribute('aria-live', 'polite');
  filterMeta.dataset.ledgerFilterCount = '1';

  const u = d.US, P = d.CN.portfolio, B = d.CN.bank, H = d.CN.archive;

  // Panel 1: US TIC Table 1
  const us = panel('美国｜谁在净买入长期证券？', 'TIC 表 1 · 月度交易净额 · 亿美元。正值为外国居民净买入；非官方是原表分类，不等于某一类基金。', 'us_tic');
  source(us, u.source_id);
  const os = obs?.sources?.tic_transactions;
  if (os && !os.fixture && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(os.period) && os.period > u.latest_period) {
    paragraph(us, '账本落后于站内 TIC 观察期 ' + os.period + '。当前仍显示独立核验至 ' + u.latest_period + ' 的主体账，未用站内合计外推分项。');
  }
  paragraph(us, '本账截至 ' + u.latest_period + '；非 TIC 全口径资本净流入，不含短期国库券或银行资金。');
  const monthBar = add(us, 'div', null, 'lg-month-bar');
  const label = add(monthBar, 'label', '选择交易月份 ');
  const sel = add(label, 'select');
  sel.setAttribute('aria-label', '交易月份');
  for (const m of [...u.months].reverse()) {
    const op = add(sel, 'option', m.period);
    op.value = m.period;
  }
  const chosen = new URLSearchParams((globalThis.location?.hash || '').split('?')[1] || '').get('ledgerMonth');
  sel.value = u.months.some((m) => m.period === chosen) ? chosen : u.latest_period;

  const sect = add(us, 'div');
  sect.setAttribute('aria-live', 'polite');
  const usNumCols = new Set([1, 2, 3, 4, 5, 6]);
  const showMonth = () => {
    const m = u.months.find((r) => r.period === sel.value);
    if (!m) return;
    sect.replaceChildren();
    const row = m.actors;
    add(sect, 'p', '官方 ' + fmt(row['99990'].net.total) + ' + 非官方 ' + fmt(row['99991'].net.total) + ' = 合计 ' + fmt(row['99996'].net.total) + ' 亿美元。');
    const actorTable = (p, col, cap) =>
      table(
        p,
        cap,
        ['表 1 主体', ...fields.map((x) => x[1]), '原表行'],
        codes.map((c, i) => [names[i] + ' ' + c, ...fields.map(([k]) => fmt(row[c][col][k])), row[c].line]),
        usNumCols
      );
    actorTable(sect, 'net', m.period + ' 净买卖（亿美元）');
    const pos = details(sect, '单列：期末持仓，不计入本月净买卖');
    paragraph(pos, '这里读取 Holdings（*_pos）。期末减期初还受估值等非交易变化影响，不能把持仓差额当作净买卖。');
    actorTable(pos, 'holdings', m.period + ' 月末存量（亿美元）');
  };
  showMonth();

  // Compact accessible time series; exact observations for every point also appear in the adjacent data table.
  const trend = details(us, '比较近 12 个月的官方与非官方净买卖');
  trend.open = true;
  const ms = u.months.slice(-12);
  const fig = add(trend, 'figure');
  fig.style.margin = '0.35em 0';
  const svg = (tag, attrs = {}) => {
    const n = doc.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };
  const graph = svg('svg', { viewBox: '0 0 570 145', role: 'img', 'aria-label': '两类主体月度净买卖折线图；完整数值见下方月表' });
  graph.style.width = '100%';
  graph.style.maxWidth = '700px';
  const vals = ms.flatMap((m) => codes.slice(0, 2).map((c) => m.actors[c].net.total));
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = (hi - lo) || 1;
  const x = (i) => 65 + (i * 485) / Math.max(1, ms.length - 1), y = (v) => 112 - (95 * (v - lo)) / span;
  for (const yv of new Set([lo, 0, hi])) {
    graph.append(svg('line', { x1: 62, x2: 554, y1: y(yv), y2: y(yv), stroke: 'currentColor', 'stroke-opacity': yv === 0 ? 0.65 : 0.16 }));
    const t = svg('text', { x: 59, y: y(yv) + 4, 'text-anchor': 'end', fill: 'currentColor', 'font-size': 11 });
    t.textContent = String(Math.round(yv));
    graph.append(t);
  }
  for (const [i, c] of codes.slice(0, 2).entries()) {
    graph.append(
      svg('polyline', {
        points: ms.map((m, j) => x(j) + ',' + y(m.actors[c].net.total)).join(' '),
        fill: 'none',
        stroke: i ? '#cf6810' : '#3982e0',
        'stroke-width': 2.5,
        'stroke-dasharray': i ? '7 3' : 'none'
      })
    );
  }
  for (const j of new Set([0, ms.length - 1])) {
    const tx = svg('text', { x: x(j), y: 136, 'text-anchor': j ? 'end' : 'start', fill: 'currentColor', 'font-size': 11 });
    tx.textContent = ms[j].period;
    graph.append(tx);
  }
  fig.append(graph);
  add(fig, 'figcaption', '蓝实线：官方；橙虚线：非官方。单位：亿美元；水平基线为零。', 'micro');

  const historyWrap = add(us, 'div');
  const renderUsHistory = (winVal, queryStr) => {
    historyWrap.replaceChildren();
    const q = queryStr.toLowerCase();
    const list = applyWindow(u.months, winVal).filter(
      (m) => !q || m.period.includes(q) || codes.some((c, idx) => names[idx].includes(queryStr) || fmt(m.actors[c].net.total).includes(q))
    );
    const history = details(historyWrap, `查看筛选期内 ${list.length} / ${u.months.length} 个月合计净买卖`);
    if (winVal !== 'all' || q) history.open = true;
    if (list.length) {
      table(
        history,
        '月度主体序列（亿美元）',
        ['月份', '官方 99990', '非官方 99991', '合计 99996'],
        [...list].reverse().map((m) => [m.period, ...codes.map((c) => fmt(m.actors[c].net.total))]),
        new Set([1, 2, 3])
      );
    } else {
      add(history, 'p', '当前筛选条件下无匹配的美国月度记录。', 'lg-empty');
    }
  };
  renderUsHistory('all', '');
  paragraph(us, '原表定位：country_code × date；交易取 for_lt_{total,treas,agcy,corp,eqty}_net。原单位百万美元，除以 100 得亿美元；n.a. 不当作零。');

  let uaDetails = null;
  if (u.archive?.rows?.length) {
    uaDetails = details(us, '对照原研究封存的美国月报（不同版次、口径）');
    uaDetails.dataset.ledgerArchiveBlock = '1';
    table(
      uaDetails,
      '封存月报；本轮未复核该期新闻稿原件',
      ['观察期', '指标', '原值（亿美元）', '原核验时间', '原件'],
      u.archive.rows.map((r) => [r.observation_period, r.label, r.value, dateBJ(r.retrieved_beijing), ext('财政部月报', r.source_url)]),
      new Set([2])
    );
    paragraph(uaDetails, '总 TIC 流入的范围较表 1 广。封存的长期证券值仍按旧稿展示，若与当前表 1 不同，不覆盖或拼接。');
  }

  // Panel 2: CN BOP Portfolio
  const cn = panel('中国内地｜证券投资资产与负债', '国际收支按居民身份统计，分别记录对全球的资产交易和负债交易。不是对美双边流向，也不能用美国 TIC 反推。', 'cn_bop');
  const qLatest = P.quarters.at(-1);
  add(
    cn,
    'p',
    qLatest.period + '：对外净增持 ' + fmt(qLatest.asset_acquisition) + '，来华负债净增加 ' + fmt(qLatest.liability_incurrence) + '，证券投资净流入 ' + fmt(qLatest.net_inflow) + ' 亿美元。'
  );
  paragraph(cn, '资产列已按“对外净购入为正”列示；净流入 = 负债净发生 − 资产净获得。各列独立四舍五入；底表按美元核算。保留季度，不折算月均。');
  source(cn, P.source_id);
  source(cn, 'safe-q2');

  const cnTableWrap = add(cn, 'div');
  const qheaders = ['季度', '资产净获得', '负债净发生', '净流入（推导）', 'CSV 行：资 / 负 / 核对项'];
  const qr = (a) =>
    a.map((r) => [
      r.period,
      fmt(r.asset_acquisition),
      fmt(r.liability_incurrence),
      fmt(r.net_inflow),
      [r.source_lines.asset_acquisition, r.source_lines.liability_incurrence, r.source_lines.assets_minus_liabilities].join(' / ')
    ]);
  const renderCnQuarters = (winVal, queryStr) => {
    cnTableWrap.replaceChildren();
    const ql = queryStr.toLowerCase();
    const filteredQ = [...applyWindow(P.quarters, winVal)]
      .reverse()
      .filter((r) => !ql || r.period.toLowerCase().includes(ql) || '证券投资'.includes(queryStr) || fmt(r.net_inflow).includes(ql));
    if (!filteredQ.length) {
      add(cnTableWrap, 'p', '当前筛选条件下无匹配的中国季度证券投资记录。', 'lg-empty');
      return;
    }
    table(cnTableWrap, '最近收录季度（亿美元）', qheaders, qr(filteredQ.slice(0, 4)), new Set([1, 2, 3]));
    if (filteredQ.length > 4) {
      table(details(cnTableWrap, `查看更早 ${filteredQ.length - 4} 个季度`), '此前收录季度（亿美元）', qheaders, qr(filteredQ.slice(4)), new Set([1, 2, 3]));
    }
  };
  renderCnQuarters('all', '');

  const archTable = (p, rs, cap) =>
    table(
      p,
      cap,
      ['观察期', '指标', '原值（亿美元）', '正号含义', '原核验时间', '原件'],
      rs.map((r) => [r.observation_period, r.label, r.value, r.sign_convention, dateBJ(r.retrieved_beijing), ext('外汇局', r.source_url)]),
      new Set([2])
    );
  const hp = details(cn, '半年封存对照：保留原观察期和核验日');
  hp.dataset.ledgerArchiveBlock = '1';
  archTable(hp, H.rows.filter((r) => r.source_id === 'safe_h1'), '原研究的半年累计记录，不与季度叠加');
  source(hp, 'safe-h1');
  paragraph(hp, '净流入为原研究依据同一半年资产、负债计算。股本和债务是来华证券负债的组成项。');

  // Panel 3: CN Bank Cross-border Receipts & Payments
  const bank = panel('中国内地｜银行代客涉外收付款', '独立的月度收付账，含贸易等非证券款项。顺差不能解释为同额证券净买入，也不能与上表相加。', 'cn_bank');
  const br = [...B.months].reverse(), bn = br[0];
  if (bn) {
    add(bank, 'p', bn.period + '：收入 ' + bn.receipts + ' − 付款 ' + bn.payments + ' = 净收入 ' + bn.net_receipts + ' 亿美元。');
    table(
      bank,
      '已收录的月度收付款（亿美元）',
      ['月份', '涉外收入', '对外付款', '净收入', '凭证'],
      br.map((r) => [
        r.period,
        r.receipts,
        r.payments,
        r.net_receipts,
        r.evidence_level === 'safe_primary' ? '外汇局原文' : '转引分项＋发言人净额交叉核对'
      ]),
      new Set([1, 2, 3])
    );
  } else {
    paragraph(bank, '尚无核验通过的分项；缺测不作零。');
  }
  for (const k of new Set(br.flatMap((r) => [r.primary_source_id, ...r.source_ids]))) source(bank, k);
  for (const [k, s] of Object.entries(d.sources)) if (s.kind === 'bank_primary' && !br.some((r) => r.primary_source_id === k)) source(bank, k);
  if (bn?.evidence_level === 'attributed_reprint_plus_spokesperson') {
    paragraph(bank, '分项来自中国经济新闻网转引新华财经，净额另由新华社所引外汇局发言人表述核对；不是直接取得外汇局原表。');
  }
  const bp = details(bank, '此前封存的净额（未取得收付拆分）');
  bp.dataset.ledgerArchiveBlock = '1';
  archTable(bp, H.rows.filter((r) => r.source_id === 'safe_sep'), '历史净额，不补造收入、付款');
  source(bp, 'safe-sep');

  // Panel 4: Dedicated Archive Summary Panel (when scope === 'archive')
  const archOnlyPanel = panel('历史封存研究档案汇总（不同版次与统计口径）', '保留原研究核验时刻与原稿字符串；仅供版本演进与口径边界对照，禁止与当期序列拼接。', 'archive');
  archOnlyPanel.hidden = true;
  if (u.archive?.rows?.length) {
    table(
      archOnlyPanel,
      '美国历史封存月报记录（亿美元）',
      ['观察期', '指标', '原值', '原核验时间', '原件'],
      u.archive.rows.map((r) => [r.observation_period, r.label, r.value, dateBJ(r.retrieved_beijing), ext('财政部月报', r.source_url)]),
      new Set([2])
    );
  }
  if (H.rows?.length) {
    archTable(archOnlyPanel, H.rows, '中国内地历史封存统计记录（亿美元）');
  }

  // Panel 5: Audit & Raw Downloads
  const audit = panel('核验与下载', '页面只读本版随附 JSON，不会在浏览器后台抓取或把打开页面的时间记成核验时间。历史数据可能修订。', 'audit');
  const links = paragraph(audit, '');
  links.append(
    rel('账本 JSON', './data/evidence-ledger.json'),
    ' · ',
    rel('来源清单', './data/ledger-sources.json'),
    ' · ',
    rel('读取合同与更新说明', './downloads/ledger-contract.md'),
    ' · ',
    rel('离线复算程序', './downloads/update-ledger.py')
  );
  const snaps = details(audit, '核对原始快照与摘要');
  source(snaps, 'archive');
  for (const s of Object.values(d.sources)) {
    if (!/^[0-9a-f]{64}$/.test(s.sha256)) continue;
    const li = paragraph(snaps, '');
    li.style.overflowWrap = 'anywhere';
    const shaNode = el('code', s.sha256, 'lg-sha');
    li.append(
      rel(s.name + '（' + (s.representation === 'excerpt' ? '定位摘句' : '原始封存') + '，gzip）', './data/sources/' + s.sha256 + '.gz'),
      ' · 解压后 SHA-256：',
      shaNode
    );
  }

  const currentFilters = () => ({
    scope: scopeSel.value,
    window: winSel.value,
    query: qInput.value,
    usMonth: sel.value
  });

  const applyInteractiveFilter = () => {
    const f = currentFilters();
    renderUsHistory(f.window, f.query);
    renderCnQuarters(f.window, f.query);
    us.hidden = !(f.scope === 'all' || f.scope === 'us_tic');
    cn.hidden = !(f.scope === 'all' || f.scope === 'cn_bop');
    bank.hidden = !(f.scope === 'all' || f.scope === 'cn_bank');
    archOnlyPanel.hidden = f.scope !== 'archive';
    const { rows } = filterEvidenceRecords(d, f);
    const scopeLabel = scopeSel.options?.[scopeSel.selectedIndex]?.text || f.scope;
    filterMeta.textContent = `当前筛选（${scopeLabel} · 选中美月报 ${sel.value}）：共 ${rows.length} 条可导出明细，导出自动附带账本 SHA-256 (${shortHash(integrity.ledger_sha256)})。`;
  };

  sel.addEventListener?.('change', () => {
    showMonth();
    applyInteractiveFilter();
  });
  scopeSel.addEventListener?.('change', applyInteractiveFilter);
  winSel.addEventListener?.('change', applyInteractiveFilter);
  qInput.addEventListener?.('input', applyInteractiveFilter);

  btnCsv.addEventListener?.('click', () => {
    const f = currentFilters();
    const csv = exportEvidenceCSV(d, f, obs);
    triggerDownload(doc, csv, `evidence-ledger-${f.scope}-${sel.value}.csv`, 'text/csv;charset=utf-8');
  });
  btnJson.addEventListener?.('click', () => {
    const f = currentFilters();
    const json = exportEvidenceJSON(d, f, obs);
    triggerDownload(doc, json, `evidence-ledger-${f.scope}-${sel.value}-sha256.json`, 'application/json;charset=utf-8');
  });

  applyInteractiveFilter();
  return root;
}

export async function renderLedger(container, obs) {
  if (!container?.ownerDocument || typeof container.replaceChildren !== 'function') throw new TypeError('renderLedger 需要 DOM 容器');
  const marker = Symbol(), doc = container.ownerDocument;
  mounts.set(container, marker);
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = '正在读取本版证据账……';
  container.replaceChildren(status);
  try {
    const d = await loadLedger();
    if (mounts.get(container) !== marker) return;
    container.replaceChildren(paint(doc, d, obs));
    return d;
  } catch (error) {
    if (mounts.get(container) !== marker) return;
    const e = doc.createElement('p');
    e.setAttribute('role', 'alert');
    e.textContent = '证据账未载入或校验失败，本区不展示替代值。' + (error?.message || '');
    container.replaceChildren(e);
    return null;
  }
}
