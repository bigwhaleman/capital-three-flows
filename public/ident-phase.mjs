/** V2.8 临界中转容量反推（capR*）摘要卡与 (n_C, capR) 二维可识别相图交互模块。
 *
 * 纪律：
 * - 纯调用 ident-core.mjs 中的 computeTippingThresholds / computePhaseDiagramData，不改引擎逻辑。
 * - mode === 'observed' 且 n_C === null 时，仅绘制水平线 capR = 当前值并标出可行 n_C 区间段，绝不伪造任何 n_C 圆点。
 * - mode === 'scenario' 且 n_C 有限时，绘制十字靶标圆点 (n_C, capR)。
 * - 支持鼠标悬停浮窗、键盘 ↑↓←→ 格点探针 + aria-live 读屏、点击/Enter 触发 onSelectScenario({ nC, capR }) 一键试算。
 */
import {
  fmtExact,
  fmtSignedExact,
  computeTippingThresholds,
  computePhaseDiagramData
} from './ident-core.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const STATUS_META = Object.freeze({
  negative_identified: {
    short: '锁定 C→U（J_max < 0）',
    badgeClass: 'b-neg',
    tone: 'tone-neg'
  },
  positive_identified: {
    short: '锁定 U→C（J_min > 0）',
    badgeClass: 'b-pos',
    tone: 'tone-pos'
  },
  unidentified_spans_zero: {
    short: '跨零未识别（0 ∈ [J_min, J_max]）',
    badgeClass: 'b-unk',
    tone: 'tone-unk'
  },
  infeasible: {
    short: '容量不可行（可行集为空）',
    badgeClass: 'b-inf',
    tone: 'tone-neutral'
  }
});

function buildTicks(min, max, targetCount = 6) {
  const span = max - min;
  if (!(span > 0)) return [min];
  const rawStep = span / targetCount;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / mag;
  const mult = norm <= 1.2 ? 1 : norm <= 2.5 ? 2 : norm <= 5.5 ? 5 : 10;
  const step = mult * mag;
  const start = Math.ceil((min - 1e-9) / step) * step;
  const ticks = [];
  for (let v = start; v <= max + 1e-9; v += step) {
    const clean = Math.abs(v) < 1e-9 ? 0 : Math.round(v * 1e6) / 1e6;
    ticks.push(clean);
  }
  if (!ticks.includes(0) && min <= 0 && max >= 0) {
    ticks.push(0);
    ticks.sort((a, b) => a - b);
  }
  return ticks;
}

function polygonToPath(ring, sx, sy) {
  if (!ring || ring.length < 3) return '';
  return ring
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${sx(x).toFixed(2)},${sy(y).toFixed(2)}`)
    .join(' ') + ' Z';
}

function segmentsToPath(segments, sx, sy) {
  if (!segments || !segments.length) return '';
  return segments
    .filter((seg) => seg.length >= 2)
    .map((seg) => seg.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${sx(x).toFixed(2)},${sy(y).toFixed(2)}`).join(' '))
    .join(' ');
}

