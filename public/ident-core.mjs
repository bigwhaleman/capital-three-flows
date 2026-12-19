/** 双边部分识别（3 区域守恒）的输入整理、缺值安全、精确违约缺口/最小可行容量诊断与分享编解码。
 *
 * 纪律：
 * - 引擎算法不动（engine.mjs / identifyBounds 原样调用）。
 * - 真实观测（TIC 实测，如 2026-09 全球净买长期证券 +1,867.07 亿美元）与情景演示严格分开；绝不静默截断实测值，缺失观测不填造数、不判向。
 * - 当实测值与情景容量上限冲突触发不可行时，精确计算每一条违约不等式的数值缺口（gap）与最小可行容量组合提示（minFeasible）。
 * - 所有数值在做 UI 渲染前经过有限性/安全护栏校验；缺值用 null 表达。
 * - 分享载荷是纯数据、无时间戳，便于复算与测试。
 */
import { identifyBounds } from './engine.mjs';

export const IDENT_SCHEMA = 'three-flows-ident-inputs/1';
export const IDENT_ENGINE = 'identifyBounds/3-region-v1';
/** 数值安全护栏（不是业务上限，仅防止异常输入拖垮渲染/分享） */
export const IDENT_FLOW_LIMIT = 100000;
export const IDENT_CAP_LIMIT = 100000;
export const IDENT_DEFAULTS = Object.freeze({ mode: 'scenario', nU: -100, nC: 100, tol: 0, capR: 300, capUC: 400 });

const EPS = 1e-9;
const ASSUMPTION_KEYS = ['tol', 'capR', 'capUC'];
const clean6 = (v) => (Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null);

export const IDENT_FIELD_META = Object.freeze({
  nU: { label: '美国侧观测净流 n_U', unit: '亿美元/月' },
  nC: { label: '中国侧观测净流 n_C', unit: '亿美元/月' },
  tol: { label: '双侧统计与口径误差界 ±δ', unit: '亿美元/月' },
  capR: { label: '第三地/现金中转容量上限', unit: '亿美元/月/腿' },
  capUC: { label: '中美直连单向通道上限', unit: '亿美元/月（双向共用）' }
});

/** 精确展示：不取整到整数，默认最多 6 位小数（TIC 原始值 1867.07 原样显示）。 */
export function fmtExact(v, maxDp = 6) {
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { maximumFractionDigits: maxDp, minimumFractionDigits: 0 });
}

export function fmtSignedExact(v, maxDp = 6) {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  return (v > 0 ? '+' : '-') + fmtExact(Math.abs(v), maxDp);
}

export function normalizeMode(m) {
  return m === 'observed' ? 'observed' : 'scenario';
}

function toFiniteNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 规范化一组识别输入。缺值（null/空串）保留为 null 并给出 issues；绝不静默截断或填默认值。 */
export function sanitizeIdentInput(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const issues = [];
  const read = (key, { allowMissing = false, min = -IDENT_FLOW_LIMIT, max = IDENT_FLOW_LIMIT } = {}) => {
    if (!Object.hasOwn(src, key)) {
      if (allowMissing) return null;
      issues.push({ key, code: 'missing', message: `${IDENT_FIELD_META[key]?.label || key} 缺值` });
      return null;
    }
    const v = src[key];
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) {
      if (allowMissing) return null;
      issues.push({ key, code: 'missing', message: `${IDENT_FIELD_META[key]?.label || key} 缺值` });
      return null;
    }
    const n = toFiniteNumber(v);
    if (n === null) {
      issues.push({ key, code: 'nonfinite', message: `${IDENT_FIELD_META[key]?.label || key} 不是有限数值` });
      return null;
    }
    if (n < min || n > max) {
      issues.push({ key, code: 'range', message: `${IDENT_FIELD_META[key]?.label || key} = ${fmtExact(n)} 超出安全护栏 [${fmtExact(min)}, ${fmtExact(max)}]` });
      return null;
    }
    return n;
  };
  const nU = read('nU', { allowMissing: true });
  const nC = read('nC', { allowMissing: true });
  const tol = read('tol', { min: 0, max: IDENT_CAP_LIMIT });
  const capR = read('capR', { min: 0, max: IDENT_CAP_LIMIT });
  const capUC = read('capUC', { min: 0, max: IDENT_CAP_LIMIT });
  return { mode: normalizeMode(src.mode), value: { nU, nC, tol, capR, capUC }, issues };
}

/**
 * 计算使单侧（仅 n_U）或双侧（n_U, n_C）约束可行的最小通道容量要求，不改动原输入。
 * 三区域 LP 可行充要条件（capCU = capUC）：
 *   1) capUC + capR >= max(n_U - tol, -(n_U + tol), n_C - tol, -(n_C + tol))
 *   2) 2 * (capR + tol) >= |n_U + n_C|  ⇔  capR >= |n_U + n_C|/2 - tol
 */
export function computeMinimumFeasibleCapacity(input = {}) {
  const { nU, nC } = input;
  const tol = Number.isFinite(input.tol) ? input.tol : null;
  const capR = Number.isFinite(input.capR) ? input.capR : null;
  const capUC = Number.isFinite(input.capUC) ? input.capUC : null;
  if (!Number.isFinite(nU) || tol === null || capR === null || capUC === null) return null;

  const currentCombined = clean6(capUC + capR);
  const usReq = clean6(Math.max(0, nU - tol, -(nU + tol)));

  if (!Number.isFinite(nC)) {
    const combinedGap = clean6(Math.max(0, usReq - currentCombined));
    const minCapUCGivenCapR = clean6(Math.max(0, usReq - capR));
    const minCapRGivenCapUC = clean6(Math.max(0, usReq - capUC));
    return {
      scope: 'one_sided_us',
      currently_feasible_one_sided: combinedGap <= EPS,
      current_combined_cap: currentCombined,
      min_combined_cap_uc_r: usReq,
      combined_cap_gap: combinedGap,
      min_capUC_given_capR: minCapUCGivenCapR,
      min_capR_given_capUC: minCapRGivenCapUC,
      hint: combinedGap <= EPS
        ? `当前单侧通道容量 capUC+capR = ${fmtExact(currentCombined)} 已满足美国侧下界要求（≥ ${fmtExact(usReq)} 亿美元/月）。`
        : `最小可行容量提示：需使 capUC+capR ≥ ${fmtExact(usReq)} 亿美元/月（当前合计 ${fmtExact(currentCombined)}，缺口 ${fmtExact(combinedGap)}）；例如保持 capR=${fmtExact(capR)} 时上调 capUC ≥ ${fmtExact(minCapUCGivenCapR)}，或保持 capUC=${fmtExact(capUC)} 时上调 capR ≥ ${fmtExact(minCapRGivenCapUC)}。`
    };
  }

  const cnReq = clean6(Math.max(0, nC - tol, -(nC + tol)));
  const minCombined = clean6(Math.max(usReq, cnReq));
  const combinedGap = clean6(Math.max(0, minCombined - currentCombined));
  const nR = clean6(-(nU + nC));
  const hubAbs = clean6(Math.abs(nR));
  const currentHubTwoLeg = clean6(2 * (capR + tol));
  const hubGap = clean6(Math.max(0, hubAbs - currentHubTwoLeg));
  const minCapRForHub = clean6(Math.max(0, hubAbs / 2 - tol));
  const canFixByCapUCAlone = capR + EPS >= minCapRForHub;
  const minCapUCGivenCurrentCapR = canFixByCapUCAlone ? clean6(Math.max(0, minCombined - capR)) : null;
  const minCapRGivenCurrentCapUC = clean6(Math.max(minCapRForHub, minCombined - capUC));
  const jointCapR = clean6(Math.max(capR, minCapRForHub));
  const jointCapUC = clean6(Math.max(0, minCombined - jointCapR));
  const feasible = combinedGap <= EPS && hubGap <= EPS;

  let hint;
  if (feasible) {
    hint = `当前容量假设已同时满足单侧通道上限（capUC+capR = ${fmtExact(currentCombined)} ≥ ${fmtExact(minCombined)}）与枢纽容量（2(capR+δ) = ${fmtExact(currentHubTwoLeg)} ≥ ${fmtExact(hubAbs)}）。`;
  } else if (!canFixByCapUCAlone) {
    hint = `最小可行容量提示：须同时满足 capR ≥ ${fmtExact(minCapRForHub)}（消除枢纽缺口 ${fmtExact(hubGap)}）且 capUC+capR ≥ ${fmtExact(minCombined)}（当前合计 ${fmtExact(currentCombined)}，通道缺口 ${fmtExact(combinedGap)}）。例如：① 将 capR 上调至 ${fmtExact(jointCapR)} 且 capUC ≥ ${fmtExact(jointCapUC)}；或 ② 保持 capUC=${fmtExact(capUC)} 不变、将 capR 上调至 ≥ ${fmtExact(minCapRGivenCurrentCapUC)}（仅上调 capUC 无法消除枢纽缺口）。`;
  } else {
    hint = `最小可行容量提示：需使 capUC+capR ≥ ${fmtExact(minCombined)} 亿美元/月（当前合计 ${fmtExact(currentCombined)}，缺口 ${fmtExact(combinedGap)}）；例如保持 capR=${fmtExact(capR)} 时将 capUC 上调至 ≥ ${fmtExact(minCapUCGivenCurrentCapR)}，或保持 capUC=${fmtExact(capUC)} 时将 capR 上调至 ≥ ${fmtExact(minCapRGivenCurrentCapUC)}。`;
  }

  return {
    scope: 'two_sided_lp',
    currently_feasible: feasible,
    current_combined_cap: currentCombined,
    min_combined_cap_uc_r: minCombined,
    combined_cap_gap: combinedGap,
    implied_nR: nR,
    current_hub_two_leg_cap: currentHubTwoLeg,
    min_hub_two_leg_cap: hubAbs,
    hub_two_leg_gap: hubGap,
    min_capR_for_hub: minCapRForHub,
    can_fix_by_capUC_alone: canFixByCapUCAlone,
    min_capUC_given_current_capR: minCapUCGivenCurrentCapR,
    min_capR_given_current_capUC: minCapRGivenCurrentCapUC,
    minimal_joint_adjustment: { capR: jointCapR, capUC: Math.max(capUC, jointCapUC), min_capUC_at_joint_capR: jointCapUC },
    hint
  };
}

