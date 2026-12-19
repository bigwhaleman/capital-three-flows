import {alignSector} from './sector-live-v26.mjs';
import * as signalsMod from './signals-v26.mjs';
import { fixedPack,installed,mirror,pinURL } from './snapshot-v26.mjs';
import { renderLedger } from './ledger.mjs';
import { renderForecast } from './forecast.mjs';
import { renderCustodyResidual, decomposeCustodySeries, DEFAULT_DURATION } from './custody-residual.mjs';
import { renderIdentPhase } from './ident-phase.mjs';
import { renderTutorialPage, renderOverviewGuideStrip, initGuidedTour, sanitizeHash } from './tutorial.mjs';
import { buildTutorialModel } from './tutorial-data.mjs';
import { ASSETS, COLORS, INITIAL, DEFAULT, PRESETS, FACTORS, IDIO, COV, config, simulate, events, sensitivity, calibrateFromObservations } from './engine.mjs';
import { IDENT_DEFAULTS, IDENT_FLOW_LIMIT, IDENT_CAP_LIMIT, sanitizeIdentInput, identifyIdent, computeTippingThresholds, identObservedFromSnapshot, buildIdentShare, encodeIdentShare, decodeIdentShare, identExportJSON, coerceIdentPayload, fmtExact, fmtSignedExact } from './ident-core.mjs';
import {
  DEFAULT_MAX_TOKENS,
  RETRY_BOOST_MAX_TOKENS,
  PLATFORM_MODEL_PRESETS,
  getAiStatus,
  getPlatformSsoRemember,
  setPlatformSsoRemember,
  startPlatformOAuthLogin,
  handlePlatformOAuthCallback,
  clearPlatformVisitorSession,
  purgeLegacyClarvyKeyStorage,
  loadAiModelPrefs,
  saveAiModelPrefs,
  recordRecentModel,
  estimateTextTokens,
  estimateMessagesTokens,
  loadAiUsageStats,
  recordAiUsage,
  resetAiUsageStats,
  formatTokenCount,
  streamClarvyChat
} from './clarvy-ai.mjs';

const { RELEASE: RAW_RELEASE, TIC, summarize, flowWords, custodyWords, spreadWords } = signalsMod;
const RELEASE = Object.freeze({
  ui: '2.12',
  edition: '20261205-v212',
  model: '2.5',
  bridge: '2.5',
  schema: 1,
  ...(RAW_RELEASE || {}),
  ui: RAW_RELEASE?.ui || '2.12',
  edition: RAW_RELEASE?.edition || '20261205-v212'
});
const DEFAULT_SNAP_SHA = '19607928e6f60f45c6de785f95d2352f8845a7840bcb78b5e8d365a49c79b2da';
let snapInfo={}, sectorCatalog=null, bundledSectors=null, lastAttemptSector=null;
const fixedID=new URL(location.href).searchParams.get('snapshot');
const inEditionPath=location.pathname.includes('/editions/');

function siteRootURL() {
  const u = new URL('./', location.href);
  const idx = u.pathname.indexOf('/editions/');
  if (idx >= 0) u.pathname = u.pathname.slice(0, idx + 1);
  u.search = '';
  u.hash = '';
  return u;
}

function resolveSitePath(relPath) {
  return new URL(String(relPath || '').replace(/^\.?\//, ''), siteRootURL());
}

function getEditionArchive() {
  const sha = snapInfo?.sha || DEFAULT_SNAP_SHA;
  const fallback = [
    {
      edition: RELEASE.edition,
      label: `V${RELEASE.ui} 当前线上版（${RELEASE.edition}）`,
      ui: RELEASE.ui,
      date: '2026-12-05',
      current: true,
      online: true,
      path: 'index.html',
      snapshot: sha,
      pinnedPath: `?snapshot=${sha}#overview?panel=forecast`,
      methodDoc: 'downloads/method-v29.md',
      summary: '升级 Gemini 4 深度模型目录、默认 4096 防截断与 8192 自动升额恢复、极简化一键授权抽屉并根修手机端消息重叠排版。'
    }
  ];
  const rawList = Array.isArray(signalsMod.EDITION_ARCHIVE) ? signalsMod.EDITION_ARCHIVE : null;
  if (!rawList || !rawList.length) return fallback;
  const byId = new Map(fallback.map(item => [item.edition, item]));
  return rawList.map(item => {
    const ed = item.edition || item.id || '';
    const base = byId.get(ed) || {};
    const itemSha = item.snapshot || item.snapshot_sha256 || item.sha256 || base.snapshot || sha;
    const isCurrent = Boolean(item.current ?? item.is_current ?? (ed === RELEASE.edition));
    const isOnline = item.online !== undefined ? Boolean(item.online) : isCurrent;
    const relPath = isOnline ? (item.path || item.href || base.path || 'index.html').replace(/^\.?\//, '') : '';
    const rawPinned = isOnline
      ? (item.pinned_url || item.pinnedPath || base.pinnedPath || `?snapshot=${itemSha}#overview?panel=forecast`)
      : '';
    return {
      edition: ed || base.edition || RELEASE.edition,
      label: item.label || base.label || ed,
      ui: item.ui || item.version || base.ui || RELEASE.ui,
      date: item.date || item.released_at || base.date || '2026-12-05',
      current: isCurrent,
      online: isOnline,
      path: relPath,
      snapshot: itemSha,
      pinnedPath: rawPinned ? rawPinned.replace(/^https?:\/\/[^/]+\//, '').replace(/^\.?\//, '') : '',
      methodDoc: item.method_doc || item.methodDoc || base.methodDoc || '',
      summary: item.summary || item.note || item.description || item.changes || base.summary || ''
    };
  });
}

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 2) => Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
const sgn = (v, d = 2) => Number.isFinite(v) ? (v > 1e-7 ? '+' : '') + fmt(Math.abs(v) < 1e-7 ? 0 : v, d) : '—';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function fmtMonthLabel(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '当期';
  return `${Number(ym.slice(5))}月`;
}

function periodMeta() {
  const ticPeriod = obs?.sources?.tic_transactions?.period || '';
  const ticMon = fmtMonthLabel(ticPeriod);
  const ms = obs?.nowcast?.months || [];
  const firstM = ms[0]?.period || '';
  const lastM = ms.at(-1)?.period || '';
  let ncRange = '近月';
  if (ms.length === 1) {
    ncRange = fmtMonthLabel(firstM);
  } else if (ms.length > 1) {
    const y1 = firstM.slice(0, 4), y2 = lastM.slice(0, 4);
    ncRange = y1 === y2
      ? `${Number(firstM.slice(5))}—${Number(lastM.slice(5))}月`
      : `${y1.slice(2)}年${Number(firstM.slice(5))}月—${y2.slice(2)}年${Number(lastM.slice(5))}月`;
  }
  const ncStartMon = firstM ? fmtMonthLabel(firstM) : '近月';
  const ncEndMon = lastM ? fmtMonthLabel(lastM) : ticMon;
  const worldHist = obs?.sources?.tic_transactions?.regions?.world?.history || [];
  const recent12 = worldHist.slice(-12);
  let peakRow = worldHist.at(-1) || null;
  for (const r of recent12) {
    if (Number.isFinite(r.total) && (!peakRow || r.total > peakRow.total)) peakRow = r;
  }
  const peakMon = peakRow?.period ? fmtMonthLabel(peakRow.period) : ticMon;
  const peakVal = peakRow?.total ?? null;
  return { ticPeriod, ticMon, ncRange, ncStartMon, ncEndMon, peakMon, peakVal };
}

const PAGES = ['overview', 'brief', 'model', 'observed', 'method', 'guide'];

const PARAMS = [
  ['gapEnd', '中国股票远端回报差', -4, 8, .25, '个百分点/年', '中国减美国，本币预期回报差；不是收益率预测。'],
  ['tau', '条件改善的时间常数', 3, 30, 1, '个月', '越小变化越快；不预设某个月必然转折。'],
  ['fx', '人民币净预期回报贡献', -4, 4, .25, '个百分点/年', '股票承受完整敞口，债券按未套保比例折算。'],
  ['flowFeedback', '美资外流→压力内生反馈', 0, 3, .1, '无量纲', '刻画美国股债净流出对再融资压力 P 的反哺；0 为单向基准。'],
  ['ratePass', '紧缩/政策→利率与黄金传导', 0, 2, .1, '无量纲', '控制紧缩 I 抬升美元现金套息锚、宽松 R 压低现金利率的强度。'],
  ['speed', '自愿配置速率上限', .1, 1.5, .05, '月⁻¹', '实际速率受通道流动性闸门 H 与边际优势约束。'],
  ['cashShock', '美元现金需求冲击', 0, 1.5, .05, '无量纲', '提高最低现金目标并触发字典序优先强售。'],
  ['access', '中国资产通道可达性', 0, 1, .05, '比例', '0 为关闭进出通道（含强售），1 为无额外额度限制。'],
  ['confirm', '持续确认长度', 1, 6, 1, '个月', '连续满足判据的月数；情景判据而非经验常数。']
];

const ADV = [
  ['gap0', '股票起始回报差', -8, 4, .25, '个百分点/年', '起点假设，不由今天的市场总市值推断。'],
  ['bond0', '债券起始回报差', -6, 4, .25, '个百分点/年', '持有期预期总回报差，含久期影响。'],
  ['bondEnd', '债券远端回报差', -4, 6, .25, '个百分点/年', '与股票独立；不以名义政策利差代替总回报。'],
  ['bondHedge', '中国债券外汇套保比例', 0, 1, .05, '比例', '1 为完全套保（不承受 fx 项），0 为完全敞口。'],
  ['friction', '中国资产退出折价', 0, 2, .1, '个百分点/年', '额外流动性与退出补偿，不与单次交易费重复计。'],
  ['costUC', '跨境进入中资单次成本', 0, 40, 1, 'bp', '对美股债、美元现金及第三地进入中资桶一致生效。'],
  ['costCU', '跨境退出中资单次成本', 0, 40, 1, 'bp', '从中资桶退往任意境外桶一致生效，消除绕道漏洞。'],
  ['tight', '起始融资收紧强度', 0, 2, .05, '无量纲', '抬升美元短端现金锚并压低通道流动性 H。'],
  ['tightEnd', '远端融资收紧强度', 0, 2, .05, '无量纲', '假如未来融资环境逐步收敛到该水平。'],
  ['threshold', '政策响应压力阈值', .2, .8, .05, '无量纲', '压力 P 越过阈值后触发政策缓释反应函数。'],
  ['policy', '政策响应启用', 0, 1, 1, '0/1', '关闭后无政策宽松托底，压力仅靠自然衰减。'],
  ['gamma', '组合协方差风险厌恶', .5, 6, .25, '无量纲', '保留七类资产因子相关性矩阵。'],
  ['conc', '市场容量与集中度弹性', 0, 20, 1, '个百分点/年', '防止单一市场被线性推至 0% 角点清零。'],
  ['deductCost', '实付交易费扣减资产池', 0, 1, 1, '0/1', '0 为纯配置指数守恒（同步统计摩擦），1 为实扣本金。'],
  ['mark', '共同估值基准漂移', -30, 30, 1, '%/年', '独立于预期回报差，不计入交易净流量。']
];

const ID_SPECS = [
  ['nU', '美国侧净交易输入 n_U', -600, 600, 10, '亿美元/月', '正为净流入美国、负为净流出美国。实测来源为美国财政部 TIC 表 1「美国长期证券：外国居民净买卖」全球合计：仅长期证券、仅美国一侧，不含短期票据、银行跨境流与直接投资，不能当作全口径净流。滑块只做粗调，精确值请用数字框（原值不取整）。'],
  ['nC', '中国侧净交易输入 n_C', -600, 600, 10, '亿美元/月', '正为净流入中国、负为净流出中国。中国侧暂无同期、同口径、同频率的经验证实测（SAFE 组合投资为季度/居民口径；TIC「中国内地」行只是中国居民买卖美国证券的单侧子通道）。缺值时不填默认值；需要演示时请手动输入情景值。'],
  ['tol', '双侧统计与口径误差界 ±δ', 0, 200, 5, '亿美元/月', '情景假设：允许居民归属/风险归属与控制方归属不完全对齐的对称误差带，同时作用于 n_U 与 n_C；非官方统计。'],
  ['capR', '第三地/现金中转容量上限', 0, 600, 10, '亿美元/月', '情景假设：离岸枢纽、第三地与美元现金池的单向单月吞吐上限（每个中转腿分别生效）；非官方统计。'],
  ['capUC', '中美直连单向通道上限', 50, 800, 10, '亿美元/月', '情景假设：中美直连单月单向通道上限；本工具进出中资直连共用同值 capUC = capCU（互联互通、QFII/QDII 等合计），非官方统计。']
];

let state = { preset: 'base', p: config(), month: 1, chart: 'J', page: 'overview', htab: 'cnhk', theme: 'light', showNowcast: true };
let idState={...IDENT_DEFAULTS,mode:'observed',nU:null,nC:null,nUSource:'missing',nCSource:'missing_comparable',observedPeriod:null,observed:null};
let idSnapshot = null;
let rows = [], ev = null, sens = null, obs = null, archive = null, presetCache = null;
let timer = null, redrawTimer, sensTimer, toastTimer, busy = false;

function themeColors() {
  const dark = state.theme === 'dark';
  return {
    grid: dark ? '#22354d' : '#e6edf6',
    zero: dark ? '#5b7594' : '#94a7c0',
    axis: dark ? '#839ab5' : '#5b708f',
    cyan: dark ? '#38cbb8' : '#0d9488',
    blue: dark ? '#5894ff' : '#2563eb',
    amber: dark ? '#f0b25c' : '#d97706',
    red: dark ? '#f27b88' : '#e11d48',
    purple: dark ? '#a792f6' : '#7c3aed',
    winFill: dark ? '#3bc5ac' : '#0d9488'
  };
}

function applyTheme(t) {
  state.theme = t === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = state.theme;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = state.theme === 'dark' ? '#0b1422' : '#f4f7fb';
  const btn = $('#theme-toggle');
  if (btn) btn.textContent = state.theme === 'dark' ? '☀ 浅色' : '☾ 深色';
  try { localStorage.setItem('three_flows_theme', state.theme); } catch { /* ignore */ }
}

try {
  const saved = localStorage.getItem('three_flows_theme');
  if (saved === 'dark' || saved === 'light') applyTheme(saved);
} catch { /* ignore */ }

$('#theme-toggle')?.addEventListener('click', () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  renderActiveCharts();
});

function toast(s) {
  $('#toast').textContent = s;
  $('#toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3600);
}

function sparkline(vals, color, h = 36) {
  const clean = (vals || []).filter(Number.isFinite);
  if (clean.length < 2) return '<div class="micro">—</div>';
  const W = 180, pad = 3;
  let lo = Math.min(...clean), hi = Math.max(...clean);
  if (hi === lo) { lo -= 1; hi += 1; }
  const x = i => (i / (clean.length - 1)) * W;
  const y = v => pad + (hi - v) / (hi - lo) * (h - pad * 2);
  const d = clean.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const lastX = x(clean.length - 1).toFixed(1), lastY = y(clean.at(-1)).toFixed(1);
  return `<svg viewBox="0 0 ${W} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${lastX}" cy="${lastY}" r="3" fill="${color}"/></svg>`;
}

function controls(list, prefix = 'p', values = state.p) {
  return list.map(([k, label, min, max, step, u, desc]) =>
    `<div class="control"><label for="${prefix}-${k}">${label}<output id="o-${prefix}-${k}"></output></label><input id="${prefix}-${k}" data-${prefix}="${k}" type="range" min="${min}" max="${max}" step="${step}" value="${values[k]}"><div class="ends"><span>${min} ${esc(u)}</span><span>${max}</span></div><p>${desc}</p></div>`
  ).join('');
}

$('#controls').innerHTML = controls(PARAMS, 'p', state.p);
$('#advanced-controls').innerHTML = controls(ADV, 'p', state.p);
renderIdControls();
$$('[data-id]').forEach(el => el.addEventListener('input', () => {
  const k = el.dataset.id;
  const n = Number(el.value);
  if (!Number.isFinite(n)) return;
  idState[k] = n;
  if (k === 'nU') { idState.nUSource = 'manual'; idState.mode = 'scenario'; idState.observedPeriod = null; idState.observed = null; }
  if (k === 'nC') { idState.nCSource = 'manual'; idState.mode = 'scenario'; }
  renderIdentification();
}));
$$('[data-idnum]').forEach(el => el.addEventListener('change', () => applyIdentNumber(el.dataset.idnum, el.value)));
$('#presets').innerHTML = Object.entries(PRESETS).map(([k, v]) => `<button data-preset="${k}" aria-pressed="false">${v.label}</button>`).join('');

function stop() {
  clearInterval(timer);
  timer = null;
  $('#play').textContent = '▶';
  $('#play').setAttribute('aria-label', '播放情景路径');
}

function unitSuffix(u) {
  if (u.includes('个百分点')) return ' pp';
  if (u === 'bp') return ' bp';
  if (u === '个月') return ' 月';
  if (u === '亿美元/月') return ' 亿';
  return '';
}

function syncControls() {
  for (const [k, , , , step, u] of [...PARAMS, ...ADV]) {
    $('#p-' + k).value = state.p[k];
    $('#o-p-' + k).textContent = fmt(state.p[k], step < 1 ? (step < .1 ? 2 : 1) : 0) + unitSuffix(u);
  }
  $$('[data-preset]').forEach(b => {
    const yes = b.dataset.preset === state.preset;
    b.classList.toggle('active', yes);
    b.setAttribute('aria-pressed', String(yes));
  });
  $('#scenario-brief').textContent = PRESETS[state.preset].brief;
}

function chart(target, series, { min = null, max = null, includeZero = true, refLine = null, unit = '', selection = null, windows = [], bands = [], splitIndex = null, splitNote = '', height = 245, labels = null } = {}) {
  const el = $(target);
  if (!el) return;
  const tc = themeColors();
  const width = Math.max(300, el.clientWidth || 560), W = width, H = height, l = 54, r = 14, t = 24, b = 30, n = series[0]?.values.length || 0;
  if (!n) { el.innerHTML = '<p class="chart-empty">没有同口径的有效序列；未以情景数据代替。</p>'; return; }
  const bandVals = bands.flatMap(bd => [...(bd.low || []), ...(bd.high || [])]).filter(Number.isFinite);
  const values = [...series.flatMap(s => s.values).filter(Number.isFinite), ...bandVals];
  if (refLine !== null && Number.isFinite(refLine)) values.push(refLine);
  if (!values.length) { el.innerHTML = '<p class="chart-empty">当前分项暂无有效观测。</p>'; return; }
  let lo = min ?? (includeZero ? Math.min(0, ...values) : Math.min(...values));
  let hi = max ?? (includeZero ? Math.max(0, ...values) : Math.max(...values));
  if (hi === lo) hi = lo + 1;
  const pad = (hi - lo) * (includeZero ? .08 : .16);
  if (min === null) lo = (!includeZero && Math.min(...values) >= 0) ? Math.max(0, lo - pad) : lo - pad;
  if (max === null) hi += (hi - lo) * .10;
  const x = i => l + i * (W - l - r) / Math.max(1, n - 1), y = v => t + (hi - v) * (H - t - b) / (hi - lo);
  const hasSplit = splitIndex !== null && splitIndex >= 0 && splitIndex < n - 1;
  const rightNote = hasSplit ? (W < 460 ? '虚线:高频估算(80%区间)' : (splitNote || '实线:官方实测 ｜ 虚线+阴影:高频估算(80%区间)')) : '';
  let s = `<svg viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-roledescription="可交互时间序列图表（左右方向键逐期检视）" aria-label="${esc(series.map(x => x.name).join('、') + '；' + unit)}"><text x="${l}" y="12" font-size="10" fill="${tc.axis}">${esc(unit)}</text>${rightNote ? `<text x="${W - r}" y="12" text-anchor="end" font-size="9.5" fill="${tc.blue}">${esc(rightNote)}</text>` : ''}`;
  for (const win of windows) {
    const a = win.start, z = win.end ?? n - 1;
    s += `<rect x="${x(a)}" y="${t}" width="${Math.max(1, x(z) - x(a))}" height="${H - t - b}" fill="${tc.winFill}" opacity=".09"/>`;
  }
  if (hasSplit) {
    s += `<rect x="${x(splitIndex).toFixed(2)}" y="${t}" width="${Math.max(1, W - r - x(splitIndex)).toFixed(2)}" height="${H - t - b}" fill="${tc.blue}" opacity=".045"/>`;
  }
  for (let i = 0; i < 5; i++) {
    const v = lo + (hi - lo) * i / 4;
    s += `<line x1="${l}" y1="${y(v)}" x2="${W - r}" y2="${y(v)}" stroke="${tc.grid}" stroke-dasharray="2 4"/><text x="${l - 8}" y="${y(v) + 3}" text-anchor="end" font-family="monospace" font-size="9.5" fill="${tc.axis}">${fmt(v, Math.abs(hi - lo) > 25 ? 0 : 1)}</text>`;
  }
  if (lo < 0 && hi > 0) s += `<line x1="${l}" y1="${y(0)}" x2="${W - r}" y2="${y(0)}" stroke="${tc.zero}" stroke-width="1"/>`;
  if (refLine !== null && refLine >= lo && refLine <= hi) {
    s += `<line x1="${l}" y1="${y(refLine)}" x2="${W - r}" y2="${y(refLine)}" stroke="${tc.amber}" stroke-width="1.4" stroke-dasharray="5 4"/>`;
  }
  for (const bd of bands) {
    let run = [];
    const flushRun = () => {
      if (run.length >= 2) {
        const topPts = run.map(p => `${x(p.i).toFixed(2)},${y(p.hi).toFixed(2)}`).join(' ');
        const botPts = [...run].reverse().map(p => `${x(p.i).toFixed(2)},${y(p.lo).toFixed(2)}`).join(' ');
        const hiPath = run.map((p, idx) => `${idx ? 'L' : 'M'}${x(p.i).toFixed(2)} ${y(p.hi).toFixed(2)}`).join(' ');
        const loPath = run.map((p, idx) => `${idx ? 'L' : 'M'}${x(p.i).toFixed(2)} ${y(p.lo).toFixed(2)}`).join(' ');
        s += `<polygon class="ci-band" points="${topPts} ${botPts}" fill="${bd.color}" opacity="${bd.opacity ?? .15}"/>`;
        s += `<path d="${hiPath}" fill="none" stroke="${bd.color}" stroke-width="1" stroke-opacity=".42" stroke-dasharray="2 3"/>`;
        s += `<path d="${loPath}" fill="none" stroke="${bd.color}" stroke-width="1" stroke-opacity=".42" stroke-dasharray="2 3"/>`;
      }
      run = [];
    };
    for (let i = 0; i < n; i++) {
      const lv = bd.low?.[i], hv = bd.high?.[i];
      if (Number.isFinite(lv) && Number.isFinite(hv)) run.push({ i, lo: lv, hi: hv });
      else flushRun();
    }
    flushRun();
  }
  if (hasSplit) {
    s += `<line x1="${x(splitIndex).toFixed(2)}" y1="${t}" x2="${x(splitIndex).toFixed(2)}" y2="${H - b}" stroke="${tc.zero}" stroke-width="1.2" stroke-dasharray="3 3"/>`;
  }
  const stride = Math.max(1, Math.ceil((n - 1) / (W < 420 ? 4 : 6)));
  const minGapPx = W < 460 ? 54 : 52;
  const tickIndices = [];
  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1 || i % stride === 0) tickIndices.push(i);
  }
  const chosenTicks = [];
  for (let k = 0; k < tickIndices.length; k++) {
    const idx = tickIndices[k];
    const xi = x(idx);
    if (idx === n - 1) {
      while (chosenTicks.length && xi - x(chosenTicks.at(-1)) < minGapPx) chosenTicks.pop();
      chosenTicks.push(idx);
    } else if (!chosenTicks.length || xi - x(chosenTicks.at(-1)) >= minGapPx) {
      chosenTicks.push(idx);
    }
  }
  for (const i of chosenTicks) {
    s += `<text x="${x(i)}" y="${H - 7}" text-anchor="middle" font-size="9.5" fill="${hasSplit && i > splitIndex ? tc.blue : tc.axis}" font-family="monospace">${esc(labels ? labels[i] : '+' + i + '月')}</text>`;
  }
  if (selection !== null) s += `<line x1="${x(selection)}" y1="${t}" x2="${x(selection)}" y2="${H - b}" stroke="${tc.zero}" stroke-dasharray="3 4"/>`;
  for (const line of series) {
    if (hasSplit && !line.dash) {
      let pSolid = '', vSolid = false;
      for (let i = 0; i <= splitIndex; i++) {
        const v = line.values[i];
        if (!Number.isFinite(v)) { vSolid = false; continue; }
        pSolid += (vSolid ? 'L' : 'M') + x(i).toFixed(2) + ' ' + y(v).toFixed(2) + ' ';
        vSolid = true;
      }
      if (pSolid) s += `<path d="${pSolid}" fill="none" stroke="${line.color}" stroke-width="${line.width || 2.2}" stroke-linejoin="round" stroke-linecap="round"/>`;
      let pDash = '', vDash = false;
      for (let i = splitIndex; i < n; i++) {
        const v = line.values[i];
        if (!Number.isFinite(v)) { vDash = false; continue; }
        pDash += (vDash ? 'L' : 'M') + x(i).toFixed(2) + ' ' + y(v).toFixed(2) + ' ';
        vDash = true;
      }
      if (pDash) s += `<path class="nowcast-dash" d="${pDash}" fill="none" stroke="${line.color}" stroke-width="${line.width || 2.2}" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="5 4"/>`;
    } else {
      let path = '', valid = false;
      line.values.forEach((v, i) => {
        if (!Number.isFinite(v)) { valid = false; return; }
        path += (valid ? 'L' : 'M') + x(i).toFixed(2) + ' ' + y(v).toFixed(2) + ' ';
        valid = true;
      });
      s += `<path d="${path}" fill="none" stroke="${line.color}" stroke-width="${line.width || 2.2}" stroke-linejoin="round" stroke-linecap="round" ${line.dash ? 'stroke-dasharray="4 4"' : ''}/>`;
    }
    const showDots = n <= 42;
    line.values.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      if (!showDots && i !== n - 1 && i !== selection) return;
      const isEst = hasSplit && i > splitIndex;
      const tag = isEst ? ' [高频估算]' : '';
      if (isEst) {
        s += `<circle cx="${x(i)}" cy="${y(v)}" r="3.2" fill="var(--panel)" stroke="${line.color}" stroke-width="2"><title>${esc(line.name + tag)} · ${esc(labels ? labels[i] : '第 ' + i + ' 月')}：${fmt(v, 1)} ${esc(unit)}</title></circle>`;
      } else {
        s += `<circle cx="${x(i)}" cy="${y(v)}" r="${i === selection ? 4.2 : 2.3}" fill="${line.color}" opacity="${i === selection || i === n - 1 || i === splitIndex ? 1 : .68}"><title>${esc(line.name)} · ${esc(labels ? labels[i] : '第 ' + i + ' 月')}：${fmt(v, 3)} ${esc(unit)}</title></circle>`;
      }
    });
  }
  s += `<line class="hover-guide" x1="0" y1="${t}" x2="0" y2="${H - b}" stroke="${tc.blue}" stroke-width="1" stroke-dasharray="3 3" opacity="0"/>`;
  el.innerHTML = s + '</svg><div class="chart-tooltip" hidden></div><div class="sr-only chart-live" aria-live="polite"></div>';
  const svg = el.querySelector('svg');
  const guide = el.querySelector('.hover-guide');
  const tip = el.querySelector('.chart-tooltip');
  const liveEl = el.querySelector('.chart-live');
  let activeIdx = selection !== null ? clamp(selection, 0, n - 1) : n - 1;
  let touchPinned = false;

  const hideHover = () => {
    guide.setAttribute('opacity', '0');
    tip.hidden = true;
    touchPinned = false;
  };

  const showHoverAtIdx = (idx, announce = false) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    activeIdx = clamp(idx, 0, n - 1);
    const gx = x(activeIdx);
    guide.setAttribute('x1', gx.toFixed(2));
    guide.setAttribute('x2', gx.toFixed(2));
    guide.setAttribute('opacity', '0.75');
    const isEst = hasSplit && activeIdx > splitIndex;
    const lbl = labels ? labels[activeIdx] : `第 ${activeIdx} 月`;
    let firstFiniteY = null;
    const speechParts = [];
    const rowsHtml = series.map(ln => {
      const v = ln.values[activeIdx];
      if (!Number.isFinite(v)) return '';
      if (firstFiniteY === null) firstFiniteY = y(v);
      const d = Math.abs(hi - lo) > 30 ? 1 : 2;
      speechParts.push(`${ln.name} ${fmt(v, d)}`);
      return `<div class="tt-row"><span><i style="--c:${ln.color}"></i>${esc(ln.name)}</span><b>${fmt(v, d)}</b></div>`;
    }).filter(Boolean).join('');
    let ciHtml = '';
    if (bands.length && Number.isFinite(bands[0].low?.[activeIdx]) && Number.isFinite(bands[0].high?.[activeIdx])) {
      ciHtml = `<div class="tt-ci">80% 预测区间：[${fmt(bands[0].low[activeIdx], 0)}, ${fmt(bands[0].high[activeIdx], 0)}]</div>`;
      speechParts.push(`80%区间 ${fmt(bands[0].low[activeIdx], 0)} 至 ${fmt(bands[0].high[activeIdx], 0)}`);
    }
    tip.innerHTML = `<div class="tt-head"><span>${esc(lbl)}</span><span>${isEst ? '高频估算' : esc(unit.split('·')[0].trim())}</span></div>${rowsHtml}${ciHtml}`;
    tip.hidden = false;
    const relX = (gx / W) * rect.width;
    const relY = firstFiniteY !== null ? (firstFiniteY / H) * rect.height : rect.height * 0.6;
    tip.classList.toggle('dock-bottom', relY < rect.height * 0.46);
    const tipW = Math.min(tip.offsetWidth || 195, Math.max(140, rect.width - 12));
    let leftPx = relX + 14 + tipW <= rect.width - 4
      ? relX + 14
      : (relX - tipW - 14 >= 4 ? relX - tipW - 14 : clamp(relX - tipW / 2, 6, Math.max(6, rect.width - tipW - 6)));
    tip.style.left = `${leftPx.toFixed(0)}px`;
    if (announce && liveEl) {
      liveEl.textContent = `${lbl}${isEst ? '（高频估算）' : ''}：${speechParts.join('；')}`;
    }
  };

  const clientXToIdx = clientX => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return activeIdx;
    const svgX = (clientX - rect.left) * W / rect.width;
    return clamp(Math.round((svgX - l) / Math.max(1, W - l - r) * Math.max(1, n - 1)), 0, n - 1);
  };

  svg.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    showHoverAtIdx(clientXToIdx(e.clientX), false);
  });
  svg.addEventListener('pointerleave', e => {
    if (e.pointerType === 'touch' || touchPinned) return;
    hideHover();
  });
  svg.addEventListener('pointerdown', e => {
    const idx = clientXToIdx(e.clientX);
    if (e.pointerType === 'touch') {
      if (touchPinned && idx === activeIdx && !tip.hidden) {
        hideHover();
      } else {
        touchPinned = true;
        showHoverAtIdx(idx, true);
      }
    }
    if (selection !== null) {
      state.month = idx;
      stop();
      renderModel();
      syncUrlState();
    }
  });
  svg.addEventListener('focus', () => showHoverAtIdx(activeIdx, true));
  svg.addEventListener('blur', hideHover);
  svg.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : activeIdx + (e.key === 'ArrowRight' ? 1 : -1);
      showHoverAtIdx(next, true);
      if (selection !== null) {
        state.month = clamp(next, 0, n - 1);
        stop();
        renderModel();
        syncUrlState();
      }
    } else if (e.key === 'Escape') {
      hideHover();
    }
  });
}