function renderSummaryCards(tip, obsMeta) {
  const { input, scope } = tip;
  const oneSided = scope === 'one_sided_us';
  const periodTag = tip.mode === 'observed' && obsMeta?.period ? ` · ${obsMeta.period}` : '';

  // Card 1: capR_min
  const minFeasSub = oneSided
    ? `单侧可行要求 capUC + capR ≥ ${fmtExact(Math.max(0, Math.abs(input.nU) - input.tol), 2)}（当前 capUC = ${fmtExact(input.capUC, 2)}）`
    : `双侧综合通道下界与枢纽下界 capR_hub = ${fmtExact(tip.minCapRForHub, 2)} 亿美元/月/腿`;

  // Card 2: capR*
  let tipTitle = '锁向临界中转上限';
  let tipCode = 'capR*';
  let tipVal = '0';
  let tipTone = 'tone-neutral';
  let tipSub = '';

  if (tip.activeDirection === 'C_to_U') {
    tipTitle = '锁定 C→U 临界上限';
    tipCode = 'capR*_CU';
    tipVal = fmtExact(tip.tippingCapR_CU, 2);
    tipTone = tip.lockableCU ? 'tone-neg' : 'tone-unk';
    if (tip.lockableCU) {
      tipSub = `可行锁向窗 [${fmtExact(tip.minFeasibleCapR, 2)}, ${fmtExact(tip.tippingCapR_CU, 2)})；反向 capR*_UC = ${fmtExact(tip.tippingCapR_UC, 2)}`;
    } else if (tip.canLockCUByCapUC) {
      tipSub = `当前 capR_min ≥ capR*_CU（不可锁）；需上调 capUC ≥ ${fmtExact(tip.minCapUCForLockCU, 2)} 解锁`;
    } else {
      tipSub = `枢纽下界 capR_hub = ${fmtExact(tip.minCapRForHub, 2)} ≥ capR*_CU，调大 capUC 亦无法锁向`;
    }
  } else if (tip.activeDirection === 'U_to_C') {
    tipTitle = '锁定 U→C 临界上限';
    tipCode = 'capR*_UC';
    tipVal = fmtExact(tip.tippingCapR_UC, 2);
    tipTone = tip.lockableUC ? 'tone-pos' : 'tone-unk';
    if (tip.lockableUC) {
      tipSub = `可行锁向窗 [${fmtExact(tip.minFeasibleCapR, 2)}, ${fmtExact(tip.tippingCapR_UC, 2)})；反向 capR*_CU = ${fmtExact(tip.tippingCapR_CU, 2)}`;
    } else if (tip.canLockUCByCapUC) {
      tipSub = `当前 capR_min ≥ capR*_UC（不可锁）；需上调 capUC ≥ ${fmtExact(tip.minCapUCForLockUC, 2)} 解锁`;
    } else {
      tipSub = `枢纽下界 capR_hub = ${fmtExact(tip.minCapRForHub, 2)} ≥ capR*_UC，调大 capUC 亦无法锁向`;
    }
  } else {
    tipVal = '0';
    tipTone = 'tone-unk';
    tipSub = `净流落在 ±δ 误差带内（capR*_CU = ${fmtExact(tip.tippingCapR_CU, 2)}，capR*_UC = ${fmtExact(tip.tippingCapR_UC, 2)}），无锁向点`;
  }

  // Card 3: 当前 capR 距临界点余量 / 缺口
  let gapLabel = '当前 capR 距临界值';
  let gapCode = `capR=${fmtExact(input.capR, 2)}`;
  let gapVal = '';
  let gapTone = 'tone-unk';
  let gapSub = '';

  if (!tip.currentlyFeasible) {
    gapLabel = '距最小可行缺口';
    gapVal = `差 ${fmtExact(tip.feasibleCapRGap, 2)} <small>亿美元/月</small>`;
    gapTone = 'tone-neg';
    const altCapUc = tip.minCapUCAtCurrentCapR_CU ?? tip.minCapUCAtCurrentCapR_UC;
    gapSub = altCapUc !== null
      ? `需将 capR 上调至 ≥ ${fmtExact(tip.minFeasibleCapR, 2)}，或保持当前 capR 上调 capUC ≥ ${fmtExact(altCapUc, 2)}`
      : `当前 capR 低于下界 ${fmtExact(tip.minFeasibleCapR, 2)}，须先上调 capR 消除容量违约`;
  } else if (tip.lockedDirection) {
    gapLabel = '锁向安全余量';
    gapVal = `余量 ${fmtExact(tip.marginToTipping, 2)} <small>亿美元/月</small>`;
    gapTone = tip.lockedDirection === 'C_to_U' ? 'tone-neg' : 'tone-pos';
    gapSub = `当前 capR < capR*（${fmtExact(tip.activeTippingCapR, 2)}），中转再扩大 ${fmtExact(tip.marginToTipping, 2)} 才会跨零失锁`;
  } else if (tip.lockableCU || tip.lockableUC) {
    gapLabel = '超出锁向临界值';
    gapVal = `超出 +${fmtExact(tip.excessOverTipping, 2)} <small>亿美元/月</small>`;
    gapTone = 'tone-unk';
    gapSub = `当前 capR ≥ capR*（${fmtExact(tip.activeTippingCapR, 2)}）；收紧至 < ${fmtExact(tip.activeTippingCapR, 2)} 方可锁向`;
  } else {
    gapLabel = '锁向余量状态';
    gapVal = `无锁向窗`;
    gapTone = 'tone-unk';
    gapSub = `当前 capUC=${fmtExact(input.capUC, 2)} 下不存在满足 capR_min ≤ capR < capR* 的区间`;
  }

  // Card 4: 单侧反推结论 / 当前确证下限
  let fourthLabel = oneSided ? `单侧反推结论${periodTag}` : '当前点确证净流下限';
  let fourthCode = oneSided ? 'n_C 缺值反推' : '|J_UC|_min';
  let fourthVal = '';
  let fourthTone = 'tone-unk';
  let fourthSub = '';

  if (oneSided) {
    if (!tip.currentlyFeasible) {
      fourthVal = '不可行·不判向';
      fourthTone = 'tone-unk';
      fourthSub = tip.tippingCapR_CU > 0
        ? `反推法则：若可行且 capR < ${fmtExact(tip.tippingCapR_CU, 2)}，任意可行 n_C 必有至少 (${fmtExact(tip.tippingCapR_CU, 2)} − capR) 净流向美国`
        : `单侧通道总容量不足，且无法仅凭单侧净额判向`;
    } else if (tip.lockedDirection) {
      const dirTag = tip.lockedDirection === 'C_to_U' ? 'C→U' : 'U→C';
      fourthVal = `≥ ${fmtExact(tip.guaranteedMinFlowAbs, 2)} <small>${dirTag}</small>`;
      fourthTone = tip.lockedDirection === 'C_to_U' ? 'tone-neg' : 'tone-pos';
      fourthSub = `无需假定 n_C：在全部可行 n_C ∈ [${fmtSignedExact(tip.feasibleNcRangeAtCurrentCapR[0], 1)}, ${fmtSignedExact(tip.feasibleNcRangeAtCurrentCapR[1], 1)}] 上均成立`;
    } else {
      fourthVal = '0 <small>跨零·不能判向</small>';
      fourthTone = 'tone-unk';
      fourthSub = `可行 n_C ∈ [${fmtSignedExact(tip.feasibleNcRangeAtCurrentCapR[0], 1)}, ${fmtSignedExact(tip.feasibleNcRangeAtCurrentCapR[1], 1)}] 内存在 J_UC = 0 的纯中转解`;
    }
  } else if (!tip.currentlyFeasible) {
    fourthVal = '— <small>不可行</small>';
    fourthTone = 'tone-neutral';
    fourthSub = `当前 (n_C=${fmtSignedExact(input.nC, 2)}, capR=${fmtExact(input.capR, 2)}) 位于相图不可行区`;
  } else if (tip.lockedDirection) {
    const dirTag = tip.lockedDirection === 'C_to_U' ? 'C→U' : 'U→C';
    fourthVal = `≥ ${fmtExact(tip.guaranteedMinFlowAbs, 2)} <small>${dirTag}</small>`;
    fourthTone = tip.lockedDirection === 'C_to_U' ? 'tone-neg' : 'tone-pos';
    fourthSub = `精确识别区间 J_UC ∈ [${fmtSignedExact(tip.bounds.minJ, 2)}, ${fmtSignedExact(tip.bounds.maxJ, 2)}] 亿美元/月`;
  } else {
    fourthVal = '0 <small>跨零未识别</small>';
    fourthTone = 'tone-unk';
    fourthSub = `0 落在 J_UC ∈ [${fmtSignedExact(tip.bounds.minJ, 2)}, ${fmtSignedExact(tip.bounds.maxJ, 2)}] 内，不能锁定直连方向`;
  }

  return `<div class="id-phase-kpis" data-phase-kpis>
    <div class="id-phase-kpi tone-neutral" data-kpi="min-feasible">
      <div class="id-phase-kpi-label"><span>最小可行中转上限</span><code>capR_min</code></div>
      <div class="id-phase-kpi-val">${esc(fmtExact(tip.minFeasibleCapR, 2))}<small>亿美元/月/腿</small></div>
      <div class="id-phase-kpi-sub">${esc(minFeasSub)}</div>
    </div>
    <div class="id-phase-kpi ${tipTone}" data-kpi="tipping">
      <div class="id-phase-kpi-label"><span>${esc(tipTitle)}</span><code>${esc(tipCode)}</code></div>
      <div class="id-phase-kpi-val">${esc(tipVal)}<small>亿美元/月/腿</small></div>
      <div class="id-phase-kpi-sub">${esc(tipSub)}</div>
    </div>
    <div class="id-phase-kpi ${gapTone}" data-kpi="margin">
      <div class="id-phase-kpi-label"><span>${esc(gapLabel)}</span><code>${esc(gapCode)}</code></div>
      <div class="id-phase-kpi-val">${gapVal}</div>
      <div class="id-phase-kpi-sub">${esc(gapSub)}</div>
    </div>
    <div class="id-phase-kpi ${fourthTone}" data-kpi="guaranteed">
      <div class="id-phase-kpi-label"><span>${esc(fourthLabel)}</span><code>${esc(fourthCode)}</code></div>
      <div class="id-phase-kpi-val">${fourthVal}</div>
      <div class="id-phase-kpi-sub">${esc(fourthSub)}</div>
    </div>
  </div>`;
}