/** 单侧（美国）通道可行性检查：只依赖 n_U、δ 与通道假设，不冒充 n_C，绝不截断实测值。 */
export function oneSidedChecks(input = {}) {
  const nU = input.nU;
  const tol = Number.isFinite(input.tol) ? input.tol : null;
  const capR = Number.isFinite(input.capR) ? input.capR : null;
  const capUC = Number.isFinite(input.capUC) ? input.capUC : null;
  if (!Number.isFinite(nU) || tol === null || capR === null || capUC === null) return [];
  const capCU = capUC; // 本工具采用直连双向共用同一上限的显式情景假设
  const uLo = clean6(nU - tol);
  const uHi = clean6(nU + tol);
  const checks = [];

  const inflowLimit = clean6(capCU + capR);
  const inflowOk = uLo <= inflowLimit + EPS;
  const inflowGap = inflowOk ? 0 : clean6(Math.max(0, uLo - inflowLimit));
  const inflowMinUC = clean6(Math.max(0, uLo - capR));
  const inflowMinR = clean6(Math.max(0, uLo - capCU));
  checks.push({
    key: 'usInflow',
    label: '美国侧净流入超通道上限',
    inequality: 'n_U − δ ≤ capUC + capR',
    ok: inflowOk,
    value: uLo,
    limit: inflowLimit,
    gap: inflowGap,
    minRequired: { combinedCapUCR: Math.max(0, uLo), capUCGivenCapR: inflowMinUC, capRGivenCapUC: inflowMinR },
    unit: '亿美元/月',
    message: inflowOk
      ? `美国侧净流入下界 n_U−δ = ${fmtExact(uLo)} 亿美元/月未超过 C→U 直连上限 capCU = ${fmtExact(capCU)} 与第三地中转上限 capR = ${fmtExact(capR)} 之和 = ${fmtExact(inflowLimit)} 亿美元/月`
      : `美国侧净流入下界 n_U−δ = ${fmtExact(uLo)} 亿美元/月超过 C→U 直连上限 capCU = ${fmtExact(capCU)} 与第三地中转上限 capR = ${fmtExact(capR)} 之和 = ${fmtExact(inflowLimit)} 亿美元/月（违约缺口 ${fmtExact(inflowGap)} 亿美元/月；最小可行总容量需 capUC+capR ≥ ${fmtExact(uLo)}，如保持 capR=${fmtExact(capR)} 需 capUC ≥ ${fmtExact(inflowMinUC)}，或保持 capUC=${fmtExact(capCU)} 需 capR ≥ ${fmtExact(inflowMinR)}）`
  });

  const outflowLimit = clean6(-(capUC + capR));
  const outflowOk = uHi >= outflowLimit - EPS;
  const outflowGap = outflowOk ? 0 : clean6(Math.max(0, outflowLimit - uHi));
  const reqOutAbs = clean6(Math.max(0, -uHi));
  const outflowMinUC = clean6(Math.max(0, reqOutAbs - capR));
  const outflowMinR = clean6(Math.max(0, reqOutAbs - capUC));
  checks.push({
    key: 'usOutflow',
    label: '美国侧净流出超通道上限',
    inequality: 'n_U + δ ≥ −(capUC + capR)',
    ok: outflowOk,
    value: uHi,
    limit: outflowLimit,
    gap: outflowGap,
    minRequired: { combinedCapUCR: reqOutAbs, capUCGivenCapR: outflowMinUC, capRGivenCapUC: outflowMinR },
    unit: '亿美元/月',
    message: outflowOk
      ? `美国侧净额上界 n_U+δ = ${fmtExact(uHi)} 亿美元/月未低于通道允许的最负值 −(capUC+capR) = ${fmtExact(outflowLimit)} 亿美元/月，即美国侧净流出未超出通道能力`
      : `美国侧净额上界 n_U+δ = ${fmtExact(uHi)} 亿美元/月低于通道允许的最负值 −(capUC+capR) = ${fmtExact(outflowLimit)} 亿美元/月，美国侧净流出超出通道能力（违约缺口 ${fmtExact(outflowGap)} 亿美元/月；最小可行总容量需 capUC+capR ≥ ${fmtExact(reqOutAbs)}，如保持 capR=${fmtExact(capR)} 需 capUC ≥ ${fmtExact(outflowMinUC)}，或保持 capUC=${fmtExact(capUC)} 需 capR ≥ ${fmtExact(outflowMinR)}）`
  });
  return checks;
}

