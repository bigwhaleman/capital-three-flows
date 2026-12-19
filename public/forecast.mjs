import {
  METHOD_LABELS,
  buildTargetGroups,
  computeScoreboard,
  buildReleaseStatus,
  summarizeCoverage,
  recordsOfType,
  formatSigned,
  formatNumber,
  formatPct,
  sha256Bytes,
  sha256Canonical,
  verifyForecastLedgerIntegrity
} from './metrics.mjs';

export const FORECAST_LEDGER_URL = new URL('./data/forecast-ledger.json', import.meta.url);
export const FORECAST_STYLE_ID = 'three-flows-forecast-part-styles';

const TIMING_LABELS = {
  true_forward: '真正的前瞻发布（目标期前已冻结）',
  in_period_pre_release: '期内、首发前封存',
  post_period_pre_release: '期末后、首发前封存（非当时预测）',
  post_release: '首发后补记（不计分）'
};

const CSS = `
.fc-root{--fc-border:var(--line,#dde6f2);--fc-panel:var(--panel,#fff);--fc-panel-alt:var(--panel-alt,#f8fafd);--fc-text:var(--text,#0f1f38);--fc-muted:var(--muted,#607491);--fc-accent:var(--blue,#2563eb);--fc-good:var(--cyan,#0d9488);--fc-warn:var(--amber,#d97706);--fc-bad:var(--red,#e11d48);display:block;margin:18px 0;color:var(--fc-text);font:14px/1.65 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;min-width:0}
.fc-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:10px;margin-bottom:10px}
.fc-title{margin:0;font-size:20px;line-height:1.3}
.fc-sub{margin:4px 0 0;color:var(--fc-muted);font-size:13px}
.fc-chips{display:flex;flex-wrap:wrap;gap:6px}
.fc-chip{display:inline-block;border:1px solid var(--fc-border);background:var(--fc-panel-alt);border-radius:999px;padding:3px 9px;font-size:12px;color:var(--fc-muted);white-space:nowrap}
.fc-chip.fc-pending{border-color:var(--amber-border,#fde68a);background:var(--amber-bg,#fffbeb);color:var(--amber,#d97706)}
.fc-chip.fc-ok{border-color:var(--cyan-border,#a7f3d0);background:var(--cyan-bg,#ecfdf5);color:var(--cyan,#0d9488)}
.fc-verify-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;padding:10px 12px;margin:10px 0;border-radius:10px;border:1px solid var(--cyan-border,#a7f3d0);background:var(--cyan-bg,#ecfdf5);font-size:12px}
.fc-verify-bar.fc-bad{border-color:var(--red-border,#fecdd3);background:var(--red-bg,#fff1f2)}
.fc-verify-list{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-width:0}
.fc-vtag{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;border:1px solid var(--fc-border);background:var(--fc-panel);color:var(--fc-text);font-size:11.5px;font-weight:600;max-width:100%;overflow-wrap:anywhere}
.fc-vtag.ok{border-color:var(--cyan-border,#a7f3d0);color:var(--fc-good)}
.fc-vtag.warn{border-color:var(--amber-border,#fde68a);color:var(--fc-warn)}
.fc-vtag.bad{border-color:var(--red-border,#fecdd3);color:var(--fc-bad)}
.fc-toolbar{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:10px 14px;padding:11px 12px;margin:10px 0 14px;border:1px solid var(--fc-border);border-radius:10px;background:var(--fc-panel-alt)}
.fc-filters{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 12px;flex:1 1 320px;min-width:0}
.fc-field{display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:var(--fc-muted);min-width:0}
.fc-field select{min-height:34px;padding:4px 9px;border:1px solid var(--line-strong,#c6d4e7);border-radius:7px;background:var(--fc-panel);color:var(--fc-text);font-size:12.5px;max-width:100%}
.fc-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.fc-btn{min-height:34px;padding:5px 11px;border:1px solid var(--line-strong,#c6d4e7);border-radius:7px;background:var(--fc-panel);color:var(--fc-accent);font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
.fc-btn:hover{border-color:var(--fc-accent);background:var(--bg-soft,#edf2f9)}
.fc-btn.quiet{color:var(--fc-muted);font-weight:500}
.fc-filter-status{width:100%;font-size:11.5px;color:var(--fc-muted)}
.fc-callout{border:1px solid var(--notice-line,#d4e2fc);background:var(--notice-bg,#eef4ff);color:var(--notice-text,#1e3a6e);border-radius:10px;padding:10px 12px;margin:12px 0 16px;font-size:13px}
.fc-callout b{font-weight:700}
.fc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:14px}
.fc-card{border:1px solid var(--fc-border);background:var(--fc-panel);border-radius:12px;padding:14px;box-shadow:var(--shadow,0 2px 10px rgba(15,31,56,.045));min-width:0}
.fc-card h3{margin:0 0 8px;font-size:16px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.fc-pill{font-size:11px;font-weight:600;border-radius:999px;padding:2px 8px;border:1px solid var(--fc-border);color:var(--fc-muted);background:var(--fc-panel-alt);white-space:nowrap}
.fc-pill.fc-pending{color:var(--amber,#d97706);border-color:var(--amber-border,#fde68a);background:var(--amber-bg,#fffbeb)}
.fc-pill.fc-ok{color:var(--cyan,#0d9488);border-color:var(--cyan-border,#a7f3d0);background:var(--cyan-bg,#ecfdf5)}
.fc-model{background:var(--fc-panel-alt);border:1px solid var(--fc-border);border-radius:10px;padding:10px 12px;margin:8px 0}
.fc-point{font-size:24px;font-weight:750;letter-spacing:-.02em;line-height:1.2}
.fc-ci{font-size:13px;color:var(--fc-muted);margin-top:2px}
.fc-meta{font-size:12px;color:var(--fc-muted);margin-top:6px;word-break:break-word}
.fc-table-wrap{width:100%;overflow-x:auto;margin-top:8px;-webkit-overflow-scrolling:touch}
.fc-table{width:100%;border-collapse:collapse;font-size:12.5px}
.fc-table th,.fc-table td{border-bottom:1px solid var(--fc-border);padding:7px 8px;text-align:left;vertical-align:top}
.fc-table th{font-weight:650;color:var(--fc-muted);background:var(--fc-panel-alt);white-space:nowrap}
.fc-table td.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.fc-table tr:last-child td{border-bottom:0}
.fc-warn{color:var(--amber,#d97706)}
.fc-muted{color:var(--fc-muted)}
.fc-small{font-size:12px}
.fc-block{border:1px solid var(--fc-border);background:var(--fc-panel);border-radius:12px;padding:14px;margin-top:14px;min-width:0}
.fc-block h3{margin:0 0 8px;font-size:16px}
.fc-block p{margin:6px 0}
.fc-ul{margin:6px 0;padding-left:20px}
.fc-ul li{margin:3px 0}
.fc-details{margin-top:8px}
.fc-details summary{cursor:pointer;color:var(--fc-accent);font-size:12px}
.fc-code{font-family:var(--mono,'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace);font-size:11.5px;word-break:break-all}
.fc-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.fc-link{display:inline-block;border:1px solid var(--fc-border);border-radius:7px;padding:4px 8px;font-size:12px;color:var(--fc-accent);text-decoration:none;background:var(--fc-panel-alt)}
.fc-link:hover{text-decoration:underline}
.fc-empty{padding:12px;border:1px dashed var(--fc-border);border-radius:10px;color:var(--fc-muted);font-size:13px}
.fc-footer{margin-top:10px;color:var(--fc-muted);font-size:11.5px}
@media (max-width:640px){
  .fc-root{font-size:13px}
  .fc-grid{grid-template-columns:1fr}
  .fc-point{font-size:21px}
  .fc-table th,.fc-table td{padding:6px 5px}
  .fc-filters{flex-direction:column;align-items:stretch}
  .fc-field select{width:100%}
  .fc-actions{width:100%}
  .fc-actions .fc-btn{flex:1 1 auto;text-align:center}
}
`;