const metric = (label, symbol, value, unit, foot, color, cls = '') =>
  `<article class="metric ${cls}" style="--c:${color}"><div class="label"><span>${label}</span><span class="symbol">${symbol}</span></div><div class="value">${value}<small>${unit}</small></div><div class="foot">${foot}</div></article>`;

function classifyPhase(r) {
  if (r.forced > 0.2 && r.NUSD > 0) return '现金挤兑 · 美元虹吸';
  if (r.NU < -1e-7 && r.NUSD >= 0) return '美股债出 · 留存美元池';
  if (r.NUSD < -1e-7 && r.NC > 1e-7 && r.J > 1e-7) return '实质出池 · 双边向中';
  if (r.NUSD < -1e-7 && r.NC > 1e-7) return '现金出池 · 间接向中';
  if (r.J < -1e-7 && r.NU > 1e-7) return '向美国证券配置';
  if (r.NUSD > 1e-7 && r.NC < -1e-7) return '广义美元净吸纳';
  return '多边再平衡 / 停顿';
}

/* ==================== Overview & Briefing Synthesis ==================== */
function getMetric(sourceKey, id) {
  return obs?.sources?.[sourceKey]?.metrics?.find(m => m.id === id) || null;
}

function buildDailySpreadSeries() {
  const usH = obs?.sources?.us_treasury_yield?.history || [];
  const cnH = obs?.sources?.cn_gov_yield?.history || [];
  if (!usH.length || !cnH.length) return [];
  const allDates = [...new Set([...usH.map(x => x.period), ...cnH.map(x => x.period)])].sort();
  let lastUs = null, lastCn = null;
  const usMap = new Map(usH.map(x => [x.period, x.y10]));
  const cnMap = new Map(cnH.map(x => [x.period, x.y10]));
  const out = [];
  for (const d of allDates) {
    if (usMap.has(d)) lastUs = usMap.get(d);
    if (cnMap.has(d)) lastCn = cnMap.get(d);
    if (Number.isFinite(lastUs) && Number.isFinite(lastCn)) {
      out.push({ period: d, us10: lastUs, cn10: lastCn, spreadBp: (lastCn - lastUs) * 100 });
    }
  }
  return out.slice(-60);
}

function getPresetSummaries() {
  if (presetCache) return presetCache;
  presetCache = Object.entries(PRESETS).map(([key, spec]) => {
    const p = config(key);
    const rs = simulate(p);
    const e = events(rs, p.confirm);
    const rEnd = rs.at(-1);
    const cnShare0 = (rs[0].w[2] + rs[0].w[3]) * 100;
    const cnShareEnd = (rEnd.w[2] + rEnd.w[3]) * 100;
    const usdShareEnd = (rEnd.w[0] + rEnd.w[1] + rEnd.w[6]) * 100;
    const p1 = classifyPhase(rs[1]), pEnd = classifyPhase(rEnd);
    const phaseArc = key === 'cash' ? `${p1} → 远期缓释` : pEnd;
    return { key, label: spec.label, brief: spec.brief, e, cnShare0, cnShareEnd, usdShareEnd, phase1: p1, phaseEnd: pEnd, phaseArc };
  });
  return presetCache;
}

function evaluateChecklist(){return summarize(obs,sectorCatalog);}
function evidenceContext(){const ck=evaluateChecklist();return {ck,worldLast:ck.worldTx,latest:ck.ncLatest,usPeriod:obs?.sources?.tic_transactions?.period||'—'};}

function renderNowcastPanel(tc, worldHist, holdH) {
  const sec = $('#nowcast-section');
  const nc = obs?.nowcast;
  if (!sec) return;
  if (!evaluateChecklist().ncMonths.length || !nc || nc.status !== 'ok' || !nc.months?.length) {
    sec.hidden = true;
    return;
  }
  sec.hidden = false;
  const ms = nc.months;
  const val = nc.validation || {};
  $('#nowcast-badge').textContent = `高频数据追至 ${nc.latest_auction_date || nc.latest_h41_date || '最新'} · 80% 留一法预测带`;

  // 1) Left Chart: Global Foreign Net Long-Term Purchases (trailing 15 realized TIC months + Nowcast months)
  const realFlow = worldHist.slice(-15);
  if (realFlow.length) {
    const splitIdx = realFlow.length - 1;
    const anchorVal = realFlow[splitIdx].total;
    const flowLabels = [...realFlow.map(r => r.period.slice(2)), ...ms.map(m => m.period.slice(2) + '估')];
    const padNulls = realFlow.map((_, i) => i === splitIdx ? anchorVal : null);
    chart('#nowcast-flow-chart', [
      { name: '外资净买长期证券合计', color: tc.blue, values: [...realFlow.map(r => r.total), ...ms.map(m => m.total)] },
      { name: '其中：净买美国长期债券', color: tc.amber, values: [...realFlow.map(r => r.bond), ...ms.map(m => m.bond)] }
    ], {
      unit: '亿美元/月',
      labels: flowLabels,
      splitIndex: splitIdx,
      bands: [{
        color: tc.blue,
        opacity: 0.15,
        low: [...padNulls, ...ms.map(m => m.total_low80)],
        high: [...padNulls, ...ms.map(m => m.total_high80)]
      }],
      height: 225
    });
    const avgEst = ms.reduce((a, m) => a + m.total, 0) / ms.length;
    const pm = periodMeta();
    $('#nowcast-flow-caption').innerHTML =
      `<span style="--c:${tc.blue};margin-right:14px">长期证券合计（${pm.ticMon}实测 ${sgn(anchorVal, 0)} 亿 → ${pm.ncRange}估算均值 ${sgn(avgEst, 0)} 亿/月）</span>` +
      `<span style="--c:${tc.amber}">其中长期债券（拍卖间接投标+官方托管桥接）</span>`;
  }

  // 2) Right Chart: Foreign Official US Treasury Holdings (TIC Table 5 + H.4.1 Custody Bridge)
  const realHold = holdH.filter(r => Number.isFinite(r.official));
  const offMs = ms.filter(m => Number.isFinite(m.official_holdings));
  if (realHold.length && offMs.length) {
    const splitIdx = realHold.length - 1;
    const anchorOff = realHold[splitIdx].official;
    const holdLabels = [...realHold.map(r => r.period.slice(2)), ...offMs.map(m => m.period.slice(2) + '估')];
    const padOff = realHold.map((_, i) => i === splitIdx ? anchorOff : null);
    chart('#nowcast-hold-chart', [
      { name: '外国官方机构持有美债存量', color: tc.cyan, values: [...realHold.map(r => r.official), ...offMs.map(m => m.official_holdings)] }
    ], {
      unit: '亿美元 · 月末存量',
      includeZero: false,
      labels: holdLabels,
      splitIndex: splitIdx,
      bands: [{
        color: tc.cyan,
        opacity: 0.16,
        low: [...padOff, ...offMs.map(m => m.official_low80)],
        high: [...padOff, ...offMs.map(m => m.official_high80)]
      }],
      height: 225
    });
    const lastEstOff = offMs.at(-1).official_holdings;
    $('#nowcast-hold-caption').innerHTML =
      `<span style="--c:${tc.cyan};margin-right:14px">外国官方美债存量（${esc(realHold[splitIdx].period)} 实测 ${fmt(anchorOff, 0)} 亿 → ${esc(offMs.at(-1).period)} 估算 ${fmt(lastEstOff, 0)} 亿，累计 ${sgn(lastEstOff - anchorOff, 0)} 亿）</span>`;
  }

  // 3) Summary Ledger Table (Anchor Month + Nowcast Months)
  const anchorTx = worldHist.at(-1);
  const anchorHold = holdH.at(-1);
  const prevHold = holdH.at(-2);
  const anchorOffChg = (anchorHold && prevHold && Number.isFinite(anchorHold.official)) ? anchorHold.official - prevHold.official : null;
  const aucMap = new Map((obs.sources.ust_auctions?.history || []).map(x => [x.period, x]));
  const h41Map = new Map((obs.sources.fed_h41_custody?.monthly || []).map(x => [x.period, x]));
  const a0 = aucMap.get(nc.anchor_period), h0 = h41Map.get(nc.anchor_period);

  const anchorRow = anchorTx ? `<tr class="is-anchor">
    <td><b>${esc(nc.anchor_period)}</b> <span class="nowcast-pill real">TIC 官方实测锚</span></td>
    <td class="${anchorTx.total >= 0 ? 'positive' : 'negative'}"><b>${sgn(anchorTx.total, 0)} 亿美元</b> <small style="color:var(--muted)">(已交割实测)</small></td>
    <td>${sgn(anchorTx.bond, 0)} 亿 <small style="color:var(--muted)">(美股 ${sgn(anchorTx.equity, 0)} 亿)</small></td>
    <td>${fmt(anchorHold?.official, 0)} 亿 <small class="${(anchorOffChg ?? 0) >= 0 ? 'positive' : 'negative'}">(${sgn(anchorOffChg, 0)} 亿)</small></td>
    <td>${a0 ? `${a0.auction_count} 场附息拍卖间接占比 ${fmt(a0.indirect_share, 1)}%` : '—'} · H.4.1 托管 ${h0 && Number.isFinite(h0.d_ust) ? sgn(h0.d_ust, 0) + ' 亿' : '—'}</td>
  </tr>` : '';

  const estRows = ms.map(m => {
    const pillCls = m.is_partial_month ? 'mtd' : 'est';
    const pillTxt = `整月目标 · 托管/拍卖观测至 ${m.through_date || '—'}`;
    return `<tr>
      <td><b>${esc(m.period)}</b> <span class="nowcast-pill ${pillCls}">${esc(pillTxt)}</span></td>
      <td class="${m.total >= 0 ? 'positive' : 'negative'}"><b>${sgn(m.total, 0)} 亿美元</b> <small style="color:var(--muted)">[${sgn(m.total_low80, 0)}, ${sgn(m.total_high80, 0)}]</small></td>
      <td>${sgn(m.bond, 0)} 亿 <small style="color:var(--muted)">[${sgn(m.bond_low80, 0)}, ${sgn(m.bond_high80, 0)}]</small></td>
      <td>${Number.isFinite(m.official_holdings) ? `${fmt(m.official_holdings, 0)} 亿 <small class="${(m.official_chg ?? 0) >= 0 ? 'positive' : 'negative'}">(${sgn(m.official_chg, 0)} 亿)</small>` : '—'}</td>
      <td>${m.auction_count} 场拍卖间接占比 ${fmt(m.indirect_share, 1)}% (交易商获配 ${fmt(m.primary_dealer_share, 1)}%) · H.4.1 托管 ${sgn(m.h41_d_ust, 0)} 亿</td>
    </tr>`;
  }).join('');

  $('#nowcast-table-body').innerHTML = anchorRow + estRows;
  const btEl = $('#nowcast-backtest');
  const bt = nc.backtest || [];
  if (btEl) {
    if (bt.length && Number.isFinite(val.ci80_empirical_coverage_pct)) {
      const lastBt = bt.at(-1);
      const hitTag = lastBt.in_80_ci ? '✓ 落入 80% 预测带' : '× 落在区间外';
      btEl.innerHTML =
        `<div><span class="backtest-pill">历史留一覆盖率</span> 过去 <b>${val.ci80_total}</b> 个月实际落入 80% 预测区间占比 <b>${fmt(val.ci80_empirical_coverage_pct, 1)}%</b>（${val.ci80_hits}/${val.ci80_total}） · 样本内校准 VIX 折价 β=<b>${fmt(val.vix_equity_beta ?? 0, 2)}</b></div>` +
        `<div>上期实测核对（<b>${esc(lastBt.period)}</b>）：历史留一估值 <b>${sgn(lastBt.pred_total, 0)}</b> 亿 [${sgn(lastBt.low80, 0)}, ${sgn(lastBt.high80, 0)}] vs TIC 实测 <b>${sgn(lastBt.actual_total, 0)}</b> 亿（${hitTag}）</div>`;
      btEl.hidden = false;
    } else {
      btEl.hidden = true;
    }
  }
  $('#nowcast-footnote').textContent='历史留一检验：检验早期月份时训练集中可含后来的月份；同批残差参与定宽及计算覆盖率，不是未来准确率。长期证券净交易历史均方根误差 '+fmt(val.total_flow_loocv_rmse,1)+' 亿美元/月。真正前瞻的结果另见下方预测登记。间接投标是渠道，不是国籍。';
}