function formatCellTooltipHtml(cell, input) {
  const meta = STATUS_META[cell.status] || STATUS_META.unidentified_spans_zero;
  const usReq = Math.max(0, Math.abs(input.nU) - input.tol);
  const reqCapR = Math.max(
    0,
    usReq - input.capUC,
    Math.abs(cell.nC) - input.tol - input.capUC,
    Math.abs(input.nU + cell.nC) / 2 - input.tol
  );
  const boundsRow = cell.feasible
    ? `<div class="pt-row"><span>J_UC 可行区间</span><b>[${esc(fmtSignedExact(cell.minJ, 2))}, ${esc(fmtSignedExact(cell.maxJ, 2))}]</b></div>
       <div class="pt-row"><span>隐含枢纽 n_R</span><b>${esc(fmtSignedExact(-(input.nU + cell.nC), 2))}</b></div>`
    : `<div class="pt-row"><span>该 n_C 最小可行 capR</span><b>≥ ${esc(fmtExact(reqCapR, 2))}</b></div>
       <div class="pt-row"><span>当前格点缺口</span><b>${esc(fmtExact(Math.max(0, reqCapR - cell.capR), 2))} 亿/月</b></div>`;
  return `<div class="pt-head">n_C = ${esc(fmtSignedExact(cell.nC, 2))} · capR = ${esc(fmtExact(cell.capR, 2))}</div>
    <span class="pt-badge ${meta.badgeClass}">${esc(meta.short)}</span>
    ${boundsRow}
    <div class="pt-hint">点击或按 Enter 载入该假设点（非实测）试算</div>`;
}

