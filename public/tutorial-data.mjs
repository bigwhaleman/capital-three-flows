/**
 * V2.9 Slice A: Interactive Reading Guide, Live Worked Examples, Six Redline Pitfalls,
 * Plain-Language Glossary, Self-Test Quiz & Cross-Page Guided Tour Kernel.
 *
 * Pure ES Module — zero DOM / browser / Node I/O dependencies.
 * Works identically under '/' and '/editions/20261130-v29/' as well as headless Node QA.
 */
import { DEFAULT_DURATION, decomposeCustodySeries, buildCustodyBasket } from './custody-residual.mjs';
import { computeMinimumFeasibleCapacity, identifyIdent } from './ident-core.mjs';
import { config as buildEngineConfig, simulate as runEngineSimulation } from './engine.mjs';

export const TUTORIAL_META = Object.freeze({
  version: '2.9',
  edition: '20261130-v29',
  guideDoc: 'downloads/tutorial-guide-v29.md',
  storageKeyPrefix: 'tf_tutorial_v29_',
});

export const GLOSSARY_CATEGORIES = Object.freeze([
  '数据口径',
  '识别几何',
  '动力学模型',
  '核验机制',
]);

// Verified 2026-09 pinned snapshot & TIC Table 1 / Table 5 exact baseline constants (zero fabricated numbers)
const PINNED_TIC_TABLE1_SHA256 = 'a47fd809d67a2bb51ef86135916b0f52af84d2830a9c439c8a35ffdee332f7c8';

const FALLBACK_SNAPSHOT = Object.freeze({
  ticPeriod: '2026-09',
  generatedAt: '2026-11-29T20:28:33+00:00',
  worldNetTotal: 1867.07,
  worldOfficial: 383.92,
  worldPrivate: 1483.15,
  cnTotalNet: -75.03,
  cnEquityNet: -23.77,
  hkTotalNet: 125.06,
  durationYears: 5.2,
  cnhkHPrev: 8522.0,
  cnhkHCurr: 8131.0,
  cnhkDh: -391.0,
  cnDh: -268.0,
  hkDh: -123.0,
  cnTUst: -34.57,
  hkTUst: 90.54,
  cnhkTUst: 55.97,
  yPrev: 4.62,
  yCurr: 5.19,
  dyBp: 57.0,
  cnhkValuation: -252.59,
  cnhkResidual: -194.38,
  beResidual: 211.23,
  luResidual: 43.35,
  beluHubResidual: 254.58,
  broadDh: -249.0,
  broadTUst: 221.62,
  broadValuation: -530.82,
  broadResidual: 60.2,
  conflictAssumedNc: 20,
  conflictTol: 40,
  conflictCapUC: 400,
  conflictCapR: 450,
  conflictUsGap: 977.07,
  conflictHubGap: 907.07,
  capRMinExact: 903.535,
  capRMin: 903.54,
  minCombinedCap: 1827.07,
  sofr: 3.95,
  us10y: 4.94,
  cn10y: 1.6038,
  spreadBp: -333.6,
  h41Chg4w: -250.56,
  indirectSharePct: 57.63,
  loocvCoveragePct: 81.8,
  loocvHits: 27,
  loocvTotal: 33,
});

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);