export const FORECAST_CSS = CSS;

/** 统一转换任意带时区 ISO 时间戳为北京时间显示，消除 UTC(+00:00) 与 +08:00 混排造成的 8 小时视觉错位。 */
function displayTime(value) {
  if (!value) return '—';
  const str = String(value);
  if (/T\d{2}:\d{2}/.test(str) && /(?:Z|[+-]\d{2}:\d{2})$/.test(str)) {
    const ms = Date.parse(str);
    if (Number.isFinite(ms)) {
      const bj = new Date(ms + 8 * 3600e3);
      const pad = (n) => String(n).padStart(2, '0');
      return `${bj.getUTCFullYear()}-${pad(bj.getUTCMonth() + 1)}-${pad(bj.getUTCDate())} ${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}（北京）`;
    }
  }
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(str);
  if (!m) return str;
  return `${m[1]} ${m[2]}`;
}

function shortSha(sha) {
  return sha ? `${sha.slice(0, 12)}…` : '—';
}

export function verifyForecastChainInBrowser(ledger) {
  return verifyForecastLedgerIntegrity(ledger);
}

function hostComparison(ledger, obs) {
  if (!obs || typeof obs !== 'object') {
    return { available: false, message: '未提供当前看板观测对象；本部件仅按冻结账渲染。' };
  }
  const hostAt = obs.generated_at || null;
  const hostMs = hostAt ? Date.parse(hostAt) : NaN;
  const frozenTimes = (ledger.records || [])
    .filter((r) => r.record_type === 'forecast' && r.method === 'model')
    .map((r) => Date.parse(r.observed_at || r.captured_at || r.first_seen_at))
    .filter((t) => Number.isFinite(t));
  const latestFrozen = frozenTimes.length ? Math.max(...frozenTimes) : NaN;
  let relation = 'unknown';
  if (Number.isFinite(hostMs) && Number.isFinite(latestFrozen)) {
    relation = hostMs > latestFrozen ? 'later' : hostMs < latestFrozen ? 'earlier' : 'equal';
  }
  const frozenModels = (ledger.records || []).filter((r) => r.record_type === 'forecast' && r.method === 'model');
  const months = (obs?.nowcast?.months || []).map((m) => {
    const low = Number.isFinite(m.total_low80) ? m.total_low80 : m.low80;
    const high = Number.isFinite(m.total_high80) ? m.total_high80 : m.high80;
    const frozen = frozenModels.find((r) => r.target_period === m.period);
    const matches = frozen
      ? m.total === frozen.point && low === frozen.interval?.low && high === frozen.interval?.high
      : null;
    return {
      period: m.period,
      total: m.total,
      low,
      high,
      through: m.through_date,
      partial: !!m.is_partial_month,
      matches_frozen: matches
    };
  });
  return {
    available: true,
    host_generated_at: hostAt,
    latest_frozen_at: Number.isFinite(latestFrozen) ? new Date(latestFrozen + 8 * 3600e3).toISOString().replace('Z', '+08:00') : null,
    relation,
    months,
    message:
      relation === 'later'
        ? '当前看板快照晚于本账冻结时点；本组件没有采用其重算值，也没有覆写冻结记录。如需留痕，请用追加脚本登记 forecast_revision。'
        : relation === 'equal'
          ? '当前看板快照与本账冻结模型同一观测时点；值仅作只读对照，不参与评分，也不覆写冻结记录。'
          : relation === 'earlier'
            ? '当前看板快照早于本账冻结时点；其值仅作只读对照，不参与评分，也不覆写冻结记录。'
            : '无法比较当前看板快照与本账冻结时点；其值仅作只读对照。'
  };
}