/** 六个成对约束的完整诊断（含违约不等式精确缺口与最小可行容量提示）；全部通过 ⇔ 引擎判定可行（tol 内）。 */
export function diagnoseIdentConstraints(input = {}) {
  const { nU, nC, tol, capR, capUC } = input;
  if (!Number.isFinite(nU) || !Number.isFinite(nC) || !Number.isFinite(tol) || !Number.isFinite(capR) || !Number.isFinite(capUC)) {
    return { checks: [], violated: [], minFeasible: computeMinimumFeasibleCapacity(input) };
  }
  const capCU = capUC;
  const uLo = clean6(nU - tol), uHi = clean6(nU + tol);
  const cLo = clean6(nC - tol), cHi = clean6(nC + tol);
  const nR = clean6(-(nU + nC));
  const minFeasible = computeMinimumFeasibleCapacity(input);
  const checks = [];

  // 1 & 2: US inflow / outflow with two-sided joint feasibility awareness
  const usBase = oneSidedChecks(input);
  for (const c of usBase) {
    if (!c.ok && minFeasible && !minFeasible.can_fix_by_capUC_alone) {
      const jointR = minFeasible.minimal_joint_adjustment.capR;
      const jointUC = minFeasible.minimal_joint_adjustment.min_capUC_at_joint_capR;
      checks.push({
        ...c,
        message: `${c.message.replace(/）$/, '')}；同时受双侧枢纽守恒约束需 capR ≥ ${fmtExact(jointR)}，此时直连至少需 capUC ≥ ${fmtExact(jointUC)}，或保持 capUC=${fmtExact(capUC)} 将 capR 调至 ≥ ${fmtExact(minFeasible.min_capR_given_current_capUC)}）`
      });
    } else {
      checks.push(c);
    }
  }

  const cnInflowLimit = clean6(capUC + capR);
  const cnInOk = cLo <= cnInflowLimit + EPS;
  const cnInGap = cnInOk ? 0 : clean6(Math.max(0, cLo - cnInflowLimit));
  const cnInMinUC = clean6(Math.max(0, cLo - capR));
  const cnInMinR = clean6(Math.max(0, cLo - capUC));
  checks.push({
    key: 'cnInflow',
    label: '中国侧净流入超通道上限',
    inequality: 'n_C − δ ≤ capUC + capR',
    ok: cnInOk,
    value: cLo,
    limit: cnInflowLimit,
    gap: cnInGap,
    minRequired: { combinedCapUCR: Math.max(0, cLo), capUCGivenCapR: cnInMinUC, capRGivenCapUC: cnInMinR },
    unit: '亿美元/月',
    message: cnInOk
      ? `中国侧净流入下界 n_C−δ = ${fmtExact(cLo)} 亿美元/月未超过 U→C 直连上限 capUC = ${fmtExact(capUC)} 与第三地中转上限 capR = ${fmtExact(capR)} 之和 = ${fmtExact(cnInflowLimit)} 亿美元/月`
      : `中国侧净流入下界 n_C−δ = ${fmtExact(cLo)} 亿美元/月超过 U→C 直连上限 capUC = ${fmtExact(capUC)} 与第三地中转上限 capR = ${fmtExact(capR)} 之和 = ${fmtExact(cnInflowLimit)} 亿美元/月（违约缺口 ${fmtExact(cnInGap)} 亿美元/月；最小可行总容量需 capUC+capR ≥ ${fmtExact(cLo)}，如保持 capR=${fmtExact(capR)} 需 capUC ≥ ${fmtExact(cnInMinUC)}，或保持 capUC=${fmtExact(capUC)} 需 capR ≥ ${fmtExact(cnInMinR)}）`
  });

  const cnOutflowLimit = clean6(-(capCU + capR));
  const cnOutOk = cHi >= cnOutflowLimit - EPS;
  const cnOutGap = cnOutOk ? 0 : clean6(Math.max(0, cnOutflowLimit - cHi));
  const reqCnOutAbs = clean6(Math.max(0, -cHi));
  const cnOutMinUC = clean6(Math.max(0, reqCnOutAbs - capR));
  const cnOutMinR = clean6(Math.max(0, reqCnOutAbs - capCU));
  checks.push({
    key: 'cnOutflow',
    label: '中国侧净流出超通道上限',
    inequality: 'n_C + δ ≥ −(capUC + capR)',
    ok: cnOutOk,
    value: cHi,
    limit: cnOutflowLimit,
    gap: cnOutGap,
    minRequired: { combinedCapUCR: reqCnOutAbs, capUCGivenCapR: cnOutMinUC, capRGivenCapUC: cnOutMinR },
    unit: '亿美元/月',
    message: cnOutOk
      ? `中国侧净额上界 n_C+δ = ${fmtExact(cHi)} 亿美元/月未低于通道允许的最负值 −(capUC+capR) = ${fmtExact(cnOutflowLimit)} 亿美元/月，即中国侧净流出未超出通道能力`
      : `中国侧净额上界 n_C+δ = ${fmtExact(cHi)} 亿美元/月低于通道允许的最负值 −(capUC+capR) = ${fmtExact(cnOutflowLimit)} 亿美元/月，中国侧净流出超出通道能力（违约缺口 ${fmtExact(cnOutGap)} 亿美元/月；最小可行总容量需 capUC+capR ≥ ${fmtExact(reqCnOutAbs)}，如保持 capR=${fmtExact(capR)} 需 capUC ≥ ${fmtExact(cnOutMinUC)}，或保持 capUC=${fmtExact(capUC)} 需 capR ≥ ${fmtExact(cnOutMinR)}）`
  });

  const hubLimit = clean6(2 * (capR + tol));
  const hubAbsorbOk = nR <= hubLimit + EPS;
  const hubAbsorbGap = hubAbsorbOk ? 0 : clean6(Math.max(0, nR - hubLimit));
  const minCapRAbsorb = clean6(Math.max(0, nR / 2 - tol));
  checks.push({
    key: 'hubAbsorb',
    label: '第三地/现金池净吸收超容量',
    inequality: '−(n_U + n_C) ≤ 2(capR + δ)',
    ok: hubAbsorbOk,
    value: nR,
    limit: hubLimit,
    gap: hubAbsorbGap,
    minRequired: { twoLegHubPlusTol: Math.max(0, nR), capRGivenTol: minCapRAbsorb },
    unit: '亿美元/月',
    message: hubAbsorbOk
      ? `点位隐含第三地/现金池净吸收 n_R = −(n_U+n_C) = ${fmtExact(nR)} 亿美元/月未超过 2×(capR+δ) = ${fmtExact(hubLimit)} 亿美元/月（两段中转各自的容量与误差带上限）`
      : `点位隐含第三地/现金池净吸收 n_R = −(n_U+n_C) = ${fmtExact(nR)} 亿美元/月超过 2×(capR+δ) = ${fmtExact(hubLimit)} 亿美元/月（违约缺口 ${fmtExact(hubAbsorbGap)} 亿美元/月；固定 δ=${fmtExact(tol)} 时最小可行中转容量需 capR ≥ ${fmtExact(minCapRAbsorb)} 亿美元/月/腿，仅上调直连 capUC 无法消除此缺口）`
  });

  const hubReleaseOk = nR >= -hubLimit - EPS;
  const releaseAmt = clean6(-nR);
  const hubReleaseGap = hubReleaseOk ? 0 : clean6(Math.max(0, releaseAmt - hubLimit));
  const minCapRRelease = clean6(Math.max(0, releaseAmt / 2 - tol));
  checks.push({
    key: 'hubRelease',
    label: '第三地/现金池净释放超容量',
    inequality: 'n_U + n_C ≤ 2(capR + δ)',
    ok: hubReleaseOk,
    value: nR,
    limit: -hubLimit,
    gap: hubReleaseGap,
    minRequired: { twoLegHubPlusTol: Math.max(0, releaseAmt), capRGivenTol: minCapRRelease },
    unit: '亿美元/月',
    message: hubReleaseOk
      ? `点位隐含第三地/现金池净释放 −n_R = ${fmtExact(releaseAmt)} 亿美元/月未超过 2×(capR+δ) = ${fmtExact(hubLimit)} 亿美元/月（两向中转各自的容量与误差带上限）`
      : `点位隐含第三地/现金池净释放 −n_R = ${fmtExact(releaseAmt)} 亿美元/月超过 2×(capR+δ) = ${fmtExact(hubLimit)} 亿美元/月（违约缺口 ${fmtExact(hubReleaseGap)} 亿美元/月；固定 δ=${fmtExact(tol)} 时最小可行中转容量需 capR ≥ ${fmtExact(minCapRRelease)} 亿美元/月/腿，仅上调直连 capUC 无法消除此缺口）`
  });

  return { checks, violated: checks.filter((c) => !c.ok), minFeasible };
}

/** 识别计算的总入口：所有缺值/非法/不可行状态都以结构化结果返回，不抛异常，绝不截断实测值。 */
export function identifyIdent(raw = {}) {
  const { mode, value, issues } = sanitizeIdentInput(raw);
  const missing = [];
  if (value.nU === null) missing.push({ key: 'nU', label: IDENT_FIELD_META.nU.label, status: 'missing_observation' });
  if (value.nC === null) missing.push({ key: 'nC', label: IDENT_FIELD_META.nC.label, status: mode === 'observed' ? 'missing_comparable' : 'missing_scenario' });
  const invalidAssumptions = ASSUMPTION_KEYS.filter((k) => value[k] === null);
  const oneSided = value.nU !== null ? oneSidedChecks(value) : [];
  const minFeasible = value.nU !== null && !invalidAssumptions.length ? computeMinimumFeasibleCapacity(value) : null;
  const base = { mode, input: value, issues, missing, oneSided, minFeasible };

  if (invalidAssumptions.length) {
    return { ...base, status: 'invalid', feasible: false, invalidAssumptions };
  }
  if (missing.length) {
    const observedMissingNc = mode === 'observed' && missing.length === 1 && missing[0].key === 'nC';
    return { ...base, status: observedMissingNc ? 'observed_missing_nC' : 'missing_input', feasible: false };
  }

  let result;
  try {
    result = identifyBounds({
      nU: value.nU, nC: value.nC,
      tolU: value.tol, tolC: value.tol,
      capUC: value.capUC, capCU: value.capUC,
      capR: value.capR
    });
  } catch (e) {
    return { ...base, status: 'invalid', feasible: false, error: String(e?.message || e) };
  }
  const constraints = diagnoseIdentConstraints(value);
  if (!result.feasible) {
    return { ...base, status: 'infeasible', feasible: false, result, constraints };
  }
  return { ...base, status: result.status, feasible: true, result, constraints };
}

