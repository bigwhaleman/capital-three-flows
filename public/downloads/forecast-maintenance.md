# V2.6 / V2.7 前瞻账维护口径（发布版）
这两条模型估算使用同一个 2026-11-30 04:28（北京时间）快照和 2026 年 9 月交易月报。10 月、11 月的拍卖等观测截止分别为 10/29、11/25，不是预测发行日。两条估算的同信息集基准均为 9 月 1,867.07 亿美元/月和 7—9 月均值 1,781.20 亿美元/月。首发未到不评分，后续只允许追加。审核当前链：在站点发布根目录（`site/`）执行 `node scripts/audit-ledger.mjs`，新增记录使用 `node scripts/append-record.mjs --help`。附带模板位于 `downloads/forecast-templates/`，原始观测及证据可在 `data/provenance/` 取得。V2.7 起浏览器端挂载时同步执行全链 SHA-256 即时校验并支持按筛选条件导出 CSV 与带 SHA-256 元数据的 JSON，冻结账本历史记录保持 100% 字节无损。

# 可封存预测账（forecast part）

独立于主站既有“历史留一法”文案的前瞻记录部件。它只承认**先保存原始快照、后对官方首发**的记录；历史回验、滚动镜像的后来重算、官方预告日期都不算当时预测。

- 只读前端：`forecast.mjs`（导出 `renderForecast(container, obs)`，可 async）
- 冻结账：`data/forecast-ledger.json`（初始 14 条记录、SHA-256 记录链）
- 随包原件：`data/provenance/`（11/30 快照、TIC 表 1、11/18 新闻稿、二次归档记录）
- 维护脚本：`scripts/audit-ledger.mjs`（审计/核对）、`scripts/append-record.mjs`（只追加登记）、`scripts/ledger-lib.mjs`（哈希链与校验）
- 测试：`tests/forecast.test.mjs`（Node 内置 test runner，无外部依赖）

## 1. 集成合同

### 1.1 目录与载入

部署时保持以下相对结构（`forecast.mjs` 与 `metrics.mjs` 同级，`data/`、`scripts/` 在其下）：

```
parts/forecast/
  forecast.mjs
  metrics.mjs
  data/forecast-ledger.json
  data/provenance/...
  scripts/audit-ledger.mjs
  scripts/append-record.mjs
  scripts/ledger-lib.mjs
  README.md
```

浏览器端数据地址由模块自身解析：

```js
new URL('./data/forecast-ledger.json', import.meta.url)
```

因此**不能只拷 `forecast.mjs` 一个文件**；必须连同 `data/` 一起部署。组件不访问外部数据库、不发跨域请求、不启动后台任务。

### 1.2 挂载

```html
<section class="section-block" id="forecast-ledger-section"></section>
```

```js
import { renderForecast } from './parts/forecast/forecast.mjs';

const handle = await renderForecast(
  document.getElementById('forecast-ledger-section'),
  obs // 可传主站 observations 对象；也可传 null
);
```

- `container`：DOM 元素或选择器字符串。组件会**替换该容器的全部子节点**，请使用专用空挂载点。
- `obs`：可选，仅用于底部“宿主观测对照”。它**不会**覆盖冻结记录、不参与评分；快照时间早于冻结时点会被标为只读对照，晚于冻结时点会提示“未采用，如需留痕请追加 revision”。
- 返回 `{ element, ledger, view, refresh(), destroy() }`；`refresh()` 重新载入 JSON 并重绘，`destroy()` 移除节点。
- 样式：默认向 `document.head` 注入一次 `<style id="three-flows-forecast-part-styles">`，全部选择器以 `.fc-` 前缀限定。若站点 CSP 不允许内联样式，可传 `{ styles: false }` 并自行引入导出的 `FORECAST_CSS`。
- 测试/SSR 可传第三参数 `{ ledger }` 直接注入账本；生产集成不必使用。

```js
import { renderForecast, FORECAST_CSS } from './parts/forecast/forecast.mjs';
await renderForecast(el, obs, { styles: false });
```

### 1.3 数据口径

目标序列固定为 **TIC 表 1 Grand Total / Total U.S. Securities / Net U.S. Sales**，即“外国投资者净买入美国长期证券（全部国家及国际组织）”，单位亿美元，正值为净买入。H.4.1 与拍卖数据也不分国别，不能归因到中国内地/香港等单一国家或地区。

## 2. 已冻结的数值（按 2026-11-30 04:28 北京快照原样）

来源：`review_1130/src_fresh`，字节 144,674，SHA-256 `19607928e6f60f45c6de785f95d2352f8845a7840bcb78b5e8d365a49c79b2da`；文件自身 `generated_at` 为 `2026-11-29T20:28:33+00:00`（北京时间 11/30 04:28:33）。