export function buildForecastView(ledger, obs = null) {
  const groups = buildTargetGroups(ledger);
  const releases = buildReleaseStatus(ledger);
  const scoreboard = computeScoreboard(ledger);
  const coverage = summarizeCoverage(ledger);
  const sources = recordsOfType(ledger, 'source');
  const series = recordsOfType(ledger, 'series_snapshot').slice(-1)[0] || null;
  const integrity = verifyForecastLedgerIntegrity(ledger);
  const targets = [...groups.keys()].sort().map((target) => {
    const records = groups.get(target);
    const model = records.find((r) => r.method === 'model') || null;
    const benchmarks = records.filter((r) => r.method !== 'model');
    const release = releases.find((r) => r.target_period === target) || null;
    return { target_period: target, records, model, benchmarks, release };
  });
  const cm = coverage.screen;
  return {
    ledger,
    integrity,
    targets,
    releases,
    scoreboard,
    coverage,
    sources,
    series,
    host: hostComparison(ledger, obs),
    summary: {
      target_count: targets.length,
      forecast_count: coverage.forecast_records,
      verified_outcomes: coverage.verified_first_release_outcomes,
      snapshot_count: cm?.forecast_snapshot_count ?? null,
      score_status: scoreboard.status,
      chain_ok: integrity.ok
    }
  };
}