const roundN = (v, digits = 2) => {
  if (!isFiniteNum(v)) return null;
  const f = 10 ** digits;
  const r = Math.round((v + Number.EPSILON * Math.sign(v || 1)) * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

const fmtNum = (v, digits = 2) => {
  if (!isFiniteNum(v)) return '—';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
};

const fmtSigned = (v, digits = 2) => {
  if (!isFiniteNum(v)) return '—';
  if (Math.abs(v) < 0.5 * 10 ** -digits) return (0).toFixed(digits);
  return `${v > 0 ? '+' : '-'}${fmtNum(Math.abs(v), digits)}`;
};

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

function findMetricValue(obs, sourceKey, metricId) {
  const src = obs?.sources?.[sourceKey];
  if (!src || src.status === 'stale' || src.status === 'unavailable') return null;
  const hit = Array.isArray(src.metrics) ? src.metrics.find((m) => m && m.id === metricId) : null;
  return isFiniteNum(hit?.value) ? hit.value : null;
}

function extractSectorBreakdown(obs, ticPeriod, worldNetTotal) {
  const tx = obs?.sources?.tic_transactions;
  const candidates = [
    Array.isArray(tx?.sector_history) ? tx.sector_history : null,
    Array.isArray(obs?.sector_history) ? obs.sector_history : null,
    Array.isArray(obs?.tic_sectors?.history) ? obs.tic_sectors.history : null,
  ].filter(Boolean);

  for (const list of candidates) {
    const row = ticPeriod ? list.find((r) => r?.period === ticPeriod) || list.at(-1) : list.at(-1);
    if (
      row &&
      isFiniteNum(row.official) &&
      isFiniteNum(row.nonofficial) &&
      (!isFiniteNum(worldNetTotal) || Math.abs(worldNetTotal - row.official - row.nonofficial) < 0.05)
    ) {
      return {
        official: roundN(row.official, 2),
        private: roundN(row.nonofficial, 2),
      };
    }
  }

  // Exact cryptographic match against pinned 2026-09 TIC Table 1 SHA-256 or null-arg fallback
  if (
    !obs ||
    (tx?.sha256 === PINNED_TIC_TABLE1_SHA256 &&
      ticPeriod === FALLBACK_SNAPSHOT.ticPeriod &&
      Math.abs(worldNetTotal - FALLBACK_SNAPSHOT.worldNetTotal) < 1e-6)
  ) {
    return {
      official: FALLBACK_SNAPSHOT.worldOfficial,
      private: FALLBACK_SNAPSHOT.worldPrivate,
    };
  }

  return { official: null, private: null };
}

function resolveCustodySnapshot(custodyData, targetPeriod) {
  if (!custodyData || typeof custodyData !== 'object') return null;
  const dur = isFiniteNum(custodyData.default_duration) ? custodyData.default_duration : DEFAULT_DURATION;
  try {
    const pickRow = (series) => {
      if (!Array.isArray(series) || !series.length) return null;
      if (targetPeriod) {
        const matched = series.find((r) => r?.period === targetPeriod);
        if (matched) return matched;
      }
      return series.at(-1);
    };

    const cnhkRaw = custodyData.baskets?.cnhk?.series;
    const beluRaw = custodyData.baskets?.cnhk_belu?.series;
    const cnhkSeries = Array.isArray(cnhkRaw) && cnhkRaw.length
      ? decomposeCustodySeries(cnhkRaw, dur)
      : buildCustodyBasket(custodyData.regions, ['cn', 'hk'], dur).series;
    const beluSeries = Array.isArray(beluRaw) && beluRaw.length
      ? decomposeCustodySeries(beluRaw, dur)
      : buildCustodyBasket(custodyData.regions, ['cn', 'hk', 'be', 'lu'], dur).series;

    const cnSeries = custodyData.regions?.cn?.series ? decomposeCustodySeries(custodyData.regions.cn.series, dur) : [];
    const hkSeries = custodyData.regions?.hk?.series ? decomposeCustodySeries(custodyData.regions.hk.series, dur) : [];
    const beSeries = custodyData.regions?.be?.series ? decomposeCustodySeries(custodyData.regions.be.series, dur) : [];
    const luSeries = custodyData.regions?.lu?.series ? decomposeCustodySeries(custodyData.regions.lu.series, dur) : [];

    const cnhkRow = pickRow(cnhkSeries);
    const beluRow = pickRow(beluSeries);
    if (!cnhkRow || !beluRow) return null;

    const p = cnhkRow.period;
    const cnRow = cnSeries.find((r) => r.period === p) || cnSeries.at(-1) || null;
    const hkRow = hkSeries.find((r) => r.period === p) || hkSeries.at(-1) || null;
    const beRow = beSeries.find((r) => r.period === p) || beSeries.at(-1) || null;
    const luRow = luSeries.find((r) => r.period === p) || luSeries.at(-1) || null;

    const beRes = isFiniteNum(beRow?.residual) ? beRow.residual : null;
    const luRes = isFiniteNum(luRow?.residual) ? luRow.residual : null;
    const beluHubRes = isFiniteNum(beRes) && isFiniteNum(luRes) ? beRes + luRes : null;

    return {
      period: p,
      durationYears: dur,
      cnhkHPrev: cnhkRow.h_prev,
      cnhkHCurr: cnhkRow.h_curr,
      cnhkDh: roundN(cnhkRow.dh, 2),
      cnDh: isFiniteNum(cnRow?.dh) ? roundN(cnRow.dh, 2) : FALLBACK_SNAPSHOT.cnDh,
      hkDh: isFiniteNum(hkRow?.dh) ? roundN(hkRow.dh, 2) : FALLBACK_SNAPSHOT.hkDh,
      cnTUst: isFiniteNum(cnRow?.t_ust) ? roundN(cnRow.t_ust, 2) : FALLBACK_SNAPSHOT.cnTUst,
      hkTUst: isFiniteNum(hkRow?.t_ust) ? roundN(hkRow.t_ust, 2) : FALLBACK_SNAPSHOT.hkTUst,
      cnhkTUst: roundN(cnhkRow.t_ust, 2),
      yPrev: isFiniteNum(cnhkRow.y_prev) ? cnhkRow.y_prev : FALLBACK_SNAPSHOT.yPrev,
      yCurr: isFiniteNum(cnhkRow.y_curr) ? cnhkRow.y_curr : FALLBACK_SNAPSHOT.yCurr,
      dyBp: roundN(cnhkRow.dy_bp, 1),
      cnhkValuation: roundN(cnhkRow.valuation, 2),
      cnhkResidual: roundN(cnhkRow.residual, 2),
      beResidual: isFiniteNum(beRes) ? roundN(beRes, 2) : FALLBACK_SNAPSHOT.beResidual,
      luResidual: isFiniteNum(luRes) ? roundN(luRes, 2) : FALLBACK_SNAPSHOT.luResidual,
      beluHubResidual: isFiniteNum(beluHubRes) ? roundN(beluHubRes, 2) : FALLBACK_SNAPSHOT.beluHubResidual,
      broadDh: roundN(beluRow.dh, 2),
      broadTUst: roundN(beluRow.t_ust, 2),
      broadValuation: roundN(beluRow.valuation, 2),
      broadResidual: roundN(beluRow.residual, 2),
    };
  } catch {
    return null;
  }
}

// Compute deterministic engine scenario anchor once (pure math, W0 = 100)
const ENGINE_ANCHORS = (() => {
  const cashRows = runEngineSimulation(buildEngineConfig('cash'));
  const repairRows = runEngineSimulation(buildEngineConfig('repair'));
  const c1 = cashRows[1];
  const r12 = repairRows[12];
  return Object.freeze({
    cashM1: Object.freeze({
      NU: roundN(c1.NU, 2),
      cashNet: roundN(c1.net[6], 2),
      NUSD: roundN(c1.NUSD, 2),
      J: roundN(c1.J, 2),
      NC: roundN(c1.NC, 2),
    }),
    repairM12: Object.freeze({
      NU: roundN(r12.NU, 2),
      cashNet: roundN(r12.net[6], 2),
      NUSD: roundN(r12.NUSD, 2),
      J: roundN(r12.J, 2),
      NC: roundN(r12.NC, 2),
    }),
  });
})();

function extractLiveContext(obs, custodyData) {
  const tx = obs?.sources?.tic_transactions;
  const txOk = tx && tx.status !== 'stale' && tx.status !== 'unavailable';
  const worldHist = txOk && Array.isArray(tx?.regions?.world?.history) ? tx.regions.world.history : [];
  const worldLast = worldHist.at(-1) || null;
  const cnLast = txOk && Array.isArray(tx?.regions?.cn?.history) ? tx.regions.cn.history.at(-1) : null;
  const hkLast = txOk && Array.isArray(tx?.regions?.hk?.history) ? tx.regions.hk.history.at(-1) : null;

  const custodyWorldLast = Array.isArray(custodyData?.regions?.world?.series)
    ? custodyData.regions.world.series.at(-1)
    : null;

  const ticPeriod =
    (typeof worldLast?.period === 'string' && worldLast.period) ||
    (txOk && typeof tx?.period === 'string' && tx.period) ||
    (typeof custodyData?.window?.end_period === 'string' && custodyData.window.end_period) ||
    FALLBACK_SNAPSHOT.ticPeriod;

  const generatedAt =
    (typeof obs?.generated_at === 'string' && obs.generated_at) ||
    (typeof custodyData?.generated_at === 'string' && custodyData.generated_at) ||
    FALLBACK_SNAPSHOT.generatedAt;

  const metricWorldTotal = findMetricValue(obs, 'tic_transactions', 'us_lt_net');
  const worldNetTotal = isFiniteNum(worldLast?.total)
    ? roundN(worldLast.total, 2)
    : isFiniteNum(metricWorldTotal)
      ? roundN(metricWorldTotal, 2)
      : isFiniteNum(custodyWorldLast?.t1_lt_total_net)
        ? roundN(custodyWorldLast.t1_lt_total_net, 2)
        : FALLBACK_SNAPSHOT.worldNetTotal;

  const sectors = extractSectorBreakdown(obs, ticPeriod, worldNetTotal);
  const cnTotalNet = isFiniteNum(cnLast?.total) ? roundN(cnLast.total, 2) : FALLBACK_SNAPSHOT.cnTotalNet;
  const cnEquityNet = isFiniteNum(cnLast?.equity) ? roundN(cnLast.equity, 2) : FALLBACK_SNAPSHOT.cnEquityNet;
  const hkTotalNet = isFiniteNum(hkLast?.total) ? roundN(hkLast.total, 2) : FALLBACK_SNAPSHOT.hkTotalNet;

  const custodySnap = resolveCustodySnapshot(custodyData, ticPeriod);
  const cust = custodySnap || FALLBACK_SNAPSHOT;

  // Dynamic conflict test & minimum feasible hub capacity (preset ④: nC=+20, tol=40, capUC=400, capR=450)
  const conflictInput = {
    mode: 'scenario',
    nU: worldNetTotal,
    nC: FALLBACK_SNAPSHOT.conflictAssumedNc,
    tol: FALLBACK_SNAPSHOT.conflictTol,
    capUC: FALLBACK_SNAPSHOT.conflictCapUC,
    capR: FALLBACK_SNAPSHOT.conflictCapR,
  };
  const mf = computeMinimumFeasibleCapacity(conflictInput);
  const identDiag = identifyIdent(conflictInput);
  const usViol = identDiag.constraints?.violated?.find((c) => c.key === 'usInflow' || c.key === 'usOutflow');
  const hubViol = identDiag.constraints?.violated?.find((c) => c.key === 'hubRelease' || c.key === 'hubAbsorb');

  const capRMinExact = isFiniteNum(mf?.min_capR_for_hub) ? mf.min_capR_for_hub : FALLBACK_SNAPSHOT.capRMinExact;
  const capRMin = roundN(capRMinExact, 2);
  const minCombinedCap = isFiniteNum(mf?.min_combined_cap_uc_r)
    ? roundN(mf.min_combined_cap_uc_r, 2)
    : FALLBACK_SNAPSHOT.minCombinedCap;
  const conflictUsGap = isFiniteNum(usViol?.gap) ? roundN(usViol.gap, 2) : FALLBACK_SNAPSHOT.conflictUsGap;
  const conflictHubGap = isFiniteNum(hubViol?.gap) ? roundN(hubViol.gap, 2) : FALLBACK_SNAPSHOT.conflictHubGap;

  const sofr = findMetricValue(obs, 'nyfed_sofr', 'sofr') ?? FALLBACK_SNAPSHOT.sofr;
  const us10y = findMetricValue(obs, 'us_treasury_yield', 'us_10y') ?? FALLBACK_SNAPSHOT.us10y;
  const cn10y = findMetricValue(obs, 'cn_gov_yield', 'cn_10y') ?? FALLBACK_SNAPSHOT.cn10y;
  const spreadBp = roundN((cn10y - us10y) * 100, 1);
  const h41Chg4w = findMetricValue(obs, 'fed_h41_custody', 'h41_custody_4w_chg') ?? FALLBACK_SNAPSHOT.h41Chg4w;
  const indirectSharePct =
    findMetricValue(obs, 'ust_auctions', 'ust_indirect_share') ?? FALLBACK_SNAPSHOT.indirectSharePct;

  const valNode = obs?.nowcast?.validation;
  const loocvCoveragePct = isFiniteNum(valNode?.ci80_empirical_coverage_pct)
    ? roundN(valNode.ci80_empirical_coverage_pct, 1)
    : FALLBACK_SNAPSHOT.loocvCoveragePct;
  const loocvHits = Number.isInteger(valNode?.ci80_hits) ? valNode.ci80_hits : FALLBACK_SNAPSHOT.loocvHits;
  const loocvTotal = Number.isInteger(valNode?.ci80_total) ? valNode.ci80_total : FALLBACK_SNAPSHOT.loocvTotal;

  return {
    ticPeriod,
    generatedAt,
    worldNetTotal,
    worldOfficial: sectors.official,
    worldPrivate: sectors.private,
    cnTotalNet,
    cnEquityNet,
    hkTotalNet,
    durationYears: cust.durationYears,
    cnhkHPrev: cust.cnhkHPrev,
    cnhkHCurr: cust.cnhkHCurr,
    cnhkDh: cust.cnhkDh,
    cnDh: cust.cnDh,
    hkDh: cust.hkDh,
    cnTUst: cust.cnTUst,
    hkTUst: cust.hkTUst,
    cnhkTUst: cust.cnhkTUst,
    yPrev: cust.yPrev,
    yCurr: cust.yCurr,
    dyBp: cust.dyBp,
    cnhkValuation: cust.cnhkValuation,
    cnhkResidual: cust.cnhkResidual,
    beResidual: cust.beResidual,
    luResidual: cust.luResidual,
    beluHubResidual: cust.beluHubResidual,
    broadDh: cust.broadDh,
    broadTUst: cust.broadTUst,
    broadValuation: cust.broadValuation,
    broadResidual: cust.broadResidual,
    conflictAssumedNc: FALLBACK_SNAPSHOT.conflictAssumedNc,
    conflictTol: FALLBACK_SNAPSHOT.conflictTol,
    conflictCapUC: FALLBACK_SNAPSHOT.conflictCapUC,
    conflictCapR: FALLBACK_SNAPSHOT.conflictCapR,
    conflictUsGap,
    conflictHubGap,
    capRMinExact,
    capRMin,
    minCombinedCap,
    sofr: roundN(sofr, 2),
    us10y: roundN(us10y, 2),
    cn10y: roundN(cn10y, 2),
    spreadBp,
    h41Chg4w: roundN(h41Chg4w, 2),
    indirectSharePct: roundN(indirectSharePct, 2),
    loocvCoveragePct,
    loocvHits,
    loocvTotal,
  };
}

const EPISTEMIC_LAYERS = Object.freeze([
  Object.freeze({
    id: 'observed',
    badge: '第 1 层 · 官方实测',
    title: '实线圆点：官方已披露实测（Observed Realizations）',
    visualCue: '连续实线 ＋ 实心圆点（附官方原表 SHA-256 校验码，无预测扇形）',
    sources:
      '美国财政部 TIC 表 1（长期证券月度净买卖）、TIC 表 5（月末国债存量）、中国外管局（SAFE）季度 BOP 与月度代客涉外收付、纽约联储 SOFR、财政部收益率曲线、欧央行参考汇率、Cboe VIX',
    canProve:
      '确证已披露统计期内单侧长期证券已交割净买卖规模、官方/非官方主体分项、月末名义托管存量及日频利率汇率环境。',
    cannotProve:
      '单侧净额不能穿透最终受益人国籍或锁定中美双边直连流向 J_UC；月末存量涨跌（表 5）不等于当月净买卖（表 1）。',
    targetHash: '#observed?panel=ledger',
    targetLabel: '去「真实资金账 · 双侧证据账」核查官方实测 →',
  }),
  Object.freeze({
    id: 'bridge',
    badge: '第 2 层 · 高频桥接与封存预测',
    title: '虚线扇形：高频桥接估算 ＋ SHA-256 封存预测账（Bridge & Sealed Ledger）',
    visualCue: '虚线 ＋ 空心圆点 ＋ 80% 留一法（LOOCV）预测区间半透明扇形带',
    sources:
      '纽约联储 H.4.1 周报外国官方托管美债（滞后约 3 天）＋ 美国财政部附息国债（Note/Bond）拍卖获配数据 ＋ 14 条递归 SHA-256 哈希链预测账',
    canProve:
      '在 TIC 正式月报滞后约 49 天的空窗期内，给出全球外资长期证券净买与官方美债存量的条件区间估算，并事前冻结预测值待首发实测核验。',
    cannotProve:
      '绝不等同于已发生官方成交额；因底层周报与拍卖无国别明细，绝不能拆分出中国内地或香港近月单月估算值；LOOCV 回测覆盖率不是未来样本外胜率。',
    targetHash: '#overview?panel=nowcast',
    targetLabel: '去「今日看板 · 近月高频估算」对照实线与虚线 →',
  }),
  Object.freeze({
    id: 'scenario',
    badge: '第 3 层 · 条件推演与识别几何',
    title: '工作台曲线与相图：给定假设下的条件演化与几何边界（Scenario & Partial ID）',
    visualCue: '七资产工作台多色演化曲线（青色持续回流窗）＋ (n_C, capR) 四分区矢量可识别相图',
    sources:
      'V2.5 七资产二阶守恒耦合微分方程（W0=100 指数点）＋ 三区域流量守恒线性规划求解器（identifyBounds）与临界中转容量解析反推（capR*）',
    canProve:
      '严格证明给定利差修复、现金冲击或通道上限假设下的非线性演化路径，区分“卖美股留存美元现金池”与“实质跨出美元池”，并反推锁定流向所需的临界中转容量 capR*。',
    cannotProve:
      '工作台横轴第 1–36 个月是条件机制步长，绝非现实日历月份点预测；相图中的情景拾取点是反事实试算，绝不替代缺失的中国侧同口径月度实测。',
    targetHash: '#model?panel=simulator',
    targetLabel: '去「模型工作台 · 耦合仿真」检验条件演化 →',
  }),
]);

const ROUTES = Object.freeze([
  Object.freeze({
    id: 'quick3',
    role: '宏观读者 / 决策速览',
    duration: '3 分钟',
    title: '3 分钟速览路线：先抓核心结论与汇报底稿',
    subtitle: '无需推导公式，4 步分清“最新实测买了多少、近两月怎么估、当前卡在哪个条件、如何一键打印汇报”',
    steps: Object.freeze([
      Object.freeze({
        id: 'quick3-step1',
        stepNo: 1,
        title: '先读流量、流向、流速三张总答卷',
        whatToLookAt:
          '在首屏「1 流量、流向与流速」三张卡片中，先看 TIC 表 1 最新月全球净买总额及官方/私人拆分，再看流向卡的“不能判向”标签与流速卡的月度净配置强度。',
        takeaway:
          '流量有精确月度实测（如 2026-09 全球净买 +1,867.07 亿美元），但单侧数据无法锁定双边流向，净配置强度也不是市场毛换手率。',
        avoidPitfall: '切勿把“全球外资净买美国证券”误读为“中国单月流向美国的资金规模”。',
        hash: '#overview?panel=cards',
        panelLabel: '01 今日看板 · 流量/流向/流速三卡',
      }),
      Object.freeze({
        id: 'quick3-step2',
        stepNo: 2,
        title: '分辨实线官方实测与虚线 80% 桥接扇形',
        whatToLookAt:
          '下滑至「2 已披露交易与近月估算」，对照左图（长期证券净买卖）和右图（外国官方美债存量）末尾两段虚线空心点及 80% 预测带。',
        takeaway:
          '实线圆点是财政部已交割月报，虚线扇形是用联储 H.4.1 周度托管与国债拍卖桥接出的近月估算区间，用来弥补约 49 天披露时滞。',
        avoidPitfall: 'H.4.1 周度托管回落只表述为“托管余额减少”，绝不外推为“外国央行抛售并缩短久期”。',
        hash: '#overview?panel=nowcast',
        panelLabel: '01 今日看板 · 已披露交易与近月估算',
      }),
      Object.freeze({
        id: 'quick3-step3',
        stepNo: 3,
        title: '扫一眼六项宏观观察条件亮灯状态',
        whatToLookAt:
          '查看「3 影响跨境配置的六项观察条件」：核对中美 10Y 名义利差、纽约联储 SOFR、人民币汇率、官方存量月差、私人净买与 VIX 各处于达标、观察还是未松动。',
        takeaway:
          '直观定位当前高息美元现金锚（如 SOFR 3.95%）与负利差（-333.6bp）如何构成跨境再配置的现实门槛。',
        avoidPitfall: '六项观察线是公开机制参考标尺，达标项数不等于资本回流的统计概率或自动交易信号。',
        hash: '#overview?panel=checklist',
        panelLabel: '01 今日看板 · 六项宏观观察条件',
      }),
      Object.freeze({
        id: 'quick3-step4',
        stepNo: 4,
        title: '进入精简汇报页复制引用或打印一屏备忘',
        whatToLookAt:
          '切换到「02 精简汇报版」，审阅浓缩为一屏的实测、估算、识别边界与 SHA-256 指纹摘要，可点「复制标准引用」或「打印 / 导出 PDF」。',
        takeaway:
          '所有汇报结论均自动附带快照生成时间、64 位 SHA-256 校验码与永久封存链接，确保离站引用可逐字复核。',
        avoidPitfall: '引用时请保留固定快照链接（?snapshot=），避免后续月报更新导致历史汇报数字漂移。',
        hash: '#brief',
        panelLabel: '02 精简汇报版 · 一屏汇报与打印视图',
      }),
    ]),
  }),
  Object.freeze({
    id: 'analyst10',
    role: '买方 / 卖方宏观研究员',
    duration: '10 分钟',
    title: '10 分钟研究员核查路线：穿透存量重估、离岸托管与双侧账本',
    subtitle: '聚焦宏观研报最常踩坑的四大对账现场：中美异口径分账、美债重估剥离、部分识别边界与前瞻预测账',
    steps: Object.freeze([
      Object.freeze({
        id: 'analyst10-step1',
        stepNo: 1,
        title: '核对美国主体分项与中国侧双口径证据账',
        whatToLookAt:
          '进入「04 真实资金账 · 美国主体与中国侧证据账」，对比美国 TIC 月度官方/私人净买卖、中国 SAFE 季度 BOP 证券投资与月度银行代客涉外收付款。',
        takeaway:
          '中美两侧统计在采样频率（月 vs 季）与管辖原则（首次跨境对手/托管地 vs 居民身份）上根本不同，分列展示才能守住证据底线。',
        avoidPitfall: '严禁把中国季度 BOP 证券投资除以 3 去和美国月度 TIC 表 1 强行相减凑“双边净流”。',
        hash: '#observed?panel=ledger',
        panelLabel: '04 真实资金账 · 美国主体与中国侧证据账',
      }),
      Object.freeze({
        id: 'analyst10-step2',
        stepNo: 2,
        title: '剥离美债久期重估，检验中港与比卢托管镜像',
        whatToLookAt:
          '在「托管估值剥离残差与广义托管篮子对账」面板，对比「中港合计」与「中港+比卢篮子」，拖动有效久期滑块（3.0–7.0 年）观察三色柱体变化。',
        takeaway:
          '2026-09 中港存量降幅（-391 亿）主要由收益率上行 +57bp 引发的价格重估（-252.59 亿）解释，表 1 长债实为净买 +55.97 亿；并入比卢后残差转正（+60.20 亿）。',
        avoidPitfall: '剥离残差 R(D) 同时包含短债 T-Bills 滚续与跨托管行迁移，是异动线索而非单一主权账户买卖实锤。',
        hash: '#observed?panel=custody-residual',
        panelLabel: '04 真实资金账 · 托管估值剥离与广义篮子',
      }),
      Object.freeze({
        id: 'analyst10-step3',
        stepNo: 3,
        title: '实操双边“部分识别”双轨入口（实测 vs 情景）',
        whatToLookAt:
          '在「双边流向部分识别边界计算器」先点「① 代入最新美国净额」看单侧实测态，再点「④ 实测+假设冲突检验」查看精确违约缺口与最小可行容量提示。',
        takeaway:
          '实测 +1,867.07 亿绝不静默截断为滑块上限；窄通道假设触发“约束不可行”，恰恰从数学上证明离岸枢纽单腿中转容量必不低于 903.54 亿美元/月。',
        avoidPitfall: '切勿在缺少中国侧同口径月度 n_C 时填入默认值 0，也不要把情景演示区间当成官方实测结果。',
        hash: '#observed?panel=identify',
        panelLabel: '04 真实资金账 · 双边部分识别边界计算器',
      }),
      Object.freeze({
        id: 'analyst10-step4',
        stepNo: 4,
        title: '审查事前封存的前瞻预测账与首发核验契约',
        whatToLookAt:
          '回到「01 今日看板 · 当时怎么估，后来怎么验」，检查 14 条 SHA-256 哈希链预测记录、两项朴素对比基准（上期平移 / 同口径均值）及待验状态。',
        takeaway:
          '预测在官方月报发布前已带时间戳与源哈希封存；只有同口径首发值落地后才开启计分，杜绝事后改口或混入修订值。',
        avoidPitfall: '在 2026-10 首发值（预计 12 月中旬公布）落地前，已核验期数严格为 n=0，绝不提前计算样本外胜率。',
        hash: '#overview?panel=forecast',
        panelLabel: '01 今日看板 · 可封存前瞻预测账',
      }),
    ]),
  }),
  Object.freeze({
    id: 'quant15',
    role: '量化研究员 / 审计复现者',
    duration: '15 分钟',
    title: '15 分钟量化复现路线：审阅相图几何、耦合微分方程与字节级封存',
    subtitle: '深入核查 LP 可识别相图解析折线、七资产 RK2 守恒矩阵、岭回归桥接约束与不可变版本归档',
    steps: Object.freeze([
      Object.freeze({
        id: 'quant15-step1',
        stepNo: 1,
        title: '在 (n_C, capR) 二维可识别相图检视解析边界与 capR*',
        whatToLookAt:
          '定位至 `#id-phase-root` 二维相图，观察四分区色块（锁定 C→U / 锁定 U→C / 跨零未识别 / 容量不可行）、可行边界折线及临界值 capR*，并用方向键或点击格点探针试算。',
        takeaway:
          '3,072 个网格点逐点调用 `identifyBounds` 求解器并与 11 条仿射直线解析交点精确咬合；实测态仅画水平切片线，绝不伪造中国侧圆点。',
        avoidPitfall: '当 `capR ≥ capR*` 时可行集内存在 `J_UC = 0` 的纯中转网络解，此时任何点估计流向都是过度识别假象。',
        hash: '#observed?panel=ident-phase',
        panelLabel: '04 真实资金账 · (n_C, capR) 二维可识别相图',
      }),
      Object.freeze({
        id: 'quant15-step2',
        stepNo: 2,
        title: '在七资产工作台对比字典序强售与广义美元池 N_USD',
        whatToLookAt:
          '进入「03 模型工作台」，依次切换「回报修复加快」与「美元现金挤兑」，切换主图顶部标签查看「流向与美元池 / 股债分项 / 换仓总流量 / 主动被动流速」。',
        takeaway:
          '模型以字典序优先满足现金短缺强售（`v_forced`），再做边际回报配置（`v_vol`），严格分离直连净流 `J` 与广义美元净吸收 `N_USD = N_U + n_$`。',
        avoidPitfall: '工作台所有参数均为显式情景输入（基准资金池 W0=100 指数点），横轴第 N 个月不是日历时间序列回归预测。',
        hash: '#model?panel=simulator',
        panelLabel: '03 模型工作台 · 七资产耦合仿真主图',
      }),
      Object.freeze({
        id: 'quant15-step3',
        stepNo: 3,
        title: '核查六组核心数学方程与双支柱高频桥接规范',
        whatToLookAt:
          '打开「05 原理与说明 · 可复算核心方程骨架」，逐条核对二阶保正 Heun (RK2) 积分、网络三角不等式摩擦成本（`c_ik + c_kj ≥ c_ij`）及 LP 精确上下界公式。',
        takeaway:
          '跨境摩擦对全部境外资产桶进入中资桶统一适用，彻底堵死借道美元现金绕费的套利漏洞；步长折半数值误差小于 0.002 指数点。',
        avoidPitfall: '桥接模型中拍卖 Indirect Bidders 采用非负单调岭回归仅作总量因子，切勿将其回归权重解释为主权央行认购份额。',
        hash: '#method?panel=equations',
        panelLabel: '05 原理与说明 · 核心方程骨架与桥接说明',
      }),
      Object.freeze({
        id: 'quant15-step4',
        stepNo: 4,
        title: '验证不可变数据快照（SHA-256）与离线复算脚本',
        whatToLookAt:
          '滚动至「05 原理与说明 · 版本演进档案与不可变快照对账」，核验当前快照 SHA-256 指纹与预测哈希链，下载 CSV / 带 SHA-256 元数据 JSON 或方法论文档做本地复算。',
        takeaway:
          '主站轻量化仅保留当前线上版界面，同时完整保留 `data/vintages/` 不可变观测快照、原始 `.gz` 证据包与 `forecast-ledger.json` 哈希链，支持完全离线审计。',
        avoidPitfall: '切勿把界面或交互模块升级（UI 版本号）当作底层动力学或高频桥接预测算法的改口重算。',
        hash: '#method?panel=archive',
        panelLabel: '05 原理与说明 · 版本演进档案与快照核验',
      }),
    ]),
  }),
]);

function buildWorkedExamples(ctx) {
  const { cashM1, repairM12 } = ENGINE_ANCHORS;
  const durLabel = fmtNum(ctx.durationYears, 1);

  return [
    {
      id: 'custody-vs-sale',
      badge: `案例 01 · ${ctx.ticPeriod} 托管与估值拆解`,
      title: '为什么「美债托管存量下降」≠「央行抛售美债」？',
      question: `${ctx.ticPeriod} 中国内地与香港名义美债月末存量合计环比减少 ${fmtNum(Math.abs(ctx.cnhkDh), 2)} 亿美元（内地 ${fmtSigned(ctx.cnDh, 1)} / 香港 ${fmtSigned(ctx.hkDh, 1)} 亿），为什么不能据此得出“中资或央行大举抛售美债”？`,
      formulaOrRule:
        '月度存量三元会计恒等式：ΔH_{i,t} ≡ T^{UST}_{i,t} + V_{i,t}(D_eff) + R_{i,t}(D_eff)，其中久期重估 V_{i,t}(D) = −D × (Δy_t / 100) × H_{i,t-1}',
      liveBreakdown: [
        {
          label: `${ctx.ticPeriod} 中港美债名义存量月变动 ΔH（TIC 表 5）`,
          value: fmtSigned(ctx.cnhkDh, 2),
          unit: '亿美元',
          note: `月末全口径美债存量由 ${fmtNum(ctx.cnhkHPrev, 1)} 亿变为 ${fmtNum(ctx.cnhkHCurr, 1)} 亿（含长期附息债与短期国库券 T-Bills）`,
        },
        {
          label: `${ctx.ticPeriod} 中港长期美债净买卖 T_UST（TIC 表 1）`,
          value: fmtSigned(ctx.cnhkTUst, 2),
          unit: '亿美元',
          note: `已交割长期国债实际为净买入（内地 ${fmtSigned(ctx.cnTUst, 2)} 亿 ＋ 香港 ${fmtSigned(ctx.hkTUst, 2)} 亿），方向与存量变动完全相反`,
        },
        {
          label: `收益率上行久期重估 V(D_eff = ${durLabel} 年)`,
          value: fmtSigned(ctx.cnhkValuation, 2),
          unit: '亿美元',
          note: `中端美债基准收益率单月上行 +${fmtNum(ctx.dyBp, 0)}bp（${fmtNum(ctx.yPrev, 2)}% → ${fmtNum(ctx.yCurr, 2)}%），账面市值重估解释了逾六成存量降幅`,
        },
        {
          label: `中港估值剥离残差 R_cnhk(D_eff = ${durLabel} 年)`,
          value: fmtSigned(ctx.cnhkResidual, 2),
          unit: '亿美元',
          note: 'ΔH − T_UST − V(D_eff)：混合了短期 T-Bills 到期不续、真实久期偏离与跨托管机构迁移',
        },
        {
          label: '比利时 Euroclear ＋ 卢森堡 Clearstream 同期残差',
          value: fmtSigned(ctx.beluHubResidual, 2),
          unit: '亿美元',
          note: `欧洲两大国际中央证券存管枢纽残差同步正增（比利时 ${fmtSigned(ctx.beResidual, 2)} 亿、卢森堡 ${fmtSigned(ctx.luResidual, 2)} 亿）`,
        },
        {
          label: '中港＋比卢广义托管篮子合并残差 R_broad',
          value: fmtSigned(ctx.broadResidual, 2),
          unit: '亿美元',
          note: `四地合并后 ΔH=${fmtSigned(ctx.broadDh, 2)}、净买 ${fmtSigned(ctx.broadTUst, 2)}、重估 ${fmtSigned(ctx.broadValuation, 2)}，残差由负转正，呈跨中心重分配镜像线索`,
        },
      ],
      rightReading: `先核对 TIC 表 1 长期美债实际净交易（${ctx.ticPeriod} 中港合计实为净买入 ${fmtSigned(ctx.cnhkTUst, 2)} 亿美元），再剥离美债收益率上行 +${fmtNum(ctx.dyBp, 0)}bp 带来的久期市值重估（${fmtSigned(ctx.cnhkValuation, 2)} 亿美元）；剩余残差（${fmtSigned(ctx.cnhkResidual, 2)} 亿）与比卢欧洲托管枢纽正向残差（${fmtSigned(ctx.beluHubResidual, 2)} 亿）合并后转正至 ${fmtSigned(ctx.broadResidual, 2)} 亿美元，仅能作为短债滚续或跨托管地迁移线索，绝不指认为央行抛售。`,
      wrongReading:
        '只看 TIC 表 5 月末持仓环比下降或纽约联储 H.4.1 周度托管余额减少，未扣减债券跌价重估也未核对表 1 净交易与离岸托管中心，便直接断言“央行当月抛售近 400 亿美元美债并缩短久期”。',
      verifyHash: '#observed?panel=custody-residual',
      verifyLabel: '去「托管估值剥离与广义篮子」面板实操核对 →',
    },
    {
      id: 'aggregate-vs-bilateral',
      badge: `案例 02 · ${ctx.ticPeriod} 双边识别与反推`,
      title: `为什么美国净流入 ${fmtSigned(ctx.worldNetTotal, 2)} 亿不能直接算出「中国流向美国多少」？`,
      question: `美国财政部 TIC 表 1 披露 ${ctx.ticPeriod} 全球外国居民净买入美国长期证券 ${fmtSigned(ctx.worldNetTotal, 2)} 亿美元，为什么既不能直接当作中美双边净流 J_UC，也不能拿中国季度 BOP 除以 3 相减？而「约束不可行」又能反推出什么硬结论？`,
      formulaOrRule:
        '三区域守恒：n_U = f_CU + f_RU − f_UC − f_UR，n_C = f_UC + f_RC − f_CU − f_CR；可行充要条件要求 |n_U + n_C| ≤ 2(capR + δ) 且 |n_U| − δ ≤ capUC + capR',
      liveBreakdown: [
        {
          label: `${ctx.ticPeriod} 美国侧长期证券全球净流 n_U`,
          value: fmtSigned(ctx.worldNetTotal, 2),
          unit: '亿美元/月',
          note: isFiniteNum(ctx.worldOfficial) && isFiniteNum(ctx.worldPrivate)
            ? `TIC 表 1 全球合计（外国官方 ${fmtSigned(ctx.worldOfficial, 2)} 亿 ＋ 外国私人 ${fmtSigned(ctx.worldPrivate, 2)} 亿），原值保留绝不静默截断`
            : 'TIC 表 1 外国居民净买卖全球合计，原值精确保留绝不静默截断',
        },
        {
          label: `${ctx.ticPeriod} TIC「中国内地 / 香港」行净买卖`,
          value: `${fmtSigned(ctx.cnTotalNet, 2)} / ${fmtSigned(ctx.hkTotalNet, 2)}`,
          unit: '亿美元/月',
          note: '按首次跨境交易对手/托管地统计谁买卖美国证券，属单侧子通道，不等于中国吸收全球外资净流 n_C',
        },
        {
          label: '中国侧同期同口径月度净流 n_C',
          value: '缺可比月度实测',
          unit: '单侧不判向',
          note: 'SAFE 国际收支证券投资为季度且按居民口径统计，严禁把季度数除以 3 去拼凑月度 TIC 横向相减',
        },
        {
          label: `窄通道冲突检验（n_C=+${ctx.conflictAssumedNc}, δ=${ctx.conflictTol}, capUC=${ctx.conflictCapUC}, capR=${ctx.conflictCapR}）`,
          value: '约束不可行',
          unit: `缺口 ${fmtNum(ctx.conflictUsGap, 2)} / ${fmtNum(ctx.conflictHubGap, 2)} 亿`,
          note: `美国流入超限 ${fmtNum(ctx.conflictUsGap, 2)} 亿（n_U−δ=${fmtNum(ctx.minCombinedCap, 2)} > 850），第三地双腿净释放超限 ${fmtNum(ctx.conflictHubGap, 2)} 亿`,
        },
        {
          label: '证伪窄通道后反推的最小中转上限 capR_min',
          value: `≥ ${fmtNum(ctx.capRMin, 2)}`,
          unit: '亿美元/月/腿',
          note: `由枢纽守恒 |n_U + n_C|/2 − δ = ${fmtNum(ctx.capRMinExact, 3)} 亿精确反推（仅调大直连 capUC 无法消除此缺口，且需 capUC+capR ≥ ${fmtNum(ctx.minCombinedCap, 2)} 亿）`,
        },
      ],
      rightReading: `真实观测下因中国侧缺少同口径月度 n_C，严格结论是“不能判向”；若把实测 n_U = ${fmtSigned(ctx.worldNetTotal, 2)} 亿不加截断代入「④ 实测+假设冲突检验」（假设 n_C=+20, δ=40, capUC=400, capR=450），系统诚实报告“约束不可行”，从数学上证伪窄通道假设，并精确反推出离岸与现金池单腿中转容量至少需 capR ≥ ${fmtNum(ctx.capRMin, 2)} 亿美元/月。`,
      wrongReading:
        '把中国季度 BOP 证券投资除以 3 充当月度 n_C 与美国 TIC 对减算出“双边流向点估计”，或为迎合滑块范围将 +1,867.07 亿静默截断为 +600 亿从而伪造出假可行区间。',
      verifyHash: '#observed?panel=ident-phase',
      verifyLabel: '去「部分识别计算器与二维相图」点 ④ 冲突检验核对 →',
    },
    {
      id: 'de-equity-vs-repatriation',
      badge: '案例 03 · 直连换仓 vs 广义美元池',
      title: '为什么「减持美股」≠「资金回流中国」？',
      question: `当市场波动抬升或单一账户净卖出美股（如 ${ctx.ticPeriod} TIC 内地行美股净买为 ${fmtSigned(ctx.cnEquityNet, 2)} 亿美元）时，为什么资金往往停留在高息美元现金池形成“假逆转”，而不是立即跨出美元体系回流中国？`,
      formulaOrRule:
        '广义美元池净吸收：N_USD ≡ N_U + n_$ = (n_Ue + n_Ub) + n_$；中美直连净流：J = J_e + J_b + J_cross（仅当 N_USD < 0 且 J > 0 持续跨过摩擦门槛才构成实质出池回流）',
      liveBreakdown: [
        {
          label: '当期美元隔夜融资利率 SOFR（现金套息锚）',
          value: `${fmtNum(ctx.sofr, 2)}%`,
          unit: '年化利率',
          note: '高于 3.00% 经验松动观察线，使美元货币基金与短端现金具备强票息虹吸力',
        },
        {
          label: '当期中美 10Y 国债名义利差（中债 − 美债）',
          value: fmtSigned(ctx.spreadBp, 1),
          unit: '基点 (bp)',
          note: `中债 10Y（${fmtNum(ctx.cn10y, 2)}%）低于美债 10Y（${fmtNum(ctx.us10y, 2)}%），未套保利差与退出折价共同构成跨境门槛`,
        },
        {
          label: '工作台「美元现金挤兑」首月：美股债净流 N_U vs 美元现金 n_$',
          value: `${fmtSigned(cashM1.NU, 2)} / ${fmtSigned(cashM1.cashNet, 2)}`,
          unit: '指数点/月',
          note: '字典序优先强售美股美债换取流动性（N_U < 0），但变现资金全部涌入美元现金池（n_$ > 0）',
        },
        {
          label: '「美元现金挤兑」首月：广义美元池 N_USD vs 中美直连 J',
          value: `${fmtSigned(cashM1.NUSD, 2)} / ${fmtSigned(cashM1.J, 2)}`,
          unit: '指数点/月',
          note: `广义美元体系净虹吸 ${fmtSigned(cashM1.NUSD, 2)} 点，中美直连 J=${fmtSigned(cashM1.J, 2)}、中资净流 N_C=${fmtSigned(cashM1.NC, 2)}，属典型避险囤现而非回流`,
        },
        {
          label: '对比「回报修复加快」第 12 步：广义美元池 N_USD vs 直连 J',
          value: `${fmtSigned(repairM12.NUSD, 2)} / ${fmtSigned(repairM12.J, 2)}`,
          unit: '指数点/月',
          note: `仅当回报差转正且现金紧缩缓释后，N_USD 转负（${fmtSigned(repairM12.NUSD, 2)}）且 J 转正（${fmtSigned(repairM12.J, 2)}，N_C=${fmtSigned(repairM12.NC, 2)}），才发生实质出池再配置`,
        },
      ],
      rightReading:
        '必须同时追踪美国风险证券净流 N_U、美元现金池变动 n_$ 与中美直连净流 J：在高息紧缩或流动性冲击下，减持美股的资金往往退入高息美元现金池避险（N_U < 0 但 N_USD = N_U + n_$ > 0，J ≤ 0）；只有越过跨境摩擦门槛使 N_USD < 0 且 J > 0 持续成立，才是真正离开美元池回流中国。',
      wrongReading:
        '一看到美股回调、VIX 抬升或某月美股分项出现净卖出，就忽略近 4% 的美元隔夜现金利率与广义美元池吸收，直接宣布“全球资金撤出美元体系大举回流新兴市场/中国”。',
      verifyHash: '#model?panel=simulator',
      verifyLabel: '去「03 模型工作台」切换现金挤兑与回报修复对比 →',
    },
  ];
}

function buildPitfalls(ctx) {
  return [
    {
      id: 'pitfall-h41-custody',
      wrong: `看到纽约联储 H.4.1 周报外国官方托管美债近 4 周变动 ${fmtSigned(ctx.h41Chg4w, 2)} 亿美元，直接写“外国央行大举抛售美债并主动缩短组合久期”。`,
      right: '严格按观测事实表述为“纽约联储外国官方托管账户余额下降（或减少）”，绝不外推为净卖出或缩短久期。',
      reason:
        'H.4.1 周报（RESH4FG_N.WW）仅统计存放在纽约联储托管账户的名义证券余额，不披露久期结构，也无法区分二级市场主动卖出、短期国库券到期不续作，或官方机构将证券转托管至商业银行/欧洲清算中心（Euroclear/Clearstream）。',
      verifyHash: '#overview?panel=nowcast',
      verifyLabel: '去「今日看板 · 近月估算与 H.4.1 桥接」核对表述 →',
    },
    {
      id: 'pitfall-indirect-bidders',
      wrong: `把美债附息拍卖 Indirect Bidders（间接投标人获配占比 ${fmtNum(ctx.indirectSharePct, 2)}%）直接等同于“外国央行认购比例”或“某单一国家买盘”。`,
      right: '明确标注 Indirect Bidders 为一级市场认购渠道分类（非国籍分类，包含离岸私人资管、对冲基金及经由纽约联储递交的官方指令），仅作全球外资需求高频代理因子。',
      reason:
        '美国财政部拍卖规则按竞标递交管道划分 Direct / Indirect / Primary Dealers，并不按最终投资者国籍或官方/私人属性穿透统计，甚至部分经由海外分支递交的私人机构指令同样计入 Indirect Bidders。',
      verifyHash: '#method?panel=bridge',
      verifyLabel: '去「原理与说明 · 高频桥接双支柱」查看拍卖口径 →',
    },
    {
      id: 'pitfall-country-nowcast',
      wrong: '在「04 真实资金账」把投资者地区切到“中国内地”或“中国香港”后，认为近两月没有虚线是数据漏抓，试图按历史占比拆分出中国近月单月净买估算值。',
      right: '切换至中国内地或香港后近月虚线自动关闭，是本站严守的“分国别诚实边界”，绝不伪造任何分国别单月桥接点估计。',
      reason:
        '高频桥接依赖的纽约联储 H.4.1 托管周报与财政部国债拍卖均只公布全球外国投资者合计口径，完全不披露国别明细；强行按固定比例分摊会在最敏感的地缘配置问题上制造假数据。',
      verifyHash: '#observed?panel=flows',
      verifyLabel: '去「04 真实资金账 · 月度净买卖图」切换地区实测 →',
    },
    {
      id: 'pitfall-bop-divide-by-3',
      wrong: '为了填补中国侧月度证券流缺口，把国家外汇管理局（SAFE）公布的季度国际收支（BOP）证券投资净额除以 3，再与美国月度 TIC 表 1 对减求双边流量。',
      right: '将中国季度 BOP 证券投资、月度银行代客涉外收付款与美国月度 TIC 表 1 独立分列对照，缺失同口径月度 n_C 时明确标示“不能判向”。',
      reason:
        '季度数除以 3 会抹平月内剧烈折返并凭空捏造单月方差；更重要的是，SAFE BOP 按居民/非居民资产负债原则统计全口径证券投资，银行代客涉外收付款为全口径跨境资金收付，而 TIC 表 1 按美国首次跨境对手统计长期证券交易，三者分母与边界根本不可横向相减。',
      verifyHash: '#observed?panel=ledger',
      verifyLabel: '去「04 真实资金账 · 双侧证据账」对比中美原表 →',
    },
    {
      id: 'pitfall-loocv-winrate',
      wrong: `把高频桥接模型留一法（LOOCV）80% 预测区间历史覆盖率（早期快照 78.8%、当期 ${ctx.loocvTotal} 个重叠月回验 ${fmtNum(ctx.loocvCoveragePct, 1)}%）宣传为“未来下月预测准确率/胜率已达八成”。`,
      right: `严格区分样本内交叉验证与样本外前瞻核验：LOOCV 覆盖率（78.8% / ${fmtNum(ctx.loocvCoveragePct, 1)}%）仅刻画历史回测校准误差，真实前瞻表现只以 SHA-256 封存预测账核对同口径首发值（无首发值绝不算胜率，当前严格记为待验 n=0）。`,
      reason:
        '留一法（LOOCV）虽然逐月留出单点回测，但模型结构与收缩系数仍在完整历史窗口上设定；唯有事前通过 SHA-256 哈希链锁死预测点位、事后仅对照财政部同口径首次公布值（后续修订另列），才能杜绝前视偏差与事后改口。',
      verifyHash: '#overview?panel=forecast',
      verifyLabel: '去「今日看板 · 可封存预测账」核验待验规则 →',
    },
    {
      id: 'pitfall-model-calendar',
      wrong: '在「03 模型工作台」看到某情景下第 8 个月出现青色持续回流窗口，就对外宣称“模型预测现实日历 8 个月后外资必定向中国净回流”。',
      right: '工作台横轴第 N 个月（t = 0..36）是给定假设参数下的“条件推演步长”（基准资产池 W0=100 指数点），用于测试机制临界条件而非预测现实日历月份。',
      reason:
        '耦合动力学引擎并非时间序列外推拟合器，而是回答“假如远端回报差按时间常数 τ 修复、或突发美元现金挤兑，七类资产受摩擦与流动性分层约束将如何演化”的反事实实验室；现实日历何时触发取决于真实宏观条件何时达标。',
      verifyHash: '#model?panel=simulator',
      verifyLabel: '去「03 模型工作台」查看推演月份横轴说明 →',
    },
  ];
}

const GLOSSARY_ITEMS = Object.freeze([
  Object.freeze({
    id: 'tic-t1-vs-t5',
    term: 'TIC 表 1（净买卖流量）vs TIC 表 5（月末持仓存量）',
    category: '数据口径',
    plain:
      '表 1 记录当月“真金白银净买了多少长期证券”（流量），表 5 记录月末“账上还剩多少美债市值”（存量，且多了短期国库券）。债价下跌会让表 5 存量缩水，哪怕当月表 1 其实在净买入。',
    rigor:
      'TIC Table 1（slt_table1.txt）按百万美元统计外国居民对美国长期证券（附息国债、机构债、企业债、股票）月度已交割净买卖；Table 5（slt_table5.txt）按十亿美元统计月末全口径美债名义存量（含 T-Bills），存量月差 ΔH 同时混入价格重估与跨托管地重分配。',
    relatedHash: '#observed?panel=holdings',
  }),
  Object.freeze({
    id: 'custody-bias',
    term: '首次交易对手与离岸托管地偏差（Custodial Bias）',
    category: '数据口径',
    plain:
      '美国统计只认“第一站经哪家机构买、存在哪个国家的托管库”。如果亚洲资金通过伦敦交易商下单或存在比利时 Euroclear、卢森堡 Clearstream，账面就会算在英国或比卢头上。',
    rigor:
      'TIC 月报采用首次跨境对手方（First Cross-Border Counterparty）与直接托管地原则，无法穿透离岸国际中央证券存管机构（ICSD，如比利时 Euroclear、卢森堡 Clearstream）及开曼基金架构背后的最终受益所有权人（Ultimate Beneficial Owner）。',
    relatedHash: '#observed?panel=custody-residual',
  }),
  Object.freeze({
    id: 'valuation-stripped-residual',
    term: '托管估值剥离残差 R_{i,t}(D_eff)',
    category: '数据口径',
    plain:
      '从美债月末存量变化 ΔH 里，扣掉当月长期国债净买卖 T_UST 和利率涨跌带来的账面重估 V(D)，剩下的“未解释差额”就是剥离残差，用来捕捉短债增减或跨国转托管线索。',
    rigor:
      '定义为 R_{i,t}(D) = ΔH_{i,t} − T^{UST}_{i,t} − [−D · (Δy_t/100) · H_{i,t-1}]，逐月严格满足三元恒等式 ΔH ≡ T_UST + V(D) + R(D)。残差同时包含短期国库券（T-Bills）净变动、真实久期/凸性偏离与跨托管中心迁移，不可直接归因为单一主权买卖。',
    relatedHash: '#observed?panel=custody-residual',
  }),
  Object.freeze({
    id: 'h41-and-indirect',
    term: '联储 H.4.1 官方托管周报与美债拍卖 Indirect Bidders',
    category: '数据口径',
    plain:
      '因为正式 TIC 月报要晚约 49 天才出，本站用滞后仅 3 天的纽约联储周度官方托管余额（H.4.1）和美债一级拍卖间接投标占比（Indirect Bidders）来搭桥估算近两月全球总趋势。',
    rigor:
      'H.4.1（RESH4FG_N.WW）反映外国官方与国际组织在纽约联储托管的可流通美债周三存量；国债拍卖 Indirect Bidders 指通过美联储或境内外中介间接递交的竞标（非国籍分类，含离岸私人机构）。两者仅支持全球总量桥接，不支持分国别拆解。',
    relatedHash: '#overview?panel=nowcast',
  }),
  Object.freeze({
    id: 'bop-vs-safe-bank',
    term: 'SAFE 季度国际收支（BOP）vs 月度银行代客涉外收付款',
    category: '数据口径',
    plain:
      '中国外管局有两本常用账：季度 BOP 证券投资按“居民与非居民买卖证券”统计但一季度才出一次；月度银行代客涉外收付款每月出，但包罗贸易、投资等全部跨境收付，两者都不能直接减美国 TIC。',
    rigor:
      '国际收支平衡表（BOP）金融账户证券投资遵循 IMF《国际收支手册》第六版（BPM6）居民原则按季编制；银行代客涉外收付款为境内非银行部门通过境内银行办理的全口径跨境收付月度统计（现金收付制），在频率、标的范围与对手方定义上均与美国 TIC 表 1 异构。',
    relatedHash: '#observed?panel=ledger',
  }),
  Object.freeze({
    id: 'partial-identification',
    term: '双边部分识别区间（Partial Identification Bounds）',
    category: '识别几何',
    plain:
      '既然不知道每笔钱穿透后的最终去向，就不强猜一个假数字，而是用“美国、中国、第三地三方资金进出总和必须守恒”的数学铁律，算出美→中直连净流 J_UC 所有可能值的最窄上下界。',
    rigor:
      '在三区域（U, C, R）有向非负边网络中，给定双侧净流观测误差带 n_U ± δ、n_C ± δ 及单向通道容量上限 capUC、capCU、capR，通过线性规划求解器 `identifyBounds` 精确求得目标泛函 J_UC = f_UC − f_CU 的紧可行区间 [J_min, J_max]。',
    relatedHash: '#observed?panel=identify',
  }),
  Object.freeze({
    id: 'tipping-capr',
    term: '最小可行中转容量 capR_min 与锁向临界上限 capR*',
    category: '识别几何',
    plain:
      'capR_min 是“要让当前数据不互相打架，第三地中转通道至少得有多宽”；capR* 则是“如果第三地中转通道比这个临界值窄，哪怕绕道也解释不了美国净流，从而能100%锁定直连方向”。',
    rigor:
      '由 `computeTippingThresholds` 解析导出：`minFeasibleCapR` 为使三区域守恒可行集非空所需的最小单腿中转上限；`tippingCapR_CU`（如单侧 max(0, n_U − δ)）为使可行域内恒有 J_max < 0 的上确界。当 capR ∈ [capR_min, capR*) 时即可严格锁定净流方向。',
    relatedHash: '#observed?panel=ident-phase',
  }),
  Object.freeze({
    id: 'ident-phase-diagram',
    term: '(n_C, capR) 二维可识别相图与单侧诚实切片',
    category: '识别几何',
    plain:
      '把未知的中国侧净流 n_C 当横轴、第三地中转上限 capR 当纵轴画出一张四色地图，一眼看清哪些参数组合能锁定流向、哪些跨零无法判向、哪些根本不可行。',
    rigor:
      '在 64×48 自适应网格上逐点调用 `identifyBounds` 并叠加 11 条仿射约束直线的精确折点边界，划分锁定 C→U、锁定 U→C、跨零未识别与不可行四区；在 `mode === "observed"`（n_C 缺值）时仅渲染水平可行切片线，绝不伪造 n_C 坐标点。',
    relatedHash: '#observed?panel=ident-phase',
  }),
  Object.freeze({
    id: 'broad-usd-pool',
    term: '广义美元池净吸收 N_USD vs 中美直连净流 J',
    category: '动力学模型',
    plain:
      '把美股、美债和美元高息现金合在一起叫“广义美元池”。投资者卖掉美股换成 4% 利息的美元存款时，钱还在广义美元池里（N_USD ≥ 0），并没有跨过门槛变成流入中国的直连资金 J。',
    rigor:
      '在七资产守恒矩阵（美股、美债、中股、中债、黄金、第三地、美元现金）中，N_U = n_0 + n_1 为美国风险证券净流入，N_USD = N_U + n_6 为广义美元体系净吸收，J = J_e + J_b + J_cross 为中美股债桶间直接净迁移。区分二者可识别“退入美元现金避险”与“实质非美化回流”。',
    relatedHash: '#model?panel=simulator',
  }),
  Object.freeze({
    id: 'pecking-order-velocity',
    term: '字典序优先强售流速 v_forced vs 主动调仓流速 v_vol',
    category: '动力学模型',
    plain:
      '市场上换仓变快分两种截然不同的性质：一种是缺美元现金时被迫先卖流动性最好的美债和黄金救急（被动强售 v_forced），另一种是看多某类资产回报而主动搬家（主动配置 v_vol）。',
    rigor:
      '当美元现金头寸 K_6 低于压力依赖的最低现金地板 c_min(P, Z)·W 时，系统按流动性分层权重 LIQ_WEIGHT 优先执行强制变现 f^{forced}_{i,6}（导出强售流速 v_forced），仅剩余未受限头寸按风险摩擦调整后的边际优势 g_j − g_i − c_{ij} 进行自愿重配置（导出主动流速 v_vol）。',
    relatedHash: '#model?panel=simulator',
  }),
  Object.freeze({
    id: 'loocv-coverage',
    term: '留一法交叉验证（LOOCV）80% 区间覆盖率',
    category: '核验机制',
    plain:
      '把过去 33 个已知月份轮流遮住 1 个月，用其余月份训练桥接公式去猜被遮住的那一月，看实际值掉进 80% 预测带里的比例（如 81.8% 或早期快照 78.8%）。这是历史体检分，不是未来包准胜率。',
    rigor:
      'Leave-One-Out Cross-Validation 经验覆盖率用于检验高频桥接模型 80% 预测区间的历史校准度与均方根误差（RMSE），因特征选择与超参数仍在历史全集内确定，严格归属样本内交叉验证指标，不得冒充前瞻样本外得分。',
    relatedHash: '#overview?panel=nowcast',
  }),
  Object.freeze({
    id: 'sealed-forecast-and-edition',
    term: 'SHA-256 哈希链预测账与不可变快照归档',
    category: '核验机制',
    plain:
      '每次在官方月报公布前做的预测，都像区块链一样用 SHA-256 密码指纹串起来锁死；等官方首次公布真值时只拿首发值对账（后续官方修订另记一笔），原始数据快照也按 SHA-256 原样归档以便复验。',
    rigor:
      '`forecast-ledger.json` 以递归规范化 JSON SHA-256 哈希链（当前 14 条记录，链头 `49b6d385f5957aa5…`）锁定模型与基准事前预测，评分函数 `computeScoreboard` 仅匹配 `vintage_type === "first_release"` 且晚于登记时间的同源实测；`data/vintages/` 与 `?snapshot=<sha>` 保障观测快照字节级零漂移复现。',
    relatedHash: '#overview?panel=forecast',
  }),
]);

function buildQuiz(ctx) {
  return [
    {
      id: 'quiz-1-country-boundary',
      question:
        '在「04 真实资金账」将投资者地区下拉框从「全球外国居民合计」切换到「中国内地」后，图表右侧近两月的虚线与 80% 估算扇形自动消失，真正原因是什么？',
      options: [
        '页面脚本尚未加载完中国内地近两月的财政部拍卖明细表',
        '联储 H.4.1 周报与美债拍卖仅披露全球合计口径、无分国别明细，系统严守诚实边界拒绝伪造分国别单月估算',
        '中国内地近两个月对美国长期证券净买卖恰好精确等于零',
        '只有切换到深色终端模式时才会显示分国别高频估算虚线',
      ],
      answerIndex: 1,
      explanation:
        '正确！高频桥接所用的纽约联储 H.4.1 官方托管周报与财政部附息国债拍卖均不公布分国别认购明细。为防止误导，切换到中国内地或香港时系统自动关闭近月虚线估算，绝不按比例编造国别数字。',
      verifyHash: '#observed?panel=flows',
      verifyLabel: '去「04 真实资金账 · 月度净买卖图」亲自切换地区验证 →',
    },
    {
      id: 'quiz-2-custody-residual',
      question: `${ctx.ticPeriod} 中国内地与香港月末美债存量合计下降 ${fmtNum(Math.abs(ctx.cnhkDh), 2)} 亿美元（TIC 表 5），在默认有效久期 D_eff = ${fmtNum(ctx.durationYears, 1)} 年下核查「托管估值剥离」面板可得出的严谨结论是？`,
      options: [
        `中资官方账户当月在二级市场净抛售了 ${fmtNum(Math.abs(ctx.cnhkDh), 2)} 亿美元长期美债`,
        '存量下降完全由汇率折算引起，与美债收益率变动和跨国托管无关',
        `表 1 长期美债实为净买 ${fmtSigned(ctx.cnhkTUst, 2)} 亿，收益率上行重估贡献 ${fmtSigned(ctx.cnhkValuation, 2)} 亿，残差 ${fmtSigned(ctx.cnhkResidual, 2)} 亿与比卢托管正残差呈镜像对冲（合并后 ${fmtSigned(ctx.broadResidual, 2)} 亿），属短债滚续或转托管线索而非抛售实锤`,
        '只要比利时 Euroclear 残差为正，就 100% 证明全部增量均归属单一主权央行账户',
      ],
      answerIndex: 2,
      explanation: `正确！${ctx.ticPeriod} 中港在 TIC 表 1 长期附息美债上实际净买入 ${fmtSigned(ctx.cnhkTUst, 2)} 亿美元，存量缩水主要由美债收益率跳升 +${fmtNum(ctx.dyBp, 0)}bp 带来的久期重估（${fmtSigned(ctx.cnhkValuation, 2)} 亿）造成；并入比卢后残差转正至 ${fmtSigned(ctx.broadResidual, 2)} 亿，但因比卢承载多国资产且残差含短债 T-Bills 变动，只能定性为托管重分配线索。`,
      verifyHash: '#observed?panel=custody-residual',
      verifyLabel: '去「托管估值剥离与广义篮子」面板核对三色柱体 →',
    },
    {
      id: 'quiz-3-partial-id',
      question: `在「双边流向部分识别」计算器中点击「④ 实测+假设冲突检验」（代入实测 n_U = ${fmtSigned(ctx.worldNetTotal, 2)} 亿及窄通道假设 n_C=+20, δ=40, capUC=400, capR=450），系统显示红色的「约束不可行」，这代表什么？`,
      options: [
        `系统拒绝将 ${fmtSigned(ctx.worldNetTotal, 2)} 亿静默截断为滑块范围，精确违约缺口从数学上证伪了窄通道假设，并反推出第三地单腿中转上限至少需 capR ≥ ${fmtNum(ctx.capRMin, 2)} 亿美元/月`,
        '计算器出现数值溢出报错，需要手动把 n_U 改小到 +600 亿美元以内才能正常使用',
        '证明当月全球统计数据造假，美国财政部 TIC 表 1 数据不能用于任何宏观分析',
        `证明当月已有 ${fmtNum(ctx.worldNetTotal, 2)} 亿美元从中国内地直接汇入美国股市`,
      ],
      answerIndex: 0,
      explanation: `正确！若像传统演示工具那样把 ${fmtSigned(ctx.worldNetTotal, 2)} 亿静默截断到滑块上限 +600 亿，会伪造出假可行区间。原值代入触发“约束不可行”，恰恰通过三区域守恒不等式反推出第三地/现金池单腿吞吐上限必满足 capR ≥ ${fmtNum(ctx.capRMin, 2)} 亿美元/月（精确值 ${fmtNum(ctx.capRMinExact, 3)} 亿）。`,
      verifyHash: '#observed?panel=ident-phase',
      verifyLabel: '去「部分识别与二维相图」点 ④ 冲突检验查看缺口 →',
    },
    {
      id: 'quiz-4-loocv-forecast',
      question:
        '关于高频桥接模型的留一法交叉验证（LOOCV）覆盖率与「当时怎么估，后来怎么验」可封存预测账，下列哪项符合本站核验准则？',
      options: [
        `LOOCV 80% 区间覆盖率达 ${fmtNum(ctx.loocvCoveragePct, 1)}%（早期快照 78.8%），可直接对外表述为“下月样本外预测胜率超八成”`,
        '只要等几个月后美国财政部上修历史数据，就可以把修后的新数字替换进预测账重新算高准确率',
        '为了展示模型优势，预测账无需记录“上期平移”或“历史均值”等朴素基准',
        'LOOCV 覆盖率仅属历史样本交叉验证回测；真实前瞻表现只以 SHA-256 封存预测账核对同口径首发值，首发未公布前严格保持待验（n=0）',
      ],
      answerIndex: 3,
      explanation:
        '正确！本站严格分离历史回测（LOOCV）与样本外前瞻记分：预测账用递归 SHA-256 哈希链事前锁死模型与两项朴素基准，在 2026-10 正式 TIC 首发值披露前计分样本数为 n=0，后续官方修订单独记录、绝不篡改首发核验结果。',
      verifyHash: '#overview?panel=forecast',
      verifyLabel: '去「今日看板 · 可封存前瞻预测账」核查 14 条哈希链 →',
    },
    {
      id: 'quiz-5-broad-usd',
      question:
        '在「03 模型工作台」选择「美元现金挤兑」预设时，首月美国股债净流 N_U 为负（遭抛售），但广义美元池净吸收 N_USD = N_U + n_$ 却大幅为正，且中美直连净流 J 为负，原因是什么？',
      options: [
        '模型积分器发生了资金不守恒泄漏',
        '现金短缺触发字典序优先强售美股美债，变现资金退入高息美元现金池避险囤积（假逆转），并未跨出广义美元池回流中国',
        '横轴第 1 个月代表 2026 年 1 月的历史真实成交记录',
        '因为黄金与第三地资产在该模型中被固定为零权重',
      ],
      answerIndex: 1,
      explanation: `正确！在「美元现金挤兑」首月，美国股债净流 N_U = ${fmtSigned(ENGINE_ANCHORS.cashM1.NU, 2)} 指数点，但美元现金池净吸收 n_$ = ${fmtSigned(ENGINE_ANCHORS.cashM1.cashNet, 2)} 点，使广义美元池 N_USD = ${fmtSigned(ENGINE_ANCHORS.cashM1.NUSD, 2)} 点 > 0、直连 J = ${fmtSigned(ENGINE_ANCHORS.cashM1.J, 2)} 点 < 0——这正是“卖美股却留在高息美元现金里”与“实质回流中国”的核心区别。`,
      verifyHash: '#model?panel=simulator',
      verifyLabel: '去「03 模型工作台」切换美元现金挤兑预设观察曲线 →',
    },
  ];
}

function buildTourSteps(ctx) {
  return [
    {
      step: 1,
      id: 'tour-step-1-cards',
      title: '第 1 站：读懂流量、流向与流速三张核心答卷',
      hash: '#overview?panel=cards',
      panelLabel: '01 今日看板 · 流量/流向/流速',
      selector: '#overview-cards-section',
      lookAt: `先看首屏三张核心指标卡：第一张读 ${ctx.ticPeriod} TIC 表 1 全球净买实测（${fmtSigned(ctx.worldNetTotal, 2)} 亿美元）及官方/私人拆分；第二张看单侧为何标“不能判向”；第三张看月度净配置强度。`,
      pitfall: '单侧全球净买入总额不等于“从中国流向美国的双边净流”，净配置强度也不是市场双向毛换手率。',
    },
    {
      step: 2,
      id: 'tour-step-2-nowcast',
      title: '第 2 站：一眼区分实线官方实测 vs 虚线高频桥接',
      hash: '#overview?panel=nowcast',
      panelLabel: '01 今日看板 · 已披露交易与近月估算',
      selector: '#nowcast-section',
      lookAt:
        '观察左右两张图末尾：实线实心点是已交割 TIC 月报，右侧虚线空心点与半透明扇形是由联储 H.4.1 周报和国债拍卖合成的 80% 预测区间。',
      pitfall:
        'H.4.1 周度变化只写“托管余额增加/减少”，绝不解释成央行抛售或缩短久期；拍卖 Indirect Bidders 非国籍分类，不等同外国央行。',
    },
    {
      step: 3,
      id: 'tour-step-3-forecast',
      title: '第 3 站：查验 SHA-256 哈希链可封存前瞻预测账',
      hash: '#overview?panel=forecast',
      panelLabel: '01 今日看板 · 可封存前瞻预测账',
      selector: '#forward-panel',
      lookAt:
        '查看浏览器实时校验通过的 14 条事前封存记录（链头 49b6d385f5957aa5…），对比桥接模型与两项朴素基准如何等待同口径首发值开奖。',
      pitfall: `LOOCV 覆盖率（78.8% / ${fmtNum(ctx.loocvCoveragePct, 1)}%）只是历史样本交叉验证回测；无同口径首发值前严格保持“待验（n=0）”，绝不提前算胜率。`,
    },
    {
      step: 4,
      id: 'tour-step-4-custody',
      title: '第 4 站：拆解美债存量跌价重估与比卢托管镜像',
      hash: '#observed?panel=custody-residual',
      panelLabel: '04 真实资金账 · 托管估值剥离与广义篮子',
      selector: '#custody-residual-panel',
      lookAt: `在「04 真实资金账」拖动有效久期滑块（默认 ${fmtNum(ctx.durationYears, 1)} 年），看中港存量降幅（${fmtSigned(ctx.cnhkDh, 2)} 亿）如何拆分为净买（${fmtSigned(ctx.cnhkTUst, 2)} 亿）、重估（${fmtSigned(ctx.cnhkValuation, 2)} 亿）与残差（${fmtSigned(ctx.cnhkResidual, 2)} 亿），并对比「中港+比卢篮子」（${fmtSigned(ctx.broadResidual, 2)} 亿）。`,
      pitfall: '存量下降不等于净卖出；剥离残差混合了短债 T-Bills 到期与跨托管行迁移，严禁直接指认为单一主权账户隐蔽买卖。',
    },
    {
      step: 5,
      id: 'tour-step-5-phase',
      title: '第 5 站：在二维可识别相图检验双边边界与临界容量',
      hash: '#observed?panel=ident-phase',
      panelLabel: '04 真实资金账 · (n_C, capR) 二维可识别相图',
      selector: '#id-phase-root',
      lookAt: `观察实测态下的水平可行切片线（绝不伪造中国侧圆点），可点上方「④ 实测+假设冲突检验」看为何窄通道不可行且反推出 capR ≥ ${fmtNum(ctx.capRMin, 2)} 亿，或点击相图格点试算反事实情景。`,
      pitfall: '严禁把中国季度 BOP 除以 3 拼凑月度 TIC，也绝不能为凑出可行区间而静默截断 +1,867.07 亿实测值。',
    },
    {
      step: 6,
      id: 'tour-step-6-simulator',
      title: '第 6 站：用七资产耦合工作台分辨“囤美元现金 vs 真回流”',
      hash: '#model?panel=simulator',
      panelLabel: '03 模型工作台 · 七资产耦合仿真主图',
      selector: '.main-chart',
      lookAt:
        '切换「缓慢再平衡 / 回报修复加快 / 美元现金挤兑」预设或点击「⚡ 用今日实测校准起点」，对照直连净流 J 与广义美元池净吸收 N_USD = N_U + n_$ 的分化。',
      pitfall: '工作台横轴第 N 个月是给定假设下的条件演化步长（基准资金池 W0=100），绝非现实日历月份的定量流量预测。',
    },
  ];
}

/**
 * Build the complete structured V2.9 tutorial view-model.
 * Dynamically extracts figures from `obs` and `custodyData` when provided,
 * falling back deterministically to the verified 2026-09 pinned snapshot values.
 */
export function buildTutorialModel(obs = null, custodyData = null) {
  const ctx = extractLiveContext(obs, custodyData);

  const summary = {
    ticPeriod: ctx.ticPeriod,
    generatedAt: ctx.generatedAt,
    worldNetTotal: ctx.worldNetTotal,
    worldOfficial: ctx.worldOfficial,
    worldPrivate: ctx.worldPrivate,
    cnhkResidual: ctx.cnhkResidual,
    broadResidual: ctx.broadResidual,
    capRMin: ctx.capRMin,
  };

  return deepFreeze({
    meta: TUTORIAL_META,
    summary,
    epistemicLayers: EPISTEMIC_LAYERS,
    routes: ROUTES,
    workedExamples: buildWorkedExamples(ctx),
    pitfalls: buildPitfalls(ctx),
    glossary: GLOSSARY_ITEMS,
    quiz: buildQuiz(ctx),
    tourSteps: buildTourSteps(ctx),
  });
}

/**
 * Pure grading helper for a single-choice quiz item.
 */
export function gradeQuizAnswer(quizItem, selectedIndex) {
  if (!quizItem || typeof quizItem !== 'object' || !Array.isArray(quizItem.options)) {
    throw new TypeError('gradeQuizAnswer requires a valid quizItem with an options array');
  }
  const correctIndex = quizItem.answerIndex;
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= quizItem.options.length) {
    throw new RangeError('quizItem.answerIndex is out of bounds');
  }

  let normalizedSelected = -1;
  if (typeof selectedIndex === 'number' && Number.isInteger(selectedIndex)) {
    normalizedSelected = selectedIndex;
  } else if (typeof selectedIndex === 'string' && /^-?\d+$/.test(selectedIndex.trim())) {
    normalizedSelected = Number(selectedIndex.trim());
  }

  const correct = normalizedSelected === correctIndex;
  return Object.freeze({
    correct,
    correctIndex,
    selectedIndex: normalizedSelected,
    explanation: String(quizItem.explanation ?? ''),
    verifyHash: String(quizItem.verifyHash ?? ''),
  });
}

/**
 * Case-insensitive search across `term`, `plain`, and `rigor`, combined with category filtering.
 */
export function filterGlossary(items, query = '', category = 'all') {
  if (!Array.isArray(items)) return [];
  const rawCat = String(category ?? 'all').trim();
  const isAllCategory =
    !rawCat ||
    rawCat.toLowerCase() === 'all' ||
    rawCat === '全部';

  const q = String(query ?? '').trim().toLowerCase();

  return items.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    if (!isAllCategory && item.category !== rawCat) {
      return false;
    }
    if (!q) return true;
    const haystack = `${item.term ?? ''}\n${item.plain ?? ''}\n${item.rigor ?? ''}`.toLowerCase();
    return haystack.includes(q);
  });
}