/**
 * 从官方观测快照提取“美国侧实测净额”。只取 TIC 表 1 全球合计，原值不取整、不截断；
 * 中国侧不生成任何默认值（n_C 永远为 null，并标注缺少可比观测）。
 */
export function identObservedFromSnapshot(obs) {
  const tic = obs?.sources?.tic_transactions || null;
  const hist = (k) => tic?.regions?.[k]?.history || [];
  const world = hist('world').at(-1) || null;
  const cn = hist('cn').at(-1) || null;
  const hk = hist('hk').at(-1) || null;
  const available = Boolean(tic?.status !== 'stale' && tic?.status !== 'unavailable' && world && Number.isFinite(world.total));
  return {
    available,
    period: world?.period || null,
    nU: available ? world.total : null,
    unit: '亿美元/月',
    source: '美国财政部 TIC 表 1「美国长期证券：外国居民净买卖」全球合计',
    scope: '仅长期证券（股票+国债+机构债+公司债）、仅美国一侧已交割净交易；不含短期票据、银行跨境流与直接投资，不等于全口径资本净流入，也不能代表中美双边净流。',
    nC: null,
    nCReason: 'missing_comparable',
    nCNote: '中国侧没有同期、同口径、同频率的经验证实测：SAFE 组合投资为季度且居民方定义不同；TIC「中国内地」行只记录中国居民买卖美国证券，属单侧子通道，均不能当作中国吸收的外资净流入 n_C。',
    auxiliary: {
      cnPeriod: cn?.period || null,
      cnTotal: Number.isFinite(cn?.total) ? cn.total : null,
      hkPeriod: hk?.period || null,
      hkTotal: Number.isFinite(hk?.total) ? hk.total : null
    },
    generatedAt: obs?.generated_at || null
  };
}

/** 兼容扁平 {nU,...} 与分享对象 {inputs:{nU:{value}}} 两种接口形式。 */
export function coerceIdentPayload(payload = {}) {
  if (!payload || typeof payload !== 'object') return { mode: 'scenario' };
  if (payload.inputs && typeof payload.inputs === 'object') {
    const g = (k) => {
      const node = payload.inputs[k];
      if (node && typeof node === 'object' && Object.hasOwn(node, 'value')) return node.value;
      return node ?? null;
    };
    return {
      mode: payload.mode,
      nU: g('nU'), nC: g('nC'), tol: g('tol'), capR: g('capR'), capUC: g('capUC'),
      observed_period: payload.observed_period ?? null
    };
  }
  return { ...payload, observed_period: payload.observed_period ?? payload.observedPeriod ?? null };
}

/** 生成可复算的分享载荷（不含时间戳，字段顺序固定）。 */
export function buildIdentShare(state = {}, calc = null) {
  const { mode, value } = sanitizeIdentInput(state);
  const c = calc || identifyIdent({ ...value, mode });
  const observed = state.observed && typeof state.observed === 'object' ? state.observed : null;
  return {
    schema: IDENT_SCHEMA,
    engine: IDENT_ENGINE,
    unit: '亿美元/月',
    mode: c.mode,
    observed_period: state.observedPeriod ?? observed?.period ?? null,
    inputs: {
      nU: {
        value: value.nU,
        unit: '亿美元/月',
        source: state.nUSource || (c.mode === 'observed' ? 'tic_table1_world' : 'scenario'),
        status: value.nU === null ? 'missing' : (c.mode === 'observed' ? 'observed' : 'scenario')
      },
      nC: {
        value: value.nC,
        unit: '亿美元/月',
        source: state.nCSource || (value.nC === null ? 'missing_comparable' : 'scenario'),
        status: value.nC === null ? 'missing_comparable' : (c.mode === 'observed' ? 'observed' : 'scenario')
      },
      tol: { value: value.tol, unit: '亿美元/月', source: 'scenario' },
      capR: { value: value.capR, unit: '亿美元/月/腿', source: 'scenario' },
      capUC: { value: value.capUC, unit: '亿美元/月（双向共用 capUC=capCU）', source: 'scenario' }
    },
    missing: (c.missing || []).map((m) => m.key),
    constraints: c.constraints ? {
      violated: c.constraints.violated.map((v) => v.key),
      checks: c.constraints.checks.map(({ key, inequality, ok, value: v, limit, gap }) => ({ key, inequality, ok, value: v, limit, gap })),
      min_feasible: c.constraints.minFeasible || null
    } : (c.minFeasible ? {
      violated: (c.oneSided || []).filter((v) => !v.ok).map((v) => v.key),
      checks: (c.oneSided || []).map(({ key, inequality, ok, value: v, limit, gap }) => ({ key, inequality, ok, value: v, limit, gap })),
      min_feasible: c.minFeasible
    } : null),
    result: {
      status: c.status,
      feasible: Boolean(c.feasible),
      minJ: c.result?.minJ ?? null,
      maxJ: c.result?.maxJ ?? null,
      width: c.result?.width ?? null
    },
    scope_note: 'n_U 为美国一侧 TIC 长期证券口径，不是全口径净流；n_C 缺值时不得判向，也不得用默认值代替。δ / capR / capUC 均为情景假设，非官方统计。',
    auxiliary: observed?.auxiliary || state.auxiliary || null
  };
}