function renderOverviewAndBrief() {
  if (!obs) return;
  const ctx = evidenceContext(), {ck,worldLast,latest,usPeriod}=ctx;
  const tc=themeColors(), pm=periodMeta(), worldHist=regionData('world'), holdH=obs.sources.tic_holdings?.history||[];
  const holdLast=holdH.at(-1), spreadSeries=buildDailySpreadSeries(), cnLast=regionData('cn').at(-1), hkLast=regionData('hk').at(-1);
  const ncMonths=ck.ncMonths,ncLatest=latest, ncAvgTotal=ncMonths.length?ncMonths.reduce((a,x)=>a+x.total,0)/ncMonths.length:null;
  const vix=ck.vix,vixHist=(obs.sources.cboe_vix?.history||[]).map(x=>x.vix);
  const dailyDate=obs.sources.us_treasury_yield?.period||'—',ticDate=usPeriod;
  $('#regime-text').textContent='观察条件 '+ck.okCount+'/'+ck.totalCount+' · 非逆转概率';
  $('#hero-dates').textContent='TIC 观测期 '+usPeriod+(usPeriod==='2026-09'?'（11 月 18 日披露）':'（公布日见原表）')+' · '+(snapInfo.mode==='fixed'?'固定引用':'本次快照')+' '+beijing(obs.generated_at);
  $('#hero-title').textContent=worldLast&&Number.isFinite(worldLast.total)?fmtMonthLabel(usPeriod)+'，外资'+flowWords(worldLast.total)+'美国长期证券 '+fmt(Math.abs(worldLast.total),0)+' 亿美元。':'本期缺少可比的美国长期证券净交易。';
  $('#hero-desc').textContent=latest?fmtMonthLabel(latest.period)+'整月模型估算 '+sgn(latest.total,0)+' 亿美元/月，80% 模型区间 ['+sgn(latest.total_low80,0)+', '+sgn(latest.total_high80,0)+']。两侧汇总数不能识别美中双边资金去向。':'近月没有可展示的合格估算。单侧净买卖不能识别美中双边资金去向。';
  $('#hero-side').innerHTML=[
    ['官方实测',usPeriod+' · '+sgn(worldLast?.total,2)+' 亿美元/月'],
    ['桥接估算',latest?latest.period+' · 高频观测至 '+latest.through_date:'缺可用估算'],
    ['双边方向','未识别 · 不以利差代替资金交易']
  ].map(([k,v])=>'<div class="hero-kv"><span>'+esc(k)+'</span><b>'+esc(v)+'</b></div>').join('');
  const cards=[
    ['流量','已观测 · 净额',sgn(worldLast?.total,0),'亿美元/月',usPeriod+' 外国居民对美国长期证券净买卖，不是全市场毛交易。','真实资金账','observed?panel=ledger',tc.blue],
    ['流向','双边未识别','不能判向','','美国账看谁买美国证券，中国账看谁配置中国资产。不能据两侧净额追踪同一笔资金。','双边识别','observed?panel=identify',tc.amber],
    ['流速','实测代理',sgn(worldLast?.intensity,2),'%/月','净买入 ÷ 期初期末平均持仓；不是毛换手率。主动与强售流速只在条件情景中给出。','情景工作台','model',tc.cyan]
  ];
  $('#overview-cards').innerHTML=cards.map(([k,tag,v,unit,caption,link,route,col])=>`<article class="big-card evidence-card" style="--c:${col}"><div class="big-card-top"><strong>${esc(k)}</strong><span class="big-card-badge">${esc(tag)}</span></div><div class="big-num">${esc(v)} <small>${esc(unit)}</small></div><p>${esc(caption)}</p><div class="evidence-actions"><a href="#${route}">${esc(link)} →</a><button type="button" class="link-btn ask-evidence" data-ask-evidence="${esc(k)}" aria-label="追问${esc(k)}的证据">问这项</button></div></article>`).join('');
  renderNowcastPanel(tc,worldHist,holdH);
  const countText='达到观察线 '+ck.okCount+' 项 · 观察中 '+ck.watchCount+' 项 · 未达 '+ck.badCount+' 项 · 缺数 '+ck.missingCount+' 项';
  const tagText=s=>({ok:'达到观察线',watch:'观察中',bad:'未达',missing:'缺可比数据'}[s]||'未知');
  const stateTag=s=>'<span class="tag '+({ok:'tag-ok',watch:'tag-warn',bad:'tag-bad',missing:'tag-neutral'}[s]||'tag-neutral')+'">'+esc(tagText(s))+'</span>';
  $('#checklist-summary').innerHTML='<div class="progress-box"><b>'+esc(countText)+'</b><p class="micro">六项经验条件分别解释；其数量不是概率、也不证明实际资本流向。</p></div><div class="bottleneck-box"><b>利差观察</b><br>'+esc(spreadWords(ck.spreadBp))+'：'+sgn(ck.spreadBp,1)+' 基点（中债减美债）；不含外汇套保与交易成本。</div>';
  $('#checklist-rows').innerHTML=ck.items.map(it=>`<div class="check-row"><div>${stateTag(it.state)}</div><div class="check-title"><b>${esc(it.name)}</b><small>${esc(it.why)}</small></div><div class="check-reading"><b>${esc(it.reading)}</b><small>${esc(it.sub)}</small></div><div class="check-target">${esc(it.target)}<small>${esc(it.detail)}</small></div></div>`).join('');
  // Section 4: 8 Daily & Weekly Market Thermometer Cards + Spread Chart + Pool Bars
  const usH = obs.sources.us_treasury_yield?.history || [];
  const cnH = obs.sources.cn_gov_yield?.history || [];
  const sofrH = obs.sources.nyfed_sofr?.history || [];
  const fxH = obs.sources.ecb_fx?.history || [];
  const h41W = obs.sources.fed_h41_custody?.history || [];
  const aucM = obs.sources.ust_auctions?.history || [];
  const us2y = getMetric('us_treasury_yield', 'us_2y')?.value;
  const cn1y = getMetric('cn_gov_yield', 'cn_1y')?.value;
  const h41Ust = getMetric('fed_h41_custody', 'h41_custody_ust')?.value;
  const h41Chg4w = getMetric('fed_h41_custody', 'h41_custody_4w_chg')?.value;
  const aucShare = getMetric('ust_auctions', 'ust_indirect_share')?.value;
  const aucLastM = aucM.at(-1);

  const miniSpecs = [
    ['10Y 美债收益率', fmt(ck.us10, 2), '%', `2Y ${fmt(us2y, 2)}%`, obs.sources.us_treasury_yield?.period, usH.map(x => x.y10), tc.blue],
    ['10Y 中债收益率', fmt(ck.cn10, 2), '%', `1Y ${fmt(cn1y, 2)}%`, obs.sources.cn_gov_yield?.period, cnH.map(x => x.y10), tc.cyan],
    ['中美 10Y 利差', sgn(ck.spreadBp, 0), 'bp', '中债减美债', spreadSeries.at(-1)?.period, spreadSeries.map(x => x.spreadBp), tc.red],
    ['美元隔夜 SOFR', fmt(ck.sofr, 2), '%', '现金套息锚', obs.sources.nyfed_sofr?.period, sofrH.map(x => x.sofr), tc.amber],
    ['美元 / 人民币', fmt(ck.cnyNow, 4), '', `港币 ${fmt(getMetric('ecb_fx', 'usd_hkd')?.value, 4)}`, obs.sources.ecb_fx?.period, fxH.map(x => x.usd_cny), tc.cyan],
    ['VIX 恐慌 / 美元指数', fmt(vix, 2), '点', `美元指数 ${fmt(ck.dxy, 1)}`, obs.sources.cboe_vix?.period, vixHist, tc.purple],
    ['联储托管官方美债', fmt(h41Ust, 0), '亿', `近4周 ${sgn(h41Chg4w, 0)} 亿`, obs.sources.fed_h41_custody?.period, h41W.map(x => x.ust), tc.cyan],
    ['美债拍卖间接获配', fmt(aucShare, 1), '%', aucLastM ? `${aucLastM.period.slice(5)}月已拍 ${aucLastM.auction_count} 场` : '一级市场间接获配占比', obs.sources.ust_auctions?.period, aucM.slice(-24).map(x => x.indirect_share), tc.blue]
  ];
  $('#market-cards').innerHTML = miniSpecs.map(([name, val, unit, sub, pd, arr, col]) =>
    `<div class="mini-card"><span>${esc(name)}</span><b>${val}<small>${esc(unit)}</small></b><div class="mini-spark">${sparkline(arr, col, 28)}</div><div class="mini-meta"><span>${esc(sub)}</span><span>${esc((pd || '').slice(5))}</span></div></div>`
  ).join('');

  if (spreadSeries.length) {
    $('#spread-badge').textContent = `截至 ${spreadSeries.at(-1).period} · 近 ${spreadSeries.length} 交易日`;
    chart('#overview-spread-chart', [
      { name: '中美 10Y 国债名义利差（bp）', color: tc.red, values: spreadSeries.map(x => x.spreadBp) }
    ], {
      includeZero: false,
      refLine: -200,
      unit: '基点 (bp) · 虚线为 -200 bp 经验观察线',
      labels: spreadSeries.map(x => x.period.slice(5)),
      height: 215
    });
    $('#overview-spread-caption').innerHTML = `<span style="--c:${tc.red};margin-right:16px">中美 10Y 利差（最新 ${sgn(ck.spreadBp, 1)} bp）</span><span style="--c:${tc.amber}">-200 bp 利差阻力松动观察线</span>`;
  }

  const fin=Number.isFinite;
  const pool=(name,value,unit,caption)=>'<div class="pool-item"><div class="pool-head"><span>'+esc(name)+'</span><b>'+esc(value)+' '+esc(unit)+'</b></div><div class="pool-note">'+esc(caption)+'</div></div>';
  const sh=ck.sector,holdPeriod=holdLast?.period||'—';
  $('#overview-pool-bars').innerHTML=pool('外国居民持有美国长期证券 · '+usPeriod,fin(worldLast?.position)?fmt(worldLast.position/10000,2):'—','万亿美元','持仓是期末余额，不等于本月交易额。')+
    pool('官方 / 非官方净买卖 · '+usPeriod,sh?sgn(sh.official,2)+' / '+sgn(sh.nonofficial,2):'缺同期分项','亿美元/月','两项是同一张交易表的分项；未据此推断任何主体的投资动机。')+
    pool('美债持仓：官方 / 非官方 · '+holdPeriod,fmt(holdLast?.official,0)+' / '+fmt(holdLast?.private,0),'亿美元','美国财政部表 5：月末存量。非官方为总额减官方；存量增减不直接等于买卖。')+
    '<a href="#observed?panel=ledger">查看美国、中国两本账及原表 →</a>';
  // Section 5: 4 Scenario Plain-Language Cards
  const presets = getPresetSummaries();
  const fmtM = m => m === null ? '36个月内不触发' : m === 0 ? '起点即满足' : `约第 ${m} 个月`;
  $('#overview-scenarios').innerHTML = presets.map(s => `
    <article class="scen-card">
      <div>
        <span class="badge">${esc(s.phaseArc)}</span>
        <h3>${esc(s.label)}</h3>
        <p>${esc(s.brief)}</p>
      </div>
      <div class="scen-kpis">
        <div><span>初期阶段特征</span><b>${esc(s.phase1)}</b></div>
        <div><span>广义美元池转净流出</span><b>${fmtM(s.e.broadConfirm)}</b></div>
        <div><span>中美直连持续回流</span><b>${fmtM(s.e.confirm)}</b></div>
        <div><span>36月后中资池占比</span><b>${fmt(s.cnShare0, 0)}% → ${fmt(s.cnShareEnd, 1)}%</b></div>
      </div>
      <button class="scen-jump" data-jump-preset="${s.key}">在工作台中打开并细调 →</button>
    </article>`).join('');

  $$('[data-jump-preset]').forEach(btn => btn.addEventListener('click', () => {
    stop();
    state.preset = btn.dataset.jumpPreset;
    state.p = config(state.preset);
    state.month = 1;
    recompute();
    location.hash = 'model';
  }));

  const sector=ck.sector;
  const shaShort = snapInfo.sha ? `${snapInfo.sha.slice(0, 12)}…${snapInfo.sha.slice(-6)}` : '待校验';
  const pinnedMemoUrl = resolveSitePath(`?snapshot=${snapInfo.sha || DEFAULT_SNAP_SHA}#brief`).href;
  $('#brief-content').innerHTML=`
    <article class="brief-card"><h2>一、实测与近月估算</h2><p>${esc($('#hero-title').textContent)} ${esc($('#hero-desc').textContent)}</p><p class="micro">生成时间 ${esc(beijing(obs.generated_at))} · ${esc(syncModeText())}。月度实测、整月预测与条件情景不能相加。</p><a href="${TIC}" target="_blank" rel="noopener noreferrer">美国财政部原表 ↗</a></article>
    <article class="brief-card"><h2>二、主体与双边识别</h2><p>${sector?'美国长期证券净买卖：外国官方 '+sgn(sector.official,2)+'、非官方 '+sgn(sector.nonofficial,2)+' 亿美元/月（'+esc(sector.period)+'）。':'本期没有与该快照匹配的美国主体交易分项。'} 托管余额不等于净交易；不能据此识别美中双边净流。</p><p>中国侧分别看证券投资资产与负债、银行代客涉外收付，不将不同频率、期间或机构口径直接对减。</p><a href="#observed?panel=ledger">打开双侧证据账 →</a></article>
    <article class="brief-card"><h2>三、六项观察条件</h2><p>${esc(countText)}</p><div class="table-scroll"><table><thead><tr><th>条件</th><th>读数</th><th>状态</th></tr></thead><tbody>${ck.items.map(i=>'<tr><td>'+esc(i.name)+'</td><td>'+esc(i.reading)+'</td><td>'+stateTag(i.state)+'</td></tr>').join('')}</tbody></table></div></article>
    <article class="brief-card"><h2>四、情景不是预测</h2><div class="table-scroll"><table><thead><tr><th>给定情景</th><th>广义美元出池</th><th>双边正向持续确认</th></tr></thead><tbody>${presets.map(s=>'<tr><td>'+esc(s.label)+'</td><td>'+esc(fmtM(s.e.broadConfirm))+'</td><td>'+esc(fmtM(s.e.confirm))+'</td></tr>').join('')}</tbody></table></div><p class="micro">只解释给定假设下的路径，不是现实日历或投资信号。</p><a href="#overview?panel=forecast">看封存预测与首发对账 →</a></article>`;

  const memoHead = $('#print-memo-head');
  if (memoHead) {
    memoHead.innerHTML = `<h1>中美资本三流 · 证据账与条件推演精简汇报单</h1><div class="print-memo-meta"><span>版本：V${esc(RELEASE.ui)} (${esc(RELEASE.edition)})</span><span>TIC 观测期：${esc(usPeriod)}</span><span>日频截至：${esc(dailyDate)}</span><span>快照生成：${esc(beijing(obs.generated_at))}</span><span>SHA-256：${esc(shaShort)}</span></div>`;
  }
  const memoFoot = $('#print-memo-foot');
  if (memoFoot) {
    memoFoot.innerHTML = `<div><b>口径声明：</b>严格区分官方已交割实测、美联储 H.4.1/国债拍卖高频桥接估算（80% 留一预测带）与七资产守恒情景推演；两侧汇总净额不能识别中美双边直连方向，托管余额变动不等于央行买卖或缩短久期。仅供研究交流，不构成任何投资建议。</div><div><b>永久核验链接：</b>${esc(pinnedMemoUrl)}</div>`;
  }
}

$('#print-brief')?.addEventListener('click', () => {
  if (state.page !== 'brief') {
    state.page = 'brief';
    showPage();
  }
  window.print();
});

/* ==================== Interactive Simulator (#page-model) ==================== */
function scheduleSensitivity() {
  clearTimeout(sensTimer);
  if (state.page !== 'model') return;
  $('#sensitivity').textContent = '正在计算 27 组条件扰动…';
  sensTimer = setTimeout(() => { sens = sensitivity(state.p); renderSensitivity(); }, 60);
}

function recompute() {
  sens = null;
  rows = simulate(state.p);
  ev = events(rows, state.p.confirm);
  syncControls();
  if (state.page === 'model') renderModel();
  renderParams();
  scheduleSensitivity();
}

function renderModel() {
  if (!rows.length) return;
  const tc = themeColors();
  const r = rows[state.month], p = state.p, m = state.month;
  const phase = classifyPhase(r);
  $('#metrics').innerHTML =
    metric('跨资产换仓总流量', 'L', fmt(r.L), '指数点/月', `主动调仓 ${fmt(r.Lvol)} · 被迫换现 ${fmt(r.forced)}`, tc.cyan) +
    metric('中美证券直接净流', 'J', sgn(r.J), '指数点/月', `中资总净流 NC ${sgn(r.NC)} · 经现金/第三地中转 ${sgn(r.Jindirect)}`, tc.blue) +
    metric('当月资金换仓流速', 'v', fmt(r.v * 100), '%/月', `主动 ${fmt(r.vVol * 100, 1)}% · 强售 ${fmt(r.vForced * 100, 1)}%`, tc.amber) +
    metric('当月流向机制定性', 'STATE', phase, '', `广义美元池净流 ${sgn(r.NUSD)} · 推演第 ${m} 月`, tc.purple, 'state');

  $('#month').max = p.months;
  $('#month').value = m;
  $('#month-label').textContent = `第 ${m} / ${p.months} 月`;
  $('#selected-badge').textContent = `推演 +${m} 月`;
  $$('[data-chart]').forEach(b => {
    const active = b.dataset.chart === state.chart;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });

  let series, unit;
  if (state.chart === 'J') {
    series = [
      { name: '中美直接换仓净流 J', color: tc.cyan, values: rows.map(r => r.J) },
      { name: '中国资产总净流入 NC（含现金/枢纽中转）', color: tc.blue, values: rows.map(r => r.NC) },
      { name: '广义美元池净吸收 N_USD（美股债+美元现金）', color: tc.amber, dash: true, values: rows.map(r => r.NUSD) }
    ];
    unit = '资本指数点/月（正值流入该池）';
  } else if (state.chart === 'split') {
    series = [
      { name: '股票直连 J_e', color: tc.cyan, values: rows.map(r => r.Je) },
      { name: '债券直连 J_b', color: tc.blue, values: rows.map(r => r.Jb) },
      { name: '跨类直连 J_cross', color: tc.purple, dash: true, values: rows.map(r => r.Jcross) },
      { name: '黄金+第三地净吸收', color: tc.amber, dash: true, values: rows.map(r => r.Nalt) }
    ];
    unit = '资本指数点/月';
  } else if (state.chart === 'L') {
    series = [
      { name: '总换仓流量 L', color: tc.blue, values: rows.map(r => r.L) },
      { name: '主动边际配置 L_vol', color: tc.cyan, values: rows.map(r => r.Lvol) },
      { name: '优先强制换现金 L_forced', color: tc.amber, dash: true, values: rows.map(r => r.forced) }
    ];
    unit = '资本指数点/月';
  } else {
    series = [
      { name: '总换仓流速 v', color: tc.amber, values: rows.map(r => r.v * 100) },
      { name: '主动调仓流速 v_vol（受流动性 H 约束）', color: tc.cyan, values: rows.map(r => r.vVol * 100) },
      { name: '被迫变现流速 v_forced（受现金缺口驱动）', color: tc.red, dash: true, values: rows.map(r => r.vForced * 100) }
    ];
    unit = '%/月';
  }

  chart('#main-chart', series, { unit, selection: m, windows: ev.windows, height: 260 });
  $('#main-legend').innerHTML = series.map(s => `<span style="--c:${s.color};margin-right:18px">${esc(s.id === 'ust_auctions' ? '美国财政部附息国债拍卖（间接投标渠道）' : s.name)}</span>`).join('');
  chart('#state-chart', [
    { name: 'H 通道流动性', color: tc.cyan, values: rows.map(r => r.H) },
    { name: 'P 融资压力（含外流反哺）', color: tc.amber, values: rows.map(r => r.P) },
    { name: 'R 政策宽松响应', color: tc.purple, values: rows.map(r => r.R) }
  ], { min: 0, max: 1, unit: '0 ~ 1 状态指数', height: 190, selection: m });

  $('#allocation').innerHTML =
    '<div class="allocation-bar">' + r.w.map((v, i) => `<span style="width:${v * 100}%;background:${COLORS[i]}"></span>`).join('') + '</div>' +
    ASSETS.map((a, i) => `<div class="allocation-row"><span><i style="--c:${COLORS[i]}"></i>${a}</span><span class="amount">${fmt(r.w[i] * 100, 1)}% <small class="${r.net[i] >= 0 ? 'positive' : 'negative'}">${sgn(r.net[i], 2)}</small></span></div>`).join('') +
    `<p class="micro">括号旁为当月净增减（点/月）· 当前池规模 ${fmt(r.W, 2)} 点 · 累计交易摩擦 ${fmt(r.cumCost, 3)} 点</p>`;

  const time = x => x === null ? '未触发' : x === 0 ? '起点已满足' : `第 ${x} 月`;
  $('#events').innerHTML = [
    ['01 / 边际吸引力转正', time(ev.anyTrigger), `股 ${time(ev.equityTrigger)} · 债 ${time(ev.bondTrigger)} · 现金池 ${time(ev.cashTrigger)}`, tc.cyan],
    ['02 / 中美直连由负转正', ev.initialPositive ? '起点已偏中' : time(ev.flip), '满足 T_S ≤ T_flip；J 跨过零轴', tc.blue],
    ['03 / 双边直连持续回流', time(ev.confirm), `连续 ${p.confirm} 月 J>0、NC>0 且美股债净出`, tc.purple],
    ['04 / 广义美元池净释放', time(ev.broadConfirm), `连续 ${p.confirm} 月中资净入且广义美元 N_USD<0`, tc.amber]
  ].map(([a, b, c, col]) => `<div class="event" style="--c:${col}"><small>${a}</small><b>${b}</b><p>${c}</p></div>`).join('');

  const directTxt = ev.windows.length
    ? ev.windows.map(w => `双边直连窗口：第 ${w.start} 月起，第 ${w.confirmed} 月确认，${w.censored ? `至第 ${p.months} 月仍持续` : `第 ${w.end} 月后结束`}。`).join(' ')
    : `在 ${p.months} 个月推演期内，未出现连续 ${p.confirm} 个月的直接双边“美股债出、中资股债入”。`;
  const broadTxt = ev.broadWindows.length
    ? `广义美元出池窗口：第 ${ev.broadWindows[0].start} 月起（第 ${ev.broadWindows[0].confirmed} 月确认），连同美元现金池一并向中国资产净再配置。`
    : '广义美元池（美股债＋美元现金）未形成持续向中国的净释放。';
  $('#window-detail').textContent = directTxt + ' ' + broadTxt;

  const edges = [];
  for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) if (i !== j && r.f[i][j] > 1e-5) edges.push({ i, j, value: r.f[i][j] });
  edges.sort((a, b) => b.value - a.value);
  $('#flow-edges').innerHTML = (edges.slice(0, 6).map(e => `<div class="edge"><span>${ASSETS[e.i]}<em>→</em>${ASSETS[e.j]}</span><strong>${fmt(e.value, 3)}</strong></div>`).join('') || '<p class="micro">本期没有达到显示量级的迁移。</p>') +
    `<div class="anchor-strip"><span>直连分项：股 <b>${sgn(r.Je, 2)}</b></span><span>债 <b>${sgn(r.Jb, 2)}</b></span><span>跨类 <b>${sgn(r.Jcross, 2)}</b></span><span>净位移效率 <b>${r.netEff !== null ? fmt(r.netEff * 100, 1) + '%' : '—'}</b></span></div>`;

  $('#flow-description').textContent = `主动配置 ${fmt(r.Lvol)}、被迫换现 ${fmt(r.forced)} 点/月；最低美元现金线 ${fmt(r.cashFloor * 100, 1)}%；当期摩擦 ${fmt(r.costDrag, 4)} 点。`;

  $('#driver-bars').innerHTML = [[0, 2, '股票', 'Se'], [1, 3, '债券', 'Sb']].map(([i, j, name, key]) => {
    const terms = [
      ['预期美元回报差', (r.mu[j] - r.mu[i]) * 10000],
      ['协方差与容量风险差', -(r.risk[j] - r.risk[i]) * 10000],
      ['退出折价差', -(r.chi[j] - r.chi[i]) * 10000],
      ['单次跨境准入成本', -p.costUC]
    ];
    return `<div class="driver total"><span>${name} · 扣成本边际净优势</span><b class="${r[key] > 0 ? 'positive' : 'negative'}">${sgn(r[key])} bp</b></div>` +
      terms.map(([n, v]) => `<div class="driver"><span>${n}</span><b>${sgn(v)} bp</b></div>`).join('');
  }).join('') +
  `<div class="anchor-strip"><span>美元现金年化锚 <b>${fmt(r.annual[6], 2)}%</b></span><span>黄金预期 <b>${fmt(r.annual[4], 2)}%</b></span><span>中资对美元现金优势 <b class="${r.ScashC > 0 ? 'positive' : 'negative'}">${sgn(r.ScashC, 1)} bp</b></span></div>`;
}

function renderSensitivity() {
  if (!sens) return;
  $('#sensitivity').innerHTML =
    `确定性参数扰动（27 组）：双边直连确认 <b>${sens.hit} / ${sens.n}</b> 组，广义美元出池确认 <b>${sens.broadHit} / ${sens.n}</b> 组，未触发双边直连 <b>${sens.miss}</b> 组。` +
    (sens.hit ? `触发组直连确认月份范围 <b>第 ${sens.early}—${sens.late} 月</b>。` : '') +
    '<br>扰动网格：远端股票回报差 ±1 pp、配置速率与跨境成本 ×0.7/1/1.3；触发组数代表参数稳健性而非现实发生概率。';
}

function renderParams() {
  const lookup = Object.fromEntries([...PARAMS, ...ADV].map(([k, label, , , , unit]) => [k, [label, unit]]));
  $('#parameter-table').innerHTML = Object.entries(state.p).map(([k, v]) =>
    `<tr><td>${esc(lookup[k]?.[0] || k)}</td><td>${fmt(v, 4)}</td><td>${esc(lookup[k]?.[1] || ({ months: '月 · 演算长度', step: '月 · RK2 步长' })[k] || '情景系数')}</td></tr>`
  ).join('');
  $('#fixed-params').textContent = JSON.stringify({
    site_version: RELEASE.ui,
    edition: RELEASE.edition,
    model_core: `${RELEASE.model}-coupled-rk2`,
    bridge_version: RELEASE.bridge,
    integrator: '2nd-order positivity-preserving conservative Heun (RK2)',
    initial_capital_index: INITIAL,
    assets: ASSETS,
    factor_loadings_annual: FACTORS,
    idiosyncratic_volatility_annual: IDIO,
    covariance_monthly: COV,
    initial_states: { H: .72, P: .28, R: .08 },
    note: '全部为公开情景系数，未由真实资本流样本回归估计。'
  }, null, 2);
}

/* ==================== Partial Identification & Observed Page ==================== */
function idValueText(k, v, unit) {
  if (v === null || v === undefined) return '缺值';
  const num = (k === 'nU' || k === 'nC') ? fmtSignedExact(v) : fmtExact(v);
  return num + unitSuffix(unit);
}

function renderIdControls() {
  const host = $('#id-controls');
  if (!host) return;
  host.innerHTML = ID_SPECS.map(([k, label, min, max, step, unit, desc]) => {
    const v = idState[k];
    const missing = v === null || v === undefined;
    const over = !missing && (v < min || v > max);
    return `<div class="control id-control${missing ? ' id-missing' : ''}${over ? ' over-range' : ''}" data-idrow="${k}">
      <label for="id-${k}">${label}<output id="o-id-${k}">${missing ? '<span class="id-missing-tag">缺值</span>' : esc(idValueText(k, v, unit))}</output></label>
      <input id="id-${k}" data-id="${k}" type="range" min="${min}" max="${max}" step="${step}" value="${missing ? 0 : clamp(v, min, max)}" aria-label="${esc(label)}（滑块粗调）">
      <div class="id-exact"><span>精确值</span><input id="id-num-${k}" data-idnum="${k}" type="number" step="0.01" inputmode="decimal" value="${missing ? '' : esc(String(v))}" placeholder="${k === 'nU' || k === 'nC' ? '缺值/手动情景值' : '必填'}" aria-label="${esc(label)}（精确值输入，单位：${esc(unit)}）"><span>${esc(unit)}</span></div>
      <div class="ends"><span>${min} ${esc(unit)}</span><span>${max}</span></div>
      <p>${esc(desc)}</p>
    </div>`;
  }).join('');
}

function applyIdentNumber(k, raw) {
  const spec = ID_SPECS.find(r => r[0] === k);
  if (!spec) return;
  const text = String(raw ?? '').trim();
  if (text === '') {
    if (k === 'nU' || k === 'nC') {
      idState[k] = null;
      idState[k === 'nU' ? 'nUSource' : 'nCSource'] = k === 'nC' ? 'missing_scenario' : 'missing';
      idState.mode = 'scenario';
      if (k === 'nU') { idState.observedPeriod = null; idState.observed = null; }
      renderIdentification();
      return;
    }
    toast('误差界与通道上限不能留空；本次未改动，已保留原值。');
    syncIdControls();
    return;
  }
  const n = Number(text);
  if (!Number.isFinite(n)) {
    toast('请输入有限数值；本次未改动。');
    syncIdControls();
    return;
  }
  const guard = (k === 'nU' || k === 'nC') ? IDENT_FLOW_LIMIT : IDENT_CAP_LIMIT;
  if (Math.abs(n) > guard) {
    toast(`数值超出安全护栏（|值| ≤ ${guard}）；本次未改动。`);
    syncIdControls();
    return;
  }
  if ((k === 'tol' || k === 'capR' || k === 'capUC') && n < 0) {
    toast('误差界与通道上限须为非负数值；本次未改动。');
    syncIdControls();
    return;
  }
  idState[k] = n;
  if (k === 'nU') { idState.nUSource = 'manual'; idState.mode = 'scenario'; idState.observedPeriod = null; idState.observed = null; }
  if (k === 'nC') { idState.nCSource = 'manual'; idState.mode = 'scenario'; }
  renderIdentification();
}

function syncIdControls() {
  for (const [k, , min, max, , unit] of ID_SPECS) {
    const row = $(`[data-idrow="${k}"]`);
    const range = $('#id-' + k), out = $('#o-id-' + k), num = $('#id-num-' + k);
    const v = idState[k];
    const missing = v === null || v === undefined;
    const over = !missing && (v < min || v > max);
    if(range){range.hidden=missing;range.min=String(missing?min:Math.min(min,v));range.max=String(missing?max:Math.max(max,v));range.step=over?'any':String(ID_SPECS.find(x=>x[0]===k)?.[4]||1);range.value=String(missing?0:v);range.setAttribute('aria-valuetext',missing?'缺可比数据':String(v)+' '+unit);}
    if (row){const ends=row.querySelector('.ends');if(ends){ends.hidden=missing;if(ends.children.length>1){ends.children[0].textContent=range.min+' '+unit;ends.children[1].textContent=range.max;}}}
    if (num && document.activeElement !== num) num.value = missing ? '' : String(v);
    if (out) out.innerHTML = missing ? '<span class="id-missing-tag">缺值</span>' : esc(idValueText(k, v, unit));
    if (row) {
      row.classList.toggle('id-missing', missing);
      row.classList.toggle('over-range', over);
      row.title = over ? `精确输入 ${fmtExact(v)} 超出原演示范围 [${min}, ${max}]，本次已扩展量程` : '';
    }
  }
  const restoreBtn = $('#id-restore');
  if (restoreBtn) restoreBtn.disabled = !idSnapshot;
  const latestBtn = $('#id-latest');
  if (latestBtn) {
    const active = idState.mode === 'observed';
    latestBtn.setAttribute('aria-pressed', String(active));
    latestBtn.classList.toggle('active', active);
  }
  renderIdModeBar();
}

function renderIdModeBar() {
  const bar = $('#id-modebar');
  if (!bar) return;
  const observed = idState.mode === 'observed';
  const parts = [];
  parts.push(`<span class="id-mode ${observed ? 'observed' : 'scenario'}">${observed ? `真实观测 · TIC 表 1${idState.observedPeriod ? ' · ' + esc(idState.observedPeriod) : ''}` : '情景演示 · 非实测'}</span>`);
  if (observed) {
    parts.push(`<span>n_U = ${idState.nU === null ? '<b>缺值</b>' : `<b>${esc(fmtExact(idState.nU))}</b>`} 亿美元/月（原值，未取整）</span>`);
    parts.push('<span class="id-missing-tag">n_C：缺少可比观测</span>');
  } else {
    parts.push('<span>n_U / n_C 均为输入假设，不是官方实测</span>');
  }
  parts.push('<span>δ / capR / capUC：情景假设</span>');
  bar.innerHTML = parts.join('<span class="id-sep">·</span>');
}

