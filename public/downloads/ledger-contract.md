# 证据账 v1（V2.6 / V2.7）：挂载、读取、校验与重建

请将 `ledger.mjs`、`metrics.mjs` 和同层的 `data/`、`downloads/` 一起复制。本部件不发布、不调度，不借用主站的估算序列。V2.7 新增浏览器端 `evidence-ledger.json` 原始字节哈希与 `data/sources/*.gz` 解压 SHA-256 即时校验栏，以及当前筛选视图的 CSV / 带 SHA-256 元数据 JSON 导出。除原表另注，数值均为**亿美元**。

## 首页第五项

```js
import { loadLedger, ledgerHeadline, renderLedger } from './ledger.mjs';
// 数据 URL 相对 ledger.mjs，不受挂载页面 URL 影响。
const d = await loadLedger();          // 校验失败会抛错，勿以 0 兜底
const { US, CN } = ledgerHeadline(d);
// 首页证券流项：取 CN.portfolio，不以 CN.bank 替代。
const { period, asset_acquisition, liability_incurrence, net_inflow, source } = CN.portfolio;
const line = period + ' 证券投资净流入 ' + net_inflow.toFixed(2) + ' 亿美元';
// 将 line 赋给 textContent；source.status / last_success_at 与观察期分开显示。
const cash = CN.bank;                 // 仅供“银行代客收付款”栏使用；可能为 null
// 完整部件，obs 可省略，只用于提示主站是否已有更新的 TIC 观察期：
await renderLedger(document.querySelector('#ledger'), window.observations);
```

**直接读 JSON**（数组均按观察期升序，三个系列不共用“最新月份”）：

- `US.latest_period` / `US.months[].actors[code]`：代码 99990 外国官方、99991 外国非官方、99996 全球合计。主体含 `net`（月交易）和 `holdings`（期末存量）；各自都有 `total, treasury, agency, corporate, equity`。 `line` 为原始 TSV 行号，从 1 开始。
- `CN.portfolio.latest_period` / `CN.portfolio.quarters[]`：`asset_acquisition` 对外证券资产净获得（增持为正），`liability_incurrence` 来华证券负债净发生（增加为正），`net_inflow` 后者减前者。均为国际收支交易，不是投资头寸。
- `CN.bank.latest_period` / `CN.bank.months[]`：`receipts, payments, net_receipts` 依次为涉外收入、对外付款和相减所得净额。`evidence_level` 为官网原件 `safe_primary`，或明确标记的转引与发言人交叉核对 `attributed_reprint_plus_spokesperson`。这组收付款包含非证券款项。
- `US.archive.rows` / `CN.archive.rows`：保留原指标、数值字符串、观察期、原核验时间（北京）、来源 URL、范围和符号。不与新版拼接。半年不是单季，不能月均化；封存 9 月的 407 是广义收付净额，不是证券流。
- `sources[id]` 含 `url, status, last_attempt_at, last_success_at, error`（未取到的时间不补）。`sha256` 对应解压后的随附快照；若仅封存摘句，另有整个响应的 `body_sha256`。

本版示例（**不是固定阈值或未来月份常量**）：
- 2026-09 美国官方 383.92、非官方 1483.15、长期证券合计 1867.07。不是全部 TIC 净流入。
- 2026-Q2 中国证券资产 487.94、负债 432.87、净流入 −55.08。底表以美元算差，各显示值分别舍入。
- 2026-10 中国收付 7636 − 6867 = 769。SAFE 原站本轮不可达；分项来自中国经济新闻网转引新华财经，新华社独立引 SAFE 发言人确认净额。各原文 URL 和核验时刻逐条列出，不可标为已取得 SAFE 原页。

## 独立复跑

在模块目录执行，Python 3.9+ 标准库，无密钥。默认离线重建，不更新核验时间。

```bash
python3 -B downloads/update-ledger.py --check   # 从随附证据重建并逐字节比对 JSON，无写入
python3 -B downloads/update-ledger.py           # 离线重建 JSON
python3 -B tests/test_ledger.py
node --test tests/test-render.mjs
```

手动刷新前复制整目录到待审版本：

```bash
python3 -B downloads/update-ledger.py --refresh tic
python3 -B downloads/update-ledger.py --refresh imf
python3 -B downloads/update-ledger.py --refresh bank   # 只查清单指定的最近银行月份
# 新月须先确认外汇局发布 URL，再替换下列占位符：
python3 -B downloads/update-ledger.py --bank YYYY-MM https://www.safe.gov.cn/实际发布路径
```

`--refresh all` 合并三组操作。某源失败时返回 2；保留上次成功值和时间，清单记录失败时间、原因。结构异常/跨来源矛盾拒收，禁止以命令执行时间充当成功核验时间。发布前查看变更、新月份和状态，复做 `--check`。银行新期不自动发现；季度只截至 IMF 接口返回的完整期，不能证明 SAFE 无更近材料。页面将距上次成功取证超过 31 天的来源标为“可能过期”，这不是统计发布截止线。

## 原表定位、去重、校验

- 财政部表 1：定位 `country_code × date`；同时检查单位、名称和机器列头。`*_net`、`*_pos` 分读，并在原始整数百万美元精度核对每月的主体及证券类别交易加总。`n.a.` 不是零；重复或缺少主体、丢失期别、字段或单位改变均拒收。
- IMF SDMX：`IMF.STA,BOP / CHN / P_F / USD / Q`。记录 `A_NFA_T`、`L_NIL_T` 并用原表第三项 `NNAFANIL_T` 独立核实资产减负债（美元容差 0.02），符号与本账“净流入”相反。`source_lines` 给出原 CSV 行号；Decimal 算差，输出精度至 1 美元，原始精度见 CSV。
- 银行：按“指定年月＋银行代客涉外收入…亿美元，对外付款…亿美元”的正文摘句，不取累计、人民币、结售汇或脚本里的文字。2026-10 的二手分项需与另一篇原文所引发言人净额一致。不采搜索摘要。网页仅保存相关摘句及整页响应哈希。
- 快照 `data/sources/<sha256>.gz` 的名称为**解压后**字节 SHA-256。相同内容不重复存储；不同版次分开存，清单选定哪一版参与复算。同一期按观测键校验，不因多次下载重复累计；已有的 TIC / IMF 期别不准因下载不全而消失。
- 归档 SHA 对应委派方的 `review_1130/src_archive` 原字节，不是 SAFE 原件。本轮独立下载的 TIC 与 `review_1130/src_tic` 及 `src_fresh.sources.tic_transactions.sha256` 一致。历史档案未重抓其原件，保留原核验日。