function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlDecode(token) {
  const pad = token.length % 4 === 0 ? '' : '='.repeat(4 - (token.length % 4));
  const b64 = token.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** 分享链接用紧凑编码：{v,m,nU,nC,t,r,u,p}。 */
export function encodeIdentShare(state = {}) {
  const { mode, value } = sanitizeIdentInput(state);
  if (ASSUMPTION_KEYS.some((k) => value[k] === null)) {
    throw Error('当前识别输入缺少有效通道/误差假设，无法生成分享链接。');
  }
  const compact = {
    v: 1,
    m: mode,
    nU: value.nU,
    nC: value.nC,
    t: value.tol,
    r: value.capR,
    u: value.capUC,
    p: typeof state.observedPeriod === 'string' ? state.observedPeriod : null
  };
  return b64urlEncode(JSON.stringify(compact));
}

/** 解码并再次做安全校验；任何非法结构直接抛错，由调用方保留安全默认值。 */
export function decodeIdentShare(token) {
  if (typeof token !== 'string' || !token.trim()) throw Error('识别输入链接为空');
  let obj;
  try {
    obj = JSON.parse(b64urlDecode(token.trim()));
  } catch {
    throw Error('识别输入链接无法解析');
  }
  if (!obj || typeof obj !== 'object' || obj.v !== 1) throw Error('识别输入链接版本不受支持');
  const { value, issues } = sanitizeIdentInput({ nU: obj.nU, nC: obj.nC, tol: obj.t, capR: obj.r, capUC: obj.u });
  const invalid = ASSUMPTION_KEYS.filter((k) => value[k] === null);
  if (invalid.length) throw Error(`识别输入链接缺少有效假设：${invalid.join('、')}`);
  // 只有“实测 n_U + 缺 n_C”才保留实测模式；一旦出现 n_C 情景值即视为情景演示。
  const mode = obj.m === 'observed' && value.nC === null ? 'observed' : 'scenario';
  return {
    ...value,
    mode,
    observedPeriod: typeof obj.p === 'string' && /^\d{4}-\d{2}$/.test(obj.p) ? obj.p : null,
    nUSource: mode === 'observed' ? 'tic_table1_world' : (Number.isFinite(value.nU) ? 'manual' : null),
    nCSource: value.nC === null ? 'missing_comparable' : 'manual',
    issues
  };
}

export function identExportJSON(state = {}) {
  return JSON.stringify(buildIdentShare(state), null, 2);
}

/* ==================== V2.8 临界中转容量反推（capR*）与二维可识别相图（n_C, capR） ==================== */

const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

function computeObservedHorizontalSlice({ nU, tol, capR, capUC }) {
  const usReq = Math.max(0, nU - tol, -(nU + tol));
  if (capR + capUC < usReq - EPS) {
    return { feasible: false, ncLo: null, ncHi: null };
  }
  const chBound = capR + capUC + tol;
  const hubSpan = 2 * (capR + tol);
  const ncLo = clean6(Math.max(-chBound, -nU - hubSpan));
  const ncHi = clean6(Math.min(chBound, -nU + hubSpan));
  if (ncLo > ncHi + EPS) {
    return { feasible: false, ncLo: null, ncHi: null };
  }
  return { feasible: true, ncLo: Math.min(ncLo, ncHi), ncHi: Math.max(ncLo, ncHi) };
}

/**
 * V2.8 纯函数：针对给定 { mode, nU, nC, tol, capR, capUC } 精确解析计算：
 * - 单侧（nC === null）与双侧下的最小可行中转上限 minFeasibleCapR
 * - 锁定 C→U（J_max < 0）的临界中转上限 tippingCapR_CU 及非空性 lockableCU
 * - 锁定 U→C（J_min > 0）的临界中转上限 tippingCapR_UC 及非空性 lockableUC
 * - 当前点的确证净流下限 guaranteedMinFlowAbs 与结构化解读 headline / detail
 */
export function computeTippingThresholds(raw = {}) {
  const flat = coerceIdentPayload(raw);
  const { value, issues } = sanitizeIdentInput(flat);
  const hasExplicitMode = raw && typeof raw === 'object' && (raw.mode === 'observed' || raw.mode === 'scenario');
  const mode = hasExplicitMode
    ? normalizeMode(raw.mode)
    : (value.nC === null && value.nU !== null ? 'observed' : 'scenario');

  if (value.nU === null || ASSUMPTION_KEYS.some((k) => value[k] === null)) {
    return {
      valid: false,
      status: 'invalid',
      mode,
      scope: null,
      input: value,
      issues,
      currentlyFeasible: false,
      currentStatus: 'invalid',
      minFeasibleCapR: null,
      minCapRForHub: null,
      feasibleCapRGap: null,
      tippingCapR_CU: null,
      tippingCapR_UC: null,
      lockableCU: false,
      lockableUC: false,
      lockRangeCU: null,
      lockRangeUC: null,
      canLockCUByCapUC: false,
      canLockUCByCapUC: false,
      minCapUCForLockCU: null,
      minCapUCForLockUC: null,
      minCapUCAtCurrentCapR_CU: null,
      minCapUCAtCurrentCapR_UC: null,
      minCapUCInfimum_CU: null,
      minCapUCInfimum_UC: null,
      activeDirection: null,
      activeTippingCapR: null,
      lockedDirection: null,
      marginToTipping: null,
      excessOverTipping: null,
      guaranteedMinFlowAbs: null,
      feasibleNcRangeAtCurrentCapR: null,
      bounds: null,
      headline: '输入未就绪，暂无法反推临界中转容量',
      detail: '请提供有效的美国侧净流 n_U、统计误差界 δ 以及通道容量上限（capR、capUC）。'
    };
  }

  const { nU, nC, tol, capR, capUC } = value;
  const oneSided = nC === null;
  const scope = oneSided ? 'one_sided_us' : 'two_sided_lp';
  const usReq = clean6(Math.max(0, nU - tol, -(nU + tol)));
  const cnReq = oneSided ? 0 : clean6(Math.max(0, nC - tol, -(nC + tol)));
  const minCombined = oneSided ? usReq : clean6(Math.max(usReq, cnReq));
  const minCapRForHub = oneSided ? 0 : clean6(Math.max(0, Math.abs(nU + nC) / 2 - tol));
  const minFeasibleCapR = clean6(Math.max(0, minCapRForHub, minCombined - capUC));

  const tippingCapR_CU = oneSided
    ? clean6(Math.max(0, nU - tol))
    : clean6(Math.max(0, nU - tol, -(nC + tol)));
  const tippingCapR_UC = oneSided
    ? clean6(Math.max(0, -(nU + tol)))
    : clean6(Math.max(0, -(nU + tol), nC - tol));

  const lockableCU = minFeasibleCapR < tippingCapR_CU - EPS;
  const lockableUC = minFeasibleCapR < tippingCapR_UC - EPS;
  const lockRangeCU = lockableCU ? [minFeasibleCapR, tippingCapR_CU] : null;
  const lockRangeUC = lockableUC ? [minFeasibleCapR, tippingCapR_UC] : null;

  const structuralLockableCU = tippingCapR_CU > EPS && minCapRForHub < tippingCapR_CU - EPS;
  const structuralLockableUC = tippingCapR_UC > EPS && minCapRForHub < tippingCapR_UC - EPS;

  const minCapUCInfimum_CU = structuralLockableCU ? clean6(Math.max(0, minCombined - tippingCapR_CU)) : null;
  const minCapUCInfimum_UC = structuralLockableUC ? clean6(Math.max(0, minCombined - tippingCapR_UC)) : null;
  const minCapUCForFullWindow_CU = structuralLockableCU ? clean6(Math.max(0, minCombined - minCapRForHub)) : null;
  const minCapUCForFullWindow_UC = structuralLockableUC ? clean6(Math.max(0, minCombined - minCapRForHub)) : null;

  const minCapUCAtCurrentCapR_CU = (
    structuralLockableCU && capR + EPS >= minCapRForHub && capR < tippingCapR_CU - EPS
  ) ? clean6(Math.max(0, minCombined - capR)) : null;
  const minCapUCAtCurrentCapR_UC = (
    structuralLockableUC && capR + EPS >= minCapRForHub && capR < tippingCapR_UC - EPS
  ) ? clean6(Math.max(0, minCombined - capR)) : null;

  const minCapUCForLockCU = !structuralLockableCU
    ? null
    : (minCapUCAtCurrentCapR_CU !== null ? minCapUCAtCurrentCapR_CU : minCapUCForFullWindow_CU);
  const minCapUCForLockUC = !structuralLockableUC
    ? null
    : (minCapUCAtCurrentCapR_UC !== null ? minCapUCAtCurrentCapR_UC : minCapUCForFullWindow_UC);

  let currentlyFeasible = false;
  let currentStatus = 'infeasible';
  let lockedDirection = null;
  let guaranteedMinFlowAbs = null;
  let bounds = null;
  let feasibleNcRangeAtCurrentCapR = null;

  if (oneSided) {
    const slice = computeObservedHorizontalSlice(value);
    currentlyFeasible = slice.feasible;
    feasibleNcRangeAtCurrentCapR = slice.feasible ? [slice.ncLo, slice.ncHi] : null;
    if (!currentlyFeasible) {
      currentStatus = 'one_sided_infeasible';
      lockedDirection = null;
      guaranteedMinFlowAbs = null;
    } else if (capR < tippingCapR_CU - EPS && capUC > EPS) {
      currentStatus = 'one_sided_negative_locked';
      lockedDirection = 'C_to_U';
      guaranteedMinFlowAbs = clean6(tippingCapR_CU - capR);
    } else if (capR < tippingCapR_UC - EPS && capUC > EPS) {
      currentStatus = 'one_sided_positive_locked';
      lockedDirection = 'U_to_C';
      guaranteedMinFlowAbs = clean6(tippingCapR_UC - capR);
    } else {
      currentStatus = 'one_sided_unidentified';
      lockedDirection = null;
      guaranteedMinFlowAbs = 0;
    }
  } else {
    bounds = identifyBounds({
      nU, nC, tolU: tol, tolC: tol, capUC, capCU: capUC, capR
    });
    currentlyFeasible = bounds.feasible;
    currentStatus = bounds.status;
    if (!currentlyFeasible) {
      lockedDirection = null;
      guaranteedMinFlowAbs = null;
    } else if (bounds.status === 'negative_identified') {
      lockedDirection = 'C_to_U';
      guaranteedMinFlowAbs = clean6(Math.abs(bounds.maxJ));
    } else if (bounds.status === 'positive_identified') {
      lockedDirection = 'U_to_C';
      guaranteedMinFlowAbs = clean6(bounds.minJ);
    } else {
      lockedDirection = null;
      guaranteedMinFlowAbs = 0;
    }
  }

  const feasibleCapRGap = currentlyFeasible ? 0 : clean6(Math.max(0, minFeasibleCapR - capR));

  // 确定主参考方向与临界值 capR*（lockableCU 与 lockableUC 互斥；若均不可锁则参考结构可锁方向或较大临界值）
  let activeDirection = null;
  if (lockableCU) activeDirection = 'C_to_U';
  else if (lockableUC) activeDirection = 'U_to_C';
  else if (structuralLockableCU) activeDirection = 'C_to_U';
  else if (structuralLockableUC) activeDirection = 'U_to_C';
  else if (tippingCapR_CU > tippingCapR_UC && tippingCapR_CU > EPS) activeDirection = 'C_to_U';
  else if (tippingCapR_UC > EPS) activeDirection = 'U_to_C';

  const activeTippingCapR = activeDirection === 'C_to_U'
    ? tippingCapR_CU
    : activeDirection === 'U_to_C'
      ? tippingCapR_UC
      : 0;
  const activeLockable = activeDirection === 'C_to_U' ? lockableCU : activeDirection === 'U_to_C' ? lockableUC : false;

  const marginToTipping = (currentlyFeasible && lockedDirection)
    ? clean6(activeTippingCapR - capR)
    : null;
  const excessOverTipping = (currentlyFeasible && !lockedDirection && activeTippingCapR !== null)
    ? clean6(Math.max(0, capR - activeTippingCapR))
    : null;

  const dirLabel = activeDirection === 'C_to_U' ? '中→美（C→U，J_max < 0）' : '美→中（U→C，J_min > 0）';
  let headline = '';
  let detail = '';

  if (oneSided) {
    if (!currentlyFeasible) {
      headline = `单侧通道容量不足：当前 capR = ${fmtExact(capR)} 低于单侧最小可行下界 capR_min = ${fmtExact(minFeasibleCapR)}（缺口 ${fmtExact(feasibleCapRGap)} 亿美元/月/腿）`;
      detail = activeTippingCapR > EPS
        ? `美国侧 n_U = ${fmtSignedExact(nU)} 亿美元/月、δ = ${fmtExact(tol)} 时，单侧反推临界上限 capR* = ${fmtExact(activeTippingCapR)} 亿美元/月/腿（锁定${dirLabel}）。当前 capUC + capR = ${fmtExact(clean6(capUC + capR))} 未达单侧可行要求 ${fmtExact(usReq)}；需将 capR 调入 [${fmtExact(minFeasibleCapR)}, ${fmtExact(activeTippingCapR)})（或保持 capR=${fmtExact(capR)} 时将 capUC 上调至 ≥ ${fmtExact(minCapUCAtCurrentCapR_CU ?? minCapUCAtCurrentCapR_UC ?? usReq)}），才可在缺 n_C 时确证净流方向。`
        : `美国侧 |n_U| ≤ δ，净额落在统计误差带内；需将 capR 调至 ≥ ${fmtExact(minFeasibleCapR)} 以满足可行性，但单侧无法锁定净流方向。`;
    } else if (lockedDirection) {
      const flowDir = lockedDirection === 'C_to_U' ? '中→美（C→U）' : '美→中（U→C）';
      headline = `单侧临界反推已锁定${flowDir}：可确证至少 ${fmtExact(guaranteedMinFlowAbs)} 亿美元/月直连净流`;
      detail = `尽管中国侧 n_C 缺值，但当前 capR = ${fmtExact(capR)} 严格低于单侧临界值 capR* = ${fmtExact(activeTippingCapR)}（安全余量 ${fmtExact(marginToTipping)} 亿美元/月/腿），且满足单侧可行下界 capR_min = ${fmtExact(minFeasibleCapR)}。无论未知的 n_C 在可行区间 [${fmtSignedExact(feasibleNcRangeAtCurrentCapR[0])}, ${fmtSignedExact(feasibleNcRangeAtCurrentCapR[1])}] 内取何值，第三地中转均不足以解释美国侧净流，必有至少 ${fmtExact(guaranteedMinFlowAbs)} 亿美元/月${flowDir}直连净流。`;
    } else if (activeLockable) {
      headline = `单侧跨零不能判向：当前 capR = ${fmtExact(capR)} 超出临界值 capR* = ${fmtExact(activeTippingCapR)}（超出 ${fmtExact(excessOverTipping)} 亿美元/月/腿）`;
      detail = `固定 capUC = ${fmtExact(capUC)}、δ = ${fmtExact(tol)} 时，仅当 capR 落在 [${fmtExact(minFeasibleCapR)}, ${fmtExact(activeTippingCapR)}) 内才可由单侧锁定${dirLabel}。当前 capR ≥ ${fmtExact(activeTippingCapR)}，在可行域 n_C ∈ [${fmtSignedExact(feasibleNcRangeAtCurrentCapR[0])}, ${fmtSignedExact(feasibleNcRangeAtCurrentCapR[1])}] 内存在 J_UC = 0 的纯中转解，因此严格保持“不能判向”。`;
    } else {
      headline = `单侧跨零不能判向：当前通道假设下不存在可锁定方向的 capR 窗口`;
      detail = activeTippingCapR <= EPS
        ? `因 |n_U| ≤ δ（n_U = ${fmtSignedExact(nU)}，δ = ${fmtExact(tol)}），capR* = 0，单侧观测本身包含零净流，无法由收紧 capR 锁定方向。`
        : `当前直连上限 capUC = ${fmtExact(capUC)} 导致 capR_min = ${fmtExact(minFeasibleCapR)} ≥ capR* = ${fmtExact(activeTippingCapR)}；至少需上调直连容量 capUC > ${fmtExact(minCapUCInfimum_CU ?? minCapUCInfimum_UC ?? 0)}（至完全解锁需 capUC ≥ ${fmtExact(minCapUCForLockCU ?? minCapUCForLockUC)}）方存在单侧锁向区间。`;
    }
  } else {
    if (!currentlyFeasible) {
      headline = `双侧约束不可行：当前 capR = ${fmtExact(capR)} 低于最小可行 capR_min = ${fmtExact(minFeasibleCapR)}（缺口 ${fmtExact(feasibleCapRGap)} 亿美元/月/腿）`;
      if (activeLockable) {
        detail = `在固定 (n_U=${fmtSignedExact(nU)}, n_C=${fmtSignedExact(nC)}, δ=${fmtExact(tol)}, capUC=${fmtExact(capUC)}) 下，可行且锁定${dirLabel}的中转窗口为 capR ∈ [${fmtExact(minFeasibleCapR)}, ${fmtExact(activeTippingCapR)})；当前 capR 过小触发违约${minCapUCAtCurrentCapR_CU !== null || minCapUCAtCurrentCapR_UC !== null ? `（若保持 capR=${fmtExact(capR)} 不变，至少需 capUC ≥ ${fmtExact(minCapUCAtCurrentCapR_CU ?? minCapUCAtCurrentCapR_UC)}）` : `（受枢纽下界 capR_hub = ${fmtExact(minCapRForHub)} 约束，仅调大 capUC 无法在当前 capR 下可行）`}。`;
      } else {
        const capUcNote = (minCapUCForLockCU !== null || minCapUCForLockUC !== null)
          ? `需先将 capUC 上调至 ≥ ${fmtExact(minCapUCForLockCU ?? minCapUCForLockUC)} 才能打开锁向区间。`
          : `因枢纽守恒下界 capR_hub = ${fmtExact(minCapRForHub)} ≥ 临界值 capR* = ${fmtExact(activeTippingCapR)}，即使无限调大 capUC 也无法锁定方向。`;
        detail = `请先将 capR 上调至 ≥ ${fmtExact(minFeasibleCapR)} 恢复可行；注意当前参数下 capR_min ≥ capR*，${capUcNote}`;
      }
    } else if (lockedDirection) {
      const flowDir = lockedDirection === 'C_to_U' ? '中→美（C→U）' : '美→中（U→C）';
      headline = `双侧方向已锁定${flowDir}：确证直连净流至少 ${fmtExact(guaranteedMinFlowAbs)} 亿美元/月`;
      detail = `当前 capR = ${fmtExact(capR)} 位于可行锁向窗口 [${fmtExact(minFeasibleCapR)}, ${fmtExact(activeTippingCapR)}) 内，距临界翻转点 capR* = ${fmtExact(activeTippingCapR)} 尚有 ${fmtExact(marginToTipping)} 亿美元/月/腿余量；J_UC ∈ [${fmtSignedExact(bounds.minJ)}, ${fmtSignedExact(bounds.maxJ)}] 亿美元/月。`;
    } else if (activeLockable) {
      headline = `跨零未识别：当前 capR = ${fmtExact(capR)} 高于锁向临界值 capR* = ${fmtExact(activeTippingCapR)}（超出 ${fmtExact(excessOverTipping)} 亿美元/月/腿）`;
      detail = `当前 J_UC ∈ [${fmtSignedExact(bounds.minJ)}, ${fmtSignedExact(bounds.maxJ)}] 包含 0；若要锁定${dirLabel}，第三地单腿中转上限须收紧至 capR ∈ [${fmtExact(minFeasibleCapR)}, ${fmtExact(activeTippingCapR)})。`;
    } else {
      const capUcNote = (minCapUCForLockCU !== null || minCapUCForLockUC !== null)
        ? `当前直连 capUC = ${fmtExact(capUC)} 过窄导致 capR_min = ${fmtExact(minFeasibleCapR)} ≥ capR* = ${fmtExact(activeTippingCapR)}，至少需上调 capUC（例如 ≥ ${fmtExact(minCapUCForLockCU ?? minCapUCForLockUC)}）方可打开锁向窗口。`
        : (activeTippingCapR <= EPS
          ? `双侧净流均落在误差带 ±δ 内（capR* = 0），J_UC = 0 始终可行，任何 capR 均无法锁向。`
          : `双侧同向净额隐含枢纽吞吐下界 capR_hub = ${fmtExact(minCapRForHub)} ≥ capR* = ${fmtExact(activeTippingCapR)}，任何可行网络的中转容量都足以包含 J_UC = 0，调大 capUC 亦无法锁向。`);
      headline = `跨零未识别：给定参数下不存在可行且锁定方向的 capR（capR_min = ${fmtExact(minFeasibleCapR)} ≥ capR* = ${fmtExact(activeTippingCapR)}）`;
      detail = capUcNote;
    }
  }

  return {
    valid: true,
    status: currentStatus,
    mode,
    scope,
    input: value,
    issues,
    currentlyFeasible,
    currentStatus,
    minFeasibleCapR,
    minCapRForHub,
    feasibleCapRGap,
    tippingCapR_CU,
    tippingCapR_UC,
    lockableCU,
    lockableUC,
    lockRangeCU,
    lockRangeUC,
    canLockCUByCapUC: structuralLockableCU,
    canLockUCByCapUC: structuralLockableUC,
    minCapUCForLockCU,
    minCapUCForLockUC,
    minCapUCAtCurrentCapR_CU,
    minCapUCAtCurrentCapR_UC,
    minCapUCInfimum_CU,
    minCapUCInfimum_UC,
    activeDirection,
    activeTippingCapR,
    lockedDirection,
    marginToTipping,
    excessOverTipping,
    guaranteedMinFlowAbs,
    feasibleNcRangeAtCurrentCapR,
    bounds,
    headline,
    detail
  };
}

function snapNiceBound(rawVal, step, dir) {
  if (dir < 0) return -Math.ceil((Math.abs(rawVal) - 1e-9) / step) * step;
  return Math.ceil((rawVal - 1e-9) / step) * step;
}

function chooseAxisStep(span) {
  if (span <= 1400) return 100;
  if (span <= 4200) return 200;
  if (span <= 12000) return 500;
  return 1000;
}

function computeAdaptivePhaseDomain(value, tip, opts = {}) {
  const { nU, nC, tol, capR, capUC } = value;
  const absNu = Math.abs(nU);
  const usReq = Math.max(0, nU - tol, -(nU + tol));
  const oneSidedMinCapR = Math.max(0, usReq - capUC);
  const oneSidedTipCU = Math.max(0, nU - tol);
  const oneSidedTipUC = Math.max(0, -(nU + tol));

  const xAnchors = [0, -nU];
  if (Number.isFinite(nC)) xAnchors.push(nC);

  const yAnchors = [0, capR, oneSidedMinCapR, oneSidedTipCU, oneSidedTipUC];
  if (Number.isFinite(tip?.minFeasibleCapR)) yAnchors.push(tip.minFeasibleCapR);
  if (Number.isFinite(tip?.tippingCapR_CU)) yAnchors.push(tip.tippingCapR_CU);
  if (Number.isFinite(tip?.tippingCapR_UC)) yAnchors.push(tip.tippingCapR_UC);

  const minAnchorX = Math.min(...xAnchors);
  const maxAnchorX = Math.max(...xAnchors);
  const maxAnchorY = Math.max(...yAnchors);

  let xMin;
  let xMax;
  let yMax;

  const fitsCompact = minAnchorX >= -480 && maxAnchorX <= 480 && maxAnchorY <= 480;
  if (fitsCompact) {
    xMin = -600;
    xMax = 600;
    yMax = 600;
  } else {
    const scaleRef = Math.max(600, absNu, Number.isFinite(nC) ? Math.abs(nC) : 0, maxAnchorY);
    const padX = Math.max(80, 0.12 * scaleRef);
    let rawXMin = Math.min(-600, -nU < 0 ? -nU * 1.35 : -0.6 * absNu, minAnchorX - (minAnchorX < 0 ? padX : 0));
    let rawXMax = Math.max(600, -nU > 0 ? -nU * 1.35 : 0.6 * absNu, maxAnchorX + (maxAnchorX > 0 ? padX : 0));
    if (Number.isFinite(nC)) {
      rawXMin = Math.min(rawXMin, nC - padX);
      rawXMax = Math.max(rawXMax, nC + padX);
    }
    const rawYMax = Math.max(600, maxAnchorY * 1.35, capR + Math.max(60, 0.12 * scaleRef));
    const stepX = chooseAxisStep(rawXMax - rawXMin);
    const stepY = chooseAxisStep(rawYMax);
    xMin = snapNiceBound(rawXMin, stepX, -1);
    xMax = snapNiceBound(rawXMax, stepX, 1);
    yMax = snapNiceBound(rawYMax, stepY, 1);
  }

  if (Number.isFinite(opts.xMin)) xMin = opts.xMin;
  if (Number.isFinite(opts.xMax)) xMax = opts.xMax;
  if (Number.isFinite(opts.yMax) && opts.yMax > 0) yMax = opts.yMax;
  if (xMin >= xMax) xMax = xMin + 600;

  return { xMin, xMax, yMin: 0, yMax };
}

function computePhaseKnots({ nU, tol, capUC }, { xMin, xMax, yMax }) {
  const usReq = Math.max(0, nU - tol, -(nU + tol));
  // 全部 11 条仿射直线 y = m * x + b，两两求交即可覆盖所有分段线性折点
  const lines = [
    [0, 0],
    [0, yMax],
    [0, usReq - capUC],
    [0, nU - tol],
    [0, -nU - tol],
    [1, -tol - capUC],
    [1, -tol],
    [-1, -tol - capUC],
    [-1, -tol],
    [0.5, 0.5 * nU - tol],
    [-0.5, -0.5 * nU - tol]
  ];
  const raw = [xMin, xMax, 0, -nU, nU, -tol, tol];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const dm = lines[i][0] - lines[j][0];
      if (Math.abs(dm) > 1e-12) {
        raw.push((lines[j][1] - lines[i][1]) / dm);
      }
    }
  }
  const clamped = raw
    .filter((x) => Number.isFinite(x) && x >= xMin - 1e-9 && x <= xMax + 1e-9)
    .map((x) => Math.max(xMin, Math.min(xMax, x)))
    .sort((a, b) => a - b);
  const knots = [];
  for (const x of clamped) {
    if (!knots.length || x - knots[knots.length - 1] > 1e-7) {
      knots.push(x);
    }
  }
  if (knots.length === 1) knots.push(xMax);
  return knots;
}