export function filterForecastRecords(view, rawFilters = {}) {
  const target = rawFilters.target && rawFilters.target !== 'all' ? String(rawFilters.target) : 'all';
  const method = rawFilters.method && rawFilters.method !== 'all' ? String(rawFilters.method) : 'all';
  const timing = rawFilters.timing && rawFilters.timing !== 'all' ? String(rawFilters.timing) : 'all';
  const targets = [];
  const records = [];
  for (const t of view?.targets || []) {
    if (target !== 'all' && t.target_period !== target) continue;
    const matched = t.records.filter((r) => {
      if (method !== 'all' && r.method !== method) return false;
      if (timing !== 'all' && r.timing_class !== timing) return false;
      return true;
    });
    if (!matched.length) continue;
    const model = matched.find((r) => r.method === 'model') || null;
    const benchmarks = matched.filter((r) => r.method !== 'model');
    targets.push({ ...t, records: matched, model, benchmarks });
    for (const r of matched) {
      records.push({
        record_id: r.record_id,
        target_period: r.target_period,
        method: r.method,
        method_label: METHOD_LABELS[r.method] || r.method_label || r.method,
        point: r.point,
        point_unrounded: Number.isFinite(r.point_unrounded) ? r.point_unrounded : r.point,
        unit: r.unit || '亿美元',
        ci80_low: r.interval?.low ?? null,
        ci80_high: r.interval?.high ?? null,
        interval_width: r.interval_width ?? null,
        timing_class: r.timing_class,
        timing_label: TIMING_LABELS[r.timing_class] || r.timing_class,
        input_cutoff_date: r.input_cutoff?.date || null,
        official_tic_latest_period: r.input_cutoff?.official_tic_latest_period || null,
        scheduled_release_date: t.release?.calendar?.scheduled_release_date || null,
        release_status: t.release?.status || 'pending',
        verified_actual: t.release?.outcome?.actual ?? null,
        score_status: view.scoreboard?.status || 'pending_first_release',
        observed_at: r.observed_at,
        first_seen_at: r.first_seen_at,
        published_at: r.published_at ?? null,
        source_id: r.provenance?.source_id || null,
        raw_snapshot_sha256: r.provenance?.raw_snapshot_sha256 || null,
        record_sha256: r.record_sha256 || null
      });
    }
  }
  return { filters: { target, method, timing }, targets, records };
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportForecastCSV(view, rawFilters = {}) {
  const { records } = filterForecastRecords(view, rawFilters);
  const cols = [
    'record_id',
    'target_period',
    'method',
    'method_label',
    'point',
    'point_unrounded',
    'unit',
    'ci80_low',
    'ci80_high',
    'interval_width',
    'timing_class',
    'input_cutoff_date',
    'official_tic_latest_period',
    'scheduled_release_date',
    'release_status',
    'verified_actual',
    'score_status',
    'raw_snapshot_sha256',
    'record_sha256',
    'ledger_head_sha256'
  ];
  const headSha = view?.integrity?.head_record_sha256 || view?.ledger?.hash?.head_record_sha256 || '';
  const lines = [cols.join(',')];
  for (const r of records) {
    lines.push(cols.map((c) => csvCell(c === 'ledger_head_sha256' ? headSha : r[c])).join(','));
  }
  return '\ufeff' + lines.join('\r\n');
}

export function exportForecastJSON(view, rawFilters = {}, provReport = null) {
  const { filters, records } = filterForecastRecords(view, rawFilters);
  const integrity = view?.integrity || verifyForecastLedgerIntegrity(view?.ledger);
  return JSON.stringify(
    {
      export_schema: 'three-flows-forecast-export/v2.7',
      ledger_id: view?.ledger?.ledger_id || null,
      ledger_schema: view?.ledger?.schema || null,
      ledger_schema_version: view?.ledger?.schema_version ?? null,
      integrity: {
        ok: integrity.ok,
        config_ok: integrity.config_ok,
        chain_ok: integrity.chain_ok,
        verified_records: integrity.verified_records,
        total_records: integrity.total_records,
        config_sha256: integrity.config_sha256,
        head_record_sha256: integrity.head_record_sha256,
        provenance_files: provReport || null,
        export_payload_sha256: sha256Canonical(records)
      },
      filters,
      scoreboard: {
        status: view?.scoreboard?.status || null,
        n_targets_registered: view?.scoreboard?.n_targets_registered ?? 0,
        n_targets_scored: view?.scoreboard?.n_targets_scored ?? 0,
        message: view?.scoreboard?.message || null
      },
      record_count: records.length,
      records
    },
    null,
    2
  );
}

export async function loadLedger(url = FORECAST_LEDGER_URL) {
  const href = url instanceof URL ? url.href : String(url);
  try {
    const res = await fetch(href, { cache: 'no-store' });
    if (!res.ok) throw new Error(`无法载入预测账：HTTP ${res.status} (${href})`);
    return await res.json();
  } catch (err) {
    if (href.startsWith('file:')) {
      const { readFile } = await import('node:fs/promises');
      return JSON.parse(await readFile(new URL(href), 'utf8'));
    }
    throw err;
  }
}

function ensureStyles(doc) {
  const head = doc.head || doc.body || doc.documentElement;
  if (!head) return;
  const existing = typeof doc.getElementById === 'function' ? doc.getElementById(FORECAST_STYLE_ID) : null;
  if (existing) return;
  if (!doc.getElementById && Array.isArray(head.children) && head.children.some((c) => c.id === FORECAST_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = FORECAST_STYLE_ID;
  if (typeof style.setAttribute === 'function') style.setAttribute('data-part', 'forecast-ledger');
  style.textContent = CSS;
  head.appendChild(style);
}

function createRenderer(doc) {
  function h(tag, props = {}, ...children) {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = String(v);
      else if (k === 'dataset') Object.assign(node.dataset || (node.dataset = {}), v);
      else if (k === 'style') {
        if (node.style && 'cssText' in node.style) node.style.cssText = v;
        else if (typeof node.setAttribute === 'function') node.setAttribute('style', v);
      } else if (typeof node.setAttribute === 'function') node.setAttribute(k, String(v));
      else node[k] = v;
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.appendChild(typeof child === 'string' || typeof child === 'number' ? doc.createTextNode(String(child)) : child);
    }
    return node;
  }
  return h;
}

function tableRegion(h, label, tableNode) {
  return h('div', { class: 'fc-table-wrap', role: 'region', tabindex: '0', 'aria-label': label }, tableNode);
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

async function verifyBundledProvenance(view, links) {
  const sources = (view.sources || []).filter((s) => s.bundled_path && /^[0-9a-f]{64}$/.test(s.sha256 || ''));
  if (!sources.length) return { supported: true, verified: 0, total: 0, errors: [] };
  if (typeof globalThis.fetch !== 'function') return { supported: false, verified: 0, total: sources.length, errors: [] };
  let verified = 0;
  const errors = [];
  for (const s of sources) {
    try {
      const href = links.provenance(s.bundled_path);
      if (href.startsWith('file:')) return { supported: false, verified, total: sources.length, errors };
      const res = await fetch(href, { cache: 'no-store' });
      if (!res.ok) {
        errors.push(`${s.source_id}: HTTP ${res.status}`);
        continue;
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      const sha = sha256Bytes(buf);
      if (buf.byteLength === s.bytes && sha === s.sha256) verified++;
      else errors.push(`${s.source_id}: 字节或 SHA-256 不匹配`);
    } catch {
      return { supported: false, verified, total: sources.length, errors };
    }
  }
  return { supported: true, verified, total: sources.length, errors };
}

function renderSources(h, view, links) {
  const rows = view.sources.map((s) => h(
    'tr',
    {},
    h('td', {}, h('b', { text: s.label }), h('div', { class: 'fc-small fc-muted', text: `${s.publisher} · ${s.role}` })),
    h('td', { class: 'num' }, `${s.bytes.toLocaleString('zh-CN')} B`),
    h('td', {}, h('span', { class: 'fc-code', title: s.sha256, text: shortSha(s.sha256) })),
    h('td', {}, s.bundled_path ? h('a', { class: 'fc-link', href: links.provenance(s.bundled_path), target: '_blank', rel: 'noopener noreferrer', text: s.original_retained ? '随包原件副本' : '二次记录副本' }) : '—')
  ));
  return h(
    'section',
    { class: 'fc-block' },
    h('h3', { text: '来源、哈希与下载' }),
    h('p', { class: 'fc-small fc-muted', text: '所有来源均记录字节数、SHA-256 与首次可核验时间；浏览器端即时校验栏与离线审计脚本均重算记录哈希链，并把冻结数值与原始快照逐字段核对。' }),
    tableRegion(h, '预测账来源清单', h(
      'table',
      { class: 'fc-table' },
      h('caption', { class: 'fc-small fc-muted', style: 'text-align:left;padding:4px 0' }, '来源清单（SHA-256 前 12 位，悬停或见明细可查全文）'),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: '来源' }), h('th', { scope: 'col', text: '大小' }), h('th', { scope: 'col', text: 'SHA-256' }), h('th', { scope: 'col', text: '随包副本' }))),
      h('tbody', {}, ...rows)
    )),
    h('div', { class: 'fc-links' },
      h('a', { class: 'fc-link', href: links.ledger, download: 'forecast-ledger.json', target: '_blank', rel: 'noopener noreferrer', text: '下载冻结账 JSON' }),
      h('a', { class: 'fc-link', href: links.audit, download: 'audit-ledger.mjs', target: '_blank', rel: 'noopener noreferrer', text: '下载审计脚本' }),
      h('a', { class: 'fc-link', href: links.append, download: 'append-record.mjs', target: '_blank', rel: 'noopener noreferrer', text: '下载登记脚本' }),
      h('a', { class: 'fc-link', href: links.readme, target: '_blank', rel: 'noopener noreferrer', text: '集成与运维说明' })
    ),
    h('p', { class: 'fc-footer', text: '本部件为只读渲染：不写数据、不启动后台任务、不引入外部数据库。' })
  );
}

