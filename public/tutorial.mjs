// V2.9 Slice B: Interactive Reader's Guide Page (#page-guide), Overview Onboarding Strip,
// and Cross-Page 6-Step Spotlight Guided Tour (#guided-tour-bar).
// All relative module & download URLs resolve via import.meta.url so both '/' and
// '/editions/20261130-v29/' work identically with zero path drift.

const SVG_NS = 'http://www.w3.org/2000/svg';

export const GUIDE_SECTIONS = Object.freeze([
  'decoder',
  'routes',
  'examples',
  'pitfalls',
  'glossary',
  'quiz',
]);

export const DEFAULT_TUTORIAL_META = Object.freeze({
  version: '2.9',
  edition: '20261130-v29',
  guideDoc: 'downloads/tutorial-guide-v29.md',
  storageKeyPrefix: 'tf_tutorial_v29_',
});

export const GUIDE_DOC_URL = new URL('./downloads/tutorial-guide-v29.md', import.meta.url);

const FALLBACK_TOUR_STEPS = Object.freeze([
  {
    step: 1,
    title: '流量、流向与流速三问分答',
    hash: '#overview?panel=cards',
    selector: '#overview-cards-section',
    lookAt: '首屏三张核心证据卡：先区分已披露交易规模、双边去向能否识别、换仓流速是否可观测。',
    pitfall: '美国长期证券总净流入不等于中国单边流向美国，切勿把全球净买额直接归因于单一国家。',
  },
  {
    step: 2,
    title: '实线 TIC 实测 vs 虚线高频桥接',
    hash: '#overview?panel=nowcast',
    selector: '#nowcast-section',
    lookAt: '对照实线圆点（财政部已交割月报）与虚线 80% 预测扇形（H.4.1 周报与国债拍卖桥接估算）。',
    pitfall: '纽约联储 H.4.1 周度托管下降只反映托管余额变化，绝不能写成“央行抛售并缩短久期”；拍卖 Indirect Bidders 也非国籍分类。',
  },
  {
    step: 3,
    title: 'SHA-256 封存预测账核验规则',
    hash: '#overview?panel=forecast',
    selector: '#forward-panel',
    lookAt: '逐期登记的高频桥接区间与后续公布的同口径首发实测值逐行核对。',
    pitfall: 'LOOCV 78.8% 仅为历史样本留一法覆盖率；前瞻表现只核对同口径首发值，尚未公布首发值的月份绝不计入胜率。',
  },
  {
    step: 4,
    title: '美债存量三元拆解与广义托管篮子',
    hash: '#observed?panel=custody-residual',
    selector: '#custody-residual-panel',
    lookAt: '拖动有效久期 D_eff 滑块并切换中港 vs 中港+比卢（Euroclear/Clearstream）广义托管篮子，观察残差镜像。',
    pitfall: '月末持仓存量下降 ΔH < 0 可能源于收益率上行导致的价格重估 V(D) 或跨托管中心转托管，绝不等同于主权账户净抛售。',
  },
  {
    step: 5,
    title: '(n_C, capR) 二维部分识别几何相图',
    hash: '#observed?panel=ident-phase',
    selector: '#id-phase-root',
    lookAt: '观察实测单侧水平切片线（n_C 缺值不描假点）以及窄通道冲突反推的最小可行中转容量 capR_min。',
    pitfall: '中国季度 BOP 证券投资绝不可除以 3 充当月度 n_C 与月度 TIC 相减；窄通道不可行证明的是中转上限假设过窄。',
  },
  {
    step: 6,
    title: '七资产耦合推演：离开美股 ≠ 回流中国',
    hash: '#model?panel=simulator',
    selector: '.main-chart',
    lookAt: '对照中美直连净流 J 与广义美元池净吸收 N_USD = N_U + n_$，拖动推演步长滑块观察两步迁移。',
    pitfall: '工作台横轴“第 N 个月”是给定参数假设下的条件演化步长，绝非现实日历月份预测。',
  },
]);

let cachedDataModulePromise = null;
const memoryFallbackStore = new Map();
let activeTourCleanup = null;

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function fmtPlainNum(v, digits = 2) {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (!isFiniteNum(v)) return '—';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtSignedNum(v, digits = 2) {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (!isFiniteNum(v)) return '—';
  const abs = Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v;
  const formatted = Math.abs(abs).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (abs > 0) return `+${formatted}`;
  if (abs < 0) return `-${formatted}`;
  return formatted;
}

export function sanitizeHash(raw, fallback = '#overview') {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  if (/^(javascript|data|vbscript):/i.test(s)) return fallback;
  if (s.startsWith('#')) return s;
  return `#${s.replace(/^#+/, '')}`;
}

function resolveGuideDownloadHref(guideDoc) {
  const rel = String(guideDoc || DEFAULT_TUTORIAL_META.guideDoc).trim();
  if (!rel || /^(javascript|data|vbscript):/i.test(rel)) {
    return GUIDE_DOC_URL.href;
  }
  const normalized = rel.startsWith('./') || rel.startsWith('../') ? rel : `./${rel.replace(/^\/+/, '')}`;
  try {
    return new URL(normalized, import.meta.url).href;
  } catch {
    return GUIDE_DOC_URL.href;
  }
}

function getStorageAdapter(explicitStorage) {
  const candidate = explicitStorage !== undefined
    ? explicitStorage
    : (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);

  return {
    get(key) {
      if (candidate && typeof candidate.getItem === 'function') {
        try {
          const val = candidate.getItem(key);
          if (val !== null && val !== undefined) return String(val);
        } catch {
          // Fall through to in-memory store when storage is disabled/quota-blocked.
        }
      }
      return memoryFallbackStore.has(key) ? memoryFallbackStore.get(key) : null;
    },
    set(key, val) {
      const str = String(val);
      memoryFallbackStore.set(key, str);
      if (candidate && typeof candidate.setItem === 'function') {
        try {
          candidate.setItem(key, str);
        } catch {
          // Graceful degradation in restricted/sandboxed contexts.
        }
      }
    },
  };
}

function defaultGradeQuizAnswer(quizItem, selectedIndex) {
  const correctIndex = Number.isInteger(quizItem?.answerIndex) ? quizItem.answerIndex : 0;
  const sel = Number(selectedIndex);
  return {
    correct: sel === correctIndex,
    correctIndex,
    selectedIndex: sel,
    explanation: String(quizItem?.explanation ?? ''),
    verifyHash: sanitizeHash(quizItem?.verifyHash, '#overview'),
  };
}

function defaultFilterGlossary(items, query = '', category = 'all') {
  const list = Array.isArray(items) ? items : [];
  const q = String(query ?? '').trim().toLowerCase();
  const cat = String(category ?? 'all').trim();
  return list.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    if (cat && cat !== 'all' && cat !== '全部' && item.category !== cat) {
      return false;
    }
    if (!q) return true;
    const hay = `${item.term ?? ''} ${item.plain ?? ''} ${item.rigor ?? ''} ${item.category ?? ''}`.toLowerCase();
    return hay.includes(q);
  });
}

async function resolveDataModule(opts = {}) {
  if (opts.dataModule && typeof opts.dataModule === 'object') {
    return opts.dataModule;
  }
  if (opts.model && typeof opts.model === 'object') {
    return {
      TUTORIAL_META: DEFAULT_TUTORIAL_META,
      buildTutorialModel: () => opts.model,
      gradeQuizAnswer: defaultGradeQuizAnswer,
      filterGlossary: defaultFilterGlossary,
    };
  }
  if (!cachedDataModulePromise) {
    const modUrl = new URL('./tutorial-data.mjs', import.meta.url).href;
    cachedDataModulePromise = import(modUrl).catch((err) => {
      cachedDataModulePromise = null;
      throw err;
    });
  }
  return cachedDataModulePromise;
}

function navigateToHash(rawHash, onNavigate, doc) {
  const safeHash = sanitizeHash(rawHash);
  if (typeof onNavigate === 'function') {
    onNavigate(safeHash);
    return safeHash;
  }
  const win = doc?.defaultView || globalThis;
  if (win?.location) {
    win.location.hash = safeHash;
  }
  return safeHash;
}