function idAssumptionsHtml(obsMeta) {
  const ticLine = obsMeta.available
    ? `n_U 实测来源：TIC 表 1 · ${esc(obsMeta.period)} · 全球外国居民净买入美国长期证券 <b>${esc(fmtExact(obsMeta.nU))}</b> 亿美元/月（原值未取整；仅长期证券、仅美国一侧，非全口径净流）。`
    : 'n_U 实测来源：TIC 表 1（观测快照尚未加载或缺少全球合计行，暂无可代入的实测值）。';
  return `<div class="id-assumptions"><b>输入来源、单位与通道假设</b><ul>
    <li>${ticLine}</li>
    <li>n_C：中国侧缺少同期同口径月度实测（SAFE 为季度/居民口径；TIC 中国内地行为单侧子通道）；缺值时不判向、不填数。</li>
    <li>δ = ${esc(fmtExact(idState.tol))} 亿美元/月：情景假设，对称作用于 n_U 与 n_C。</li>
    <li>capR = ${esc(fmtExact(idState.capR))} 亿美元/月/腿：情景假设，离岸枢纽、第三地与美元现金池的单向吞吐上限。</li>
    <li>capUC = capCU = ${esc(fmtExact(idState.capUC))} 亿美元/月：情景假设，中美直连双向共用同一上限；不是官方统计。</li>
    <li>模型：三区域（美国 U / 中国 C / 第三地与美元现金池 R）流量守恒，J_UC = f_UC − f_CU；引擎算法未改动。</li>
  </ul></div>`;
}

function formatConstraintGap(c, tol) {
  if (typeof c.message === 'string' && c.message.includes('违约缺口')) return '';
  const gap = Number.isFinite(c.deficit) ? c.deficit : (Number.isFinite(c.gap) ? c.gap : (Number.isFinite(c.value) && Number.isFinite(c.limit) ? Math.abs(c.value - c.limit) : null));
  const minCap = Number.isFinite(c.min_capacity) ? c.min_capacity : (Number.isFinite(c.minRequiredCap) ? c.minRequiredCap : (Number.isFinite(c.value) ? Math.abs(c.value) : null));
  if (!Number.isFinite(gap)) return '';
  const capHint = Number.isFinite(minCap) && (c.key === 'usInflow' || c.key === 'usOutflow' || c.key === 'cnInflow' || c.key === 'cnOutflow')
    ? `；若保持误差界 δ=${fmtExact(tol)} 不变，对应方向直连与中转通道容量之和至少需 ≥ ${fmtExact(minCap)} 亿美元/月`
    : '';
  return `（违约缺口：超限 ${fmtExact(gap)} 亿美元/月${capHint}）`;
}

function renderObservedMissing(calc, obsMeta) {
  const nU = calc.input.nU;
  const aux = idState.observed?.auxiliary || obsMeta.auxiliary || {};
  const auxTxt = Number.isFinite(aux.cnTotal)
    ? `同期 TIC「中国内地」行净买卖为 ${fmtSignedExact(aux.cnTotal)} 亿美元/月（${esc(aux.cnPeriod || '同期')}），它只反映中国居民买卖美国证券，是单侧子通道而非中国吸收的外资净流入；「中国香港」行 ${Number.isFinite(aux.hkTotal) ? fmtSignedExact(aux.hkTotal) : '—'} 亿美元/月为托管地口径，可能包含第三地中转。`
    : '';
  const conflicts = (calc.oneSided || []).filter(c => !c.ok);
  const conflictHtml = conflicts.length
    ? `<div class="id-warn"><b>⚠ 实测值不截断保护 · 单侧通道容量对比提示（未修改任何输入）：</b><ul class="id-conflicts">${conflicts.map(c => `<li>${esc(c.message)}${esc(formatConstraintGap(c, calc.input.tol))}。</li>`).join('')}</ul><p>说明：美国侧已交割实测 <b>${nU === null ? '该观测' : esc(fmtSignedExact(nU))}</b> 亿美元/月原样保留、绝不静默截断为滑块演示上限（±600）。因 TIC 长期证券全球单侧口径与本模型情景通道容量不同源，请勿将其直接当作全口径双边净流；若需试算机制边界，可在入口 B 选择情景或显式上调 capUC / capR。</p></div>`
    : '';
  return `<span class="id-status unk">缺少可比观测 · 不能判向</span>
    <div class="id-bounds">J_UC：无法由单侧观测识别</div>
    <p>已从【入口 A · 真实观测】代入美国侧 <b>n_U = ${nU === null ? '缺值' : esc(fmtSignedExact(nU))} 亿美元/月</b>（${esc(idState.observedPeriod || obsMeta.period || '当期')} TIC 表 1 全球合计，原值未截断取整）。该口径仅覆盖<b>长期证券、美国一侧</b>，不含短期票据、银行跨境流与直接投资，<b>不是全口径净流</b>，也不是中美双边净流。</p>
    <p>中国侧没有同期、同口径、同频率的经验证月度实测：SAFE 组合投资为季度且居民方定义不同，TIC 中国内地行只记录中国居民买卖美国证券的单侧子通道。<b>因此本工具严格标示“不能判向”，绝不以默认值填补 n_C，也不据单侧数据推断双边方向。</b>${auxTxt ? ' ' + esc(auxTxt) : ''}</p>
    <p>下一步可操作：① 保持当前真实观测状态核对口径边界；② 在 n_C 精确值框输入假设值（或点上方【入口 B】预设）转入假设情景试算。</p>
    ${conflictHtml}`;
}

function renderInfeasible(calc) {
  const { nU, nC, tol, capR, capUC } = calc.input;
  const violated = calc.constraints?.violated || [];
  const range = `n_U ∈ [${fmtSignedExact(nU - tol)}, ${fmtSignedExact(nU + tol)}]，n_C ∈ [${fmtSignedExact(nC - tol)}, ${fmtSignedExact(nC + tol)}] 亿美元/月`;
  const noClipNote = Math.abs(nU) > 600
    ? `<div class="id-gap-box"><b>防截断保护已生效：</b>输入 <b>n_U = ${esc(fmtSignedExact(nU))}</b> 亿美元/月超出常规演示滑块粗调范围 [-600, +600]，系统原样代入精确值求解并诚实报告<b>约束不可行</b>，绝不静默截断为 ±600（若静默截断会伪造出假可行区间）。</div>`
    : '';
  return `<span class="id-status neg">约束不可行 · 可行集为空</span>
    <div class="id-bounds">无可行双边网络</div>
    ${noClipNote}
    <p>按当前输入（${range}；δ = ${esc(fmtExact(tol))}，capR = ${esc(fmtExact(capR))}，capUC = capCU = ${esc(fmtExact(capUC))}），以下守恒不等式被违反：</p>
    <ul class="id-conflicts">${violated.map(c => `<li><b>${esc(c.label)}</b>：${esc(c.message)}${esc(formatConstraintGap(c, tol))}。</li>`).join('') || '<li>引擎判定不可行，但诊断未定位到单项冲突；请检查输入。</li>'}</ul>
    ${calc.constraints?.minFeasible?.hint ? `<p class="micro"><b>${esc(calc.constraints.minFeasible.hint)}</b></p>` : ''}
    <p>处理方式只有三种：按上方缺口提示上调对应通道容量上限（capUC / capR）、调整误差界 δ、或点击「① 代入最新美国净额」退回纯实测观测态。本工具不会自动篡改或截断输入。</p>`;
}

function renderIdentified(calc) {
  const map = {
    positive_identified: ['pos', '仅在本组假设下 · 美→中（J_UC > 0）'],
    negative_identified: ['neg', '仅在本组假设下 · 中→美（J_UC < 0）'],
    unidentified_spans_zero: ['unk', '跨零未识别 · 仅凭净额无法锁定双边方向']
  }[calc.status] || ['unk', '未识别'];
  const wMin = calc.result.witnessMin, wMax = calc.result.witnessMax;
  const nR = -(calc.input.nU + calc.input.nC);
  const src = idState.nUSource === 'tic_table1_world'
    ? `n_U 沿用 TIC 表 1 实测值 ${esc(fmtExact(calc.input.nU))}（原值）；n_C 为情景假设 ${esc(fmtSignedExact(calc.input.nC))}；δ / capR / capUC 均为情景假设。整体按情景演示呈现，不是实测。`
    : `n_U 与 n_C 均为情景假设（${esc(fmtSignedExact(calc.input.nU))} / ${esc(fmtSignedExact(calc.input.nC))}）；δ / capR / capUC 亦为情景假设。整体按情景演示呈现，不是实测。`;
  const passCount = calc.constraints ? calc.constraints.checks.length - calc.constraints.violated.length : 0;
  const total = calc.constraints ? calc.constraints.checks.length : 0;
  return `<span class="id-status ${map[0]}">${map[1]}</span>
    <div class="id-bounds">J_UC ∈ [${fmtSignedExact(calc.result.minJ, 1)}, ${fmtSignedExact(calc.result.maxJ, 1)}] <small style="font-size:12px;color:var(--muted)">亿美元/月（区间宽 ${esc(fmtExact(calc.result.width, 1))}）</small></div>
    <p class="id-src-line">${src}</p>
    <p>点位隐含第三地/现金池净吸收 n_R ≈ ${fmtSignedExact(nR)} 亿美元/月（未计误差带）。${calc.result.status === 'unidentified_spans_zero' ? '由于离岸枢纽与现金池中转容量充足，同一组美中净额既可由正向直连生成，也可由反向绕道生成。' : '在当前通道上限与误差界下，绕道流量不足以翻转中美直接净迁移符号。'}</p>
    <p class="micro">约束自检：${passCount}/${total} 项通道/中转约束通过（全部通过 ⇔ 引擎判定可行）。</p>
    <div class="id-witness">
    <div><b>下界见证网络（J_UC = ${fmtSignedExact(wMin.J, 1)}）</b><code>U→C ${fmtExact(wMin.flows.fUC, 1)} · C→U ${fmtExact(wMin.flows.fCU, 1)}<br>U→R ${fmtExact(wMin.flows.fUR, 1)} · R→U ${fmtExact(wMin.flows.fRU, 1)}<br>R→C ${fmtExact(wMin.flows.fRC, 1)} · C→R ${fmtExact(wMin.flows.fCR, 1)}</code></div>
    <div><b>上界见证网络（J_UC = ${fmtSignedExact(wMax.J, 1)}）</b><code>U→C ${fmtExact(wMax.flows.fUC, 1)} · C→U ${fmtExact(wMax.flows.fCU, 1)}<br>U→R ${fmtExact(wMax.flows.fUR, 1)} · R→U ${fmtExact(wMax.flows.fRU, 1)}<br>R→C ${fmtExact(wMax.flows.fRC, 1)} · C→R ${fmtExact(wMax.flows.fCR, 1)}</code></div>
    </div>`;
}

function renderIdentification() {
  syncIdControls();
  const box = $('#id-result');
  if (!box) return;
  const calc = identifyIdent({ ...idState });
  const obsMeta = identObservedFromSnapshot(obs);
  const assumptions = idAssumptionsHtml(obsMeta);
  let html;
  if (calc.status === 'invalid') {
    const fields = (calc.invalidAssumptions || []).join('、');
    html = `<span class="id-status neg">输入无效 · 未计算</span><div class="id-bounds">无可行区间</div><p>${esc(calc.error || `以下输入缺值或不是有效数值：${fields || '—'}。`)} 请用精确值输入框修正；本工具不会用默认值悄悄替代。</p>`;
  } else if (calc.status === 'observed_missing_nC') {
    html = renderObservedMissing(calc, obsMeta);
  } else if (calc.status === 'missing_input') {
    const miss = calc.missing.map(m => m.label).join('、');
    html = `<span class="id-status unk">缺少输入 · 无法计算</span><div class="id-bounds">J_UC：待输入</div><p>情景演示需要同时给出 ${esc(miss)}。请用精确值输入框补齐，或点击「代入最新美国净额」查看真实观测口径。</p>`;
  } else if (calc.status === 'infeasible') {
    html = renderInfeasible(calc);
  } else {
    html = renderIdentified(calc);
  }
  box.innerHTML = html + assumptions;
  renderIdentPhase($('#id-phase-root'), idState, {
    obsMeta,
    onSelectScenario: ({ nC, capR }) => {
      idSnapshot = JSON.parse(JSON.stringify(idState));
      idState = { ...idState, mode: 'scenario', nC, capR, nCSource: 'scenario', observed: null };
      renderIdentification();
      toast('已从二维识别相图载入假设点（非实测）；可点复原恢复。');
    }
  });
}

function idShareHash() {
  return 'observed?' + new URLSearchParams({ id: encodeIdentShare(idState) }).toString();
}

function restoreIdSnapshot() {
  if (!idSnapshot) return false;
  idState = idSnapshot;
  idSnapshot = null;
  renderIdentification();
  return true;
}

async function copyIdentShare(){await share();}

$('#id-export')?.addEventListener('click', () => {
  try {
    download(identExportJSON(idState), `ident-inputs-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
    toast('已导出识别输入 JSON（含来源标记、缺值标记与识别结果）。');
  } catch {
    toast('导出失败：当前识别输入存在无效数值。');
  }
});
$('#id-share')?.addEventListener('click', copyIdentShare);

$$('[data-idpreset]').forEach(b => b.addEventListener('click', () => {
  const k = b.dataset.idpreset;
  if (k === 'restore') {
    toast(restoreIdSnapshot() ? '已复原代入前的输入。' : '没有可复原的历史输入。');
    return;
  }
  if (k === 'latest') {
    const o = identObservedFromSnapshot(obs);
    if (!o.available || obs?.sources?.tic_transactions?.status!=='ok') {
      toast('观测快照尚未加载或缺少 TIC 全球合计行，未代入任何数值。');
      return;
    }
    idSnapshot = JSON.parse(JSON.stringify(idState));
    idState = {
      ...idState,
      mode: 'observed',
      nU: o.nU,
      nC: null,
      observedPeriod: o.period,
      nUSource: 'tic_table1_world',
      nCSource: 'missing_comparable',
      observed: o
    };
    renderIdentification();
    toast(`已代入 ${o.period || ''} TIC 表 1 美国净额 ${fmtExact(o.nU)} 亿美元/月（原值未取整）；中国侧无同期同口径实测，保持缺值。`);
    return;
  }
  if (k === 'nullspace' || k === 'identified' || k === 'conflict') {
    idSnapshot = JSON.parse(JSON.stringify(idState));
    const o = identObservedFromSnapshot(obs);
    const realNu = (o.available && Number.isFinite(o.nU)) ? o.nU : 1867.07;
    if (k === 'conflict') {
      idState = {
        ...idState,
        mode: 'scenario',
        nU: realNu,
        nC: 20,
        tol: 40,
        capR: 450,
        capUC: 400,
        observedPeriod: o.period || '2026-09',
        nUSource: 'tic_table1_world',
        nCSource: 'scenario',
        observed: null
      };
      renderIdentification();
      toast(`已载入「实测 n_U (${fmtSignedExact(realNu)}) + 假设 n_C (+20)」不可行冲突检验；可点复原恢复。`);
      return;
    }
    idState = {
      ...idState,
      mode: 'scenario',
      nU: k === 'nullspace' ? -100 : -280,
      nC: k === 'nullspace' ? 100 : 240,
      tol: k === 'nullspace' ? 0 : 20,
      capR: k === 'nullspace' ? 300 : 120,
      capUC: k === 'nullspace' ? 300 : 500,
      observedPeriod: null,
      nUSource: 'scenario',
      nCSource: 'scenario',
      observed: null
    };
    renderIdentification();
    toast('已载入情景演示输入（非实测）；可点「复原代入前输入」恢复。');
  }
}));

for (const b of $$('[data-preset]')) b.addEventListener('click', () => {
  stop(); state.preset = b.dataset.preset; state.p = config(state.preset); state.month = 1;
  if ($('#calibration-note')) $('#calibration-note').hidden = true;
  recompute();
  syncUrlState();
});
$('#reset').addEventListener('click', () => {
  stop(); state.p = config(state.preset); state.month = 1;
  if ($('#calibration-note')) $('#calibration-note').hidden = true;
  recompute();
  syncUrlState();
});
$('#calibrate-live')?.addEventListener('click', () => {
  if (!obs?.sources) return toast('请等待实时观测快照加载完成后再校准。');
  stop();
  const { overrides, notes } = calibrateFromObservations(obs);
  state.p = config(state.preset, overrides);
  state.month = 1;
  recompute();
  const noteEl = $('#calibration-note');
  if (noteEl) {
    noteEl.innerHTML = `<b>⚡ 已按今日实测锚定工作台起点（非参数拟合预测）：</b>${esc(notes.join(' · '))}。远端回报假设（gapEnd / bondEnd / tau）仍保留您当前的情景设定，可继续拖动滑块检验敏感性。`;
    noteEl.hidden = false;
  }
  toast('已用今日实测利差、SOFR、VIX 与汇率折算校准起点参数！');
});

$$('[data-p]').forEach(el => el.addEventListener('input', () => {
  stop();
  const spec = [...PARAMS, ...ADV].find(r => r[0] === el.dataset.p);
  state.p[el.dataset.p] = clamp(Number(el.value), spec[2], spec[3]);
  syncControls();
  clearTimeout(redrawTimer);
  redrawTimer = setTimeout(recompute, 60);
}));

$$('[data-htab]').forEach(b => b.addEventListener('click', () => {
  state.htab = b.dataset.htab;
  $$('[data-htab]').forEach(x => {
    const active = x.dataset.htab === state.htab;
    x.classList.toggle('active', active);
    x.setAttribute('aria-selected', String(active));
  });
  renderHoldings();
  syncUrlState();
}));

$('#month').addEventListener('input', e => { stop(); state.month = Number(e.target.value); renderModel(); });
$('#month').addEventListener('change', () => syncUrlState());
$$('[data-chart]').forEach(b => b.addEventListener('click', () => { state.chart = b.dataset.chart; renderModel(); syncUrlState(); }));
$('#play').addEventListener('click', () => {
  if (timer) { stop(); return; }
  if (state.month >= state.p.months) state.month = 0;
  $('#play').textContent = 'Ⅱ';
  $('#play').setAttribute('aria-label', '暂停情景路径');
  timer = setInterval(() => { state.month++; renderModel(); if (state.month >= state.p.months) stop(); }, 800);
});

function renderActiveCharts() {
  if (state.page === 'overview' && obs) renderOverviewAndBrief();
  if (state.page === 'brief' && obs) renderOverviewAndBrief();
  if (state.page === 'model') renderModel();
  if (state.page === 'observed' && obs) renderObserved();
}

const PANEL_MAP = {
  cards: '#overview-cards-section',
  nowcast: '#nowcast-section',
  forecast: '#forward-panel',
  checklist: '#checklist-section',
  market: '#market-section',
  scenarios: '#scenarios-section',
  summary: '#brief-content',
  simulator: '.main-chart',
  events: '#events-panel',
  params: '#method-params-panel',
  ledger: '#ledger-panel',
  flows: '#observed-flow-panel',
  holdings: '#holdings-panel',
  'custody-residual': '#custody-residual-panel',
  identify: '#ident-panel',
  'ident-phase': '#id-phase-root',
  archive: '#archive-editions-panel',
  officialArchive: '#official-archive-panel',
  sources: '#sources-panel',
  bridge: '#method-bridge-panel',
  equations: '#method-eq-panel',
  decoder: '#guide-decoder',
  routes: '#guide-routes',
  examples: '#guide-examples',
  pitfalls: '#guide-pitfalls',
  glossary: '#guide-glossary',
  quiz: '#guide-quiz'
};

function syncVersionLabels() {
  if ($('#brand-sub')) $('#brand-sub').textContent = `CAPITAL THREE-FLOWS DASHBOARD · V${RELEASE.ui}`;
  if ($('#edition-label')) $('#edition-label').textContent = `网页 V${RELEASE.ui} · ${RELEASE.edition}`;
  if ($('#footer-version-text')) $('#footer-version-text').textContent = `中美资本三流 V${RELEASE.ui} (${RELEASE.edition}) · 官方交易、托管残差、交互导读与可控 AI 问答`;
  if ($('#cite-version-tag')) $('#cite-version-tag').textContent = `V${RELEASE.ui} · ${RELEASE.edition}`;
}

function buildStateQuery(includeFullModel = false) {
  const existing = new URLSearchParams(location.hash.split('?')[1] || '');
  const q = new URLSearchParams();
  if (existing.has('panel')) q.set('panel', existing.get('panel'));
  if (state.page === 'model') {
    if (state.preset !== 'base' || includeFullModel) q.set('preset', state.preset);
    if (includeFullModel) q.set('p', JSON.stringify(state.p));
    if (state.month !== 1 || includeFullModel) q.set('m', String(state.month));
    if (state.chart !== 'J' || includeFullModel) q.set('chart', state.chart);
  } else if (state.page === 'observed') {
    const month = document.querySelector('#sector-ledger select[aria-label="交易月份"]')?.value;
    if (month) q.set('ledgerMonth', month);
    const reg = $('#region')?.value || 'world';
    if (reg !== 'world' || includeFullModel) q.set('region', reg);
    if (state.htab !== 'cnhk' || includeFullModel) q.set('hold', state.htab);
    if (!state.showNowcast || includeFullModel) q.set('est', reg === 'world' && state.showNowcast ? '1' : '0');
    if (includeFullModel && typeof encodeIdentShare === 'function') {
      try { q.set('id', encodeIdentShare(idState)); } catch { /* ignore invalid */ }
    }
  }
  return q;
}

function syncUrlState() {
  const q = buildStateQuery(false);
  const nextHash = '#' + state.page + (q.size ? '?' + q.toString() : '');
  if (location.hash !== nextHash) {
    try { history.replaceState(null, '', nextHash); } catch { /* ignore */ }
  }
  refreshCitationPreviews();
}

function showPage() {
  const page = state.page;
  $$('.page').forEach(el => el.hidden = el.id !== 'page-' + page);
  $$('nav a').forEach(a => {
    if (a.dataset.page === page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const titles = {
    overview: '今日总览看板',
    brief: '一屏精简汇报',
    model: '模型推演工作台',
    observed: '真实资金账与识别',
    method: '原理与说明',
    guide: '看懂本站 · 交互式读图导览'
  };
  document.title = `${titles[page] || '今日看板'} · 中美资本三流 V${RELEASE.ui}`;
  if(page==='overview'){mountOverviewGuideStrip();mountExtra('forecast');}if(page==='observed'){mountExtra('ledger');mountCustodyResidual();}if(page==='guide'){mountTutorialPage();}
  if (page !== 'model') stop();
  if ((page === 'overview' || page === 'brief') && obs) renderOverviewAndBrief();
  if (page === 'observed') { if (obs) renderObserved(); renderIdentification(); renderArchive(); }
  if (page === 'model') { renderModel(); if (!sens) scheduleSensitivity(); }
  if (page === 'method') renderEditionArchive();
  updateSnapshotBanner();
  refreshCitationPreviews();
  renderAiPresetsForPage();
  refreshAiContextPreview();
}

function readURL() {
  const raw = location.hash.slice(1);
  const [pagePart = '', query = ''] = raw.split('?');
  state.page = PAGES.includes(pagePart) ? pagePart : 'overview';
  const q = new URLSearchParams(query);
  if (state.page === 'observed') {
    const reg = ['world', 'cn', 'hk'].includes(q.get('region')) ? q.get('region') : 'world';
    if ($('#region')) $('#region').value = reg;
    if (q.has('est')) state.showNowcast = q.get('est') !== '0';
    const htab = ['sector', 'cnhk'].includes(q.get('hold')) ? q.get('hold') : state.htab;
    state.htab = htab;
    $$('[data-htab]').forEach(b => {
      const active = b.dataset.htab === state.htab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    if (q.has('ledgerMonth')) {
      const sel = document.querySelector('#sector-ledger select[aria-label="交易月份"]');
      if (sel && [...sel.options].some(o => o.value === q.get('ledgerMonth')) && sel.value !== q.get('ledgerMonth')) {
        sel.value = q.get('ledgerMonth');
        sel.dispatchEvent(new Event('change'));
      }
    }
  }
  if (state.page === 'model') {
    if ($$('[data-chart]').some(x => x.dataset.chart === q.get('chart'))) {
      state.chart = q.get('chart');
    }
  }

  if (q.has('id')) {
    try {
      const dec = decodeIdentShare(q.get('id'));
      idState = {
        mode: dec.mode,
        nU: dec.nU, nC: dec.nC, tol: dec.tol, capR: dec.capR, capUC: dec.capUC,
        observedPeriod: dec.observedPeriod,
        nUSource: dec.nUSource,
        nCSource: dec.nCSource,
        observed: null
      };
      idSnapshot = null;
    } catch {
      toast('识别输入链接无效，已保留安全默认输入。');
    }
  }
  if (q.has('preset') || q.has('p') || q.has('m')) {
    try {
      const preset = Object.hasOwn(PRESETS, q.get('preset')) ? q.get('preset') : state.preset;
      const extra = {};
      if (q.has('p')) {
        const o = JSON.parse(q.get('p'));
        for (const [k, , min, max] of [...PARAMS, ...ADV]) {
          if (Object.hasOwn(o, k)) extra[k] = clamp(Number(o[k]), min, max);
        }
      }
      state.preset = preset;
      if (q.has('preset') || q.has('p')) state.p = config(preset, extra);
      state.month = Math.round(clamp(Number(q.get('m') ?? state.month), 0, state.p.months));
      if (!Number.isFinite(state.month)) state.month = 1;
      recompute();
    } catch {
      toast('情景参数无效，已恢复安全默认参数。');
    }
  }
  if(obs)rebindRealId();showPage();
}

function resolvePanelTarget(key) {
  if (!key) return null;
  if (key === 'params' && state.page === 'model') return $('.parameter-panel');
  if (key === 'archive' && state.page === 'observed') return $('#official-archive-panel');
  const sel = PANEL_MAP[key];
  return sel ? $(sel) : null;
}

function anchorPanel(flash = true) {
  const key = new URLSearchParams(location.hash.split('?')[1] || '').get('panel');
  const target = resolvePanelTarget(key);
  if (target && !target.closest('[hidden]')) {
    requestAnimationFrame(() => {
      target.scrollIntoView({ block: 'start' });
      if (flash) {
        target.classList.remove('panel-focus-flash');
        void target.offsetWidth;
        target.classList.add('panel-focus-flash');
      }
    });
  }
}

window.addEventListener('hashchange',()=>{readURL();$('.site-header').classList.remove('nav-open');$('#mobile-menu').setAttribute('aria-expanded','false');const hasPanel=new URLSearchParams(location.hash.split('?')[1]||'').has('panel');if(!hasPanel)window.scrollTo({top:0,behavior:'instant'});anchorPanel();});
$('#mobile-menu').addEventListener('click',()=>{$('#mobile-menu').setAttribute('aria-expanded',String($('.site-header').classList.toggle('nav-open')));});
$('#download-snapshot').addEventListener('click',()=>{if(snapInfo.bytes)download(snapInfo.bytes,'three-flows-'+snapInfo.sha+'.json','application/json');else toast('尚无快照可下载');});

function updateSnapshotBanner() {
  const liveHref = siteRootURL().href + (location.hash || '');
  const unpinEl = $('#unpin');
  const bannerUnpin = $('#banner-unpin');
  if (unpinEl) unpinEl.href = liveHref;
  if (bannerUnpin) bannerUnpin.href = liveHref;
  const banner = $('#snapshot-banner');
  if (!banner) return;
  const isPinned = fixedID !== null || inEditionPath;
  if (!isPinned) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  if (unpinEl) unpinEl.hidden = false;
  const sha = snapInfo?.sha || fixedID || '';
  const shaDisp = sha ? `${sha.slice(0, 12)}…${sha.slice(-6)}` : '校验中';
  const genTime = obs?.generated_at ? beijing(obs.generated_at) : '核验中';
  const tagEl = $('#snapshot-banner-tag');
  if (tagEl) tagEl.textContent = fixedID !== null ? '📌 固定历史快照锁定' : `📦 历史封存版 (${RELEASE.edition})`;
  const txtEl = $('#snapshot-banner-text');
  if (txtEl) {
    txtEl.innerHTML = `当前浏览版次 <b>V${esc(RELEASE.ui)} (${esc(RELEASE.edition)})</b> · 快照生成 <b>${esc(genTime)}</b> · 指纹 <code>SHA-256: ${esc(shaDisp)}</code>（只读不随更新源覆盖）。`;
  }
}

async function computePinnedShareURL() {
  const selected = new URL(location.href);
  const q = buildStateQuery(true);
  selected.hash = state.page + (q.size ? '?' + q.toString() : '');
  const u = await pinURL(snapInfo, selected);
  u.pathname = resolveSitePath('').pathname;
  return u;
}

function buildCitationPayload(customUrl = null) {
  const sha = snapInfo?.sha || DEFAULT_SNAP_SHA;
  const q = buildStateQuery(false);
  const hashStr = state.page + (q.size ? '?' + q.toString() : '');
  const fallbackPinned = resolveSitePath(`?snapshot=${sha}#${hashStr}`).href;
  const url = customUrl || fallbackPinned;
  const ticPeriod = obs?.sources?.tic_transactions?.period || '2026-09';
  const genDate = obs?.generated_at ? obs.generated_at.slice(0, 10) : '2026-11-30';
  const pageNames = { overview: '今日看板与预测留档', brief: '一屏精简汇报单', model: '七资产耦合条件推演工作台', observed: '真实跨境资金账与双边部分识别', method: '方法论与版本档案', guide: '交互式读图与核验导读教程' };
  const subTitle = pageNames[state.page] || '证据账与预测对账';
  const zh = `从简 Clarvy 宏观研究组. 中美资本三流看板（V${RELEASE.ui} · 版次 ${RELEASE.edition}｜${subTitle}）[EB/OL]. 官方 TIC 实测期 ${ticPeriod}，快照生成日 ${genDate}，SHA-256: ${sha}. 固定核验链接：${url}`;
  const en = `Clarvy Macro Research. US-China Capital Three-Flows Dashboard (V${RELEASE.ui}, Edition ${RELEASE.edition}: ${state.page}) [Dataset & Interactive Model]. TIC Realized Period: ${ticPeriod}; Snapshot Date: ${genDate}; SHA-256: ${sha}. Pinned URL: ${url}\n\n@misc{three_flows_${RELEASE.edition.replace(/[^a-z0-9]/gi, '_')},\n  author = {{Clarvy Macro Research}},\n  title = {US-China Capital Three-Flows Dashboard (V${RELEASE.ui}, Edition ${RELEASE.edition})},\n  year = {2026},\n  note = {TIC Period ${ticPeriod}, Snapshot SHA-256 ${sha.slice(0, 16)}...},\n  howpublished = {\\url{${url}}}\n}`;
  return { zh, en, url, sha };
}

function refreshCitationPreviews(customUrl = null) {
  const { zh, en } = buildCitationPayload(customUrl);
  if ($('#cite-zh-preview')) $('#cite-zh-preview').textContent = zh;
  if ($('#cite-en-preview')) $('#cite-en-preview').textContent = en;
}

function renderEditionArchive() {
  const items = getEditionArchive();
  const curHash = location.hash || '#overview?panel=forecast';
  const renderHtml = items.map(it => {
    const methodHref = it.methodDoc ? resolveSitePath(it.methodDoc).href : '';
    const shaShort = it.snapshot ? `${it.snapshot.slice(0, 12)}…${it.snapshot.slice(-6)}` : '—';
    const badgeHtml = it.current
      ? `<span class="tag tag-ok">当前线上版 · V${esc(it.ui)}</span>`
      : `<span class="tag tag-neutral">历史演进 · 离线归档 · V${esc(it.ui)}</span>`;
    let linksHtml = '';
    if (it.online && it.pinnedPath) {
      const pinnedHref = resolveSitePath(it.pinnedPath).href;
      const sameViewHref = resolveSitePath(`?snapshot=${it.snapshot}${curHash}`).href;
      linksHtml = `<a href="${esc(pinnedHref)}">打开当期固定快照 ↗</a>
        <a href="${esc(sameViewHref)}">携带本页视图锁定快照 →</a>`;
    } else {
      linksHtml = `<span class="micro">旧版页面已精简移出主站以提升同步与访问速度（底层数据与哈希链保留）</span>`;
    }
    if (methodHref) {
      linksHtml += `\n        <a href="${esc(methodHref)}" download>方法说明 (.md) ↓</a>`;
    }
    return `<div class="edition-card${it.current ? ' is-current' : ''}">
      <div class="edition-card-top">
        <b>${esc(it.label || it.edition)} <small style="font-weight:400;color:var(--muted)">(${esc(it.date)})</small></b>
        ${badgeHtml}
      </div>
      <p>${esc(it.summary)}</p>
      <div class="micro">绑定观测快照 SHA-256：<code>${esc(shaShort)}</code></div>
      <div class="edition-card-links">
        ${linksHtml}
      </div>
    </div>`;
  }).join('');
  if ($('#edition-archive-list')) $('#edition-archive-list').innerHTML = renderHtml;
  if ($('#method-edition-list')) $('#method-edition-list').innerHTML = renderHtml;
}

function initEditionModal() {
  const modal = $('#edition-modal');
  const backdrop = $('#edition-backdrop');
  if (!modal) return;
  let lastTrigger = null;

  const openModal = (triggerEl = null) => {
    lastTrigger = triggerEl || document.activeElement;
    renderEditionArchive();
    refreshCitationPreviews();
    if (obs && snapInfo?.sha) {
      computePinnedShareURL().then(u => refreshCitationPreviews(u.href)).catch(() => {});
    }
    modal.hidden = false;
    if (backdrop) backdrop.hidden = false;
    document.body.classList.add('modal-open');
    $('#edition-close-btn')?.focus();
  };

  const closeModal = () => {
    modal.hidden = true;
    if (backdrop) backdrop.hidden = true;
    document.body.classList.remove('modal-open');
    if (lastTrigger && typeof lastTrigger.focus === 'function') lastTrigger.focus();
  };

  ['#open-edition-btn', '#open-edition-top', '#footer-edition-btn', '#banner-open-editions', '#method-open-cite'].forEach(sel => {
    $(sel)?.addEventListener('click', e => openModal(e.currentTarget));
  });
  $('#edition-close-btn')?.addEventListener('click', closeModal);
  backdrop?.addEventListener('click', closeModal);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modal.hidden) closeModal();
  });

  const copyStandardCite = async (kind = 'zh') => {
    let pinnedUrl = null;
    if (obs && snapInfo?.sha) {
      try { pinnedUrl = (await computePinnedShareURL()).href; } catch { /* fallback to deterministic URL */ }
    }
    const payload = buildCitationPayload(pinnedUrl);
    const textToCopy = kind === 'en' ? payload.en : kind === 'url' ? payload.url : payload.zh;
    const ok = await copyTextSafe(textToCopy);
    toast(ok
      ? (kind === 'url' ? '已复制固定快照直达 URL。' : '已复制带 SHA-256 指纹与版次号的标准固定引用格式。')
      : '浏览器未授予剪贴板权限，请直接在引用弹窗中选中复制。');
    if (!ok && modal.hidden) openModal();
  };

  $('#copy-cite-zh')?.addEventListener('click', () => copyStandardCite('zh'));
  $('#copy-cite-en')?.addEventListener('click', () => copyStandardCite('en'));
  $('#copy-cite-url')?.addEventListener('click', () => copyStandardCite('url'));
  $('#banner-copy-cite')?.addEventListener('click', () => copyStandardCite('zh'));
  $('#brief-copy-cite')?.addEventListener('click', () => copyStandardCite('zh'));
}