function renderHost(h, view) {
  const host = view.host;
  if (!host.available) {
    return h('section', { class: 'fc-block' }, h('h3', { text: '当前看板观测对照' }), h('p', { class: 'fc-small fc-muted', text: host.message }));
  }
  const rows = host.months.map((m) => h(
    'tr',
    {},
    h('td', {}, m.period + (m.partial ? '（部月）' : '')),
    h('td', { class: 'num' }, formatSigned(m.total)),
    h('td', { class: 'num' }, Number.isFinite(m.low) && Number.isFinite(m.high) ? `[${formatNumber(m.low)}, ${formatNumber(m.high)}]` : '—'),
    h('td', { class: 'fc-small' }, m.matches_frozen === true ? '与冻结值一致' : m.matches_frozen === false ? '与冻结值不同' : '—'),
    h('td', {}, m.through || '—')
  ));
  return h(
    'section',
    { class: 'fc-block' },
    h('h3', { text: '当前看板观测对照（不参与评分）' }),
    h('p', { class: 'fc-small' }, h('b', { text: '当前看板快照生成：' }), displayTime(host.host_generated_at)),
    h('p', { class: 'fc-small fc-warn', text: host.message }),
    host.months.length
      ? tableRegion(h, '当前看板观测对照表', h(
          'table',
          { class: 'fc-table' },
          h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: '目标月' }), h('th', { scope: 'col', text: '当前快照点估' }), h('th', { scope: 'col', text: '当前快照区间' }), h('th', { scope: 'col', text: '与冻结值' }), h('th', { scope: 'col', text: '输入截至' }))),
          h('tbody', {}, ...rows)
        ))
      : h('p', { class: 'fc-small fc-muted', text: '当前看板 obs 未包含 nowcast.months。' })
  );
}

function renderTargetCard(h, view, target) {
  const release = target.release;
  const model = target.model;
  const statusTone = release?.status === 'released_verified' ? 'fc-ok' : 'fc-pending';
  const statusText = release?.label || '待首发';
  const methodRows = target.records.map((r) => {
    const isModel = r.method === 'model';
    const interval = r.interval && Number.isFinite(r.interval.low) && Number.isFinite(r.interval.high)
      ? `[${formatNumber(r.interval.low)}, ${formatNumber(r.interval.high)}]`
      : '不适用';
    const unroundedNote = !isModel && Number.isFinite(r.point_unrounded) && Math.abs(r.point_unrounded - r.point) > 1e-6
      ? `（原表精确值 ${formatSigned(r.point_unrounded, 2)}）`
      : '';
    return h(
      'tr',
      {},
      h('td', {}, h('b', { text: METHOD_LABELS[r.method] || r.method }), h('div', { class: 'fc-small fc-muted', text: (isModel ? '点估与 80% 预测区间' : '固定基准 · 无区间') + unroundedNote })),
      h('td', { class: 'num' }, h('b', { text: formatSigned(r.point) })),
      h('td', { class: 'num' }, interval),
      h('td', { class: 'fc-small' },
        isModel
          ? `截止 ${r.input_cutoff.date}`
          : h('span', { class: 'fc-warn', text: r.first_release_verification?.status === 'pending_original_vintage' ? '基准首发 vintage 待验' : '基准' }),
        h('div', { class: 'fc-muted' }, `TIC 最新 ${r.input_cutoff.official_tic_latest_period || '—'}`)
      )
    );
  });
  const metaRows = [];
  if (model) {
    metaRows.push(h('p', { class: 'fc-small' }, h('b', { text: '模型：' }), `${model.model.model_id} v${model.model.model_version} · 指纹 ${shortSha(model.model.model_fingerprint_sha256)}`));
    metaRows.push(h('p', { class: 'fc-small' }, h('b', { text: '快照：' }), `${displayTime(model.observed_at)} 生成；首次可核验 ${displayTime(model.first_seen_at)}；SHA ${shortSha(model.provenance.raw_snapshot_sha256)}`));
    metaRows.push(h('p', { class: 'fc-small' }, h('b', { text: '适用口径：' }), model.scope_note || 'TIC 表1 Grand Total 全球合计；不能分国别。'));
    metaRows.push(h('p', { class: 'fc-small' }, h('b', { text: '时间分类：' }), `${TIMING_LABELS[model.timing_class] || model.timing_class}。${model.timing_note}`));
    metaRows.push(h('p', { class: 'fc-small' }, h('b', { text: '发布主张：' }), '未主张历史发布日（published_at=null）。本记录为首次固化的快照，不伪造成当年当时已发布。'));
  }
  const benchMeta = target.benchmarks.map((b) => h('p', { class: 'fc-small fc-muted', text: `${b.method_label}：${b.benchmark?.definition || ''} ${b.first_release_verification?.status === 'pending_original_vintage' ? '（首发 vintage 待验）' : ''}` }));
  return h(
    'article',
    { class: 'fc-card' },
    h('h3', {}, `${target.target_period}`, h('span', { class: `fc-pill ${statusTone}`, text: statusText })),
    model
      ? h('div', { class: 'fc-model' },
          h('div', { class: 'fc-point', text: `模型 ${formatSigned(model.point)} 亿美元` }),
          h('div', { class: 'fc-ci', text: `80% 预测区间 [${formatNumber(model.interval.low)}, ${formatNumber(model.interval.high)}] · 宽 ${formatNumber(model.interval_width)}` }),
          h('div', { class: 'fc-meta', text: `登记信息集截至 ${model.input_cutoff.date}（H.4.1 ${model.input_cutoff.h41_through}；拍卖 ${model.input_cutoff.auction_through}）` })
        )
      : null,
    tableRegion(h, `${target.target_period} 预测与基准对照表`, h(
      'table',
      { class: 'fc-table' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: '方法' }), h('th', { scope: 'col', text: '点估（亿美元）' }), h('th', { scope: 'col', text: '80% 区间' }), h('th', { scope: 'col', text: '口径' }))),
      h('tbody', {}, ...methodRows)
    )),
    h('p', { class: 'fc-small' }, h('b', { text: '首发状态：' }), release?.outcome ? `已核验实测 ${formatSigned(release.outcome.actual)}` : '待验（尚无经原件核验的首发实测）'),
    release?.calendar?.scheduled_release_date
      ? h('p', { class: 'fc-small fc-warn', text: `官方预告 ${release.calendar.scheduled_release_date} 发布；这是发布日期，不是已有实测。` })
      : h('p', { class: 'fc-small fc-muted', text: '本账尚未核实具体发布日期；不推算日期，也不填实测。' }),
    ...benchMeta,
    metaRows.length ? h('details', { class: 'fc-details' }, h('summary', { text: '冻结元数据与原始字段' }), ...metaRows) : null
  );
}