| 目标月 | 方法 | 点估 | 80% 区间 | 输入截止 | 时间分类 |
|---|---|---:|---:|---|---|
| 2026-10 | 模型 | +1576.3 | [379.0, 2773.5] | 11/30 信息集（10月拍卖到10/29，托管到10/28） | 期末后、首发前封存 |
| 2026-10 | 基准：最近一期 | 1867.1（2026-09） | 不适用 | 2026-11-30 | 同上 |
| 2026-10 | 基准：三期均值 | 1781.2（07–09） | 不适用 | 2026-11-30 | 同上 |
| 2026-11 | 模型 | +1391.3 | [194.0, 2588.5] | 2026-11-25 | 期内、首发前封存 |
| 2026-11 | 基准：最近一期 | 1867.1（2026-09） | 不适用 | 2026-11-30 | 同上 |
| 2026-11 | 基准：三期均值 | 1781.2（07–09） | 不适用 | 2026-11-30 | 同上 |

关键记录字段：

- `observed_at`：数据快照自身的观测时刻（模型记录为 11/30 04:28 北京；基准/TIC 为 11/30 11:26 北京）。
- `captured_at` / `first_seen_at`：本审核归档首次可核验该文件的时间（本地文件 mtime），不是伪造的历史发布日。
- `published_at: null`：没有证据表明这些记录曾在目标月当时对外发布；组件明确显示“未主张历史发布日”。
- 2026-10 记录属于**期末后、首发前**封存（目标月 10/31 已结束，11/30 才首次固化），2026-11 记录属于**期内、首发前**封存（11/30 11:26 月末前），但输入只到 11/25。两者都不是“当时已发布”的实时预测，不能与未来真正的实时记录混算。

### 2.1 基准的“首发值待验证”

两个基准按“预测截止时官方已发布的最新一期/最近三期”选期，但数值来自 11/30 的当前修订表：

- 两个目标的最近一期均为 2026-09；估算发行时 9 月数据已公布，不能按 10 月拍卖日期倒推可用月。
- 2026-11 最近一期：2026-09，11/18 新闻稿文本约 186.7B，与当前表 1867.07 一致；但仍缺官方表格首发原件，统一标待验。
- 三期均值的每期成分与原始表行都写入 `benchmark.components`，审计脚本会逐项回查；未来补齐原始 vintage 时只能追加说明/修订记录，不能覆盖现有基准。

## 3. 发布日程：12/15 不是实测

`src_release.txt`（11/18 新闻稿，SHA-256 `2aa1e2be…`）原文：

> The next release, which will report on data for October 2026, is scheduled for December 15, 2026.

- 2026-10：`status = scheduled`，`scheduled_release_date = 2026-12-15`，`actual_status = not_released`，`actual_release_at = null`。
- 2026-11：捕获材料没有公布具体日期，`status = not_announced`，不按“每月月中”惯例推算日期。
- 组件与账本都禁止把 12/15 当作实测值；取得官方首发原件后才允许追加 outcome。

## 4. 评分口径

`metrics.mjs` 的 `computeScoreboard(ledger)` 规则：

1. 只计入 `record_type=outcome`、`vintage_type=first_release`、`status=verified`、有 `actual` 的记录。
2. 同一目标月必须同时具备模型、最近一期、三期均值三条记录，且 `cohort_id` 与 `information_set_id` 完全一致；否则该目标月被排除，不硬凑样本。
3. 预测 `first_seen_at` 晚于首发时间的记录被排除（非前瞻证据）。
4. 覆盖率只对声明了区间的记录计算；基准无区间显示“不适用”，不按 0% 处理。
5. 样本为 0 时：MAE/覆盖率/平均区间宽度全部显示“待验”，`comparison=not_evaluated`，不选“胜者”。
6. `outcome_revision`、`forecast_revision` 仅作审计旁路，不参与主评分；主评分永远使用最早的首发与原始的冻结预测。

当前状态：**已登记 6 条冻结预测、2 个目标月、0 条经原件核验的首发实测；评分 n=0，全部待验**。

## 5. 向前滚动协议

从本账开始（而不是从更早的历史回验开始）：