function makeHelpers(doc) {
  const el = (tag, cls = '', text = '') => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== '' && text !== null && text !== undefined) {
      node.textContent = String(text);
    }
    return node;
  };

  const svgEl = (tag, attrs = {}) => {
    const node = doc.createElementNS ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
    return node;
  };

  return { el, svgEl };
}

function appendTextOrList(doc, container, value) {
  if (Array.isArray(value)) {
    const ul = doc.createElement('ul');
    for (const entry of value) {
      if (entry === null || entry === undefined || entry === '') continue;
      const li = doc.createElement('li');
      li.textContent = String(entry);
      ul.appendChild(li);
    }
    container.appendChild(ul);
    return;
  }
  const p = doc.createElement('p');
  p.textContent = String(value ?? '');
  container.appendChild(p);
}

function buildLayerCueSvg(doc, layerId) {
  const { svgEl } = makeHelpers(doc);
  const svg = svgEl('svg', {
    class: 'tut-cue-svg',
    viewBox: '0 0 220 56',
    role: 'img',
    'aria-label':
      layerId === 'observed'
        ? '实线圆点示意：官方已披露实测序列'
        : layerId === 'bridge'
          ? '虚线与扇形带示意：高频桥接估算与预测区间'
          : '条件推演曲线与几何边界示意',
  });

  // Shared subtle baseline
  svg.appendChild(
    svgEl('line', {
      x1: 10,
      y1: 44,
      x2: 210,
      y2: 44,
      stroke: 'var(--line-strong, #c6d4e7)',
      'stroke-width': '1',
    })
  );

  if (layerId === 'observed') {
    const pts = [
      [18, 36],
      [60, 29],
      [104, 33],
      [150, 19],
      [196, 14],
    ];
    svg.appendChild(
      svgEl('polyline', {
        fill: 'none',
        stroke: 'var(--tut-ok, #0d9488)',
        'stroke-width': '2.6',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        points: pts.map(([x, y]) => `${x},${y}`).join(' '),
      })
    );
    for (const [x, y] of pts) {
      svg.appendChild(
        svgEl('circle', {
          cx: x,
          cy: y,
          r: 3.8,
          fill: 'var(--tut-ok, #0d9488)',
        })
      );
    }
  } else if (layerId === 'bridge') {
    // Solid anchor up to x=96, then 80% fan + dashed bridge line
    svg.appendChild(
      svgEl('line', {
        x1: 96,
        y1: 8,
        x2: 96,
        y2: 46,
        stroke: 'var(--line-strong, #94a7c0)',
        'stroke-width': '1',
        'stroke-dasharray': '2 2',
      })
    );
    svg.appendChild(
      svgEl('polygon', {
        points: '96,24 148,12 200,8 200,38 148,34 96,24',
        fill: 'var(--tut-accent, #2563eb)',
        opacity: '0.16',
      })
    );
    svg.appendChild(
      svgEl('polyline', {
        fill: 'none',
        stroke: 'var(--tut-ok, #0d9488)',
        'stroke-width': '2.4',
        points: '16,34 56,28 96,24',
      })
    );
    svg.appendChild(
      svgEl('polyline', {
        fill: 'none',
        stroke: 'var(--tut-accent, #2563eb)',
        'stroke-width': '2.4',
        'stroke-dasharray': '5 4',
        points: '96,24 148,23 200,21',
      })
    );
    for (const [x, y] of [[16, 34], [56, 28], [96, 24]]) {
      svg.appendChild(svgEl('circle', { cx: x, cy: y, r: 3.4, fill: 'var(--tut-ok, #0d9488)' }));
    }
    for (const [x, y] of [[148, 23], [200, 21]]) {
      svg.appendChild(
        svgEl('circle', {
          cx: x,
          cy: y,
          r: 3.6,
          fill: 'var(--tut-panel, #ffffff)',
          stroke: 'var(--tut-accent, #2563eb)',
          'stroke-width': '2',
        })
      );
    }
  } else {
    // Conditional regime window + coupled trajectories + phase boundary band
    svg.appendChild(
      svgEl('rect', {
        x: 118,
        y: 8,
        width: 84,
        height: 36,
        rx: 4,
        fill: 'var(--tut-warn, #b45309)',
        opacity: '0.12',
      })
    );
    svg.appendChild(
      svgEl('path', {
        d: 'M16,38 C64,37 98,28 136,19 C164,13 184,12 204,11',
        fill: 'none',
        stroke: 'var(--tut-warn, #b45309)',
        'stroke-width': '2.4',
      })
    );
    svg.appendChild(
      svgEl('path', {
        d: 'M16,22 C62,25 102,32 146,29 C172,27 188,23 204,19',
        fill: 'none',
        stroke: 'var(--purple, #7c3aed)',
        'stroke-width': '2',
        'stroke-dasharray': '4 3',
      })
    );
  }

  return svg;
}

function formatRouteTabText(route, idx) {
  const dur = String(route?.duration || '').trim();
  const rawTitle = String(route?.title || route?.role || `路线 ${idx + 1}`).trim();
  const shortTitle = rawTitle.split(/[：:]/)[0].trim() || rawTitle;
  if (!dur) return shortTitle;
  const compactDur = dur.replace(/\s+/g, '');
  const compactTitle = shortTitle.replace(/\s+/g, '');
  if (compactTitle.includes(compactDur)) return shortTitle;
  return `${dur} · ${shortTitle}`;
}