function renderTargetsList(h, view, filteredTargets) {
  if (!filteredTargets.length) {
    return h('div', { class: 'fc-empty' }, '当前筛选条件下没有匹配的冻结预测记录；请放宽目标月、方法或时间分类筛选。');
  }
  return h(
    'div',
    { class: 'fc-grid' },
    ...filteredTargets.map((t) => renderTargetCard(h, view, t))
  );
}

function renderScoreboard(h, view) {
  const sb = view.scoreboard;
  if (sb.n_targets_scored > 0 && sb.by_timing?.length > 1) {
    return h('section', { class: 'fc-block' }, h('h3', { text: '按预测时点分别核验' }), ...sb.by_timing.map((group) => renderScoreboard(h, { ...view, scoreboard: group })));
  }
  const rows = sb.methods.map((m) => {
    const coverageText = m.scored === 0
      ? '待验'
      : m.coverage_pct === null
        ? '不适用（无区间）'
        : formatPct(m.coverage_pct);
    const widthText = m.scored === 0
      ? '待验'
      : m.avg_interval_width === null
        ? '不适用（无区间）'
        : formatNumber(m.avg_interval_width);
    return h(
      'tr',
      {},
      h('td', {}, h('b', { text: m.label })),
      h('td', { class: 'num' }, String(m.registered)),
      h('td', { class: 'num' }, m.scored ? String(m.scored) : '0（待验）'),
      h('td', { class: 'num' }, m.mae === null ? '待验' : formatNumber(m.mae)),
      h('td', { class: 'num' }, coverageText),
      h('td', { class: 'num' }, widthText),
      h('td', { class: 'fc-small' }, m.status === 'scored' ? '已计分' : h('span', { class: 'fc-warn', text: '待验' }))
    );
  });
  const pending = sb.status !== 'scored';
  return h(
    'section',
    { class: 'fc-block' },
    h('h3', { text: sb.timing_class ? (TIMING_LABELS[sb.timing_class] || sb.timing_class) + ' · 首发评分' : '评分（只认首发实测）' }),
    h('p', { class: pending ? 'fc-warn' : '', text: sb.message }),
    tableRegion(h, '预测账首发评分表', h(
      'table',
      { class: 'fc-table' },
      h('caption', { class: 'fc-small fc-muted', style: 'text-align:left;padding:4px 0' }, '同一目标月、同一 input cutoff、同一 information_set_id 才进入同一比较集合；无首发实测时显示“待验”，不造 0%。'),
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col', text: '方法' }), h('th', { scope: 'col', text: '已登记' }), h('th', { scope: 'col', text: '同口径已核验样本' }),
        h('th', { scope: 'col', text: 'MAE（平均绝对误差）' }), h('th', { scope: 'col', text: '80% 覆盖' }), h('th', { scope: 'col', text: '平均区间宽' }), h('th', { scope: 'col', text: '状态' })
      )),
      h('tbody', {}, ...rows)
    )),
    h('p', { class: 'fc-small fc-muted', text: '覆盖率只对声明了区间的模型计算；基准无区间，“不适用”不等于 0%。样本为 0 时不做优劣裁定，也不选“胜者”。' }),
    h('p', { class: 'fc-small fc-muted', text: `当前共同样本：${sb.n_targets_scored} 个目标月；待首发：${sb.pending_targets.length} 个；因口径/缺方法排除：${sb.excluded_targets.length} 个。` })
  );
}

function renderReleases(h, view) {
  const rows = view.releases.map((r) => h(
    'tr',
    {},
    h('td', {}, h('b', { text: r.target_period })),
    h('td', {}, r.calendar?.scheduled_release_date || (r.calendar?.status === 'not_announced' ? '官方未预告' : '—')),
    h('td', {}, r.outcome ? formatSigned(r.outcome.actual) : h('span', { class: 'fc-warn', text: '待验（无）' })),
    h('td', { class: 'fc-small' }, r.label)
  ));
  return h(
    'section',
    { class: 'fc-block' },
    h('h3', { text: '发布日程与首发状态' }),
    tableRegion(h, '官方发布日程与首发状态表', h(
      'table',
      { class: 'fc-table' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: '目标月' }), h('th', { scope: 'col', text: '官方日程' }), h('th', { scope: 'col', text: '首发实测' }), h('th', { scope: 'col', text: '状态' }))),
      h('tbody', {}, ...rows)
    )),
    h('p', { class: 'fc-small fc-muted', text: '12/15 是官方对 2026-10 数据的预告发布日期，不是已有实测；未取得官方原始文件前不填 actual。' })
  );
}

function renderProtocol(h, view) {
  const cov = view.coverage;
  const screen = cov.screen;
  const limits = screen?.limits || [];
  return h(
    'section',
    { class: 'fc-block' },
    h('h3', { text: '向前滚动协议与当前档案边界' }),
    h('p', { class: 'fc-small' }, h('b', { text: '怎么向前滚：' }), '每个截止时点先保存原始输入快照（H.4.1、拍卖、TIC 最新已发布月报），立即冻结模型与两个基准；官方首发后保存原件再计分；后续修订只追加修订记录，不改旧预测。'),
    h('p', { class: 'fc-small' }, h('b', { text: '当前真实覆盖：' }), `${cov.forecast_records} 条冻结预测、${cov.target_periods.length} 个目标月（${cov.target_periods.join('、')}）、${cov.verified_first_release_outcomes} 条经原件核验的首发实测；官方 TIC 当前表只到 ${screen?.official_series?.latest_period || '—'}（${screen?.official_series?.latest_release_date || '—'} 发布），且是当前修订版，不是逐月 vintage。`),
    h('p', { class: 'fc-small fc-warn' }, '边界：没有 2026-11-30 之前的可核验实时预测档案，因此不能重放 2025-10 至 2026-09 的“当时预测”；站内历史留一法数字不能替代本账。'),
    limits.length ? h('ul', { class: 'fc-ul fc-small' }, ...limits.map((t) => h('li', { text: t }))) : null
  );
}