1. **截止时点**：在每个预测截止保存原始输入快照（H.4.1、拍卖、TIC 最新已发布月报），记录 `captured_at`、`first_seen_at`、字节数与 SHA-256。
2. **立即冻结**：计算模型点估/80% 区间，同时按同一截止计算 `benchmark_last` 与 `benchmark_mean3`；用 `append-record.mjs` 追加 forecast 记录。`published_at` 保持 null，除非确有原始发布证据。
3. **等官方首发**：目标月官方首发后，保存新闻稿/表格原件，先追加 source 记录，再追加 `outcome`（`vintage_type=first_release`）；只有原件哈希匹配且显式 `--mark-verified` 才进入评分。
4. **官方修订**：追加 `outcome_revision`，保留首发值不变。
5. **模型后来重算**：追加 `forecast_revision`（`evaluation_eligible=false`，引用 `supersedes_forecast_id`），绝不覆写旧预测。
6. **滚动窗口**：新月份重复 1–3；基准的“当时可得最近一期/三期”以**当时已发布的首发值**为准，而不是最终修订表。

### 5.1 当前真实档案覆盖边界

- 可核验的实时快照只有 **1 个**：2026-11-30 04:28（北京）的 `src_fresh`，目标月 2026-10、2026-11。
- 经原件核验的首发实测：**0 条**。
- 官方 TIC 当前表只到 **2026-09**（2026-11-18 发布），且是当前修订版，不是逐月 vintage 集合；没有 2025-10 至 2026-09 的逐月首发原件。
- 因此**不能**重放 2025-10 至 2026-09 的“当时预测”；站内历史留一法数字（用最终修订数据做历史回验）不能替代本账，也不能与本账评分合并。
- 二次归档的 2026-08 记录（3007.0）只能作为“修订风险提示”，因无原件，不能当首发真值。

## 6. 维护命令

### 6.1 审计

```bash
cd parts/forecast
node scripts/audit-ledger.mjs
node scripts/audit-ledger.mjs --json
```

审计内容：schema/配置哈希、记录链、随包原件字节与 SHA、模型冻结值逐字段对快照、TIC 基准成分回表、12/15 预告原文、评分待验状态、无 0%/伪造评分。正常退出码 0；有错误退出 1。

若要同时核对 `review_1130` 原始目录（本容器内）：

```bash
node scripts/audit-ledger.mjs \
  --source-root /path/to/your/project \
  --require-originals
```

### 6.2 追加 12/15 首发（示例）

1. 保存官方原件到可访问路径（不要覆盖旧文件）。
2. 先登记 source（把 `source_file` 指向原件，脚本计算字节与 SHA）：
   ```bash
   node scripts/append-record.mjs --input downloads/forecast-templates/source.template.json
   ```
   （模板可按 `downloads/forecast-templates/outcome-first-release.template.json` 的字段自行补一份 source 记录。）
3. 再追加 outcome：
   ```bash
   node scripts/append-record.mjs \
     --input downloads/forecast-templates/outcome-first-release.template.json \
     --mark-verified
   ```
   默认不加 `--mark-verified` 时状态为 `pending`，不会进入评分。
4. 再跑审计与测试：
   ```bash
   node scripts/audit-ledger.mjs
   node --test tests/forecast.test.mjs
   ```

脚本是**纯本地 JSON 追加**：读取账本 → 校验现有链 → 核对原件/快照 → 追加一条 → 重算链 → 原子重写。没有数据库、没有服务端、没有定时任务。

### 6.3 测试

```bash
cd parts/forecast
node --test tests/forecast.test.mjs
```

本机结果（Node v22.23.5）：**13/13 通过，0 失败**；审计 CLI 退出码 0，链头见当前 `audit-ledger.mjs` 输出（会随追加变化）。

## 7. 已知限制

- 11/30 快照本身晚于 2026-10 月末；2026-10 记录只能算“期末后、首发前封存”，不能包装成 10 月内实时预测。
- 2026-11 记录首次可核验于 11/30 11:26，早于月末但晚于输入截止 11/25；同样不是 11/25 当日发布。
- 基准值来自当前修订表，首发 vintage 未核验；2026-08 存在 3007.0 的二次记录差异。
- 模型 80% 区间来自模型自身 LOOCV 校准，尚未在本账真实前瞻样本上验证覆盖率；组件不把它写成已实现覆盖率。
- 2026-11 官方发布日期尚未公告；不推算。
- 首次可核验时间来自本地文件 mtime，不是平台级不可篡改时间戳；账本用哈希链保证记录追加后不被静默改写，但不能证明文件在更早时间已存在。
- 目标序列是 TIC 全球合计，不能用于中国单国资金流结论。

## 8. 与主站旧文案的边界

本部件不复制、不重述主站既有的历史留一法覆盖率/RMSE/样本外回验等数字，也不把它们当作本账成绩。主站历史回验仍属于历史拟合；本账只有在 12/15 等首发原件入库后才会产生第一组真实待验/已验样本。

补充：只有同一序列的首发原件指纹相符、公布时间不晚于采集/核验时间、当前与账本时点都已到达时才计分。三种方法必须在首发前冻结；期内估算与期末后首发前估算分组比较，不汇总误差。