function normalizeSectionKey(raw) {
  if (!raw) return null;
  const cleaned = String(raw).trim().replace(/^#/, '').replace(/^guide-/, '');
  return GUIDE_SECTIONS.includes(cleaned) ? cleaned : null;
}

/**
 * Render the compact onboarding banner on #page-overview right below #hero-banner.
 */
export function renderOverviewGuideStrip(containerEl, opts = {}) {
  if (!containerEl) return null;
  const doc = containerEl.ownerDocument || globalThis.document;
  const { el } = makeHelpers(doc);
  const { onOpenGuide, onStartTour } = opts;

  const storageKey = opts.storageKey || `${DEFAULT_TUTORIAL_META.storageKeyPrefix}strip_collapsed`;
  const store = getStorageAdapter(opts.storage);

  let collapsed = store.get(storageKey) === '1';

  const wrap = el('div', 'ogs-wrap');
  wrap.dataset.guideStripReady = '1';

  // Expanded banner
  const banner = el('div', 'ogs-banner');
  banner.dataset.guideStrip = 'expanded';

  const body = el('div', 'ogs-body');
  body.appendChild(el('span', 'ogs-kicker', '新手读图速引'));

  const lead = el('span', 'ogs-lead');
  const leadStrong = el('strong', '', '实线看交易、虚线看桥接、工作台看条件推演');
  lead.append(
    leadStrong,
    ' —— 读数前先区分财政部已交割实测、高频桥接区间与给定假设下的机制仿真。'
  );
  body.appendChild(lead);

  const cues = el('span', 'ogs-cues');
  cues.append(
    el('span', 'ogs-cue-chip', '●— 实线：已披露实测'),
    el('span', 'ogs-cue-chip', '○-- 虚线：高频桥接'),
    el('span', 'ogs-cue-chip', '∿ 工作台：条件推演')
  );
  body.appendChild(cues);

  const actions = el('div', 'ogs-actions');

  const btnOpenGuide = el('button', 'primary-btn ogs-guide-btn', '📖 3 分钟看懂本站');
  btnOpenGuide.type = 'button';
  btnOpenGuide.dataset.guideAction = 'open-guide';
  btnOpenGuide.addEventListener('click', () => {
    if (typeof onOpenGuide === 'function') {
      onOpenGuide();
    } else {
      navigateToHash('#guide', null, doc);
    }
  });

  const btnStartTour = el('button', 'button ogs-tour-btn', '🎯 6 步实景跟练');
  btnStartTour.type = 'button';
  btnStartTour.dataset.guideAction = 'start-tour';
  btnStartTour.addEventListener('click', () => {
    if (typeof onStartTour === 'function') {
      onStartTour(0);
    } else {
      navigateToHash('#guide?panel=decoder', null, doc);
    }
  });

  const btnCollapse = el('button', 'quiet-btn ogs-collapse-btn', '收起');
  btnCollapse.type = 'button';
  btnCollapse.dataset.guideAction = 'collapse';
  btnCollapse.setAttribute('aria-label', '收起新手导读横幅');

  actions.append(btnOpenGuide, btnStartTour, btnCollapse);
  banner.append(body, actions);

  // Collapsed compact capsule
  const collapsedBar = el('div', 'ogs-collapsed');
  collapsedBar.dataset.guideStrip = 'collapsed';
  const btnExpand = el('button', 'ogs-expand-pill', '📖 展开导读');
  btnExpand.type = 'button';
  btnExpand.dataset.guideAction = 'expand';
  btnExpand.title = '展开新手三层证据读图导览横幅';
  collapsedBar.appendChild(btnExpand);

  const syncVisibility = () => {
    banner.hidden = collapsed;
    collapsedBar.hidden = !collapsed;
    btnCollapse.setAttribute('aria-expanded', String(!collapsed));
    btnExpand.setAttribute('aria-expanded', String(!collapsed));
  };

  const setCollapsed = (next) => {
    collapsed = Boolean(next);
    store.set(storageKey, collapsed ? '1' : '0');
    syncVisibility();
  };

  btnCollapse.addEventListener('click', () => setCollapsed(true));
  btnExpand.addEventListener('click', () => setCollapsed(false));

  syncVisibility();
  wrap.append(banner, collapsedBar);
  containerEl.replaceChildren(wrap);

  return {
    root: wrap,
    isCollapsed: () => collapsed,
    collapse: () => setCollapsed(true),
    expand: () => setCollapsed(false),
  };
}

/**
 * Render the complete interactive Reader's Guide center inside #page-guide.
 */
export async function renderTutorialPage(containerEl, opts = {}) {
  if (!containerEl) return null;
  const doc = containerEl.ownerDocument || globalThis.document;
  const { el } = makeHelpers(doc);

  const dataMod = await resolveDataModule(opts);
  const meta = {
    ...DEFAULT_TUTORIAL_META,
    ...(dataMod?.TUTORIAL_META || {}),
  };
  const model = opts.model
    ? opts.model
    : typeof dataMod?.buildTutorialModel === 'function'
      ? dataMod.buildTutorialModel(opts.obs ?? null, opts.custodyData ?? null)
      : {};

  const gradeFn = typeof dataMod?.gradeQuizAnswer === 'function'
    ? dataMod.gradeQuizAnswer
    : defaultGradeQuizAnswer;
  const filterFn = typeof dataMod?.filterGlossary === 'function'
    ? dataMod.filterGlossary
    : defaultFilterGlossary;

  const store = getStorageAdapter(opts.storage);
  const routeDoneKey = `${meta.storageKeyPrefix}route_done`;
  const activeRouteKey = `${meta.storageKeyPrefix}active_route`;

  let doneStepIds = new Set();
  const rawSavedDone = store.get(routeDoneKey);
  if (rawSavedDone) {
    try {
      const parsed = JSON.parse(rawSavedDone);
      if (Array.isArray(parsed)) {
        doneStepIds = new Set(parsed.map(String));
      }
    } catch {
      doneStepIds = new Set();
    }
  }

  const persistDoneSteps = () => {
    store.set(routeDoneKey, JSON.stringify([...doneStepIds]));
  };

  const jump = (hash) => navigateToHash(hash, opts.onNavigate, doc);

  const wrap = el('div', 'tut-wrap');
  wrap.dataset.tutorialReady = '1';

  const sectionEls = new Map();
  const subnavLinks = new Map();

  // ==================== ① 顶栏导语 + 操作区 ====================
  const summary = model?.summary || {};
  const ticPeriod = summary.ticPeriod || '2026-09';

  const hero = el('header', 'tut-hero');
  const heroTop = el('div', 'tut-hero-top');
  const heroCopy = el('div', 'tut-hero-copy');

  const eyebrow = el('div', 'tut-eyebrow');
  eyebrow.append(
    el('span', '', 'READER’S GUIDE & VERIFICATION MANUAL · 读图与底稿核验中心'),
    el('span', 'tut-period-pill', `实测锚定期 ${ticPeriod}`)
  );

  const h1 = el('h1', '', '读懂中美资本三流看板 · 从入门到底稿核验');
  const heroLead = el(
    'p',
    '',
    '跨境资本研究最忌把“名义持仓重估”当成“央行抛售”、把“全球净流入美国”当成“中国单边流出”、或把“条件仿真步长”当成“日历月预测”。本页提供三层证据色标解码、分角色跟读清单、当期实数演算拆解、六大误读诊室、白话词典与五题通关自测，所有数字与主站当前快照实时联动。'
  );
  heroCopy.append(eyebrow, h1, heroLead);

  const heroActions = el('div', 'tut-hero-actions');
  const startTourBtn = el('button', 'primary-btn tut-start-tour-btn', '🎯 开启 6 步跨页实景跟练');
  startTourBtn.type = 'button';
  startTourBtn.id = 'guide-start-tour';
  startTourBtn.dataset.tutAction = 'start-tour';
  startTourBtn.addEventListener('click', () => {
    if (typeof opts.onStartTour === 'function') {
      opts.onStartTour(0);
    } else {
      jump('#overview?panel=cards');
    }
  });

  const downloadHref = resolveGuideDownloadHref(meta.guideDoc);
  const downloadLink = el('a', 'button tut-download-link', '↓ 下载完整导读手册 (.md)');
  downloadLink.id = 'guide-download-md';
  downloadLink.dataset.tutAction = 'download-guide';
  downloadLink.href = downloadHref;
  downloadLink.setAttribute('download', 'tutorial-guide-v29.md');

  heroActions.append(startTourBtn, downloadLink);
  heroTop.append(heroCopy, heroActions);
  hero.appendChild(heroTop);

  // Live snapshot summary strip
  const summaryStrip = el('div', 'tut-summary-strip');
  const summaryDefs = [
    [
      `全球外资净买美长期证券 (${ticPeriod})`,
      `${fmtSignedNum(summary.worldNetTotal)} 亿美元`,
      `官方 ${fmtSignedNum(summary.worldOfficial)} · 私人 ${fmtSignedNum(summary.worldPrivate)}`,
    ],
    [
      '中港美债剥离残差 R(5.2y)',
      `${fmtSignedNum(summary.cnhkResidual)} 亿美元`,
      '涵盖短债、久期偏离与转托管线索',
    ],
    [
      '中港+比卢广义篮子残差 R(5.2y)',
      `${fmtSignedNum(summary.broadResidual)} 亿美元`,
      '纳入 Euroclear / Clearstream 对照',
    ],
    [
      '窄通道冲突最小可行中转上限',
      `capR ≥ ${fmtPlainNum(summary.capRMin)} 亿美元`,
      '证伪低中转假设而非伪造中国侧点值',
    ],
  ];
  for (const [lbl, val, sub] of summaryDefs) {
    const cell = el('div', 'tut-summary-cell');
    cell.append(el('span', '', lbl), el('b', '', val), el('small', '', sub));
    summaryStrip.appendChild(cell);
  }
  hero.appendChild(summaryStrip);

  // Sub-navigation pills for the 6 named anchor sections
  const subnav = el('nav', 'tut-subnav');
  subnav.setAttribute('aria-label', '导读六大模块直达');
  subnav.appendChild(el('span', 'tut-subnav-label', '本页分区直达：'));

  const subnavDefs = [
    ['decoder', '01', '三层证据色标'],
    ['routes', '02', '三条阅读路线'],
    ['examples', '03', '当期数字拆解'],
    ['pitfalls', '04', '六大避坑诊室'],
    ['glossary', '05', '白话术语词典'],
    ['quiz', '06', '五题通关自测'],
  ];
  for (const [secKey, numStr, labelStr] of subnavDefs) {
    const a = el('a', 'tut-subnav-link');
    a.href = `#guide?panel=${secKey}`;
    a.dataset.guideTarget = secKey;
    const idxTag = el('i', '', numStr);
    a.append(idxTag, labelStr);
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      focusSection(secKey, true);
      jump(`#guide?panel=${secKey}`);
    });
    subnavLinks.set(secKey, a);
    subnav.appendChild(a);
  }
  hero.appendChild(subnav);
  wrap.appendChild(hero);

  const makeSection = (secKey, idxText, titleText, subtitleText) => {
    const sec = el('section', 'tut-section panel');
    sec.id = `guide-${secKey}`;
    sec.dataset.guideSection = secKey;
    sec.setAttribute('tabindex', '-1');

    const head = el('div', 'tut-sec-head');
    const tg = el('div', 'tut-sec-title-group');
    tg.appendChild(el('span', 'tut-sec-idx', idxText));
    const titles = el('div', '');
    titles.append(el('h2', '', titleText), el('p', '', subtitleText));
    tg.appendChild(titles);
    head.appendChild(tg);
    sec.appendChild(head);

    sectionEls.set(secKey, sec);
    return { sec, head };
  };

  // ==================== ② #guide-decoder 三层证据色标与线型一眼分辨 ====================
  {
    const { sec } = makeSection(
      'decoder',
      '01',
      '三层证据色标与线型一眼分辨',
      '全站所有图表统一用线型与区间形态标识证据等级：先认清它是“已交割事实”“高频桥接估算”还是“条件机制推演”，再下结论。'
    );

    const grid = el('div', 'tut-decoder-grid');
    const layers = Array.isArray(model?.epistemicLayers) ? model.epistemicLayers : [];
    const fallbackIds = ['observed', 'bridge', 'scenario'];

    layers.forEach((layer, idx) => {
      const layerId = layer?.id || fallbackIds[idx] || 'observed';
      const card = el('article', 'tut-layer-card');
      card.dataset.layerId = layerId;

      const topGroup = el('div', '');
      const lHead = el('div', 'tut-layer-head');
      if (layer?.badge) lHead.appendChild(el('span', 'tut-layer-badge', layer.badge));
      lHead.appendChild(el('h3', '', layer?.title || `证据层级 ${idx + 1}`));
      topGroup.appendChild(lHead);

      const cueStage = el('div', 'tut-cue-stage');
      cueStage.style.marginTop = '10px';
      cueStage.appendChild(buildLayerCueSvg(doc, layerId));
      if (layer?.visualCue) {
        cueStage.appendChild(el('div', 'tut-cue-caption', layer.visualCue));
      }
      topGroup.appendChild(cueStage);

      if (layer?.sources) {
        const srcBox = el('div', 'tut-layer-sources');
        srcBox.style.marginTop = '10px';
        srcBox.appendChild(el('strong', '', '底层数据源：'));
        if (Array.isArray(layer.sources)) {
          srcBox.appendChild(el('span', '', layer.sources.join('；')));
        } else {
          srcBox.appendChild(el('span', '', String(layer.sources)));
        }
        topGroup.appendChild(srcBox);
      }

      const proveStack = el('div', 'tut-prove-stack');
      const canBox = el('div', 'tut-prove-box is-can');
      canBox.appendChild(el('span', 'tut-prove-label', '✓ 能证明什么'));
      appendTextOrList(doc, canBox, layer?.canProve);

      const cannotBox = el('div', 'tut-prove-box is-cannot');
      cannotBox.appendChild(el('span', 'tut-prove-label', '✗ 绝不能推论什么'));
      appendTextOrList(doc, cannotBox, layer?.cannotProve);

      proveStack.append(canBox, cannotBox);

      const foot = el('div', 'tut-card-foot');
      const targetHash = sanitizeHash(layer?.targetHash, '#overview');
      const jumpBtn = el(
        'button',
        'inline-btn tut-jump-btn',
        layer?.targetLabel || '跳去对应面板核验 →'
      );
      jumpBtn.type = 'button';
      jumpBtn.dataset.jumpHash = targetHash;
      jumpBtn.addEventListener('click', () => jump(targetHash));
      foot.appendChild(jumpBtn);

      card.append(topGroup, proveStack, foot);
      grid.appendChild(card);
    });

    sec.appendChild(grid);
    wrap.appendChild(sec);
  }

  // ==================== ③ #guide-routes 三条阅读路线 + 可勾选进度 ====================
  {
    const { sec } = makeSection(
      'routes',
      '02',
      '按需选择 3 条阅读路线（可勾选阅读进度）',
      '按你的时间预算与研究深度挑选跟读清单；勾选状态自动保存在本地浏览器，每一步均可一键直达目标面板实看。'
    );

    const routes = Array.isArray(model?.routes) ? model.routes : [];
    const savedRouteId = store.get(activeRouteKey);
    let currentRouteId = routes.some((r) => r.id === savedRouteId)
      ? savedRouteId
      : (routes[0]?.id || 'quick3');

    const toolbar = el('div', 'tut-routes-toolbar');
    const tabList = el('div', 'tut-route-tabs');
    tabList.setAttribute('role', 'tablist');
    tabList.setAttribute('aria-label', '按角色与时长切换阅读路线');

    const progressWrap = el('div', 'tut-progress-wrap');
    const progressMeta = el('div', 'tut-progress-meta');
    const progressText = el('span', '');
    progressText.id = 'guide-route-progress-text';
    const progressPctText = el('strong', '');
    progressMeta.append(progressText, progressPctText);

    const progressTrack = el('div', 'tut-progress-track');
    progressTrack.id = 'guide-route-progress-bar';
    progressTrack.setAttribute('role', 'progressbar');
    progressTrack.setAttribute('aria-valuemin', '0');
    const progressFill = el('div', 'tut-progress-fill');
    progressTrack.appendChild(progressFill);
    progressWrap.append(progressMeta, progressTrack);

    toolbar.append(tabList, progressWrap);
    sec.appendChild(toolbar);

    const routeIntro = el('div', 'tut-route-intro');
    const stepsContainer = el('div', 'tut-route-steps');
    sec.append(routeIntro, stepsContainer);

    const allStepKeys = [];
    for (const r of routes) {
      const steps = Array.isArray(r?.steps) ? r.steps : [];
      steps.forEach((st, idx) => {
        const key = `${r.id}:${st.id || idx + 1}`;
        allStepKeys.push(key);
      });
    }

    const updateProgressUI = () => {
      const activeRoute = routes.find((r) => r.id === currentRouteId) || routes[0];
      const routeSteps = Array.isArray(activeRoute?.steps) ? activeRoute.steps : [];
      let routeDone = 0;
      routeSteps.forEach((st, idx) => {
        if (doneStepIds.has(`${activeRoute.id}:${st.id || idx + 1}`)) routeDone++;
      });
      const totalAll = allStepKeys.length || 1;
      const doneAll = allStepKeys.filter((k) => doneStepIds.has(k)).length;
      const routeTotal = routeSteps.length || 1;
      const pct = Math.round((doneAll / totalAll) * 100);

      progressText.textContent = `本路线已完成 ${routeDone}/${routeSteps.length} 步 · 全站总进度 ${doneAll}/${allStepKeys.length}`;
      progressPctText.textContent = `${pct}%`;
      progressFill.style.width = `${pct}%`;
      progressTrack.setAttribute('aria-valuemax', String(totalAll));
      progressTrack.setAttribute('aria-valuenow', String(doneAll));
    };

    const tabBtns = new Map();
    const renderRouteBody = () => {
      for (const [rId, btn] of tabBtns.entries()) {
        const active = rId === currentRouteId;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      }

      const activeRoute = routes.find((r) => r.id === currentRouteId) || routes[0];
      if (!activeRoute) {
        routeIntro.textContent = '暂无可用路线';
        stepsContainer.replaceChildren();
        updateProgressUI();
        return;
      }

      routeIntro.replaceChildren();
      const introLeft = el('span', '');
      introLeft.append(
        el('strong', '', `${activeRoute.role || activeRoute.title || ''}（${activeRoute.duration || ''}）`),
        activeRoute.subtitle ? `：${activeRoute.subtitle}` : ''
      );
      routeIntro.appendChild(introLeft);

      const stepNodes = [];
      const steps = Array.isArray(activeRoute.steps) ? activeRoute.steps : [];
      steps.forEach((st, idx) => {
        const stepKey = `${activeRoute.id}:${st.id || idx + 1}`;
        const isDone = doneStepIds.has(stepKey);

        const card = el('article', `tut-step-card${isDone ? ' is-done' : ''}`);
        card.dataset.stepKey = stepKey;

        const sHead = el('div', 'tut-step-head');
        const label = el('label', 'tut-step-check-label');
        const checkbox = el('input', 'tut-step-check');
        checkbox.type = 'checkbox';
        checkbox.checked = isDone;
        checkbox.dataset.routeStep = stepKey;
        checkbox.setAttribute('aria-label', `标记完成：${st.title || `第 ${idx + 1} 步`}`);

        checkbox.addEventListener('change', () => {
          if (checkbox.checked) {
            doneStepIds.add(stepKey);
          } else {
            doneStepIds.delete(stepKey);
          }
          card.classList.toggle('is-done', checkbox.checked);
          persistDoneSteps();
          updateProgressUI();
        });

        const titleWrap = el('div', 'tut-step-title-wrap');
        const stepNum = st.stepNo ?? idx + 1;
        titleWrap.append(
          el('span', 'tut-step-no', `STEP 0${stepNum}`),
          el('span', 'tut-step-title', st.title || '')
        );
        label.append(checkbox, titleWrap);
        sHead.appendChild(label);

        if (st.panelLabel) {
          sHead.appendChild(el('span', 'tut-step-panel-tag', st.panelLabel));
        }

        const points = el('div', 'tut-step-points');
        if (st.whatToLookAt) {
          const r1 = el('div', '');
          r1.append(el('b', '', '看哪里：'), String(st.whatToLookAt));
          points.appendChild(r1);
        }
        if (st.takeaway) {
          const r2 = el('div', '');
          r2.append(el('b', '', '核心结论：'), String(st.takeaway));
          points.appendChild(r2);
        }
        if (st.avoidPitfall) {
          const r3 = el('div', 'tut-step-pitfall');
          r3.append(el('b', '', '防误读：'), String(st.avoidPitfall));
          points.appendChild(r3);
        }

        const sFoot = el('div', 'tut-step-foot');
        const targetHash = sanitizeHash(st.hash, '#overview');
        const goBtn = el('button', 'inline-btn tut-jump-btn', '去该面板实看 →');
        goBtn.type = 'button';
        goBtn.dataset.jumpHash = targetHash;
        goBtn.addEventListener('click', () => jump(targetHash));
        sFoot.appendChild(goBtn);

        card.append(sHead, points, sFoot);
        stepNodes.push(card);
      });

      stepsContainer.replaceChildren(...stepNodes);
      updateProgressUI();
    };

    routes.forEach((route, idx) => {
      const btn = el('button', 'tut-route-tab', formatRouteTabText(route, idx));
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.dataset.routeId = route.id;
      btn.addEventListener('click', () => {
        if (currentRouteId === route.id) return;
        currentRouteId = route.id;
        store.set(activeRouteKey, currentRouteId);
        renderRouteBody();
      });
      tabBtns.set(route.id, btn);
      tabList.appendChild(btn);
    });

    renderRouteBody();
    wrap.appendChild(sec);
  }

  // ==================== ④ #guide-examples 三大当期真实数字手把手拆解 ====================
  {
    const { sec } = makeSection(
      'examples',
      '03',
      '三大当期真实数字手把手拆解',
      '直接调取本期快照中的 TIC 表 1 / 表 5 实测、托管残差与双边识别边界，把最易混淆的三组核心数字逐项拆开算清。'
    );

    const stack = el('div', 'tut-examples-stack');
    const examples = Array.isArray(model?.workedExamples) ? model.workedExamples : [];

    examples.forEach((ex, idx) => {
      const exId = ex?.id || `example-${idx + 1}`;
      const card = el('article', 'tut-example-card');
      card.dataset.exampleId = exId;

      const top = el('div', 'tut-example-top');
      const titleBox = el('div', 'tut-example-title-box');
      if (ex?.badge) titleBox.appendChild(el('span', 'tut-example-badge', ex.badge));
      titleBox.appendChild(el('h3', '', ex?.title || `案例 ${idx + 1}`));
      if (ex?.question) titleBox.appendChild(el('p', 'tut-example-q', ex.question));

      const targetHash = sanitizeHash(ex?.verifyHash, '#observed');
      const verifyBtn = el('button', 'button tut-jump-btn', ex?.verifyLabel || '跳去原面板核对 →');
      verifyBtn.type = 'button';
      verifyBtn.dataset.jumpHash = targetHash;
      verifyBtn.addEventListener('click', () => jump(targetHash));

      top.append(titleBox, verifyBtn);
      card.appendChild(top);

      const breakdownWrap = el('div', 'tut-breakdown-wrap');
      breakdownWrap.id = `tut-breakdown-${exId}`;
      let expanded = true;

      const formulaBar = el('div', 'tut-formula-bar');
      const formulaCode = el('code', 'tut-formula-code', ex?.formulaOrRule || '');
      const toggleBtn = el('button', 'quiet-btn tut-accordion-btn', '收起演算明细 ▴');
      toggleBtn.type = 'button';
      toggleBtn.dataset.exampleToggle = exId;
      toggleBtn.setAttribute('aria-expanded', 'true');
      toggleBtn.setAttribute('aria-controls', breakdownWrap.id);

      toggleBtn.addEventListener('click', () => {
        expanded = !expanded;
        breakdownWrap.hidden = !expanded;
        toggleBtn.setAttribute('aria-expanded', String(expanded));
        toggleBtn.textContent = expanded ? '收起演算明细 ▴' : '展开演算明细 ▾';
      });

      formulaBar.append(formulaCode, toggleBtn);
      card.appendChild(formulaBar);

      const scrollWrap = el('div', 'table-scroll');
      const table = el('table', 'tut-breakdown-table');
      const thead = el('thead');
      const hr = el('tr');
      for (const col of ['演算拆解项', '当期读数', '单位', '口径与机制说明']) {
        hr.appendChild(el('th', '', col));
      }
      thead.appendChild(hr);

      const tbody = el('tbody');
      const rows = Array.isArray(ex?.liveBreakdown) ? ex.liveBreakdown : [];
      for (const row of rows) {
        const tr = el('tr');
        tr.appendChild(el('td', '', row?.label ?? ''));
        const valStr = typeof row?.value === 'number'
          ? row.value.toLocaleString('en-US', {
              minimumFractionDigits: Number.isInteger(row.value) ? 0 : 2,
              maximumFractionDigits: 2,
            })
          : String(row?.value ?? '—');
        tr.appendChild(el('td', 'is-val', valStr));
        tr.appendChild(el('td', 'is-unit', row?.unit ?? ''));
        tr.appendChild(el('td', '', row?.note ?? ''));
        tbody.appendChild(tr);
      }
      table.append(thead, tbody);
      scrollWrap.appendChild(table);
      breakdownWrap.appendChild(scrollWrap);
      card.appendChild(breakdownWrap);

      const compare = el('div', 'tut-reading-compare');
      const rightBox = el('div', 'tut-reading-box is-right');
      rightBox.append(
        el('span', 'tut-reading-tag', '✓ 严谨读法'),
        el('p', '', ex?.rightReading ?? '')
      );
      const wrongBox = el('div', 'tut-reading-box is-wrong');
      wrongBox.append(
        el('span', 'tut-reading-tag', '✗ 常见误读'),
        el('p', '', ex?.wrongReading ?? '')
      );
      compare.append(rightBox, wrongBox);
      card.appendChild(compare);

      stack.appendChild(card);
    });

    sec.appendChild(stack);
    wrap.appendChild(sec);
  }

  // ==================== ⑤ #guide-pitfalls 六大高频误读避坑诊室 ====================
  {
    const { sec } = makeSection(
      'pitfalls',
      '04',
      '六大高频误读避坑诊室',
      '逐条对照市场与自媒体解读中最常见的六类口径越界，红签标出误读陷阱，绿签给出严格表述与底层核验入口。'
    );

    const grid = el('div', 'tut-pitfalls-grid');
    const pitfalls = Array.isArray(model?.pitfalls) ? model.pitfalls : [];

    pitfalls.forEach((item, idx) => {
      const pId = item?.id || `pitfall-${idx + 1}`;
      const card = el('article', 'tut-pitfall-card');
      card.dataset.pitfallId = pId;

      const head = el('div', 'tut-pitfall-head');
      head.appendChild(
        el('span', 'tut-pitfall-num', `避坑红线 #0${idx + 1}${item?.title ? ` · ${item.title}` : ''}`)
      );
      const targetHash = sanitizeHash(item?.verifyHash, '#observed');
      const vBtn = el('button', 'inline-btn tut-jump-btn', item?.verifyLabel || '去面板核验 →');
      vBtn.type = 'button';
      vBtn.dataset.jumpHash = targetHash;
      vBtn.addEventListener('click', () => jump(targetHash));
      head.appendChild(vBtn);

      const pair = el('div', 'tut-pitfall-pair');
      const wrongRow = el('div', 'tut-pitfall-row is-wrong');
      wrongRow.append(el('span', 'tut-pill-bad', '✗ 误读红签'), String(item?.wrong ?? ''));

      const rightRow = el('div', 'tut-pitfall-row is-right');
      rightRow.append(el('span', 'tut-pill-ok', '✓ 正解绿签'), String(item?.right ?? ''));
      pair.append(wrongRow, rightRow);

      const reason = el('div', 'tut-pitfall-reason');
      reason.append(el('strong', '', '机制原因：'), String(item?.reason ?? ''));

      card.append(head, pair, reason);
      grid.appendChild(card);
    });

    sec.appendChild(grid);
    wrap.appendChild(sec);
  }

  // ==================== ⑥ #guide-glossary 白话术语速查词典 ====================
  {
    const glossaryItems = Array.isArray(model?.glossary) ? model.glossary : [];
    const { sec, head } = makeSection(
      'glossary',
      '05',
      '白话术语速查词典',
      '将看板中的统计表号、识别几何符号与耦合方程参数翻译为大白话，并附严格学术边界。'
    );

    const countBadge = el('span', 'badge', `共 ${glossaryItems.length} 条`);
    countBadge.id = 'guide-glossary-count';
    head.appendChild(countBadge);

    const controls = el('div', 'tut-glossary-controls');
    const searchWrap = el('div', 'tut-search-box');
    const searchInput = el('input', 'tut-glossary-search');
    searchInput.type = 'search';
    searchInput.id = 'guide-glossary-search';
    searchInput.dataset.glossarySearch = '1';
    searchInput.placeholder = '输入术语、符号或关键词检索（如 表5、Euroclear、capR、Indirect、LOOCV）…';
    searchInput.setAttribute('aria-label', '搜索白话术语速查词典');
    searchWrap.appendChild(searchInput);

    const catBar = el('div', 'tut-glossary-cats');
    catBar.setAttribute('role', 'tablist');
    catBar.setAttribute('aria-label', '术语分类筛选');

    const canonicalCats = ['数据口径', '识别几何', '动力学模型', '核验机制'];
    for (const item of glossaryItems) {
      if (item?.category && !canonicalCats.includes(item.category)) {
        canonicalCats.push(item.category);
      }
    }
    const catDefs = [['all', '全部'], ...canonicalCats.map((c) => [c, c])];

    let activeCategory = 'all';
    let searchQuery = '';
    const catBtns = new Map();

    const grid = el('div', 'tut-glossary-grid');
    const emptyBox = el('div', 'tut-glossary-empty');
    emptyBox.id = 'guide-glossary-empty';
    emptyBox.hidden = true;
    const emptyMsg = el('p', '', '未找到匹配的术语，请尝试更换关键词或切回「全部」分类。');
    const resetFilterBtn = el('button', 'quiet-btn', '清空搜索与筛选');
    resetFilterBtn.type = 'button';
    resetFilterBtn.dataset.glossaryReset = '1';
    emptyBox.append(emptyMsg, resetFilterBtn);

    const renderGlossaryList = () => {
      for (const [catKey, btn] of catBtns.entries()) {
        const isAct = catKey === activeCategory;
        btn.classList.toggle('is-active', isAct);
        btn.setAttribute('aria-selected', String(isAct));
      }

      const filtered = filterFn(glossaryItems, searchQuery, activeCategory);
      countBadge.textContent =
        filtered.length === glossaryItems.length
          ? `共 ${glossaryItems.length} 条`
          : `匹配 ${filtered.length} / ${glossaryItems.length} 条`;

      if (!filtered.length) {
        grid.replaceChildren();
        grid.hidden = true;
        emptyMsg.textContent = searchQuery
          ? `未找到与「${searchQuery}」匹配的术语，请尝试更短的关键词或切换至「全部」分类。`
          : '当前分类下暂无匹配术语。';
        emptyBox.hidden = false;
        return;
      }

      emptyBox.hidden = true;
      grid.hidden = false;

      const cards = filtered.map((item, idx) => {
        const card = el('article', 'tut-glossary-card');
        card.dataset.termId = item?.id || `term-${idx + 1}`;

        const gHead = el('div', 'tut-glossary-head');
        gHead.append(
          el('h3', 'tut-glossary-term', item?.term || ''),
          el('span', 'tut-glossary-cat', item?.category || '通用')
        );

        const plain = el('div', 'tut-glossary-plain');
        plain.append(el('strong', '', '白话直译：'), String(item?.plain ?? ''));

        const rigor = el('div', 'tut-glossary-rigor');
        rigor.append(el('strong', '', '严谨定义与边界：'), String(item?.rigor ?? ''));

        card.append(gHead, plain, rigor);

        if (item?.relatedHash) {
          const gFoot = el('div', 'tut-card-foot');
          const rHash = sanitizeHash(item.relatedHash, '#overview');
          const linkBtn = el(
            'button',
            'inline-btn tut-jump-btn',
            item?.relatedLabel || '跳转对应面板对照 →'
          );
          linkBtn.type = 'button';
          linkBtn.dataset.jumpHash = rHash;
          linkBtn.addEventListener('click', () => jump(rHash));
          gFoot.appendChild(linkBtn);
          card.appendChild(gFoot);
        }

        return card;
      });

      grid.replaceChildren(...cards);
    };

    for (const [catVal, catLabel] of catDefs) {
      const btn = el('button', 'tut-cat-pill', catLabel);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.dataset.glossaryCat = catVal;
      btn.addEventListener('click', () => {
        activeCategory = catVal;
        renderGlossaryList();
      });
      catBtns.set(catVal, btn);
      catBar.appendChild(btn);
    }

    const onSearch = () => {
      searchQuery = searchInput.value;
      renderGlossaryList();
    };
    searchInput.addEventListener('input', onSearch);
    searchInput.addEventListener('change', onSearch);

    resetFilterBtn.addEventListener('click', () => {
      searchInput.value = '';
      searchQuery = '';
      activeCategory = 'all';
      renderGlossaryList();
    });

    controls.append(searchWrap, catBar);
    sec.append(controls, grid, emptyBox);
    renderGlossaryList();
    wrap.appendChild(sec);
  }

  // ==================== ⑦ #guide-quiz 5 道读图通关自测 ====================
  {
    const quizItems = Array.isArray(model?.quiz) ? model.quiz : [];
    const { sec } = makeSection(
      'quiz',
      '06',
      '5 道读图通关自测',
      '检验是否真正掌握实测、桥接、托管残差与双边识别的核心口径红线；点选任一选项即时判分并给出核验入口。'
    );

    const quizAnswers = new Map();
    const toolbar = el('div', 'tut-quiz-toolbar');
    const scoreText = el('div', 'tut-quiz-score');
    scoreText.id = 'guide-quiz-score';
    scoreText.setAttribute('aria-live', 'polite');

    const resetQuizBtn = el('button', 'quiet-btn', '↺ 重置自测');
    resetQuizBtn.type = 'button';
    resetQuizBtn.id = 'guide-quiz-reset';
    resetQuizBtn.dataset.quizAction = 'reset';

    toolbar.append(scoreText, resetQuizBtn);
    sec.appendChild(toolbar);

    const quizList = el('div', 'tut-quiz-list');
    const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
    const questionRefreshers = [];

    const updateQuizScoreboard = () => {
      const total = quizItems.length;
      const answered = quizAnswers.size;
      let rightCount = 0;
      for (const res of quizAnswers.values()) {
        if (res?.correct) rightCount++;
      }
      let suffix = '';
      if (total > 0 && answered === total) {
        suffix = rightCount === total
          ? ' · 全部通关，口径红线已完全掌握！'
          : ' · 已完成全部题目，可对照解析回看原表';
      }
      scoreText.textContent = `已答 ${answered}/${total} · 答对 ${rightCount} 题${suffix}`;
    };

    quizItems.forEach((qItem, qIdx) => {
      const card = el('article', 'tut-quiz-card');
      card.dataset.quizId = qItem?.id || `q${qIdx + 1}`;
      card.dataset.quizIndex = String(qIdx);

      const qTitle = el('div', 'tut-quiz-q');
      qTitle.append(el('span', '', `Q${qIdx + 1}`), String(qItem?.question ?? ''));

      const optGroup = el('div', 'tut-quiz-options');
      optGroup.setAttribute('role', 'group');
      optGroup.setAttribute('aria-label', `第 ${qIdx + 1} 题选项`);

      const feedback = el('div', 'tut-quiz-feedback');
      feedback.hidden = true;

      const optBtns = [];
      const optsList = Array.isArray(qItem?.options) ? qItem.options : [];

      const syncQuestionUI = () => {
        const res = quizAnswers.get(qIdx);
        optBtns.forEach((btn, oIdx) => {
          btn.classList.remove('is-selected', 'is-correct', 'is-wrong', 'is-answer-hint');
          if (!res) {
            btn.setAttribute('aria-pressed', 'false');
            return;
          }
          const isSel = res.selectedIndex === oIdx;
          btn.setAttribute('aria-pressed', String(isSel));
          if (isSel) {
            btn.classList.add('is-selected', res.correct ? 'is-correct' : 'is-wrong');
          } else if (!res.correct && res.correctIndex === oIdx) {
            btn.classList.add('is-answer-hint');
          }
        });

        if (!res) {
          feedback.hidden = true;
          feedback.className = 'tut-quiz-feedback';
          feedback.replaceChildren();
          return;
        }

        feedback.hidden = false;
        feedback.className = `tut-quiz-feedback ${res.correct ? 'is-pass' : 'is-fail'}`;
        const correctLetter = optionLetters[res.correctIndex] || String(res.correctIndex + 1);
        const verdict = el(
          'div',
          'tut-quiz-verdict',
          res.correct
            ? `✓ 回答正确（选项 ${correctLetter}）`
            : `✗ 回答有误（正确选项为 ${correctLetter}）`
        );
        const rawExp = String(res.explanation || qItem?.explanation || '');
        const cleanExp = !res.correct ? rawExp.replace(/^正确[！!，,：:\s]*/, '解析：') : rawExp;
        const expP = el('p', '', cleanExp);
        const fFoot = el('div', 'tut-card-foot');
        const vHash = sanitizeHash(res.verifyHash || qItem?.verifyHash, '#overview');
        const vBtn = el(
          'button',
          'inline-btn tut-jump-btn',
          qItem?.verifyLabel || '跳去对应图表验证 →'
        );
        vBtn.type = 'button';
        vBtn.dataset.jumpHash = vHash;
        vBtn.addEventListener('click', () => jump(vHash));
        fFoot.appendChild(vBtn);

        feedback.replaceChildren(verdict, expP, fFoot);
      };

      optsList.forEach((optText, oIdx) => {
        const btn = el('button', 'tut-quiz-opt');
        btn.type = 'button';
        btn.dataset.quizIndex = String(qIdx);
        btn.dataset.optIndex = String(oIdx);
        btn.setAttribute('aria-pressed', 'false');
        const letter = optionLetters[oIdx] || String(oIdx + 1);
        btn.append(el('span', 'tut-quiz-opt-letter', `${letter}.`), el('span', '', String(optText ?? '')));

        btn.addEventListener('click', () => {
          const graded = gradeFn(qItem, oIdx);
          quizAnswers.set(qIdx, graded);
          syncQuestionUI();
          updateQuizScoreboard();
        });

        optBtns.push(btn);
        optGroup.appendChild(btn);
      });

      questionRefreshers.push(syncQuestionUI);
      card.append(qTitle, optGroup, feedback);
      quizList.appendChild(card);
    });

    resetQuizBtn.addEventListener('click', () => {
      quizAnswers.clear();
      for (const refreshFn of questionRefreshers) refreshFn();
      updateQuizScoreboard();
    });

    updateQuizScoreboard();
    sec.appendChild(quizList);
    wrap.appendChild(sec);
  }

  function focusSection(rawSection, scroll = true) {
    const key = normalizeSectionKey(rawSection);
    for (const [sKey, sEl] of sectionEls.entries()) {
      const match = sKey === key;
      sEl.classList.toggle('is-highlighted', match);
    }
    for (const [sKey, linkEl] of subnavLinks.entries()) {
      const match = sKey === key;
      linkEl.classList.toggle('is-active', match);
      if (match) linkEl.setAttribute('aria-current', 'location');
      else linkEl.removeAttribute('aria-current');
    }
    if (key && scroll) {
      const target = sectionEls.get(key);
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    }
    return key;
  }

  containerEl.replaceChildren(wrap);

  if (opts.activeSection) {
    focusSection(opts.activeSection, true);
  }

  return {
    root: wrap,
    model,
    meta,
    focusSection,
  };
}