async function share(){
 if(!obs){toast('没有已核验快照可分享。');return;}
 try{
  const u=await computePinnedShareURL();
  const link=$('#visible-share');link.href=u.href;link.textContent='打开或长按复制固定快照';link.hidden=false;
  refreshCitationPreviews(u.href);
  try{await navigator.clipboard.writeText(u.href);toast('已复制固定快照链接，含本页筛选条件。');}
  catch{const a=$('#visible-share');a.href=u.href;a.textContent='打开或长按复制固定快照';a.hidden=false;toast('浏览器未授权剪贴板，请打开顶部的固定快照链接。');}
 }catch(e){toast(e.message);const a=$('#visible-share');a.hidden=false;a.removeAttribute('href');a.textContent='未取得可核验的永久链接；可下载当前快照留存。';}
}
$('#share').addEventListener('click', share);

function download(text, name, type) {
  const u = URL.createObjectURL(new Blob([text], { type: type || 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = u; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1500);
}

$('#export-csv').addEventListener('click', () => {
  const head = 'month,flow_L,voluntary_L,forced_L,direct_J,Je,Jb,Jcross,NC_total,NU_sec,NUSD_broad,velocity_v,velocity_vol,velocity_forced,H,P,R,W,cost_drag,cum_cost,mark_G,' + ASSETS.map((_, i) => 'K_' + i).join(',');
  const lines = rows.map(r => [r.month, r.L, r.Lvol, r.forced, r.J, r.Je, r.Jb, r.Jcross, r.NC, r.NU, r.NUSD, r.v, r.vVol, r.vForced, r.H, r.P, r.R, r.W, r.costDrag, r.cumCost, r.G, ...r.K].join(','));
  download('\ufeff' + [head, ...lines].join('\r\n'), `three-flow-v${RELEASE.ui}-conditional-path.csv`, 'text/csv;charset=utf-8');
  toast('逐月三流分解数据已导出 CSV。');
});

$('#export-json').addEventListener('click', () => download(JSON.stringify({
  site_version: RELEASE.ui, edition: RELEASE.edition, model: 'capital-three-flow-engine-'+RELEASE.model, observation_sha256:snapInfo.sha,
  kind: 'conditional_coupled_not_fitted',
  units: 'capital index W0=100; month',
  initial: INITIAL,
  params: state.p,
  covariance_monthly: COV,
  rows,
  events: ev,
  sensitivity: sens
}, null, 2), `three-flow-v${RELEASE.ui}-reproducible.json`, 'application/json'));

function beijing(s) {
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(s)) + ' 北京时间';
  } catch { return '未取得'; }
}

function syncModeText(){return ({fixed:'固定快照（已校验，不跟随更新）',mirror:'镜像更新快照',bundled:'随版快照',verified:'随版快照（已对照镜像）',fallback:'更新源不可用 · 随版快照',retained:'更新失败 · 保留已读快照',checking:'随版快照 · 正在检查更新'})[snapInfo.mode]||'等待读取';}
function rebindRealId(){
 if(idState.mode!=='observed')return;
 const o=identObservedFromSnapshot(obs),valid=obs?.sources?.tic_transactions?.status==='ok'&&o.available;
 Object.assign(idState,{nU:valid?o.nU:null,nC:null,nUSource:valid?'tic_table1_world':'missing',nCSource:'missing_comparable',observedPeriod:valid?o.period:null,observed:valid?o:null});
}
function commitPack(p,mode){
 snapInfo={...p,mode};obs=p.o;
 const targetHash=obs?.sources?.tic_transactions?.sha256;
 if(bundledSectors?.source_sha256===targetHash)sectorCatalog=bundledSectors;
 if(targetHash&&targetHash!==sectorCatalog?.source_sha256&&lastAttemptSector!==targetHash){lastAttemptSector=targetHash;
  alignSector(obs,bundledSectors).then(d=>{if(d&&obs?.sources?.tic_transactions?.sha256===targetHash){sectorCatalog=d;renderOverviewAndBrief();if(state.page==='observed')renderObserved();mountTutorialPage();refreshAiContextPreview();}}).catch(()=>{});
 }
 rebindRealId();renderSnapshot();renderOverviewAndBrief();if(state.page==='observed')renderObserved();
 mountCustodyResidual();mountOverviewGuideStrip();mountTutorialPage();
 syncVersionLabels();renderEditionArchive();updateSnapshotBanner();refreshCitationPreviews();refreshAiContextPreview();
 if(fixedID)$('#unpin').hidden=false;
 if(state.page==='overview')mountExtra('forecast');if(state.page==='observed')mountExtra('ledger');
}
const mounts={};
let custodyData=null,custodyDataPromise=null,guideStripHandle=null,tutorialHandle=null,guidedTour=null,tutorialRenderSeq=0;
function ensureCustodyData(){
 if(custodyData)return Promise.resolve(custodyData);
 if(!custodyDataPromise){
  custodyDataPromise=fetch(new URL('./data/custody-residual.json',import.meta.url),{cache:'no-cache'})
   .then(r=>r.ok?r.json():null)
   .then(d=>{if(d){custodyData=d;refreshAiContextPreview();}return custodyData;})
   .catch(()=>{custodyDataPromise=null;return null;});
 }
 return custodyDataPromise;
}
function getTutorialObs(){
 if(!obs)return null;
 if(sectorCatalog&&sectorCatalog.source_sha256===obs?.sources?.tic_transactions?.sha256){
  return {...obs,tic_sectors:sectorCatalog};
 }
 return obs;
}
function navigateToAppHash(rawHash){
 const safeHash=sanitizeHash(rawHash,'#overview');
 $('.site-header')?.classList.remove('nav-open');
 $('#mobile-menu')?.setAttribute('aria-expanded','false');
 if(location.hash!==safeHash){
  location.hash=safeHash;
 }
 readURL();
 const hasPanel=new URLSearchParams(safeHash.split('?')[1]||'').has('panel');
 if(!hasPanel)window.scrollTo({top:0,behavior:'instant'});
 anchorPanel(false);
}
function ensureGuidedTour(){
 if(!guidedTour&&document.body){
  guidedTour=initGuidedTour({
   getModel:()=>buildTutorialModel(getTutorialObs(),custodyData),
   onNavigate:(h)=>navigateToAppHash(h)
  });
 }
 return guidedTour;
}
function startGuidedTour(idx=0){
 ensureCustodyData();
 return ensureGuidedTour()?.start(idx);
}
function mountOverviewGuideStrip(){
 const box=document.getElementById('overview-guide-strip');
 if(!box||guideStripHandle)return;
 guideStripHandle=renderOverviewGuideStrip(box,{
  onOpenGuide:()=>navigateToAppHash('#guide'),
  onStartTour:(idx=0)=>startGuidedTour(idx)
 });
}
async function mountTutorialPage(force=false){
 const box=document.getElementById('tutorial-root');
 if(!box)return null;
 await ensureCustodyData();
 const curObs=getTutorialObs();
 const token=`${snapInfo?.sha||'init'}:${curObs?.tic_sectors?.source_sha256||''}:${custodyData?'1':'0'}`;
 const activePanel=state.page==='guide'?new URLSearchParams(location.hash.split('?')[1]||'').get('panel'):null;
 if(!force&&mounts.tutorial===token&&tutorialHandle){
  if(state.page==='guide')tutorialHandle.focusSection(activePanel,Boolean(activePanel));
  return tutorialHandle;
 }
 const seq=++tutorialRenderSeq;
 try{
  const handle=await renderTutorialPage(box,{
   obs:curObs,
   custodyData,
   activeSection:activePanel,
   onNavigate:(h)=>navigateToAppHash(h),
   onStartTour:(idx=0)=>startGuidedTour(idx)
  });
  if(seq!==tutorialRenderSeq)return tutorialHandle;
  mounts.tutorial=token;
  tutorialHandle=handle;
  if(state.page==='guide'&&activePanel)anchorPanel(false);
  return tutorialHandle;
 }catch{
  if(mounts.tutorial===token)delete mounts.tutorial;
  return null;
 }
}
$('#open-guide-top')?.addEventListener('click',()=>navigateToAppHash('#guide'));
function mountCustodyResidual(force=false){
 const box=document.getElementById('custody-residual-root');
 if(!box)return;
 const token=snapInfo?.sha||'init';
 if(!force&&mounts.custodyResidual===token)return;
 mounts.custodyResidual=token;
 renderCustodyResidual(box,{
  obs,
  onExport:({format})=>toast(`已导出托管估值剥离残差明细（${String(format||'').toUpperCase()}）。`)
 }).then(()=>{
  const activePanel=new URLSearchParams(location.hash.split('?')[1]||'').get('panel');
  if(activePanel==='custody-residual')anchorPanel(false);
 }).catch(()=>{if(mounts.custodyResidual===token)delete mounts.custodyResidual;});
}
function mountExtra(key){
 if(!obs)return;
 const box=document.getElementById(key==='ledger'?'sector-ledger':'forward-ledger');
 if(!box||mounts[key]===snapInfo.sha)return;
 const token=snapInfo.sha;mounts[key]=token;
 const wrap=document.createElement('div');box.replaceChildren(wrap);
 const fn=key==='ledger'?renderLedger:renderForecast;
 Promise.resolve().then(()=>fn(wrap,obs)).then(()=>{
  if(key==='ledger'){
   const sel=box.querySelector('select[aria-label="交易月份"]');
   sel?.addEventListener('change',()=>syncUrlState());
  }
  const activePanel=new URLSearchParams(location.hash.split('?')[1]||'').get('panel');
  if(activePanel===key)anchorPanel(false);
 }).catch(()=>{if(mounts[key]===token){wrap.textContent='这份资料暂不可读，请查看原表或重新同步。';delete mounts[key];}});
}
async function sync(manual=false){
 if(busy)return;busy=true;$('#refresh').disabled=true;
 try{
  try{if(!bundledSectors)bundledSectors=sectorCatalog=await fetch(new URL('./data/tic-sectors.json',import.meta.url),{cache:'no-cache'}).then(r=>r.json());}catch{}
  if(fixedID!==null){const fixed=await fixedPack(new URL(location.href));commitPack(fixed,'fixed');if(manual)toast('已重新核验固定快照，不替换为更新数据。');return;}
  const current=snapInfo.o?snapInfo:null;
  let base=null,up=null;
  try{base=await installed();}catch{}
  const remote=location.hostname.endsWith('.congjianai.com')||location.hostname.endsWith('.github.io');
  if(base&&!current){commitPack(base,remote?'checking':'bundled');}
  if(remote){try{up=await mirror();}catch{}}
  const candidates=[current,base,up].filter(Boolean).sort((a,b)=>Date.parse(b.o.generated_at)-Date.parse(a.o.generated_at));
  const best=candidates[0]; if(!best)throw Error('无法读取本地或更新源的数据');
  const mode=!remote?'bundled':!up?(best.sha===base?.sha?'fallback':'retained'):best.sha===base?.sha?'verified':best.sha===up.sha?'mirror':'retained';
  commitPack(best,mode);if(manual)toast(syncModeText()+' · '+beijing(obs.generated_at));
 }catch(e){
  $('#data-dot').classList.add('warn');const note=(fixedID!==null?'固定快照未载入：':'同步未完成：')+e.message;
  $('#sync-status').textContent=note;$('#hero-title').textContent=note;$('#hero-desc').textContent='本页不会以模拟值或其他日期的读数替代。';$('#unpin').hidden=fixedID===null;
  if(manual)toast(note);
 }finally{$('#refresh').disabled=false;busy=false;}
}
async function loadArchive() {
  try {
    const r = await fetch('data/research-archive.json', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!r.ok) return;
    archive = await r.json();
    if (state.page === 'observed') renderArchive();
  } catch { /* archive is optional supplement */ }
}

function renderArchive() {
  const tb = $('#archive-table');
  if (!tb) return;
  if (!archive?.rows?.length) {
    tb.innerHTML = '<tr><td colspan="5">静态核实档案未加载。</td></tr>';
    return;
  }
  $('#archive-meta').textContent = `核验封存日：${archive.last_verified}（自动更新：否）· 展示中美不同统计部门的口径边界，禁止直接横向相减。`;
  tb.innerHTML = archive.rows.map(r => {
    const num = Number(r.value);
    const cls = Number.isFinite(num) ? (num >= 0 ? 'positive' : 'negative') : '';
    return `<tr><td>${esc(r.jurisdiction)}</td><td><a href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${esc(r.label)} ↗</a></td><td>${esc(r.observation_period)}</td><td class="${cls}">${Number.isFinite(num) ? sgn(num, 0) : esc(r.value)} ${esc(r.unit)}</td><td>${esc(r.sign_convention)} · ${esc(r.scope_and_limitations)}</td></tr>`;
  }).join('');
}

function regionData(k) { return obs?.sources?.tic_transactions?.regions?.[k]?.history || []; }

function renderSnapshot() {
  const src = obs.sources.tic_transactions, world = regionData('world').at(-1), cn = regionData('cn').at(-1), hk = regionData('hk').at(-1);
  const fx = getMetric('ecb_fx', 'usd_cny');
  const us10 = getMetric('us_treasury_yield', 'us_10y');
  const cn10 = getMetric('cn_gov_yield', 'cn_10y');
  const spread = (us10 && cn10) ? (cn10.value - us10.value) * 100 : null;
  const bad = Object.values(obs.sources).some(s => s.status !== 'ok');
  const aged = Date.now() - new Date(obs.generated_at) > 86400000;
  $('#data-dot').classList.toggle('warn', bad || aged || ['fallback','retained'].includes(snapInfo.mode));
  $('#obs-period').textContent = `日频 ${obs.sources.us_treasury_yield?.period || '—'} · 月频 ${src?.period || '—'}`;
  $('#tickers').innerHTML = [
    ['全球对美长期证券', sgn(world?.total, 2), '亿美元/月'],
    ['中美 10Y 利差', sgn(spread, 1), 'bp'],
    ['内地 / 香港对美净额', `${sgn(cn?.total, 0)} / ${sgn(hk?.total, 0)}`, '亿美元/月'],
    ['美元 / 人民币参考价', fmt(fx?.value, 4), '元/美元']
  ].map(([s, v, u]) => `<div class="tick"><span>${s}</span><b>${v}</b><small>${u}</small></div>`).join('');

  const okSrcCount = Object.values(obs.sources).filter(s => s.status === 'ok').length;
  const totalSrcCount = Object.keys(obs.sources).length;
  const hfDate = obs.nowcast?.latest_auction_date || obs.nowcast?.latest_h41_date || '—';
  const dateDaily=obs.sources.us_treasury_yield?.period||'—';
  $('#sync-status').textContent=syncModeText()+' · 生成 '+beijing(obs.generated_at)+' · 源状态 '+okSrcCount+'/'+totalSrcCount+' · 日频 '+dateDaily+' / 托管 '+(obs.sources.fed_h41_custody?.period||'—')+' / 拍卖 '+(obs.sources.ust_auctions?.period||'—')+' / 交易 '+(src?.period||'—')+(aged?' · 快照已超过 24 小时（以各源日历为准）':'');


}