function renderAll(doc, h, view, links) {
  const sb = view.scoreboard;
  const integrity = view.integrity;
  const chipClass = sb.status === 'scored' ? 'fc-chip fc-ok' : 'fc-chip fc-pending';

  // Browser-side instant chain & provenance hash verification status bar
  const provTag = h('span', { class: 'fc-vtag', dataset: { fcProvStatus: 'pending' }, text: `随包原件：${view.sources.length} 份待核验` });
  const reverifyBtn = h('button', { type: 'button', class: 'fc-btn quiet', dataset: { fcReverify: '1' }, text: '↻ 复核封存链' });
  const verifyBar = h(
    'div',
    { class: `fc-verify-bar${integrity.ok ? '' : ' fc-bad'}`, role: 'status', 'aria-live': 'polite', dataset: { fcVerifyBar: '1' } },
    h('div', { class: 'fc-verify-list' },
      h('span', {
        class: `fc-vtag ${integrity.ok ? 'ok' : 'bad'}`,
        text: integrity.ok
          ? `✓ 封存哈希链即时校验通过（${integrity.verified_records}/${integrity.total_records} 条记录）`
          : `⚠ 封存哈希链校验失败（${integrity.errors[0] || '记录异常'}）`
      }),
      h('span', {
        class: `fc-vtag ${integrity.config_ok ? 'ok' : 'bad'}`,
        title: integrity.config_sha256 || '',
        text: `配置指纹：${shortSha(integrity.config_sha256)} ${integrity.config_ok ? '吻合' : '不匹配'}`
      }),
      h('span', {
        class: `fc-vtag ${integrity.chain_ok ? 'ok' : 'bad'}`,
        title: integrity.head_record_sha256 || '',
        text: `链头：${shortSha(integrity.head_record_sha256)}`
      }),
      provTag
    ),
    reverifyBtn
  );

  let latestProvReport = null;
  const runProvCheck = async () => {
    provTag.textContent = `正在核对 ${view.sources.length} 份随包原件 SHA-256…`;
    provTag.className = 'fc-vtag';
    const rep = await verifyBundledProvenance(view, links);
    latestProvReport = rep;
    if (!rep.supported) {
      provTag.textContent = `随包原件：已登记 ${rep.total} 份 SHA-256（离线可用 audit-ledger.mjs 核验）`;
      provTag.className = 'fc-vtag';
      if (provTag.dataset) provTag.dataset.fcProvStatus = 'recorded';
    } else if (rep.errors.length === 0 && rep.verified === rep.total) {
      provTag.textContent = `随包原件：${rep.verified}/${rep.total} 字节与 SHA-256 吻合`;
      provTag.className = 'fc-vtag ok';
      if (provTag.dataset) provTag.dataset.fcProvStatus = 'verified';
    } else {
      provTag.textContent = `随包原件异常：${rep.verified}/${rep.total} 通过`;
      provTag.className = 'fc-vtag bad';
      if (provTag.dataset) provTag.dataset.fcProvStatus = 'mismatch';
    }
  };
  if (typeof reverifyBtn.addEventListener === 'function') {
    reverifyBtn.addEventListener('click', () => { runProvCheck(); });
  }
  Promise.resolve().then(runProvCheck).catch(() => {});

  // Filter & One-Click Export Toolbar
  const targetSel = h('select', { dataset: { fcFilter: 'target' }, 'aria-label': '筛选预测目标月' },
    h('option', { value: 'all', text: '全部目标月' }),
    ...view.targets.map((t) => h('option', { value: t.target_period, text: t.target_period }))
  );
  const methodSel = h('select', { dataset: { fcFilter: 'method' }, 'aria-label': '筛选预测方法' },
    h('option', { value: 'all', text: '全部三种方法' }),
    h('option', { value: 'model', text: '模型（H.4.1 + 拍卖桥接）' }),
    h('option', { value: 'benchmark_last', text: '基准：最近一期' }),
    h('option', { value: 'benchmark_mean3', text: '基准：最近三期均值' })
  );
  const timingSel = h('select', { dataset: { fcFilter: 'timing' }, 'aria-label': '筛选封存时间分类' },
    h('option', { value: 'all', text: '全部时间分类' }),
    h('option', { value: 'post_period_pre_release', text: '期末后、首发前封存' }),
    h('option', { value: 'in_period_pre_release', text: '期内、首发前封存' })
  );
  const exportCsvBtn = h('button', { type: 'button', id: 'forecast-export-csv', class: 'fc-btn', dataset: { fcExport: 'csv' }, text: '↓ 导出当前筛选 CSV' });
  const exportJsonBtn = h('button', { type: 'button', id: 'forecast-export-json', class: 'fc-btn', dataset: { fcExport: 'json' }, text: '↓ 导出带 SHA-256 JSON' });
  const filterStatus = h('div', {
    class: 'fc-filter-status',
    'aria-live': 'polite',
    dataset: { fcFilterCount: '1' },
    text: `当前展示 ${view.summary.forecast_count} / ${view.summary.forecast_count} 条冻结预测（${view.summary.target_count} 个目标月），导出自动携带链头 SHA-256 (${shortSha(integrity.head_record_sha256)})。`
  });

  const toolbar = h(
    'div',
    { class: 'fc-toolbar', role: 'region', 'aria-label': '预测账筛选与导出工具栏' },
    h('div', { class: 'fc-filters' },
      h('label', { class: 'fc-field' }, '目标月', targetSel),
      h('label', { class: 'fc-field' }, '预测方法', methodSel),
      h('label', { class: 'fc-field' }, '封存时间分类', timingSel)
    ),
    h('div', { class: 'fc-actions' }, exportCsvBtn, exportJsonBtn),
    filterStatus
  );

  const targetsHost = h('div', { dataset: { fcTargetsHost: '1' } }, renderTargetsList(h, view, view.targets));

  const currentFilters = () => ({
    target: targetSel.value || 'all',
    method: methodSel.value || 'all',
    timing: timingSel.value || 'all'
  });

  const applyFilters = () => {
    const { filters, targets, records } = filterForecastRecords(view, currentFilters());
    const nextGrid = renderTargetsList(h, view, targets);
    if (typeof targetsHost.replaceChildren === 'function') targetsHost.replaceChildren(nextGrid);
    else {
      while (targetsHost.firstChild) targetsHost.removeChild(targetsHost.firstChild);
      targetsHost.appendChild(nextGrid);
    }
    filterStatus.textContent = `当前筛选（目标月:${filters.target} / 方法:${filters.method} / 时点:${filters.timing}）：展示 ${records.length} / ${view.summary.forecast_count} 条冻结预测（${targets.length} 个目标月），导出携带链头 SHA-256 (${shortSha(integrity.head_record_sha256)})。`;
  };

  for (const sel of [targetSel, methodSel, timingSel]) {
    if (typeof sel.addEventListener === 'function') sel.addEventListener('change', applyFilters);
  }
  if (typeof exportCsvBtn.addEventListener === 'function') {
    exportCsvBtn.addEventListener('click', () => {
      const f = currentFilters();
      const suffix = [f.target, f.method].filter((x) => x !== 'all').join('-') || 'all';
      triggerDownload(doc, exportForecastCSV(view, f), `forecast-ledger-${suffix}.csv`, 'text/csv;charset=utf-8');
    });
  }
  if (typeof exportJsonBtn.addEventListener === 'function') {
    exportJsonBtn.addEventListener('click', () => {
      const f = currentFilters();
      const suffix = [f.target, f.method].filter((x) => x !== 'all').join('-') || 'all';
      triggerDownload(doc, exportForecastJSON(view, f, latestProvReport), `forecast-ledger-${suffix}-sha256.json`, 'application/json;charset=utf-8');
    });
  }

  const root = h(
    'section',
    { class: 'fc-root', 'data-part': 'forecast-ledger' },
    h(
      'header',
      { class: 'fc-head' },
      h('div', {},
        h('h2', { class: 'fc-title', text: '可封存预测账' }),
        h('p', { class: 'fc-sub', text: '只登记先冻结、后对首发的预测；滚动镜像的后来重算不得覆写。' })
      ),
      h('div', { class: 'fc-chips' },
        h('span', { class: 'fc-chip', text: `${view.summary.forecast_count} 条冻结记录 · ${view.summary.target_count} 个目标月` }),
        h('span', { class: 'fc-chip', text: `已核验首发 ${view.summary.verified_outcomes} 条` }),
        h('span', { class: chipClass, text: sb.status === 'scored' ? `已计分 ${sb.n_targets_scored} 个目标月` : '评分待验' })
      )
    ),
    verifyBar,
    h(
      'div',
      { class: 'fc-callout' },
      h('b', { text: '历史留一法 ≠ 当时预测。' }),
      '站内既有的历史留一法数字，是用当前版本历史数据做留一回验，训练可能使用被检验月之后的月份；本账只承认先有原始快照、后有首发的记录，两者不合并、不互相替代。'
    ),
    toolbar,
    targetsHost,
    renderScoreboard(h, view),
    renderReleases(h, view),
    renderHost(h, view),
    renderProtocol(h, view),
    renderSources(h, view, links),
    h('p', { class: 'fc-footer', text: `账本 schema：${view.ledger.schema} v${view.ledger.schema_version} · 哈希链头：${shortSha(view.ledger.hash?.head_record_sha256)}` })
  );
  return root;
}