function mergeCollinearPolyline(pts) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = out[out.length - 1];
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const cross = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
    if (Math.abs(cross) > 1e-6) out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function extractBoundarySegments(knots, evalY, isActive) {
  const segments = [];
  let cur = null;
  for (let i = 0; i < knots.length - 1; i++) {
    const x0 = knots[i];
    const x1 = knots[i + 1];
    const xm = 0.5 * (x0 + x1);
    if (isActive(xm)) {
      const p0 = [clean6(x0), clean6(evalY(x0))];
      const p1 = [clean6(x1), clean6(evalY(x1))];
      if (!cur) {
        cur = [p0, p1];
      } else {
        cur.push(p1);
      }
    } else if (cur) {
      segments.push(mergeCollinearPolyline(cur));
      cur = null;
    }
  }
  if (cur) segments.push(mergeCollinearPolyline(cur));
  return segments;
}

function extractBandPolygons(knots, yBotFn, yTopFn) {
  const polygons = [];
  let runStart = null;
  const flush = (endIdx) => {
    if (runStart === null) return;
    const topPts = [];
    const botPts = [];
    for (let k = runStart; k <= endIdx; k++) {
      const x = knots[k];
      topPts.push([clean6(x), clean6(yTopFn(x))]);
      botPts.push([clean6(x), clean6(yBotFn(x))]);
    }
    const mergedTop = mergeCollinearPolyline(topPts);
    const mergedBot = mergeCollinearPolyline(botPts).reverse();
    const ring = [...mergedTop];
    for (const p of mergedBot) {
      const last = ring[ring.length - 1];
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-6) {
        ring.push(p);
      }
    }
    if (ring.length >= 3) polygons.push(ring);
    runStart = null;
  };
  for (let i = 0; i < knots.length - 1; i++) {
    const xm = 0.5 * (knots[i] + knots[i + 1]);
    if (yTopFn(xm) - yBotFn(xm) > 1e-7) {
      if (runStart === null) runStart = i;
    } else {
      flush(i);
    }
  }
  flush(knots.length - 1);
  return polygons;
}