function renderHoldings() {
  const h = obs?.sources?.tic_holdings?.history || [];
  if (!h.length) {
    $('#holdings-chart').innerHTML = '<p class="chart-empty">TIC 表 5 持仓序列暂不可用。</p>';
    $('#holdings-summary').textContent = '';
    return;
  }
  const tc = themeColors();
  const first = h[0], last = h.at(-1);
  if (state.htab === 'sector' && Number.isFinite(last.official)) {
    const offMs = state.showNowcast ? (obs?.nowcast?.months || []).filter(m => Number.isFinite(m.official_holdings)) : [];
    const splitIdx = offMs.length ? h.length - 1 : null;
    const labels = [...h.map(r => r.period.slice(2)), ...offMs.map(m => m.period.slice(2) + '估')];
    const padAnchor = h.map((_, i) => i === h.length - 1 ? last.official : null);
    chart('#holdings-chart', [
      { name: '外国官方储备机构持有美债', color: tc.cyan, values: [...h.map(r => r.official), ...offMs.map(m => m.official_holdings)] },
      { name: '外国非官方机构持有美债', color: tc.amber, values: [...h.map(r => r.private), ...offMs.map(() => null)] }
    ], {
      unit: '亿美元 · 月末存量',
      labels,
      height: 225,
      includeZero: false,
      splitIndex: splitIdx,
      bands: offMs.length ? [{
        color: tc.cyan,
        opacity: 0.16,
        low: [...padAnchor, ...offMs.map(m => m.official_low80)],
        high: [...padAnchor, ...offMs.map(m => m.official_high80)]
      }] : []
    });
    const dOff = last.official - first.official, dPriv = (last.private ?? 0) - (first.private ?? 0);
    const ncNote = offMs.length ? ` 叠加美联储 H.4.1 周报桥接后，${esc(offMs.at(-1).period)} 外国官方美债存量估算为 <b>${fmt(offMs.at(-1).official_holdings, 0)}</b> 亿美元（80% 区间 [${fmt(offMs.at(-1).official_low80, 0)}, ${fmt(offMs.at(-1).official_high80, 0)}]）。` : '';
    $('#holdings-summary').innerHTML = `结构对照（${esc(first.period)} → ${esc(last.period)} 实测）：外国官方机构存量 <b>${sgn(dOff, 1)}</b> 亿美元（月末 ${fmt(last.official, 1)} 亿），非官方部门 <b>${sgn(dPriv, 1)}</b> 亿美元（月末 ${fmt(last.private, 1)} 亿）。${ncNote}`;
  } else {
    const labels = h.map(r => r.period.slice(2));
    chart('#holdings-chart', [
      { name: '中国内地持有美债存量', color: tc.cyan, values: h.map(r => r.cn) },
      { name: '中国香港持有美债存量', color: tc.blue, values: h.map(r => r.hk) }
    ], { unit: '亿美元 · 月末存量', labels, height: 225, includeZero: false });
    const dCn = last.cn - first.cn, dHk = last.hk - first.hk;
    $('#holdings-summary').innerHTML = `存量对照（${esc(first.period)} → ${esc(last.period)}）：内地名义托管存量 <b>${sgn(dCn, 1)}</b> 亿美元（最新 ${fmt(last.cn, 1)} 亿），香港托管存量 <b>${sgn(dHk, 1)}</b> 亿美元（最新 ${fmt(last.hk, 1)} 亿）。美联储 H.4.1 周报不披露分国别明细，故此处仅展示官方已交割月度存量。`;
  }
}

function renderObserved() {
  if (!obs) return;
  const tc = themeColors();
  const key = $('#region').value, rs = regionData(key), r = rs.at(-1);
  const label = ({ world: '全球外国居民', cn: '中国内地居民', hk: '中国香港居民' })[key];
  const ncMs=evaluateChecklist().ncMonths;
  const canOverlay = key === 'world' && ncMs.length > 0;
  const useOverlay = canOverlay && state.showNowcast;

  const btnNc = $('#toggle-nowcast');
  const pm = periodMeta();
  if (btnNc) {
    if (key !== 'world') {
      btnNc.textContent = `分国别口径不伪造 ${pm.ncRange}点估计`;
      btnNc.classList.remove('active');
      btnNc.classList.add('disabled-note');
      btnNc.setAttribute('aria-pressed', 'false');
    } else {
      btnNc.classList.remove('disabled-note');
      btnNc.classList.toggle('active', state.showNowcast);
      btnNc.setAttribute('aria-pressed', String(state.showNowcast));
      btnNc.textContent = state.showNowcast ? '✓ 同图叠加近月高频估算区间' : '+ 叠加近月高频估算区间';
    }
  }

  $('#history-count').textContent = `${rs.length} 个月实测${useOverlay ? ` + ${ncMs.length} 个月高频估算` : ''} · ${label}`;
  const world = regionData('world').at(-1), cn = regionData('cn').at(-1), hk = regionData('hk').at(-1);
  const ncAvg = ncMs.length ? ncMs.reduce((a, m) => a + m.total, 0) / ncMs.length : null;
  $('#observation-verdict').textContent=world?'美国财政部表 1 · '+world.period+' / 全球对美国长期证券净交易 '+sgn(world.total,2)+' 亿美元/月。地区筛选是居民/报告口径，不能追踪同一笔资金跨越美中。':'交易原表尚不可用，不生成替代结论。';

  const ncLast = ncMs.at(-1);
  $('#observed-metrics').innerHTML =
    metric('对美长期证券净买卖', 'q', sgn(r?.total), '亿美元/月', `${r?.period || '—'} 实测${key === 'world' && ncLast ? ` · ${ncLast.period}估算 ${sgn(ncLast.total, 0)}` : ` · ${label}`}`, tc.cyan) +
    metric('其中：美国股票', 'E', sgn(r?.equity), '亿美元/月', key === 'world' && ncLast ? `实测 · 近月收缩均值 ${sgn(ncLast.equity, 0)}` : '直接使用官方净交易分项', tc.blue) +
    metric('其中：美国债券', 'B', sgn(r?.bond), '亿美元/月', key === 'world' && ncLast ? `实测 · ${ncLast.period}拍卖桥接 ${sgn(ncLast.bond, 0)}` : '合计减股票（国债+机构债+公司债）', tc.amber) +
    metric('月度净配置强度', 'q/K', sgn(r?.intensity), '%/月', '净额占持仓比（非毛流速 v）', tc.purple);

  const splitIdx = useOverlay ? rs.length - 1 : null;
  const obsLabels = useOverlay
    ? [...rs.map(x => x.period.slice(2)), ...ncMs.map(m => m.period.slice(2) + '估')]
    : rs.map(x => x.period.slice(2));
  const padTot = useOverlay ? rs.map((_, i) => i === splitIdx ? rs[splitIdx].total : null) : [];
  chart('#observed-chart', [
    { name: '长期证券合计', color: tc.cyan, values: useOverlay ? [...rs.map(x => x.total), ...ncMs.map(m => m.total)] : rs.map(x => x.total) },
    { name: '股票', color: tc.blue, values: useOverlay ? [...rs.map(x => x.equity), ...ncMs.map(m => m.equity)] : rs.map(x => x.equity) },
    { name: '债券', color: tc.amber, values: useOverlay ? [...rs.map(x => x.bond), ...ncMs.map(m => m.bond)] : rs.map(x => x.bond) }
  ], {
    unit: '亿美元/月',
    labels: obsLabels,
    height: 280,
    splitIndex: splitIdx,
    bands: useOverlay ? [{
      color: tc.cyan,
      opacity: 0.15,
      low: [...padTot, ...ncMs.map(m => m.total_low80)],
      high: [...padTot, ...ncMs.map(m => m.total_high80)]
    }] : []
  });
  const subEl = $('#observed-chart-sub');
  if (subEl) {
    subEl.textContent = useOverlay
      ? `实线圆点为 TIC 表 1 已交割实测；右侧虚线空心点与青色阴影带为 ${pm.ncRange}高频桥接估算及 80% 预测区间`
      : '月频实测 · 亿美元/月 · 零轴以上为净买入美国股票/债券，零轴以下为净卖出';
  }

  chart('#intensity-chart', [{ name: '净配置强度', color: tc.purple, values: rs.map(r => r.intensity) }], { unit: '%/月 · 净额代理', labels: rs.map(r => r.period.slice(2)), height: 215 });

  $('#reconcile').innerHTML = r
    ? [['期末长期证券持仓', fmt(r.position) + ' 亿'], ['本月净买卖交易', sgn(r.total) + ' 亿'], ['官方资产价格重估', sgn(r.valuation) + ' 亿'], ['其他调整 / 对账残差', sgn(r.residual) + ' 亿']].map(([n, v]) => `<div class="driver"><span>${n}</span><b>${v}</b></div>`).join('') +
      '<p class="micro" style="margin-top:14px">残差 = 持仓增量 − 净买卖 − 价格重估。可能含样本重分类、托管迁移与统计调整，不冒充隐藏净买入。</p>'
    : '<p class="micro">缺少可比数据。</p>';

  renderHoldings();
  renderIdentification();
  renderArchive();

  $('#region-table').innerHTML = ['world', 'cn', 'hk'].map(k => {
    const v = regionData(k).at(-1);
    return v ? `<tr><td>${({ world: '全球外国居民', cn: '中国内地居民', hk: '中国香港居民' })[k]}</td>${['total', 'equity', 'treasury', 'agency', 'corporate'].map(x => `<td class="${!Number.isFinite(v[x])?'':v[x] >= 0 ? 'positive' : 'negative'}">${sgn(v[x])}</td>`).join('')}<td>${esc(v.period)}</td></tr>` : '';
  }).join('');

  $('#source-log').innerHTML = Object.values(obs.sources).map(s =>
    `<div class="source"><span class="badge">${s.status === 'ok' ? '🟢 成功读取' : s.status === 'stale' ? '🟡 暂败 · 保留旧值' : '🔴 暂不可用'}</span><b>${esc(s.id === 'ust_auctions' ? '美国财政部附息国债拍卖（间接投标渠道）' : s.name)}</b>观测期 ${esc(s.period || '—')} · ${esc(s.frequency)}<br>最近成功 ${beijing(s.last_success_at)}<br>最近尝试 ${beijing(s.last_attempt_at)}${s.error ? '<p>' + esc(s.error) + '</p>' : ''}<code>SHA-256 ${esc(s.sha256 || '—')}</code><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">原始官方来源 ↗</a></div>`
  ).join('');
}

$('#toggle-nowcast')?.addEventListener('click', () => {
  if ($('#region')?.value !== 'world') return;
  state.showNowcast = !state.showNowcast;
  renderObserved();
  syncUrlState();
});
$('#region').addEventListener('change', () => {
  renderObserved();
  syncUrlState();
});
$('#refresh').addEventListener('click', () => sync(true));
$('#export-observed').addEventListener('click', () => {
  if (!obs) return toast('尚无可导出的观测');
  const cols = ['period', 'total', 'equity', 'bond', 'treasury', 'agency', 'corporate', 'position', 'valuation', 'intensity', 'residual'];
  const out = ['region,' + cols.join(',')];
  for (const k of ['world', 'cn', 'hk']) for (const r of regionData(k)) out.push([k, ...cols.map(c => r[c] ?? '')].join(','));
  download('\ufeff' + out.join('\r\n'), `tic-official-net-transactions-v${RELEASE.ui}.csv`, 'text/csv;charset=utf-8');
});

$('#reference-link').href = 'https://wbapp-wmbv2t6xmnfyoinbr26r7j.app.workbuddy.host/?sharecode=HASTKAG67H&shareId=80a6844c7a72455b80a8bc7ac9923217';

/* ==================== V2.12 从简 AI · 模型可控与 Token 透明流式宏观问答控制器 ==================== */
const AI_HIST_KEY = 'three_flows_ai_hist_v210';

const AI_PAGE_LABELS = {
  overview: '01 今日看板',
  brief: '02 精简汇报版',
  model: '03 模型工作台',
  observed: '04 真实资金账',
  method: '05 原理与说明',
  guide: '06 看懂本站'
};

const AI_PAGE_SHORT_SUMMARIES = {
  overview: '今日看板汇总最新 TIC 实测、近月高频桥接、六项观察条件与日频利差汇率。',
  brief: '精简汇报页浓缩三层证据（实测/估算/识别边界）与六项观察条件供一屏汇报。',
  model: '七资产耦合仿真工作台，区分滞留美元现金与实质出池回流的条件演化路径。',
  observed: '真实资金账展示 TIC 表 1/表 5、托管估值剥离残差与 (n_C, capR) 二维识别相图。',
  method: '原理与说明页列出高频桥接、托管残差恒等式与七资产动力学方程骨架。',
  guide: '看懂本站页提供三层证据色标解码、案例拆解与六大误读避坑导读。'
};

const AI_PAGE_PRESETS = {
  overview: [
    { label: '解读证据与缺口', q: '请分别列出当前看板最新实测、近月桥接估算、尚未识别的部分及各自原始来源。' },
    { label: '查主体交易', q: '最新 TIC 月报中，外国官方与非官方各净买了多少美国长期证券？哪部分不能由托管数据证明？' },
    { label: '解释桥接估算边界', q: '近月高频桥接估算的 80% 区间是怎么来的？为什么 H.4.1 托管变动不能直接等同于央行抛售？' },
    { label: '怎样验预测', q: '对照当时封存预测与首次公布值应遵守什么核验规则？没有首发数据时为何不计算准确率？' }
  ],
  brief: [
    { label: '提炼 3 条核心结论', q: '请基于当前一屏汇报页数据，提炼 3 条严格区分「官方实测 / 高频估算 / 识别边界」的汇报要点。' },
    { label: '核对六项观察条件', q: '当前六项跨境配置观察条件的达标与观察状态说明了什么？为什么它们不等于逆转概率？' },
    { label: '查主体与存量口径', q: '在向管理层汇报时，如何用两句话讲清「美债名义存量涨跌」与「真金白银净买卖」的区别？' },
    { label: '说明固定快照溯源', q: '这份精简汇报页的 SHA-256 指纹和封存链接如何保证数据可复算且不随更新漂移？' }
  ],
  model: [
    { label: '解读当前滑块推演', q: '请结合我现在模型工作台的参数设置与四步节点，解读这套情景下资金演化路径的核心驱动力。' },
    { label: '真回流 vs 滞留美元现金', q: '模型如何区分「卖出美股却囤在美元高息现金（假逆转）」与「真正离开广义美元池回流中国」？' },
    { label: '外流反哺压力机制', q: '如果调高「美资外流→压力内生反馈（flowFeedback）」或「美元现金需求冲击」，路径会发生什么非线性变化？' },
    { label: '实测校准边界', q: '点击「用今日实测校准起点」改变了哪些初始条件，又刻意保留了哪些主观远端假设？' }
  ],
  observed: [
    { label: '解读托管估值剥离残差', q: '请结合当前最新一期托管估值剥离残差 ΔH = T_UST + V(D) + R(D)，解读中港单域与中港+比卢广义托管篮子的差异与口径边界。' },
    { label: '解释二维相图与 capR*', q: '在当前识别参数下，临界中转容量 capR* 和 (n_C, capR) 二维相图说明了什么？为什么单侧实测只能画水平切片线？' },
    { label: '为何单侧实测不能判向', q: '代入 TIC 表 1 最新实测 n_U（原值不截断）而中国侧缺同口径月度值时，为什么严格结论是「不能判向」？' },
    { label: '查中美双侧证据账', q: '美国 TIC 证券交易、中国 SAFE 季度组合投资与银行代客涉外收付各自能证明什么，为什么不能直接相减？' }
  ],
  method: [
    { label: '三层证据防误读纪律', q: '请总结本看板严格区分「官方实测 / 高频桥接估算 / 条件情景推演」的三条研究红线。' },
    { label: '七资产方程核心升级', q: '七资产耦合动力学方程如何通过三角不等式和字典序强售，避免「借道美元现金绕摩擦」与「清零失真」？' },
    { label: '托管残差恒等式含义', q: '托管估值剥离恒等式 ΔH ≡ T_UST + V(D) + R(D) 中，久期 D 敏感性区间 [3.5, 6.5] 年的作用是什么？' },
    { label: 'SHA-256 哈希链如何自查', q: '如果我想独立复验本看板的数据快照 SHA-256 哈希链与预测账首发值，应该按什么步骤核对？' }
  ],
  guide: [
    { label: '3 分钟速读重点', q: '我是第一次看资本三流看板，请基于今天的真实数据，用 3 分钟白话带我读懂最关键的 3 个数字。' },
    { label: '六大高频误读避坑', q: '普通读者看跨境资金新闻时最容易踩哪几个口径误区？请用当前看板数据举例说明。' },
    { label: '实线与虚线的本质区别', q: '看板里实线圆点和虚线阴影扇形分别代表什么？为什么不能把虚线估算当成已发生的成交？' },
    { label: '托管变化≠央行卖出', q: '为什么看到中国或外国官方美债托管存量下降时，不能直接下结论说央行在大幅抛售美债？' }
  ]
};

const aiState = {
  open: false,
  busy: false,
  aborter: null,
  messages: [],
  lastActiveCtxMode: 'full'
};

function renderMdSafe(text) {
  const safe = esc(String(text || ''));
  const codeBlocks = [];
  const withPlaceholders = safe.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre style="margin:6px 0;padding:8px 10px;border-radius:6px;background:rgba(15,23,42,.08);overflow-x:auto;max-width:100%;font-size:11px"><code>${code.trim()}</code></pre>`);
    return `@@CODEBLOCK_${idx}@@`;
  });

  const blocks = withPlaceholders.split(/\n{2,}/);
  const htmlBlocks = blocks.map(block => {
    const trimmed = block.trim();
    if (!trimmed) return '';
    if (/^@@CODEBLOCK_\d+@@$/.test(trimmed)) return trimmed;
    const lines = trimmed.split('\n');
    const isUl = lines.every(l => /^\s*[-*•]\s+/.test(l));
    const isOl = lines.every(l => /^\s*\d+[.)、]\s+/.test(l));
    const fmtInline = s => s
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    if (isUl) {
      return `<ul>${lines.map(l => `<li>${fmtInline(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
    }
    if (isOl) {
      return `<ol>${lines.map(l => `<li>${fmtInline(l.replace(/^\s*\d+[.)、]\s+/, ''))}</li>`).join('')}</ol>`;
    }
    const formattedLines = lines.map(l => {
      if (/^#{1,4}\s+/.test(l)) return `<b>${fmtInline(l.replace(/^#{1,4}\s+/, ''))}</b>`;
      return fmtInline(l);
    });
    return `<p>${formattedLines.join('<br>')}</p>`;
  });

  return htmlBlocks.join('').replace(/@@CODEBLOCK_(\d+)@@/g, (_, i) => codeBlocks[Number(i)] || '');
}

function summarizeCustodyResidualBrief() {
  if (!custodyData?.regions || !custodyData?.baskets) return '';
  try {
    const dur = Number(custodyData.default_duration || DEFAULT_DURATION || 5.2);
    const pickLatest = (obj) => {
      if (!obj?.series?.length) return null;
      const decomp = decomposeCustodySeries(obj.series, dur);
      return decomp.at(-1) || null;
    };
    const cnRow = pickLatest(custodyData.regions.cn);
    const cnhkRow = pickLatest(custodyData.baskets.cnhk);
    const beluRow = pickLatest(custodyData.baskets.cnhk_belu);
    const parts = [];
    if (cnRow) {
      parts.push(`中国内地(${cnRow.period}): 存量变动 ΔH=${sgn(cnRow.dh, 1)}亿 = 长期美债净买 ${sgn(cnRow.t_ust, 1)}亿 + 久期估值 V(${dur}Y)=${sgn(cnRow.valuation, 1)}亿 + 剥离残差 R=${sgn(cnRow.residual, 1)}亿`);
    }
    if (cnhkRow) {
      parts.push(`中港合计: ΔH=${sgn(cnhkRow.dh, 1)}亿, T_UST=${sgn(cnhkRow.t_ust, 1)}亿, R=${sgn(cnhkRow.residual, 1)}亿`);
    }
    if (beluRow) {
      parts.push(`广义托管篮子(中+港+比+卢): ΔH=${sgn(beluRow.dh, 1)}亿, T_UST=${sgn(beluRow.t_ust, 1)}亿, R=${sgn(beluRow.residual, 1)}亿`);
    }
    if (!parts.length) return '';
    return `- 【V2.8 托管估值剥离残差（D_eff=${dur} 年，ΔH ≡ T_UST + V(D) + R(D)）】：${parts.join('；')}。边界提醒：残差同时包含短期国库券净变动、久期偏离与跨托管地转托管，属于托管重分配异动线索，不直接证明单一主权账户买卖。`;
  } catch {
    return '';
  }
}

function summarizeIdentPhaseBrief() {
  try {
    const calc = identifyIdent(idState);
    const tip = computeTippingThresholds(idState);
    const modeLabel = idState.mode === 'observed' ? '真实观测单侧态' : '试算假设情景态';
    const nUStr = idState.nU === null ? '缺值' : `${fmtSignedExact(idState.nU)}亿`;
    const nCStr = idState.nC === null ? '缺值（中国侧无可比同频实测）' : `${fmtSignedExact(idState.nC)}亿`;
    let statusStr = calc.status;
    if (calc.status === 'observed_missing_nC') {
      statusStr = '不能判向（二维相图仅绘水平切片线，绝不伪造 n_C 点值）';
    } else if (calc.status === 'infeasible') {
      statusStr = '约束不可行（不截断实测值触发通道容量冲突）';
    } else if (calc.bounds) {
      statusStr = `可行区间 J_UC ∈ [${fmtSignedExact(calc.bounds.minJ)}, ${fmtSignedExact(calc.bounds.maxJ)}] 亿/月`;
    }
    const capParts = [];
    if (tip?.valid) {
      if (Number.isFinite(tip.minFeasibleCapR)) capParts.push(`最小可行中转上限 capR_min=${fmtExact(tip.minFeasibleCapR, 2)}亿`);
      if (Number.isFinite(tip.activeTippingCapR)) capParts.push(`锁向临界上限 capR*=${fmtExact(tip.activeTippingCapR, 2)}亿`);
    }
    return `- 【V2.8 二维部分识别与相图边界（${modeLabel}）】：n_U=${nUStr}，n_C=${nCStr}，误差界 ±${fmtExact(idState.tol, 1)}亿，中转容量 capR=${fmtExact(idState.capR, 1)}亿，直连上限 capUC=${fmtExact(idState.capUC, 1)}亿；结论：${statusStr}${capParts.length ? `；反推临界值：${capParts.join('，')}` : ''}。`;
  } catch {
    return '';
  }
}

function buildAiDataBrief() {
  const lines = [];
  const pageName = AI_PAGE_LABELS[state.page] || '01 今日看板';
  if (obs?.sources) {
    const ck = evaluateChecklist();
    const pm = periodMeta();
    const dailyDate = obs.sources.us_treasury_yield?.period || obs.sources.ecb_fx?.period || '—';
    const hfDate = obs.nowcast?.latest_auction_date || obs.nowcast?.latest_h41_date || '—';
    const vix = ck.vix;
    const worldLast = ck.worldTx;
    const cnLast = regionData('cn').at(-1);
    const hkLast = regionData('hk').at(-1);
    const holdLast = ck.holdLast;

    lines.push(`[中美资本三流看板 V2.12（观测内核 V${RELEASE.ui} · ${RELEASE.edition}）实时证据与口径边界摘要]`);
    lines.push(`- 当前浏览页面：${pageName}（Hash: ${location.hash || '#' + state.page}）`);
    lines.push(`- 快照溯源：生成时间 ${obs.generated_at} ｜ SHA-256 ${snapInfo.sha || '—'} ｜ 模式 ${syncModeText()}`);
    lines.push(`- 数据时点：日频 ${dailyDate} ｜ 周频联储托管/国债拍卖 ${hfDate} ｜ 美国财政部 TIC 月报已交割实测 ${pm.ticPeriod || '—'}`);
    lines.push(`- 【第一层 · 官方已交割实测】利率与汇率：10Y美债 ${fmt(ck.us10, 2)}%，10Y中债 ${fmt(ck.cn10, 2)}%，中美10Y名义利差 ${sgn(ck.spreadBp, 1)} bp；美元隔夜 SOFR ${fmt(ck.sofr, 2)}%；USD/CNY 参考价 ${fmt(ck.cnyNow, 4)}；美元六币指数 ${fmt(ck.dxy, 2)}；VIX 波动率 ${fmt(vix, 2)} 点`);
    if (worldLast) {
      lines.push(`- 【第一层 · TIC 表 1 净交易实测（${worldLast.period}）】：全球外国居民净买入美国长期证券 ${sgn(worldLast.total, 2)} 亿美元（原值不截断；其中美股 ${sgn(worldLast.equity, 1)} 亿 / 美国长期债券合计 ${sgn(worldLast.bond, 1)} 亿；近12月峰值 ${pm.peakMon} ${sgn(pm.peakVal, 0)} 亿）；内地首次对手/托管口径净交易 ${sgn(cnLast?.total, 1)} 亿，香港 ${sgn(hkLast?.total, 1)} 亿`);
    }
    if (ck.sector) {
      lines.push(`- 同月主体拆分：外国官方净买卖 ${sgn(ck.sector.official, 2)} 亿美元/月、外国非官方 ${sgn(ck.sector.nonofficial, 2)} 亿美元/月（二者相加严格等于全球总额 ${sgn(ck.sector.total, 2)} 亿；非官方为原表机构分类，不等于套息动机）。`);
    }
    if (holdLast) {
      lines.push(`- 美债存量结构（TIC 表 5 · ${holdLast.period}）：外资合计 ${fmt(holdLast.world, 0)} 亿美元（外国官方持仓 ${fmt(holdLast.official, 0)} 亿 / 非官方持仓 ${fmt(holdLast.private, 0)} 亿；中国内地托管存量 ${fmt(holdLast.cn, 0)} 亿、香港 ${fmt(holdLast.hk, 0)} 亿；存量增减受估值重估影响，不等于净买卖）`);
    }
    if (ck.ncMonths?.length) {
      const ncStr = ck.ncMonths.map(m => `${m.period}(总净买估算 ${sgn(m.total, 0)}亿, 80%区间[${sgn(m.total_low80, 0)}, ${sgn(m.total_high80, 0)}], 官方美债存量估算 ${fmt(m.official_holdings, 0)}亿, 拍卖间接获配 ${fmt(m.indirect_share, 1)}%, H.4.1外国官方托管余额变动 ${sgn(m.h41_d_ust, 0)}亿)`).join('；');
      lines.push(`- 【第二层 · 高频桥接估算（${pm.ncRange}，非已披露交易）】：${ncStr}。红线提醒：联储 H.4.1 仅反映托管余额增加/减少，严禁外推为央行净卖出或缩短久期；拍卖间接投标人是投标渠道而非国籍；LOOCV 历史覆盖率 ≠ 未来首发准确率。`);
    }
    const custodyLine = summarizeCustodyResidualBrief();
    if (custodyLine) lines.push(custodyLine);
    const identLine = summarizeIdentPhaseBrief();
    if (identLine) lines.push(identLine);
    lines.push(`- 【观察条件标尺】：六项观察条件当前达到 ${ck.okCount}/${ck.totalCount} 项 · 观察中 ${ck.watchCount} 项 · 未达 ${ck.badCount} 项 · 缺数 ${ck.missingCount} 项（研究标尺，非逆转概率）。原表出处：${TIC}`);
  }
  if (ev && state.p) {
    const fmtM = m => m === null ? '36个月内未触发' : `第${m}个月`;
    lines.push(`- 【第三层 · 03 模型工作台滑块参数（预设 ${state.preset}，当前查看第 ${state.month} 月）】：gapEnd=${state.p.gapEnd}%/年，tau=${state.p.tau}月，fx=${state.p.fx}%/年，flowFeedback=${state.p.flowFeedback}，ratePass=${state.p.ratePass}，speed=${state.p.speed}，cashShock=${state.p.cashShock}，access=${state.p.access}，confirm=${state.p.confirm}月；推演节点：边际开关 T_S=${fmtM(ev.switch)}，直连翻正 T_flip=${fmtM(ev.flip)}，直连持续确认 T_confirm=${fmtM(ev.confirm)}，广义美元出池确认=${fmtM(ev.broadConfirm)}`);
  }
  return lines.join('\n');
}

function buildAiDataBriefCompact() {
  const lines = [];
  const pageName = AI_PAGE_LABELS[state.page] || '01 今日看板';
  const pageSummary = AI_PAGE_SHORT_SUMMARIES[state.page] || AI_PAGE_SHORT_SUMMARIES.overview;
  lines.push(`[资本三流看板 V2.12 精简指标 · ${pageName}] ${pageSummary}`);
  if (obs?.sources) {
    const ck = evaluateChecklist();
    const pm = periodMeta();
    const dailyDate = obs.sources.us_treasury_yield?.period || obs.sources.ecb_fx?.period || '—';
    const worldLast = ck.worldTx;
    if (worldLast) {
      const secPart = ck.sector ? `（官方 ${sgn(ck.sector.official, 1)} / 非官方 ${sgn(ck.sector.nonofficial, 1)} 亿）` : '';
      lines.push(`- TIC表1实测(${worldLast.period})：外资净买美国长期证券 ${sgn(worldLast.total, 2)} 亿${secPart}，美股 ${sgn(worldLast.equity, 1)} 亿 / 长债 ${sgn(worldLast.bond, 1)} 亿。`);
    }
    const ncLast = ck.ncMonths?.at(-1);
    if (ncLast) {
      lines.push(`- 高频桥接(${pm.ncRange}，最新${ncLast.period})：点估 ${sgn(ncLast.total, 0)} 亿，80%区间 [${sgn(ncLast.total_low80, 0)}, ${sgn(ncLast.total_high80, 0)}] 亿，非已披露交易。`);
    }
    lines.push(`- 日频市场(${dailyDate})：10Y美债 ${fmt(ck.us10, 2)}% / 中债 ${fmt(ck.cn10, 2)}%（利差 ${sgn(ck.spreadBp, 0)}bp），SOFR ${fmt(ck.sofr, 2)}%，USD/CNY ${fmt(ck.cnyNow, 4)}，VIX ${fmt(ck.vix, 1)}；观察条件达标 ${ck.okCount}/${ck.totalCount}。`);
  }
  if (state.page === 'model' && ev && state.p) {
    const fmtM = m => m === null ? '未触发' : `第${m}月`;
    lines.push(`- 工作台(${state.preset} 第${state.month}月)：gapEnd=${state.p.gapEnd}%, fx=${state.p.fx}%, T_flip=${fmtM(ev.flip)}, T_confirm=${fmtM(ev.confirm)}。`);
  }
  lines.push('- 口径边界：严格区分实测/估算/推演；缺中国侧同口径月度值故双边不能判向；联储托管变动≠央行抛售。');
  return lines.join('\n');
}

function getActiveAiDataBrief(mode = loadAiModelPrefs().contextMode) {
  if (mode === 'none') return '';
  if (mode === 'compact') return buildAiDataBriefCompact();
  return buildAiDataBrief();
}

function getEffectiveAiModel(prefs = loadAiModelPrefs()) {
  return String(prefs?.model || '').trim();
}

function formatModelPresetHint(preset) {
  if (!preset) return '';
  const base = String(preset.hint || '').trim();
  if (Number.isFinite(preset.inPerK) && Number.isFinite(preset.outPerK) && !base.includes('积分')) {
    return `${base} · 费率：入 ${preset.inPerK.toFixed(4)} / 出 ${preset.outPerK.toFixed(4)} 积分/ktok`;
  }
  return base;
}

function renderAiModelSelect() {
  const sel = $('#ai-model-select');
  const hintEl = $('#ai-model-hint');
  const authBadge = $('#ai-auth-badge');
  const prefs = loadAiModelPrefs();
  const activeModel = getEffectiveAiModel(prefs);

  if (authBadge) {
    const badgeTxt = activeModel || '自动调度';
    authBadge.textContent = badgeTxt;
    authBadge.title = activeModel ? `当前指定模型：${activeModel}` : '由平台默认路由自动调度';
  }

  if (!sel) return;
  const presets = Array.isArray(PLATFORM_MODEL_PRESETS) ? PLATFORM_MODEL_PRESETS : [];
  const autoPreset = presets.find(p => p.tier === 'auto') || {
    id: '',
    label: '自动调度（平台默认路由）',
    hint: '由从简平台自动路由当前可用模型；想控本建议优先选下方省费档或 Gemini 4 深度档'
  };
  const ecoPresets = presets.filter(p => p.tier === 'eco' || p.tier === 'balanced');
  const deepPresets = presets.filter(p => p.tier === 'deep');
  const presetIds = new Set(presets.map(p => String(p.id || '').trim()));

  const extraMap = new Map();
  for (const rawId of (prefs.recentModels || [])) {
    const id = String(rawId || '').trim();
    if (!id || id === 'gpt-6.2-astra' || presetIds.has(id) || extraMap.has(id)) continue;
    extraMap.set(id, id);
  }
  if (activeModel && !presetIds.has(activeModel) && !extraMap.has(activeModel)) {
    extraMap.set(activeModel, activeModel);
  }

  let html = `<option value="">${esc(autoPreset.label)}</option>`;
  if (ecoPresets.length) {
    html += `<optgroup label="省费 / 轻量档（≤0.5x，推荐日常）">${ecoPresets.map(p => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('')}</optgroup>`;
  }
  if (deepPresets.length) {
    html += `<optgroup label="深度研究档 · Gemini 4 优先（1.4x–2.7x）">${deepPresets.map(p => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('')}</optgroup>`;
  }
  if (extraMap.size) {
    html += `<optgroup label="最近实测可用 / 自定义">${[...extraMap.entries()].map(([id, lbl]) => `<option value="${esc(id)}">${esc(lbl)}</option>`).join('')}</optgroup>`;
  }
  html += `<option value="__custom__">自定义模型 ID…</option>`;

  sel.innerHTML = html;
  sel.value = activeModel || '';
  if (sel.value !== (activeModel || '')) sel.value = '';

  if (hintEl) {
    const matchedPreset = presets.find(p => p.id === activeModel);
    if (matchedPreset) {
      hintEl.textContent = formatModelPresetHint(matchedPreset) || autoPreset.hint || '';
    } else if (activeModel) {
      hintEl.textContent = `当前自定义模型：${activeModel}（${prefs.allowAutoFallback ? '不可用时自动回落平台默认' : '不可用时暂停发送以防意外走高价模型'}）`;
    } else {
      hintEl.textContent = formatModelPresetHint(autoPreset) || '由从简平台自动路由当前可用模型';
    }
  }
}

function renderAiUsageBar() {
  const stats = loadAiUsageStats();
  const totalEl = $('#ai-usage-total');
  const promptEl = $('#ai-usage-prompt');
  const compEl = $('#ai-usage-completion');
  const reqsEl = $('#ai-usage-reqs');
  const extraEl = $('#ai-usage-extra');
  const badgeEl = $('#ai-usage-source-badge');

  if (totalEl) totalEl.textContent = formatTokenCount(stats.totalTokens || 0);
  if (promptEl) promptEl.textContent = formatTokenCount(stats.promptTokens || 0);
  if (compEl) compEl.textContent = formatTokenCount(stats.completionTokens || 0);
  if (reqsEl) reqsEl.textContent = String(stats.requests || 0);

  if (extraEl) {
    const extras = [];
    if (stats.reasoningTokens > 0) extras.push(`思考 ${formatTokenCount(stats.reasoningTokens)}`);
    if (stats.cachedTokens > 0) extras.push(`缓存 ${formatTokenCount(stats.cachedTokens)}`);
    if (extras.length) {
      extraEl.textContent = `(${extras.join(' · ')})`;
      extraEl.hidden = false;
    } else {
      extraEl.textContent = '';
      extraEl.hidden = true;
    }
  }

  if (badgeEl) {
    badgeEl.classList.remove('is-empty', 'is-api', 'is-est');
    if (!stats.requests) {
      badgeEl.textContent = '尚无记录';
      badgeEl.classList.add('is-empty');
    } else if (stats.estimatedCount > 0) {
      badgeEl.textContent = '含本地估算';
      badgeEl.classList.add('is-est');
    } else {
      badgeEl.textContent = 'API 实报';
      badgeEl.classList.add('is-api');
    }
  }
}

function getAiHistoryForRequest(turns = loadAiModelPrefs().historyTurns) {
  const maxTurns = Number(turns) || 0;
  if (maxTurns <= 0) return [];
  const valid = [];
  const msgs = aiState.messages;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    if (m.streaming || m.isError || m.offerLogin || m.offerReauth || m.modelRejected || m.lengthTruncated) continue;
    if (!String(m.content || '').trim()) continue;
    if (m.role === 'user') {
      const next = msgs[i + 1];
      if (next && next.role === 'assistant' && (next.streaming || next.isError || next.offerLogin || next.offerReauth || next.modelRejected || next.lengthTruncated)) {
        continue;
      }
    }
    valid.push({ role: m.role, content: m.content });
  }
  return valid.slice(-(maxTurns * 2));
}