export async function renderForecast(container, obs = null, options = {}) {
  const mount = typeof container === 'string'
    ? (globalThis.document ? globalThis.document.querySelector(container) : null)
    : container;
  if (!mount) throw new TypeError('renderForecast: 找不到挂载容器');
  const doc = options.document || mount.ownerDocument || globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') throw new TypeError('renderForecast: 需要一个 DOM document');
  const ledger = options.ledger || await loadLedger(options.ledgerUrl || FORECAST_LEDGER_URL);
  if (options.styles !== false) ensureStyles(doc);
  const h = createRenderer(doc);
  const base = options.baseUrl ? new URL(String(options.baseUrl)) : new URL('.', import.meta.url);
  const links = {
    ledger: new URL('./data/forecast-ledger.json', base).href,
    audit: new URL('./scripts/audit-ledger.mjs', base).href,
    append: new URL('./scripts/append-record.mjs', base).href,
    readme: new URL('./downloads/forecast-maintenance.md', base).href,
    provenance: (p) => new URL(`./data/${p}`, base).href
  };
  const view = buildForecastView(ledger, obs);
  let root = renderAll(doc, h, view, links);
  if (typeof mount.replaceChildren === 'function') mount.replaceChildren(root);
  else {
    while (mount.firstChild) mount.removeChild(mount.firstChild);
    mount.appendChild(root);
  }
  const handle = {
    element: root,
    ledger,
    view,
    async refresh() {
      const next = options.ledger || await loadLedger(options.ledgerUrl || FORECAST_LEDGER_URL);
      const nextView = buildForecastView(next, obs);
      const nextRoot = renderAll(doc, h, nextView, links);
      if (root.parentNode) {
        if (typeof root.parentNode.replaceChild === 'function') root.parentNode.replaceChild(nextRoot, root);
        else {
          root.parentNode.removeChild(root);
          mount.appendChild(nextRoot);
        }
      } else {
        mount.appendChild(nextRoot);
      }
      root = nextRoot;
      handle.element = root;
      handle.ledger = next;
      handle.view = nextView;
      return handle;
    },
    destroy() {
      if (root?.parentNode) root.parentNode.removeChild(root);
      root = null;
    }
  };
  return handle;
}