/**
 * V2.8 纯函数：生成固定 (n_U, δ, capUC) 切片下的 (n_C, capR) 二维可识别相图网格、解析边界折线与分区多边形。
 * 每个格点的状态与区间均严格调用 engine.mjs#identifyBounds 计算，保证 100% 一致。
 */
export function computePhaseDiagramData(raw = {}, opts = {}) {
  const tip = computeTippingThresholds(raw);
  if (!tip.valid) {
    return { valid: false, status: 'invalid', mode: tip.mode, input: tip.input, issues: tip.issues, tipping: tip };
  }

  const { input: value, mode } = tip;
  const { nU, nC, tol, capR, capUC } = value;
  const cols = Number.isInteger(opts.cols) && opts.cols >= 8 ? opts.cols : 64;
  const rows = Number.isInteger(opts.rows) && opts.rows >= 8 ? opts.rows : 48;
  const domain = computeAdaptivePhaseDomain(value, tip, opts);
  const { xMin, xMax, yMin, yMax } = domain;

  const dx = (xMax - xMin) / cols;
  const dy = (yMax - yMin) / rows;

  const grid = [];
  const cells = [];
  const counts = {
    negative_identified: 0,
    positive_identified: 0,
    unidentified_spans_zero: 0,
    infeasible: 0
  };

  for (let r = 0; r < rows; r++) {
    const y0 = clean6(yMin + r * dy);
    const y1 = clean6(yMin + (r + 1) * dy);
    const sampleCapR = Math.max(0, round2(yMin + (r + 0.5) * dy));
    const rowArr = [];
    for (let c = 0; c < cols; c++) {
      const x0 = clean6(xMin + c * dx);
      const x1 = clean6(xMin + (c + 1) * dx);
      const sampleNc = round2(xMin + (c + 0.5) * dx);
      const res = identifyBounds({
        nU,
        nC: sampleNc,
        tolU: tol,
        tolC: tol,
        capUC,
        capCU: capUC,
        capR: sampleCapR
      });
      counts[res.status] = (counts[res.status] || 0) + 1;
      const cell = {
        row: r,
        col: c,
        x0,
        x1,
        y0,
        y1,
        nC: sampleNc,
        capR: sampleCapR,
        feasible: res.feasible,
        status: res.status,
        minJ: res.minJ,
        maxJ: res.maxJ,
        width: res.width
      };
      rowArr.push(cell);
      cells.push(cell);
    }
    grid.push(rowArr);
  }

  // 解析函数与精确折线/分区多边形
  const usReq = Math.max(0, nU - tol, -(nU + tol));
  const fFeas = (x) => Math.max(
    0,
    usReq - capUC,
    Math.abs(x) - tol - capUC,
    Math.abs(nU + x) / 2 - tol
  );
  const gCU = (x) => Math.max(0, nU - tol, -x - tol);
  const gUC = (x) => Math.max(0, -nU - tol, x - tol);
  const clampY = (y) => Math.max(0, Math.min(yMax, y));

  const knots = computePhaseKnots(value, domain);

  const feasibilityBoundary = extractBoundarySegments(
    knots,
    (x) => clampY(fFeas(x)),
    (xm) => {
      const y = fFeas(xm);
      return y > EPS && y <= yMax + EPS;
    }
  );

  const jMaxZeroBoundary = capUC > EPS
    ? extractBoundarySegments(
      knots,
      (x) => clampY(gCU(x)),
      (xm) => {
        const g = gCU(xm);
        const f = fFeas(xm);
        return g > EPS && g > f + EPS && g <= yMax + EPS;
      }
    )
    : [];

  const jMinZeroBoundary = capUC > EPS
    ? extractBoundarySegments(
      knots,
      (x) => clampY(gUC(x)),
      (xm) => {
        const g = gUC(xm);
        const f = fFeas(xm);
        return g > EPS && g > f + EPS && g <= yMax + EPS;
      }
    )
    : [];

  const yFeasC = (x) => clampY(fFeas(x));
  const yCuTop = (x) => (capUC > EPS ? clampY(Math.max(fFeas(x), gCU(x))) : yFeasC(x));
  const yUcTop = (x) => (capUC > EPS ? clampY(Math.max(fFeas(x), gUC(x))) : yFeasC(x));
  const yUnkBot = (x) => Math.max(yFeasC(x), yCuTop(x), yUcTop(x));

  const regions = {
    infeasible: extractBandPolygons(knots, () => 0, yFeasC),
    negative_identified: extractBandPolygons(knots, yFeasC, yCuTop),
    positive_identified: extractBandPolygons(knots, yFeasC, yUcTop),
    unidentified_spans_zero: extractBandPolygons(knots, yUnkBot, () => yMax)
  };

  const obsSlice = computeObservedHorizontalSlice(value);
  const visibleSlice = obsSlice.feasible && obsSlice.ncHi >= xMin && obsSlice.ncLo <= xMax
    ? [clean6(Math.max(xMin, obsSlice.ncLo)), clean6(Math.min(xMax, obsSlice.ncHi))]
    : null;

  return {
    valid: true,
    mode,
    input: value,
    domain,
    cols,
    rows,
    dx: clean6(dx),
    dy: clean6(dy),
    grid,
    cells,
    counts,
    boundaries: {
      feasibility: feasibilityBoundary,
      jMaxZero: jMaxZeroBoundary,
      jMinZero: jMinZeroBoundary
    },
    regions,
    tipping: tip,
    anchors: {
      zeroNc: 0,
      balancedNc: clean6(-nU),
      currentNc: nC,
      currentCapR: capR,
      minFeasibleCapR: tip.minFeasibleCapR,
      tippingCapR_CU: tip.tippingCapR_CU,
      tippingCapR_UC: tip.tippingCapR_UC,
      observedSlice: {
        capR,
        feasible: obsSlice.feasible,
        ncRange: obsSlice.feasible ? [obsSlice.ncLo, obsSlice.ncHi] : null,
        visibleNcRange: visibleSlice,
        lockedDirection: nC === null ? tip.lockedDirection : null,
        guaranteedMinFlowAbs: nC === null ? tip.guaranteedMinFlowAbs : null
      }
    }
  };
}