function buildAiSystemPrompt(mode = loadAiModelPrefs().contextMode) {
  const ctxBrief = getActiveAiDataBrief(mode);
  return [
    `你是「中美资本三流看板 V2.12（观测内核 V${RELEASE.ui} · ${RELEASE.edition}）」（由从简 Clarvy · claudeai.chat 原生驱动）的宏观与跨境资本研究助手。`,
    '回答纪律：优先直接输出结构化中文结论，避免冗长内部推演耗尽输出上限。逐个标明来源、观测期和事实/代理/假设。历史留一覆盖率不是未来准确率。缺少可比对手方时明确未识别（不能判向），严禁把联储托管余额下降等同于央行出售或缩短久期。',
    '1. 严格区分三层口径：「官方已交割实测（美国财政部 TIC 表1/表5、日频收益率、SOFR、ECB 汇率、VIX）」、「高频桥接估算（美联储 H.4.1 周度外国官方托管 + 国债拍卖间接投标桥接的近月 80% 预测区间）」与「七资产守恒动力学条件情景推演」，绝不混同。',
    '2. 托管估值剥离残差 R(D) 同时包含短期国库券净变动、久期偏离与跨托管地转托管，属于托管重分配异动线索而非单一主权账户买卖证据；单侧实测态（n_C 缺值）不得编造中国侧点值。',
    '3. 用简洁、结构化中文作答，关键数字标明时间与单位；结尾简短注明“仅供宏观机制研究交流，不构成投资建议”。',
    ctxBrief ? `\n以下是用户当前看板实时加载的数据快照与工作台状态：\n${ctxBrief}` : ''
  ].filter(Boolean).join('\n');
}

function updateAiPreflightTokens() {
  const el = $('#ai-preflight-tok');
  if (!el) return;
  try {
    const prefs = loadAiModelPrefs();
    const mode = prefs.contextMode || 'full';
    const sysPrompt = buildAiSystemPrompt(mode);
    const hist = getAiHistoryForRequest(prefs.historyTurns);
    const q = String($('#ai-input')?.value || '').trim();
    const allMsgs = [
      { role: 'system', content: sysPrompt },
      ...hist,
      ...(q ? [{ role: 'user', content: q }] : [])
    ];
    const totalEst = estimateMessagesTokens(allMsgs);
    const ctxBrief = getActiveAiDataBrief(mode);
    const ctxEst = ctxBrief ? estimateTextTokens(ctxBrief) : 0;
    const histEst = hist.length ? estimateMessagesTokens(hist) : 0;
    const qEst = q ? estimateMessagesTokens([{ role: 'user', content: q }]) : 0;
    el.textContent = `预计本次输入 ≈ ${formatTokenCount(totalEst)} tok（看板约 ${formatTokenCount(ctxEst)} · 历史约 ${formatTokenCount(histEst)} · 提问约 ${formatTokenCount(qEst)}）`;
  } catch { /* ignore */ }
}

function syncAiCostControlsUI() {
  const prefs = loadAiModelPrefs();
  const mode = prefs.contextMode || 'full';
  if (mode === 'full' || mode === 'compact') {
    aiState.lastActiveCtxMode = mode;
  }
  const ctxModeEl = $('#ai-ctx-mode');
  const histEl = $('#ai-history-turns');
  const maxTokEl = $('#ai-max-tokens');
  const fbEl = $('#ai-allow-fallback');
  const incEl = $('#ai-include-ctx');
  const costSumEl = $('#ai-cost-summary');

  const rawMaxTok = Number(prefs.maxTokens) || 0;
  const validMaxToks = new Set([0, 1024, 2048, 4096, 8192]);
  const uiMaxTok = validMaxToks.has(rawMaxTok) ? rawMaxTok : 0;

  if (ctxModeEl) ctxModeEl.value = mode;
  if (histEl) histEl.value = String(prefs.historyTurns ?? 4);
  if (maxTokEl) maxTokEl.value = String(uiMaxTok);
  if (fbEl) fbEl.checked = Boolean(prefs.allowAutoFallback);
  if (incEl) incEl.checked = mode !== 'none';

  if (costSumEl) {
    const defaultTok = Number(DEFAULT_MAX_TOKENS) || 4096;
    const ctxLabel = mode === 'compact' ? '精简数据' : mode === 'none' ? '不挂看板' : '完整数据';
    const histLabel = `${prefs.historyTurns ?? 4}轮历史`;
    const maxLabel = rawMaxTok > 0 ? `≤${rawMaxTok} tok` : `自动${defaultTok}`;
    const fbLabel = prefs.allowAutoFallback ? '允许自动回落' : '禁自动回落';
    costSumEl.textContent = `成本控制：${ctxLabel} · ${histLabel} · ${maxLabel} · ${fbLabel}`;
  }

  renderAiModelSelect();
  refreshAiContextPreview();
}

function refreshAiContextPreview() {
  const prefs = loadAiModelPrefs();
  const mode = prefs.contextMode || 'full';
  const el = $('#ai-ctx-preview');
  if (el) {
    if (mode === 'none') {
      el.textContent = '已选择「不挂载看板（仅提问）」：本次请求不注入看板数据底稿，仅发送研究纪律与您的提问。';
    } else {
      el.textContent = getActiveAiDataBrief(mode) || '正在等待观测快照加载…';
    }
  }
  const sum = $('#ai-ctx-summary');
  if (sum) {
    const pageLabel = AI_PAGE_LABELS[state.page] || '01 今日看板';
    if (mode === 'none') {
      sum.textContent = '未挂载看板数据（仅提问模式，勾选可恢复挂载）';
    } else if (mode === 'compact') {
      sum.textContent = `已挂载「${pageLabel}」精简核心指标（约省 60% 输入 Token）`;
    } else {
      sum.textContent = `已挂载「${pageLabel}」完整数据：9 路实测 · 桥接估算 · 托管残差 · 二维相图 · 模型参数`;
    }
  }
  updateAiPreflightTokens();
}

function renderAiPresetsForPage() {
  const box = $('#ai-presets');
  if (!box) return;
  const list = AI_PAGE_PRESETS[state.page] || AI_PAGE_PRESETS.overview;
  box.innerHTML = list.map(item =>
    `<button type="button" data-q="${esc(item.q)}">${esc(item.label)}</button>`
  ).join('');
}

function saveAiHistory() {
  try {
    const sanitized = aiState.messages.slice(-16).map(m => {
      const copy = { ...m };
      delete copy.streaming;
      delete copy.statusText;
      if (typeof copy.reasoning === 'string' && copy.reasoning.length > 4000) {
        copy.reasoning = copy.reasoning.slice(0, 4000) + '…';
      }
      return copy;
    });
    localStorage.setItem(AI_HIST_KEY, JSON.stringify(sanitized));
  } catch { /* ignore quota */ }
}

function showAiAuthExpired(msg) {
  const box = $('#ai-auth-expired');
  const txt = $('#ai-auth-expired-msg');
  if (txt && msg) txt.textContent = msg;
  if (box) box.hidden = false;
}

function hideAiAuthExpired() {
  const box = $('#ai-auth-expired');
  if (box) box.hidden = true;
}

function syncAiAuthUI() {
  const st = getAiStatus();
  const prefs = loadAiModelPrefs();
  const effectiveModel = getEffectiveAiModel(prefs);
  const authCard = $('#ai-auth-card');
  const authStrip = $('#ai-auth-strip');
  const authUser = $('#ai-auth-user');
  const authBadge = $('#ai-auth-badge');
  const logoutBtn = $('#ai-logout-btn');
  const topBtn = $('#open-ai-btn');
  const rememberSsoEl = $('#ai-sso-remember');

  if (rememberSsoEl) rememberSsoEl.checked = Boolean(st.rememberSso ?? getPlatformSsoRemember());

  if (st.ready || st.mode === 'sso') {
    if (authCard) authCard.hidden = true;
    if (authStrip) authStrip.hidden = false;
    if (authUser) authUser.textContent = `从简已授权 · ${st.userDisplayName || '从简账号'}`;
    if (authBadge) {
      authBadge.textContent = effectiveModel || '自动调度';
      authBadge.title = effectiveModel ? `当前指定模型：${effectiveModel}` : '平台自动调度';
    }
    if (logoutBtn) logoutBtn.textContent = '退出授权';
    if (topBtn) {
      topBtn.classList.add('ai-connected');
      topBtn.title = `已连接从简账号（${st.userDisplayName || '从简账号'}），点击打开流式问答抽屉`;
    }
  } else {
    if (authCard) authCard.hidden = false;
    if (authStrip) authStrip.hidden = true;
    if (topBtn) {
      topBtn.classList.remove('ai-connected');
      topBtn.title = '打开从简 AI 宏观问答抽屉（一键登录从简，支持模型选择、省费控制与实时 Token 统计）';
    }
  }
}

function triggerPlatformSsoLogin() {
  const rememberEl = $('#ai-sso-remember');
  if (rememberEl) setPlatformSsoRemember(rememberEl.checked);
  const currentHash = location.hash || `#${state.page}`;
  startPlatformOAuthLogin({ returnHash: currentHash, reopenDrawer: true }).catch(err => {
    toast(`无法发起一键授权：${err?.message || '请稍后重试'}`);
  });
}

function renderAiMsgUsageHtml(m) {
  if (m.role !== 'assistant' || m.streaming || !m.usage) return '';
  const u = m.usage;
  const parts = [];
  const modelName = m.actualModel || m.modelLabel || '自动调度';
  parts.push(`<span class="ai-u-model">${esc(modelName)}</span>`);
  const tokParts = [
    `入 ${formatTokenCount(u.promptTokens || 0)}`,
    `出 ${formatTokenCount(u.completionTokens || 0)}`,
    `合 ${formatTokenCount(u.totalTokens || 0)}`
  ];
  if (u.reasoningTokens > 0) tokParts.push(`思考 ${formatTokenCount(u.reasoningTokens)}`);
  if (u.cachedTokens > 0) tokParts.push(`缓存 ${formatTokenCount(u.cachedTokens)}`);
  parts.push(`<span>${esc(tokParts.join(' · '))}</span>`);
  const isApi = u.source === 'api';
  parts.push(`<span class="ai-u-tag ${isApi ? 'is-api' : 'is-est'}">${isApi ? '[API 实报]' : '[本地估算]'}</span>`);
  if (Number.isFinite(u.elapsedMs) && u.elapsedMs > 0) {
    parts.push(`<span>${(u.elapsedMs / 1000).toFixed(1)}s</span>`);
  }
  if (m.boostedMaxTokens) {
    parts.push(`<span class="ai-u-tag is-note">已自动放宽至 ${esc(m.boostedMaxTokens)} tok</span>`);
  } else if (m.recoveredFromEmptyStream) {
    parts.push(`<span class="ai-u-tag is-note">已自动重连恢复</span>`);
  }
  if (m.fellBackFrom) {
    parts.push(`<span class="ai-u-tag is-note">由 ${esc(m.fellBackFrom)} 回落</span>`);
  }
  return `<div class="ai-msg-usage">${parts.join('')}</div>`;
}