function formatCellLiveAnnouncement(cell) {
  const meta = STATUS_META[cell.status] || STATUS_META.unidentified_spans_zero;
  const detail = cell.feasible
    ? `J_UC 区间 [${fmtSignedExact(cell.minJ, 2)}, ${fmtSignedExact(cell.maxJ, 2)}] 亿美元/月`
    : '容量约束不可行';
  return `相图探针：假设 n_C = ${fmtSignedExact(cell.nC, 2)}，capR = ${fmtExact(cell.capR, 2)} 亿美元/月，分区为${meta.short}，${detail}。按回车键可载入假设情景试算。`;
}

export function renderIdentPhase(container, idState, { obsMeta = null, onSelectScenario = null } = {}) {
  if (!container) return null;

  const hadSvgFocus = Boolean(
    typeof document !== 'undefined' &&
    document.activeElement &&
    typeof container.contains === 'function' &&
    container.contains(document.activeElement) &&
    String(document.activeElement.tagName || '').toLowerCase() === 'svg'
  );

  const phase = computePhaseDiagramData(idState);
  if (!phase.valid) {
    container.innerHTML = `<section class="id-phase-chart-card" data-phase-invalid>
      <div class="id-phase-head">
        <div>
          <h3>临界中转容量反推（capR*）与二维可识别相图（n_C × capR）</h3>
          <p>${esc(phase.tipping?.detail || '当前输入缺少有效美国侧净流 n_U 或通道参数，补齐后自动生成二维可识别相图。')}</p>
        </div>
      </div>
    </section>`;
    return phase;
  }

  const { tipping: tip, domain, grid, cols, rows, regions, boundaries, anchors, input } = phase;
  const W = 760;
  const H = 372;
  const pad = { l: 64, r: 24, t: 20, b: 46 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;

  const sx = (x) => pad.l + ((x - domain.xMin) / (domain.xMax - domain.xMin)) * pw;
  const sy = (y) => pad.t + ph - ((y - domain.yMin) / (domain.yMax - domain.yMin)) * ph;

  const xTicks = buildTicks(domain.xMin, domain.xMax, 6);
  const yTicks = buildTicks(domain.yMin, domain.yMax, 5);

  const infPaths = regions.infeasible.map((r) => polygonToPath(r, sx, sy)).join(' ');
  const negPaths = regions.negative_identified.map((r) => polygonToPath(r, sx, sy)).join(' ');
  const posPaths = regions.positive_identified.map((r) => polygonToPath(r, sx, sy)).join(' ');
  const unkPaths = regions.unidentified_spans_zero.map((r) => polygonToPath(r, sx, sy)).join(' ');

  const feasLinePath = segmentsToPath(boundaries.feasibility, sx, sy);
  const cuLinePath = segmentsToPath(boundaries.jMaxZero, sx, sy);
  const ucLinePath = segmentsToPath(boundaries.jMinZero, sx, sy);

  // 参考锚点线：n_C = 0 与 n_C = -n_U（枢纽零净吸收线）
  const refZeroX = domain.xMin <= 0 && domain.xMax >= 0 ? sx(0) : null;
  const balNc = anchors.balancedNc;
  const refBalX = balNc >= domain.xMin && balNc <= domain.xMax && Math.abs(balNc) > 1e-6 ? sx(balNc) : null;

  // 当前状态标记：严格区分 n_C === null（只画水平线 + 可行区间段，绝不伪造 n_C 点）与双侧情景（画十字靶标圆点）
  const curY = sy(Math.max(domain.yMin, Math.min(domain.yMax, input.capR)));
  let stateMarkerSvg = '';
  if (input.nC === null) {
    const obsSlice = anchors.observedSlice;
    const lineStroke = obsSlice.feasible ? 'var(--phase-obs-stroke)' : 'var(--phase-neg-stroke)';
    let segSvg = '';
    let labelText = '';
    if (obsSlice.feasible && obsSlice.visibleNcRange) {
      const [vx0, vx1] = obsSlice.visibleNcRange;
      const sx0 = sx(vx0);
      const sx1 = sx(vx1);
      segSvg = `<g data-marker="observed-feasible-segment">
        <line x1="${sx0.toFixed(2)}" y1="${curY.toFixed(2)}" x2="${sx1.toFixed(2)}" y2="${curY.toFixed(2)}" stroke="var(--phase-obs-stroke)" stroke-width="4" stroke-linecap="round" />
        <line x1="${sx0.toFixed(2)}" y1="${(curY - 6).toFixed(2)}" x2="${sx0.toFixed(2)}" y2="${(curY + 6).toFixed(2)}" stroke="var(--phase-obs-stroke)" stroke-width="2" />
        <line x1="${sx1.toFixed(2)}" y1="${(curY - 6).toFixed(2)}" x2="${sx1.toFixed(2)}" y2="${(curY + 6).toFixed(2)}" stroke="var(--phase-obs-stroke)" stroke-width="2" />
      </g>`;
      labelText = `当前 capR=${fmtExact(input.capR, 1)} · 可行 n_C ∈ [${fmtSignedExact(obsSlice.ncRange[0], 0)}, ${fmtSignedExact(obsSlice.ncRange[1], 0)}]（缺 n_C 实测·不标点）`;
    } else {
      labelText = `当前 capR=${fmtExact(input.capR, 1)} < 单侧下界 ${fmtExact(tip.minFeasibleCapR, 1)}（全线不可行·无 n_C 点）`;
    }
    const labelY = curY > pad.t + 22 ? curY - 9 : curY + 15;
    stateMarkerSvg = `<g data-marker="observed-line">
      <line x1="${pad.l}" y1="${curY.toFixed(2)}" x2="${W - pad.r}" y2="${curY.toFixed(2)}" stroke="${lineStroke}" stroke-width="1.6" stroke-dasharray="5 4" opacity="0.88" />
      ${segSvg}
      <text x="${(pad.l + 8).toFixed(2)}" y="${labelY.toFixed(2)}" font-size="10.5" font-weight="650" fill="${lineStroke}">${esc(labelText)}</text>
    </g>`;
  } else {
    const curX = sx(Math.max(domain.xMin, Math.min(domain.xMax, input.nC)));
    const ptColor = !tip.currentlyFeasible
      ? 'var(--phase-neg-stroke)'
      : tip.lockedDirection === 'C_to_U'
        ? 'var(--phase-neg-stroke)'
        : tip.lockedDirection === 'U_to_C'
          ? 'var(--phase-pos-stroke)'
          : 'var(--phase-target-stroke)';
    const labelRight = curX < W - pad.r - 175;
    const tx = labelRight ? curX + 10 : curX - 10;
    const anchor = labelRight ? 'start' : 'end';
    const ty = curY > pad.t + 20 ? curY - 9 : curY + 15;
    stateMarkerSvg = `<g data-marker="scenario-point">
      <line x1="${(curX - 11).toFixed(2)}" y1="${curY.toFixed(2)}" x2="${(curX + 11).toFixed(2)}" y2="${curY.toFixed(2)}" stroke="${ptColor}" stroke-width="1.8" />
      <line x1="${curX.toFixed(2)}" y1="${(curY - 11).toFixed(2)}" x2="${curX.toFixed(2)}" y2="${(curY + 11).toFixed(2)}" stroke="${ptColor}" stroke-width="1.8" />
      <circle cx="${curX.toFixed(2)}" cy="${curY.toFixed(2)}" r="5.5" fill="var(--panel)" stroke="${ptColor}" stroke-width="2.4" />
      <circle cx="${curX.toFixed(2)}" cy="${curY.toFixed(2)}" r="2.2" fill="${ptColor}" />
      <text x="${tx.toFixed(2)}" y="${ty.toFixed(2)}" text-anchor="${anchor}" font-size="10.5" font-weight="650" fill="var(--text)">(${esc(fmtSignedExact(input.nC, 1))}, ${esc(fmtExact(input.capR, 1))})</text>
    </g>`;
  }

  // 标注临界值 capR* 水平刻度提示
  let tippingCalloutSvg = '';
  if (tip.activeTippingCapR > 0 && tip.activeTippingCapR <= domain.yMax) {
    const ty = sy(tip.activeTippingCapR);
    const tc = tip.activeDirection === 'C_to_U' ? 'var(--phase-neg-stroke)' : 'var(--phase-pos-stroke)';
    const tName = tip.activeDirection === 'C_to_U' ? 'capR*_CU' : 'capR*_UC';
    tippingCalloutSvg = `<g data-marker="tipping-level">
      <line x1="${(pad.l - 5).toFixed(2)}" y1="${ty.toFixed(2)}" x2="${pad.l.toFixed(2)}" y2="${ty.toFixed(2)}" stroke="${tc}" stroke-width="2" />
      <text x="${(W - pad.r - 6).toFixed(2)}" y="${(ty > pad.t + 14 ? ty - 5 : ty + 13).toFixed(2)}" text-anchor="end" font-size="10" font-weight="650" fill="${tc}">${esc(tName)} = ${esc(fmtExact(tip.activeTippingCapR, 2))}</text>
    </g>`;
  }

  // 初始键盘探针位置（默认隐藏，仅在悬停或键盘聚焦操作时显式高亮，绝不在初始实测态伪造点）
  const initXTarget = Number.isFinite(input.nC) ? input.nC : Math.max(domain.xMin, Math.min(domain.xMax, -input.nU));
  const initYTarget = Math.max(domain.yMin, Math.min(domain.yMax, input.capR));
  let probeCol = Math.max(0, Math.min(cols - 1, Math.floor(((initXTarget - domain.xMin) / (domain.xMax - domain.xMin)) * cols)));
  let probeRow = Math.max(0, Math.min(rows - 1, Math.floor(((initYTarget - domain.yMin) / (domain.yMax - domain.yMin)) * rows)));

  const verdictClass = tip.lockedDirection === 'C_to_U'
    ? 'is-locked-cu'
    : tip.lockedDirection === 'U_to_C'
      ? 'is-locked-uc'
      : tip.mode === 'observed'
        ? 'is-observed'
        : '';

  const slicePill = `固定截面：n_U = ${fmtSignedExact(input.nU, 2)} · δ = ${fmtExact(input.tol, 2)} · capUC = ${fmtExact(input.capUC, 2)} 亿美元/月`;

  container.innerHTML = `<div class="id-phase-head">
      <div>
        <h3>临界中转容量反推（capR*）与（n_C, capR）二维可识别相图</h3>
        <p>固定美国侧净流 n_U、误差界 δ 与直连上限 capUC，精确扫描（中国侧净流假设 n_C × 第三地单腿上限 capR）全平面的可行域与符号锁向边界；点击任一格点可一键代入假设情景试算。</p>
      </div>
      <span class="id-phase-slice-pill">${esc(slicePill)}</span>
    </div>
    ${renderSummaryCards(tip, obsMeta)}
    <div class="id-phase-verdict ${verdictClass}" data-phase-verdict>
      <strong>${esc(tip.headline)}</strong>
      <span>${esc(tip.detail)}</span>
    </div>
    <div class="id-phase-chart-card">
      <div class="id-phase-legend" aria-label="相图分区与边界图例">
        <span class="id-phase-legend-item"><i class="id-phase-swatch sw-neg"></i>锁定 C→U（J_max &lt; 0）</span>
        <span class="id-phase-legend-item"><i class="id-phase-swatch sw-pos"></i>锁定 U→C（J_min &gt; 0）</span>
        <span class="id-phase-legend-item"><i class="id-phase-swatch sw-unk"></i>跨零未识别（0 ∈ [J_min, J_max]）</span>
        <span class="id-phase-legend-item"><i class="id-phase-swatch sw-inf"></i>容量不可行</span>
        <span class="id-phase-legend-item"><i class="id-phase-line-key lk-feas"></i>可行域边界 capR_min(n_C)</span>
        <span class="id-phase-legend-item"><i class="id-phase-line-key lk-cu"></i>J_max = 0 临界线</span>
        <span class="id-phase-legend-item"><i class="id-phase-line-key lk-uc"></i>J_min = 0 临界线</span>
      </div>
      <div class="id-phase-canvas">
        <svg class="id-phase-svg" data-phase-svg viewBox="0 0 ${W} ${H}" tabindex="0" role="group" aria-label="中美双边流向二维可识别相图：横轴为中国侧净流假设 n_C，纵轴为第三地中转上限 capR。可用方向键移动格点探针，按回车键载入假设情景。">
          <defs>
            <pattern id="id-phase-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="8" height="8" fill="var(--phase-inf-fill)" />
              <line x1="0" y1="0" x2="0" y2="8" stroke="var(--phase-inf-hatch)" stroke-width="2.2" />
            </pattern>
            <clipPath id="id-phase-clip">
              <rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" />
            </clipPath>
          </defs>

          <g clip-path="url(#id-phase-clip)" data-phase-regions>
            ${unkPaths ? `<path d="${unkPaths}" fill="var(--phase-unk-fill)" data-region="unidentified_spans_zero" />` : ''}
            ${negPaths ? `<path d="${negPaths}" fill="var(--phase-neg-fill)" data-region="negative_identified" />` : ''}
            ${posPaths ? `<path d="${posPaths}" fill="var(--phase-pos-fill)" data-region="positive_identified" />` : ''}
            ${infPaths ? `<path d="${infPaths}" fill="url(#id-phase-hatch)" data-region="infeasible" />` : ''}
          </g>

          <g data-phase-gridlines>
            ${xTicks.map((v) => {
              const x = sx(v);
              return `<line x1="${x.toFixed(2)}" y1="${pad.t}" x2="${x.toFixed(2)}" y2="${pad.t + ph}" stroke="var(--grid-stroke)" stroke-width="0.8" />`;
            }).join('')}
            ${yTicks.map((v) => {
              const y = sy(v);
              return `<line x1="${pad.l}" y1="${y.toFixed(2)}" x2="${pad.l + pw}" y2="${y.toFixed(2)}" stroke="var(--grid-stroke)" stroke-width="0.8" />`;
            }).join('')}
            ${refZeroX !== null ? `<line x1="${refZeroX.toFixed(2)}" y1="${pad.t}" x2="${refZeroX.toFixed(2)}" y2="${pad.t + ph}" stroke="var(--zero-stroke)" stroke-width="1" stroke-dasharray="3 3" />` : ''}
            ${refBalX !== null ? `<g data-marker="balanced-hub-line">
              <line x1="${refBalX.toFixed(2)}" y1="${pad.t}" x2="${refBalX.toFixed(2)}" y2="${pad.t + ph}" stroke="var(--zero-stroke)" stroke-width="1" stroke-dasharray="2 4" />
              <text x="${(refBalX + 4).toFixed(2)}" y="${(pad.t + 12).toFixed(2)}" font-size="9.5" fill="var(--axis-text)">n_C=−n_U (n_R=0)</text>
            </g>` : ''}
          </g>

          <g clip-path="url(#id-phase-clip)" data-phase-boundaries>
            ${feasLinePath ? `<path d="${feasLinePath}" fill="none" stroke="var(--phase-feas-stroke)" stroke-width="2.1" data-boundary="feasibility" />` : ''}
            ${cuLinePath ? `<path d="${cuLinePath}" fill="none" stroke="var(--phase-neg-stroke)" stroke-width="2" stroke-dasharray="6 4" data-boundary="jMaxZero" />` : ''}
            ${ucLinePath ? `<path d="${ucLinePath}" fill="none" stroke="var(--phase-pos-stroke)" stroke-width="2" stroke-dasharray="6 4" data-boundary="jMinZero" />` : ''}
          </g>

          <rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--line-strong)" stroke-width="1" />

          ${tippingCalloutSvg}
          ${stateMarkerSvg}

          <g data-phase-probe hidden pointer-events="none">
            <line data-phase-probe-x x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="var(--blue)" stroke-width="1" stroke-dasharray="3 3" opacity="0.8" />
            <line data-phase-probe-y x1="${pad.l}" y1="${pad.t}" x2="${pad.l + pw}" y2="${pad.t}" stroke="var(--blue)" stroke-width="1" stroke-dasharray="3 3" opacity="0.8" />
            <rect data-phase-probe-rect x="0" y="0" width="0" height="0" fill="none" stroke="var(--blue)" stroke-width="1.8" rx="1.5" />
          </g>

          <g data-phase-axes font-family="var(--mono)" font-size="10.5" fill="var(--axis-text)">
            ${xTicks.map((v) => {
              const x = sx(v);
              return `<g transform="translate(${x.toFixed(2)},${pad.t + ph})">
                <line y2="5" stroke="var(--line-strong)" />
                <text y="17" text-anchor="middle">${esc(v === 0 ? '0' : fmtSignedExact(v, 0))}</text>
              </g>`;
            }).join('')}
            ${yTicks.map((v) => {
              const y = sy(v);
              return `<g transform="translate(${pad.l},${y.toFixed(2)})">
                <line x2="-5" stroke="var(--line-strong)" />
                <text x="-8" y="3.5" text-anchor="end">${esc(fmtExact(v, 0))}</text>
              </g>`;
            }).join('')}
            <text x="${(pad.l + pw / 2).toFixed(2)}" y="${H - 8}" text-anchor="middle" font-family="sans-serif" font-size="11.5" font-weight="600" fill="var(--text-2)">中国侧观测/假设净流 n_C（亿美元/月）</text>
            <text transform="translate(15,${(pad.t + ph / 2).toFixed(2)}) rotate(-90)" text-anchor="middle" font-family="sans-serif" font-size="11.5" font-weight="600" fill="var(--text-2)">第三地中转容量上限 capR（亿美元/月/腿）</text>
          </g>
        </svg>
        <div class="id-phase-tooltip" data-phase-tooltip hidden></div>
      </div>
      <div class="id-phase-foot">
        <span class="id-phase-probe-hint">交互：鼠标悬停查看格点精确 LP 区间；方向键 ↑↓←→ 移动格点探针（Shift 加速），点击或按 Enter 一键载入假设试算。</span>
        <span class="id-phase-probe-readout" data-phase-readout>网格分辨率：${cols} × ${rows}（共 ${cols * rows} 格点已校核）</span>
      </div>
      <div class="sr-only" aria-live="polite" data-phase-live></div>
    </div>`;

  const svg = container.querySelector('[data-phase-svg]');
  const tooltip = container.querySelector('[data-phase-tooltip]');
  const liveEl = container.querySelector('[data-phase-live]');
  const probeGroup = container.querySelector('[data-phase-probe]');
  const probeRect = container.querySelector('[data-phase-probe-rect]');
  const probeLineX = container.querySelector('[data-phase-probe-x]');
  const probeLineY = container.querySelector('[data-phase-probe-y]');
  const readoutEl = container.querySelector('[data-phase-readout]');

  const syncProbe = (col, row, { announce = false } = {}) => {
    probeCol = Math.max(0, Math.min(cols - 1, col));
    probeRow = Math.max(0, Math.min(rows - 1, row));
    const cell = grid[probeRow][probeCol];
    const rx0 = sx(cell.x0);
    const rx1 = sx(cell.x1);
    const ry1 = sy(cell.y0);
    const ry0 = sy(cell.y1);
    const cx = sx(cell.nC);
    const cy = sy(cell.capR);

    if (probeGroup) probeGroup.hidden = false;
    if (probeRect) {
      probeRect.setAttribute('x', rx0.toFixed(2));
      probeRect.setAttribute('y', ry0.toFixed(2));
      probeRect.setAttribute('width', Math.max(2, rx1 - rx0).toFixed(2));
      probeRect.setAttribute('height', Math.max(2, ry1 - ry0).toFixed(2));
    }
    if (probeLineX) {
      probeLineX.setAttribute('x1', cx.toFixed(2));
      probeLineX.setAttribute('x2', cx.toFixed(2));
    }
    if (probeLineY) {
      probeLineY.setAttribute('y1', cy.toFixed(2));
      probeLineY.setAttribute('y2', cy.toFixed(2));
    }
    if (tooltip) {
      tooltip.hidden = false;
      tooltip.classList?.toggle('dock-left', probeCol > cols * 0.56);
      tooltip.innerHTML = formatCellTooltipHtml(cell, input);
    }
    if (readoutEl) {
      const meta = STATUS_META[cell.status] || STATUS_META.unidentified_spans_zero;
      readoutEl.textContent = `探针 (n_C=${fmtSignedExact(cell.nC, 2)}, capR=${fmtExact(cell.capR, 2)}) · ${meta.short}`;
    }
    if (announce && liveEl) {
      liveEl.textContent = formatCellLiveAnnouncement(cell);
    }
    return cell;
  };

  const hideProbe = () => {
    if (probeGroup) probeGroup.hidden = true;
    if (tooltip) tooltip.hidden = true;
    if (readoutEl) {
      readoutEl.textContent = `网格分辨率：${cols} × ${rows}（共 ${cols * rows} 格点已校核）`;
    }
  };

  const pointerToCell = (ev) => {
    if (!svg || typeof svg.getBoundingClientRect !== 'function') return null;
    const rect = svg.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) {
      return { col: probeCol, row: probeRow };
    }
    const vx = ((ev.clientX - rect.left) / rect.width) * W;
    const vy = ((ev.clientY - rect.top) / rect.height) * H;
    if (vx < pad.l || vx > pad.l + pw || vy < pad.t || vy > pad.t + ph) return null;
    const col = Math.max(0, Math.min(cols - 1, Math.floor(((vx - pad.l) / pw) * cols)));
    const row = Math.max(0, Math.min(rows - 1, Math.floor(((pad.t + ph - vy) / ph) * rows)));
    return { col, row };
  };

  if (svg) {
    svg.addEventListener('mousemove', (ev) => {
      const pos = pointerToCell(ev);
      if (!pos) {
        hideProbe();
        return;
      }
      syncProbe(pos.col, pos.row, { announce: false });
    });

    svg.addEventListener('mouseleave', () => {
      if (typeof document !== 'undefined' && document.activeElement === svg) return;
      hideProbe();
    });

    svg.addEventListener('focus', () => {
      syncProbe(probeCol, probeRow, { announce: true });
    });

    svg.addEventListener('blur', () => {
      hideProbe();
    });

    svg.addEventListener('click', (ev) => {
      const pos = pointerToCell(ev);
      const target = pos ? syncProbe(pos.col, pos.row, { announce: true }) : grid[probeRow][probeCol];
      if (typeof onSelectScenario === 'function' && target) {
        onSelectScenario({ nC: target.nC, capR: target.capR });
      }
    });

    svg.addEventListener('keydown', (ev) => {
      const step = ev.shiftKey ? 4 : 1;
      let nextCol = probeCol;
      let nextRow = probeRow;
      if (ev.key === 'ArrowLeft') nextCol -= step;
      else if (ev.key === 'ArrowRight') nextCol += step;
      else if (ev.key === 'ArrowUp') nextRow += step;
      else if (ev.key === 'ArrowDown') nextRow -= step;
      else if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault?.();
        const cell = syncProbe(probeCol, probeRow, { announce: true });
        if (typeof onSelectScenario === 'function' && cell) {
          onSelectScenario({ nC: cell.nC, capR: cell.capR });
        }
        return;
      } else {
        return;
      }
      ev.preventDefault?.();
      syncProbe(nextCol, nextRow, { announce: true });
    });

    if (hadSvgFocus && typeof svg.focus === 'function') {
      svg.focus({ preventScroll: true });
    }
  }

  return phase;
}