/**
 * Mount a singleton accessible 6-step cross-page Spotlight Guided Tour bar (#guided-tour-bar)
 * onto document.body without blocking full-screen interaction.
 */
export function initGuidedTour(opts = {}) {
  const doc = opts.document || globalThis.document;
  if (!doc || !doc.body) {
    throw new Error('initGuidedTour requires a valid document with body');
  }
  const win = doc.defaultView || globalThis;
  const { el } = makeHelpers(doc);

  // Clean up any prior tour instance so #guided-tour-bar stays a strict singleton
  if (typeof activeTourCleanup === 'function') {
    activeTourCleanup();
    activeTourCleanup = null;
  }
  const existingBar = doc.getElementById
    ? doc.getElementById('guided-tour-bar')
    : null;
  if (existingBar && typeof existingBar.remove === 'function') {
    existingBar.remove();
  }

  const resolveSteps = () => {
    let rawModel = opts.model || null;
    if (typeof opts.getModel === 'function') {
      try {
        const candidate = opts.getModel();
        if (candidate && typeof candidate === 'object' && !('then' in candidate)) {
          rawModel = candidate;
        }
      } catch {
        // Fall back to default tour steps if getModel throws before initialization.
      }
    }
    const list = Array.isArray(rawModel?.tourSteps) && rawModel.tourSteps.length
      ? rawModel.tourSteps
      : FALLBACK_TOUR_STEPS;
    return list;
  };

  let open = false;
  let currentIndex = 0;
  let stepToken = 0;
  let pendingTimer = null;
  const highlightedNodes = new Set();

  const clearPendingTimer = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const clearSpotlight = () => {
    for (const node of highlightedNodes) {
      node?.classList?.remove?.('tutorial-spotlight-ring');
    }
    highlightedNodes.clear();
    if (typeof doc.querySelectorAll === 'function') {
      const stray = doc.querySelectorAll('.tutorial-spotlight-ring');
      for (const node of stray) {
        node?.classList?.remove?.('tutorial-spotlight-ring');
      }
    }
  };

  const bar = el('div', 'guided-tour-bar');
  bar.id = 'guided-tour-bar';
  bar.setAttribute('role', 'dialog');
  bar.setAttribute('aria-modal', 'false');
  bar.setAttribute('aria-label', '6步实景跟练导览');
  bar.hidden = true;
  bar.dataset.tourOpen = 'false';

  const head = el('div', 'gtb-head');
  const titleGroup = el('div', 'gtb-title-group');
  const counterEl = el('span', 'gtb-counter', '1/6');
  counterEl.id = 'guided-tour-counter';
  const titleEl = el('span', 'gtb-title', '');
  titleEl.id = 'guided-tour-title';
  titleGroup.append(counterEl, titleEl);

  const dotsWrap = el('div', 'gtb-dots');
  head.append(titleGroup, dotsWrap);

  const body = el('div', 'gtb-body');
  const lookBox = el('div', 'gtb-box is-look');
  lookBox.id = 'guided-tour-lookat';
  const pitfallBox = el('div', 'gtb-box is-pitfall');
  pitfallBox.id = 'guided-tour-pitfall';
  body.append(lookBox, pitfallBox);

  const foot = el('div', 'gtb-foot');
  const hint = el('span', 'gtb-hint', '快捷键：← / → 切换步骤 · Esc 退出导览');

  const navBtns = el('div', 'gtb-nav-btns');
  const btnPrev = el('button', 'quiet-btn', '← 上一步');
  btnPrev.type = 'button';
  btnPrev.id = 'guided-tour-prev';
  btnPrev.dataset.tourAction = 'prev';

  const btnNext = el('button', 'primary-btn', '下一步 →');
  btnNext.type = 'button';
  btnNext.id = 'guided-tour-next';
  btnNext.dataset.tourAction = 'next';

  const btnStop = el('button', 'button', '✕ 退出导览');
  btnStop.type = 'button';
  btnStop.id = 'guided-tour-stop';
  btnStop.dataset.tourAction = 'stop';

  navBtns.append(btnPrev, btnNext, btnStop);
  foot.append(hint, navBtns);

  bar.append(head, body, foot);
  doc.body.appendChild(bar);

  const applyTargetSpotlight = (selector, token) => {
    if (!open || token !== stepToken || !selector) return false;
    if (typeof doc.querySelector !== 'function') return false;
    let target = null;
    try {
      target = doc.querySelector(selector);
    } catch {
      target = null;
    }
    if (!target) return false;

    const inHiddenAncestor = typeof target.closest === 'function' && target.closest('[hidden]');
    if (inHiddenAncestor) return false;

    clearSpotlight();
    target.classList?.add?.('tutorial-spotlight-ring');
    highlightedNodes.add(target);
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return true;
  };

  const renderStep = (idx) => {
    const steps = resolveSteps();
    const total = steps.length || 1;
    const clamped = Math.max(0, Math.min(total - 1, Math.trunc(Number(idx) || 0)));
    currentIndex = clamped;
    const step = steps[clamped] || FALLBACK_TOUR_STEPS[0];
    const token = ++stepToken;

    clearPendingTimer();
    clearSpotlight();

    bar.hidden = false;
    bar.dataset.tourOpen = 'true';
    bar.dataset.tourStep = String(clamped + 1);

    counterEl.textContent = `${clamped + 1}/${total}`;
    titleEl.textContent = step.title || `第 ${clamped + 1} 步`;

    lookBox.replaceChildren(el('b', '', '👁 看哪里：'), String(step.lookAt ?? ''));
    pitfallBox.replaceChildren(el('b', '', '⚠ 防误读提示：'), String(step.pitfall ?? ''));

    const dotNodes = steps.map((s, dIdx) => {
      const dot = el('button', `gtb-dot${dIdx === clamped ? ' is-active' : ''}`, String(dIdx + 1));
      dot.type = 'button';
      dot.dataset.tourGoto = String(dIdx);
      dot.title = s?.title || `跳至第 ${dIdx + 1} 步`;
      dot.setAttribute('aria-label', `第 ${dIdx + 1} 步：${s?.title || ''}`);
      if (dIdx === clamped) dot.setAttribute('aria-current', 'step');
      dot.addEventListener('click', () => goTo(dIdx));
      return dot;
    });
    dotsWrap.replaceChildren(...dotNodes);

    btnPrev.disabled = clamped <= 0;
    const isLast = clamped >= total - 1;
    btnNext.disabled = isLast;
    btnNext.textContent = isLast ? `已至末步 (${total}/${total})` : '下一步 →';

    if (step.hash) {
      navigateToHash(step.hash, opts.onNavigate, doc);
    }

    // Immediate synchronous spotlight attempt + async retry after hashchange/showPage frame
    const appliedNow = applyTargetSpotlight(step.selector, token);
    if (!appliedNow || win?.requestAnimationFrame) {
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        applyTargetSpotlight(step.selector, token);
      }, 65);
    }

    return {
      open: true,
      index: currentIndex,
      total,
      step,
    };
  };

  function start(idx = 0) {
    open = true;
    // Also resolve async getModel() if it returns a Promise so tour upgrades smoothly
    if (typeof opts.getModel === 'function') {
      try {
        const maybePromise = opts.getModel();
        if (maybePromise && typeof maybePromise.then === 'function') {
          const capturedToken = stepToken + 1;
          maybePromise.then((resolved) => {
            if (open && resolved?.tourSteps?.length && stepToken === capturedToken) {
              opts = { ...opts, model: resolved };
              renderStep(currentIndex);
            }
          }).catch(() => {});
        }
      } catch {
        // Ignore
      }
    }
    return renderStep(idx);
  }

  function goTo(idx) {
    if (!open) open = true;
    return renderStep(idx);
  }

  function next() {
    if (!open) return start(0);
    const steps = resolveSteps();
    if (currentIndex >= steps.length - 1) {
      return {
        open,
        index: currentIndex,
        total: steps.length,
        step: steps[currentIndex],
      };
    }
    return renderStep(currentIndex + 1);
  }

  function prev() {
    if (!open) return start(0);
    if (currentIndex <= 0) {
      const steps = resolveSteps();
      return {
        open,
        index: 0,
        total: steps.length,
        step: steps[0],
      };
    }
    return renderStep(currentIndex - 1);
  }

  function stop() {
    open = false;
    stepToken++;
    clearPendingTimer();
    clearSpotlight();
    bar.hidden = true;
    bar.dataset.tourOpen = 'false';
    return { open: false, index: currentIndex };
  }

  function isOpen() {
    return open;
  }

  btnPrev.addEventListener('click', () => prev());
  btnNext.addEventListener('click', () => next());
  btnStop.addEventListener('click', () => stop());

  const onKeyDown = (ev) => {
    if (!open) return;
    const key = ev?.key;
    if (key === 'Escape') {
      ev.preventDefault?.();
      stop();
      return;
    }
    const tgt = ev?.target;
    const tag = String(tgt?.tagName || '').toUpperCase();
    const inEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tgt?.isContentEditable;
    if (inEditable) return;

    if (key === 'ArrowRight') {
      ev.preventDefault?.();
      next();
    } else if (key === 'ArrowLeft') {
      ev.preventDefault?.();
      prev();
    }
  };

  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('keydown', onKeyDown);
  }

  activeTourCleanup = () => {
    stop();
    if (typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('keydown', onKeyDown);
    }
    bar.remove?.();
  };

  return {
    bar,
    start,
    next,
    prev,
    goTo,
    stop,
    isOpen,
    getCurrentIndex: () => currentIndex,
    destroy: activeTourCleanup,
  };
}