function renderAiMessages() {
  const box = $('#ai-messages');
  if (!box) return;
  if (!aiState.messages.length) {
    const st = getAiStatus();
    const statusHint = st.ready
      ? '您已就绪！可在上方自由切换模型与省费档位，点击快捷问题或直接输入即可<b>流式实时解读</b>。'
      : '点击上方<b>「一键登录从简」</b>即可免填 API Key 免费流式追问；也可先在上方选择模型（轻量档 / Gemini 4 深度档）与省费档位。';
    box.innerHTML = `
      <div class="ai-msg assistant">
        <div class="ai-msg-meta"><span>✦ 从简 AI 宏观研究助手</span><span>V2.12 · 实时挂载</span></div>
        <div class="ai-msg-body">
          <p>您好！已自动挂载当期 <b>9 路官方实测、高频桥接估算、V2.8 托管残差与二维相图边界</b> 及您的 <b>工作台滑块参数</b>。</p>
          <p>${statusHint}</p>
        </div>
      </div>`;
    return;
  }
  const boostTok = Number(RETRY_BOOST_MAX_TOKENS) || 8192;
  box.innerHTML = aiState.messages.map((m, idx) => {
    const roleLabel = m.role === 'user' ? '我的提问' : `✦ ${esc(m.modelLabel || '从简 AI 助手')}`;
    const streamingAttr = m.streaming ? ' data-streaming="1"' : '';
    const statusHtml = m.streaming
      ? `<div class="ai-stream-status"${m.statusText ? '' : ' hidden'}>${esc(m.statusText || '')}</div>`
      : '';
    const reasoningText = String(m.reasoning || '');
    const reasoningHtml = m.streaming
      ? `<details class="ai-reasoning-box"${reasoningText ? '' : ' hidden'}><summary>查看思考过程（${reasoningText.length} 字）</summary><div class="ai-reasoning-content">${esc(reasoningText)}</div></details>`
      : (reasoningText
          ? `<details class="ai-reasoning-box"><summary>查看思考过程（${reasoningText.length} 字）</summary><div class="ai-reasoning-content">${esc(reasoningText)}</div></details>`
          : '');
    const actions = [];
    const retryQAttr = esc(m.sourceQuestion || '');
    if (m.lengthTruncated) {
      actions.push(`<button type="button" class="ai-inline-cta" data-ai-action="retry-boost" data-retry-q="${retryQAttr}">⚡ 放宽上限 (${boostTok} tok) 重试</button>`);
      actions.push(`<button type="button" class="ai-secondary-cta" data-ai-action="retry-eco" data-retry-q="${retryQAttr}">⚡ 切 DeepSeek 轻量快模型重试</button>`);
    } else if (m.modelRejected) {
      actions.push(`<button type="button" class="ai-inline-cta" data-ai-action="retry-auto" data-retry-q="${retryQAttr}">⚡ 改用平台自动调度重试</button>`);
      actions.push(`<button type="button" class="ai-secondary-cta" data-ai-action="retry-eco" data-retry-q="${retryQAttr}">⚡ 切 DeepSeek 轻量档重试</button>`);
    } else if (m.offerReauth || m.authExpired) {
      actions.push(`<button type="button" class="ai-inline-cta" data-ai-action="reauth">✦ 一键重新授权</button>`);
    } else if (m.offerLogin) {
      actions.push(`<button type="button" class="ai-inline-cta" data-ai-action="login">✦ 一键登录从简（免费）</button>`);
    } else if (m.offerRetry || (m.isError && m.sourceQuestion)) {
      actions.push(`<button type="button" class="ai-inline-cta" data-ai-action="retry-same" data-retry-q="${retryQAttr}">↻ 重新发送</button>`);
      actions.push(`<button type="button" class="ai-secondary-cta" data-ai-action="retry-eco" data-retry-q="${retryQAttr}">⚡ 切轻量快模型重试</button>`);
    }
    const actionsHtml = actions.length ? `<div class="ai-msg-actions">${actions.join('')}</div>` : '';
    const usageHtml = renderAiMsgUsageHtml(m);
    const diagHtml = (!m.streaming && m.diagnostics)
      ? `<details class="ai-diag-box"><summary>查看技术诊断</summary><pre>${esc(JSON.stringify(m.diagnostics, null, 2))}</pre></details>`
      : '';
    const bodyContent = m.role === 'user'
      ? `<p>${esc(m.content).replace(/\n/g, '<br>')}</p>`
      : (m.content ? renderMdSafe(m.content) : '');
    return `
      <div class="ai-msg ${m.role === 'user' ? 'user' : 'assistant'}" data-msg-idx="${idx}"${streamingAttr}>
        <div class="ai-msg-meta"><span>${roleLabel}</span><span>${esc(m.time || '')}</span></div>
        ${statusHtml}${reasoningHtml}
        <div class="ai-msg-body">${bodyContent}</div>
        ${actionsHtml}${usageHtml}${diagHtml}
      </div>`;
  }).join('');
  const scroller = $('#ai-drawer-body');
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

function updateStreamingBubble(assistantMsg) {
  const el = $('#ai-messages .ai-msg[data-streaming="1"]');
  if (!el) {
    renderAiMessages();
    return;
  }
  const scroller = $('#ai-drawer-body');
  const nearBottom = !scroller || (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 100);

  const statusEl = el.querySelector('.ai-stream-status');
  if (statusEl) {
    const stText = String(assistantMsg.statusText || '');
    statusEl.textContent = stText;
    statusEl.hidden = !stText;
  }

  const rBox = el.querySelector('.ai-reasoning-box');
  if (rBox) {
    const rText = String(assistantMsg.reasoning || '');
    if (rText) {
      rBox.hidden = false;
      const sumEl = rBox.querySelector('summary');
      const contentEl = rBox.querySelector('.ai-reasoning-content');
      if (sumEl) sumEl.textContent = `查看思考过程（${rText.length} 字）`;
      if (contentEl) contentEl.textContent = rText;
    } else {
      rBox.hidden = true;
    }
  }

  const bodyEl = el.querySelector('.ai-msg-body');
  if (bodyEl) {
    bodyEl.innerHTML = assistantMsg.content ? renderMdSafe(assistantMsg.content) : '';
  }

  if (scroller && nearBottom) {
    scroller.scrollTop = scroller.scrollHeight;
  }
}

async function copyTextSafe(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

async function sendAiQuestion(questionText, { overrideModel = null, overrideMaxTokens = null } = {}) {
  const status = getAiStatus();
  const nowStr = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

  if (!status.ready) {
    aiState.messages.push(
      { role: 'user', content: questionText, time: nowStr },
      {
        role: 'assistant',
        modelLabel: '一键授权引导',
        time: nowStr,
        isError: true,
        offerLogin: true,
        sourceQuestion: questionText,
        content: '只需点一下 **「一键登录从简」**，即可直接用本人从简免费额度（每月 300 积分起）在站内流式作答。'
      }
    );
    saveAiHistory();
    renderAiMessages();
    updateAiPreflightTokens();
    return;
  }

  const prefs = loadAiModelPrefs();
  const requestedModel = overrideModel !== null ? String(overrideModel).trim() : getEffectiveAiModel(prefs);
  const effectiveMaxTokens = overrideMaxTokens !== null && Number(overrideMaxTokens) > 0
    ? Math.floor(Number(overrideMaxTokens))
    : (Number(prefs.maxTokens) || 0);
  const sysPrompt = buildAiSystemPrompt(prefs.contextMode || 'full');
  const historyTurns = getAiHistoryForRequest(prefs.historyTurns);

  aiState.messages.push({ role: 'user', content: questionText, time: nowStr });
  const assistantMsg = {
    role: 'assistant',
    modelLabel: `从简 AI · ${requestedModel || '自动调度'}`,
    time: nowStr,
    streaming: true,
    statusText: '正在连接从简 AI 并准备看板上下文…',
    reasoning: '',
    content: ''
  };
  aiState.messages.push(assistantMsg);
  renderAiMessages();

  aiState.busy = true;
  aiState.aborter = new AbortController();
  $('#ai-send-btn').disabled = true;
  $('#ai-stop-btn').hidden = false;
  hideAiAuthExpired();

  let rafPending = false;
  const schedulePatch = () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      updateStreamingBubble(assistantMsg);
    });
  };

  try {
    const res = await streamClarvyChat({
      systemPrompt: sysPrompt,
      historyMessages: historyTurns,
      userMessage: questionText,
      model: requestedModel,
      allowAutoFallback: Boolean(prefs.allowAutoFallback),
      maxTokens: effectiveMaxTokens,
      temperature: 0.35,
      signal: aiState.aborter.signal,
      onStatus: (msg) => {
        assistantMsg.statusText = String(msg || '');
        schedulePatch();
      },
      onReasoning: (_rDelta, rAcc) => {
        assistantMsg.reasoning = rAcc;
        if (!assistantMsg.content) {
          assistantMsg.statusText = '模型思考中…';
        }
        schedulePatch();
      },
      onDelta: (_delta, acc) => {
        assistantMsg.content = acc;
        assistantMsg.statusText = '';
        schedulePatch();
      }
    });

    assistantMsg.streaming = false;
    assistantMsg.statusText = '';

    if (res.ok) {
      assistantMsg.content = res.text;
      if (res.reasoning) assistantMsg.reasoning = res.reasoning;
      const hitModel = String(res.model || requestedModel || '自动调度').trim();
      assistantMsg.actualModel = hitModel;
      assistantMsg.modelLabel = `从简 AI · ${hitModel}`;
      assistantMsg.usage = res.usage || null;
      assistantMsg.recoveredFromEmptyStream = Boolean(res.recoveredFromEmptyStream);
      assistantMsg.boostedMaxTokens = Number(res.boostedMaxTokens) > 0 ? Number(res.boostedMaxTokens) : 0;
      assistantMsg.fellBackFrom = res.fellBackFrom || '';

      if (res.usage) {
        recordAiUsage({ model: hitModel, usage: res.usage });
        renderAiUsageBar();
      }
      if (res.model && res.model !== '自动调度') {
        recordRecentModel(res.model);
        renderAiModelSelect();
      }
    } else if (res.authExpired) {
      syncAiAuthUI();
      showAiAuthExpired(res.error || '登录已过期，请点击一键重新授权。');
      assistantMsg.modelLabel = '授权已过期';
      assistantMsg.content = `**登录状态已过期**：${res.error || '已自动清理过期令牌，请点击下方按钮一键重新授权。'}`;
      assistantMsg.isError = true;
      assistantMsg.authExpired = true;
      assistantMsg.offerReauth = true;
      assistantMsg.sourceQuestion = questionText;
      if (res.diagnostics) assistantMsg.diagnostics = res.diagnostics;
    } else if (res.modelRejected) {
      assistantMsg.modelLabel = '模型不可用（成本保护）';
      assistantMsg.content = `**指定模型暂不可用**：${res.error || '当前账号不支持该模型。'}`;
      assistantMsg.isError = true;
      assistantMsg.modelRejected = true;
      assistantMsg.rejectedModel = res.rejectedModel || requestedModel;
      assistantMsg.sourceQuestion = questionText;
      if (res.diagnostics) assistantMsg.diagnostics = res.diagnostics;
    } else if (res.lengthTruncated) {
      assistantMsg.modelLabel = '输出达上限（成本保护）';
      assistantMsg.content = `**思考或输出触及长度上限**：${res.error || '当前输出上限不足以完成本次推理，可一键放宽上限或切换轻量快模型重试。'}`;
      assistantMsg.isError = true;
      assistantMsg.lengthTruncated = true;
      assistantMsg.sentMaxTokens = res.sentMaxTokens || effectiveMaxTokens || 0;
      assistantMsg.sourceQuestion = questionText;
      if (res.reasoning) assistantMsg.reasoning = res.reasoning;
      if (res.diagnostics) assistantMsg.diagnostics = res.diagnostics;
      if (res.usage && res.usage.totalTokens > 0) {
        assistantMsg.usage = res.usage;
        recordAiUsage({ model: requestedModel || '自动调度', usage: res.usage });
        renderAiUsageBar();
      }
    } else {
      assistantMsg.modelLabel = '调用提示';
      assistantMsg.content = `**本次问答未能完成**：${res.error || '请稍后重试'}`;
      assistantMsg.isError = true;
      if (res.reasoning) assistantMsg.reasoning = res.reasoning;
      if (res.diagnostics) assistantMsg.diagnostics = res.diagnostics;
      if (res.usage && res.usage.totalTokens > 0) {
        assistantMsg.usage = res.usage;
        recordAiUsage({ model: requestedModel || '自动调度', usage: res.usage });
        renderAiUsageBar();
      }
      assistantMsg.sourceQuestion = questionText;
      if (res.needsAuth) assistantMsg.offerLogin = true;
      else assistantMsg.offerRetry = true;
    }
    saveAiHistory();
    renderAiMessages();
  } catch (err) {
    assistantMsg.streaming = false;
    assistantMsg.statusText = '';
    if (err?.name === 'AbortError') {
      assistantMsg.content = (assistantMsg.content ? assistantMsg.content + '\n\n' : '') + '*(已手动停止生成)*';
    } else {
      assistantMsg.content = `**请求异常**：\`${err?.message || 'network_error'}\``;
      assistantMsg.isError = true;
      assistantMsg.offerRetry = true;
      assistantMsg.sourceQuestion = questionText;
    }
    saveAiHistory();
    renderAiMessages();
  } finally {
    aiState.busy = false;
    aiState.aborter = null;
    $('#ai-send-btn').disabled = false;
    $('#ai-stop-btn').hidden = true;
    updateAiPreflightTokens();
  }
}

function initAiAssistant() {
  const drawer = $('#ai-drawer');
  const backdrop = $('#ai-backdrop');
  if (!drawer) return;

  // 清理历史残留的旧版 API Key 存储与陈旧配置键
  try {
    purgeLegacyClarvyKeyStorage();
  } catch { /* ignore */ }
  try {
    for (const oldKey of ['three_flows_ai_cfg_v1', 'three_flows_ai_cfg_v26', 'three_flows_ai_cfg_v27', 'three_flows_clarvy_onboarded_v1']) {
      localStorage.removeItem(oldKey);
    }
    const initPrefs = loadAiModelPrefs();
    if (initPrefs.model === 'gpt-6.2-astra' || (initPrefs.recentModels || []).includes('gpt-6.2-astra')) {
      saveAiModelPrefs({
        model: initPrefs.model === 'gpt-6.2-astra' ? '' : initPrefs.model,
        recentModels: (initPrefs.recentModels || []).filter(m => m !== 'gpt-6.2-astra')
      });
    }
    const savedHist = JSON.parse(localStorage.getItem(AI_HIST_KEY) || 'null');
    if (Array.isArray(savedHist)) {
      aiState.messages = savedHist.filter(Boolean).slice(-16);
    }
  } catch { /* ignore */ }

  syncAiAuthUI();
  syncAiCostControlsUI();
  renderAiUsageBar();
  renderAiPresetsForPage();
  renderAiMessages();
  updateAiPreflightTokens();

  let lastAiTrigger = null;

  function openDrawer(triggerEl = null) {
    lastAiTrigger = triggerEl || document.activeElement;
    aiState.open = true;
    drawer.hidden = false;
    backdrop.hidden = false;
    document.body.classList.add('ai-open');
    $('#ai-fab')?.setAttribute('aria-expanded', 'true');
    syncAiAuthUI();
    syncAiCostControlsUI();
    renderAiUsageBar();
    renderAiPresetsForPage();
    ensureCustodyData().then(() => refreshAiContextPreview()).catch(() => {});
    setTimeout(() => {
      $('#ai-input')?.focus();
    }, 50);
  }

  function closeDrawer() {
    aiState.open = false;
    drawer.hidden = true;
    backdrop.hidden = true;
    document.body.classList.remove('ai-open');
    $('#ai-fab')?.setAttribute('aria-expanded', 'false');
    if (lastAiTrigger && typeof lastAiTrigger.focus === 'function' && lastAiTrigger.offsetParent !== null) {
      lastAiTrigger.focus();
    }
  }

  // 一、模型选择与成本控制交互
  function showCustomModelRow(prefill = '') {
    const row = $('#ai-custom-model-row');
    const inp = $('#ai-custom-model-input');
    if (!row || !inp) return;
    row.hidden = false;
    inp.value = prefill;
    inp.focus();
    inp.select();
  }

  function hideCustomModelRow() {
    const row = $('#ai-custom-model-row');
    if (row) row.hidden = true;
  }

  function applyCustomModel() {
    const inp = $('#ai-custom-model-input');
    const val = String(inp?.value || '').trim();
    if (!val) {
      toast('请输入有效的模型 ID，或下拉选择「自动调度」。');
      inp?.focus();
      return;
    }
    saveAiModelPrefs({ model: val });
    recordRecentModel(val);
    hideCustomModelRow();
    syncAiCostControlsUI();
    syncAiAuthUI();
    toast(`已切换模型：${val}`);
  }

  $('#ai-model-select')?.addEventListener('change', e => {
    const val = String(e.target.value || '');
    if (val === '__custom__') {
      const cur = getEffectiveAiModel();
      showCustomModelRow(cur);
      return;
    }
    hideCustomModelRow();
    saveAiModelPrefs({ model: val });
    syncAiCostControlsUI();
    syncAiAuthUI();
    toast(val ? `已切换模型：${val}` : '已切换为平台自动调度。');
  });

  $('#ai-custom-model-btn')?.addEventListener('click', () => {
    const row = $('#ai-custom-model-row');
    if (!row) return;
    if (row.hidden) {
      showCustomModelRow(getEffectiveAiModel());
    } else {
      hideCustomModelRow();
      renderAiModelSelect();
    }
  });

  $('#ai-custom-model-apply')?.addEventListener('click', applyCustomModel);
  $('#ai-custom-model-input')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCustomModel();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      hideCustomModelRow();
      renderAiModelSelect();
    }
  });

  $('#ai-ctx-mode')?.addEventListener('change', e => {
    const mode = e.target.value;
    saveAiModelPrefs({ contextMode: mode });
    syncAiCostControlsUI();
  });

  $('#ai-include-ctx')?.addEventListener('change', e => {
    const checked = Boolean(e.target.checked);
    const nextMode = checked ? (aiState.lastActiveCtxMode || 'full') : 'none';
    saveAiModelPrefs({ contextMode: nextMode });
    syncAiCostControlsUI();
  });

  $('#ai-history-turns')?.addEventListener('change', e => {
    saveAiModelPrefs({ historyTurns: Number(e.target.value) });
    syncAiCostControlsUI();
  });

  $('#ai-max-tokens')?.addEventListener('change', e => {
    saveAiModelPrefs({ maxTokens: Number(e.target.value) });
    syncAiCostControlsUI();
  });

  $('#ai-allow-fallback')?.addEventListener('change', e => {
    saveAiModelPrefs({ allowAutoFallback: Boolean(e.target.checked) });
    syncAiCostControlsUI();
  });

  // 二、① 本会话 Token 统计重置
  $('#ai-usage-reset-btn')?.addEventListener('click', () => {
    resetAiUsageStats();
    renderAiUsageBar();
    toast('已重置本会话 Token 消耗统计。');
  });

  // 处理从简原生 PKCE S256 OAuth 回调：自动换票、恢复原 URL Hash/Panel 并打开抽屉
  handlePlatformOAuthCallback().then(cb => {
    if (!cb?.handled) return;
    if (cb.returnHash) {
      readURL();
      anchorPanel(false);
    }
    syncAiAuthUI();
    syncAiCostControlsUI();
    renderAiUsageBar();
    renderAiMessages();
    if (cb.ok) {
      hideAiAuthExpired();
      if (cb.reopenDrawer) openDrawer();
      toast(`✓ 已连接从简账号（${cb.displayName}），现在可直接免费问答！`);
    } else {
      showAiAuthExpired(cb.error || '授权未完成，请重新点击一键授权。');
      if (cb.reopenDrawer) openDrawer();
      toast(cb.error || '授权未完成，请重试。');
    }
  }).catch(() => {});

  // 保留「流量/流向/流速」证据核查按钮
  $('#overview-cards')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-ask-evidence]');
    const metric = btn?.dataset.askEvidence;
    if (!metric || !obs) return;
    const s = evidenceContext(), p = s.usPeriod, v = s.worldLast, sec = s.ck?.sector;
    const facts = {
      '流量': `${p} 外国居民对美国长期证券净买卖 ${sgn(v?.total, 2)} 亿美元/月（其中官方 ${sgn(sec?.official, 2)}、非官方 ${sgn(sec?.nonofficial, 2)} 亿美元/月；缺值显示为 —）。请区分总额、外国官方与非官方分项，并说明为什么它不等于全口径资本净流入。`,
      '流向': '两侧汇总净额不能识别同一笔中美双边资金（缺同口径月度对手方穿透，结论为不能判向）。请区分美国 TIC 对外证券交易、中国 SAFE 季度证券投资资产与负债、银行代客涉外收付；各自能证明什么，还缺什么证据？',
      '流速': `${p} 净配置强度 ${sgn(v?.intensity, 2)} %/月（缺值显示为 —）。请说明净买卖除以期初期末平均持仓的口径，以及为什么不能把它当成市场毛换手率。`
    };
    if (!Object.hasOwn(facts, metric) || aiState.busy) return;
    openDrawer(btn);
    const box = $('#ai-input'), url = metric === '流向' ? 'https://three-flows.congjianai.com/data/evidence-ledger.json' : TIC;
    box.value = `[V${RELEASE.ui} 证据核查 · ${metric}]｜${facts[metric]} 请引用原表，注明观测期、实测/估算分界与证据缺口。证据入口：${url}`;
    updateAiPreflightTokens();
    box.focus();
    toast('已填入该指标的问题和出处，尚未发送。');
  });

  // 保留各模块「问这项 / 问边界」追问按钮
  document.addEventListener('click', e => {
    const btn = e.target.closest('button[data-ask-topic]');
    const topic = btn?.dataset.askTopic;
    if (!topic || !obs || aiState.busy) return;
    const s = evidenceContext(), latest = s.latest, p = s.usPeriod;
    const topicPrompts = {
      nowcast: `[V${RELEASE.ui} 桥接估算核查]｜当前 TIC 实测锚期为 ${p}（${sgn(s.worldLast?.total, 2)} 亿美元/月），近月高频桥接最新期 ${latest?.period || '—'} 整月点估为 ${sgn(latest?.total, 1)} 亿美元/月（80% 留一区间 [${sgn(latest?.total_low80, 0)}, ${sgn(latest?.total_high80, 0)}]）。请解释纽约联储 H.4.1 托管余额变动与附息国债拍卖间接投标各自能反映什么，为什么不能据此外推央行卖出美债或伪造分国别净买额？证据入口：${TIC}`,
      forecast: `[V${RELEASE.ui} 预测留档核查]｜请说明本看板「可封存预测账」为什么只对冻结时点之后发布的官方首发实测（first release）计分，以及它与站内历史留一交叉验证（LOOCV 覆盖率）在样本时间结构上的根本差异。证据入口：https://three-flows.congjianai.com/data/forecast-ledger.json`,
      identify: `[V${RELEASE.ui} 双边识别边界核查]｜在三区域守恒模型中，当美国侧代入 ${p} TIC 表 1 实测 n_U = ${fmtSignedExact(idState.nU ?? s.worldLast?.total)} 亿美元/月（原值不截断）而中国侧缺同口径月度实测时，为什么严格结论是「不能判向」？若强行代入较小通道容量假设为何会触发「约束不可行」？临界中转容量 capR* 又能证明什么？证据入口：${TIC}`,
      'custody-residual': `[V${RELEASE.ui} 托管估值剥离残差核查]｜请解释 TIC 表 5 月末国债存量变动 ΔH = T_UST + V(D) + R(D) 的三元拆解口径：为什么在剥离长期国债净买卖 T_UST 与有效久期价格重估 V(D) 后，剥离残差 R(D) 与中港+比卢广义托管篮子的镜像现象仍属于「托管重分配异动线索」（同时含短期 T-Bills 净变动、久期偏离与转托管），而不能直接等同于单一主权账户买卖？证据入口：https://ticdata.treasury.gov/Publish/slt_table5.txt`
    };
    if (!topicPrompts[topic]) return;
    openDrawer(btn);
    const box = $('#ai-input');
    box.value = topicPrompts[topic];
    updateAiPreflightTokens();
    box.focus();
    toast('已填入该模块的口径边界问题与原表出处，尚未发送。');
  });

  // 抽屉开关
  $('#open-ai-btn')?.addEventListener('click', e => openDrawer(e.currentTarget));
  $('#ai-fab')?.addEventListener('click', e => (aiState.open ? closeDrawer() : openDrawer(e.currentTarget)));
  $('#ai-close-btn')?.addEventListener('click', closeDrawer);
  backdrop?.addEventListener('click', closeDrawer);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && aiState.open) closeDrawer();
  });

  // 主通道：一键登录从简（PKCE S256 OAuth）& 记住设备 & 退出授权
  $('#ai-sso-login-btn')?.addEventListener('click', triggerPlatformSsoLogin);
  $('#ai-reauth-btn')?.addEventListener('click', triggerPlatformSsoLogin);
  $('#ai-sso-remember')?.addEventListener('change', e => {
    setPlatformSsoRemember(Boolean(e.target.checked));
  });
  $('#ai-logout-btn')?.addEventListener('click', () => {
    clearPlatformVisitorSession();
    hideAiAuthExpired();
    syncAiAuthUI();
    renderAiModelSelect();
    renderAiMessages();
    toast('已退出从简授权并彻底清除本地登录状态。');
  });

  // 消息内联快捷恢复操作（事件委托）
  $('#ai-messages')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-ai-action]');
    if (!btn) return;
    const action = btn.dataset.aiAction;
    if (action === 'login' || action === 'reauth') {
      triggerPlatformSsoLogin();
      return;
    }
    if (aiState.busy) return;
    const retryQ = String(btn.dataset.retryQ || '').trim();
    if (action === 'retry-boost') {
      const boostTok = Number(RETRY_BOOST_MAX_TOKENS) || 8192;
      if (retryQ) {
        sendAiQuestion(retryQ, { overrideMaxTokens: boostTok });
      } else {
        toast(`请重新输入问题发送（将临时放宽上限至 ${boostTok} tok）。`);
      }
    } else if (action === 'retry-eco') {
      const ecoModel = 'deepseek-v4-flash';
      saveAiModelPrefs({ model: ecoModel });
      syncAiCostControlsUI();
      syncAiAuthUI();
      if (retryQ) {
        sendAiQuestion(retryQ, { overrideModel: ecoModel });
      } else {
        toast(`已切换至轻量快模型 ${ecoModel}，请重新发送您的问题。`);
      }
    } else if (action === 'retry-auto') {
      saveAiModelPrefs({ model: '' });
      syncAiCostControlsUI();
      syncAiAuthUI();
      if (retryQ) {
        sendAiQuestion(retryQ, { overrideModel: '' });
      } else {
        toast('已切换为平台自动调度，请重新发送您的问题。');
      }
    } else if (action === 'retry-same') {
      if (retryQ) {
        sendAiQuestion(retryQ);
      } else {
        toast('请重新输入您的问题后发送。');
      }
    }
  });

  // 快捷问题（动态事件委托，随页签实时更新）
  $('#ai-presets')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-q]');
    const q = btn?.dataset.q || '';
    if (!q || aiState.busy) return;
    if ($('#ai-input')) $('#ai-input').value = q;
    updateAiPreflightTokens();
    $('#ai-input')?.focus();
  });

  // 发送与停止 + 实时输入 Token 预估
  function submitAiQuestion() {
    if (aiState.busy) return;
    const inp = $('#ai-input');
    const q = (inp?.value || '').trim();
    if (!q) return toast('请先输入您想追问的问题或点击上方快捷研究问题。');
    inp.value = '';
    updateAiPreflightTokens();
    sendAiQuestion(q);
  }

  $('#ai-send-btn')?.addEventListener('click', submitAiQuestion);
  $('#ai-input')?.addEventListener('input', updateAiPreflightTokens);
  $('#ai-input')?.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitAiQuestion();
    }
  });
  $('#ai-stop-btn')?.addEventListener('click', () => {
    if (aiState.aborter) aiState.aborter.abort();
  });
  $('#ai-clear-chat')?.addEventListener('click', () => {
    if (aiState.busy && aiState.aborter) aiState.aborter.abort();
    aiState.messages = [];
    try { localStorage.removeItem(AI_HIST_KEY); } catch { /* ignore */ }
    renderAiMessages();
    updateAiPreflightTokens();
    toast('已清空对话记录（本会话 Token 统计仍保留，可点上方「重置统计」清零）。');
  });
}

let resize;
window.addEventListener('resize', () => {
  clearTimeout(resize);
  resize = setTimeout(renderActiveCharts, 140);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

/* 分享/集成的简单接口：get 返回纯数据载荷；set 接受扁平或 buildIdentShare 对象；
   loadToken 解码分享链接；shareUrl 生成含识别输入的链接；exportJSON 导出复算文件。 */
window.ThreeFlowsIdent = {
  version: 1,
  get: () => buildIdentShare(idState),
  set(payload = {}) {
    const raw = coerceIdentPayload(payload);
    const { value, issues } = sanitizeIdentInput(raw);
    const invalid = ['tol', 'capR', 'capUC'].filter(k => value[k] === null);
    if (invalid.length) throw Error(`缺少有效假设：${invalid.join('、')}`);
    const mode = raw.mode === 'observed' && value.nC === null ? 'observed' : 'scenario';
    idState = {
      ...idState,
      ...value,
      mode,
      observedPeriod: raw.observed_period || null,
      nUSource: mode === 'observed' ? 'tic_table1_world' : (value.nU === null ? 'missing' : 'manual'),
      nCSource: value.nC === null ? 'missing_comparable' : 'manual'
    };
    idSnapshot = null;
    renderIdentification();
    return { ...buildIdentShare(idState), issues };
  },
  loadToken(token) {
    const dec = decodeIdentShare(token);
    idState = {
      mode: dec.mode,
      nU: dec.nU, nC: dec.nC, tol: dec.tol, capR: dec.capR, capUC: dec.capUC,
      observedPeriod: dec.observedPeriod,
      nUSource: dec.nUSource,
      nCSource: dec.nCSource,
      observed: null
    };
    idSnapshot = null;
    renderIdentification();
    return buildIdentShare(idState);
  },
  shareUrl: () => {
    const u = new URL(location.href);
    u.hash = idShareHash();
    return u.href;
  },
  exportJSON: () => identExportJSON(idState),
  compute: () => identifyIdent(idState)
};

syncVersionLabels();
recompute();
mountOverviewGuideStrip();
ensureGuidedTour();
readURL();
initAiAssistant();
initEditionModal();
renderEditionArchive();
sync().then(anchorPanel);
loadArchive();
mountCustodyResidual();
mountTutorialPage();
renderIdentification();
setInterval(() => { if (!document.hidden && fixedID===null) sync(); }, 300000);
