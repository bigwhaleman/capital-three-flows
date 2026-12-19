# 中美资本三流 V2.8（20261130-v28）下载与复算索引

当前正式口径与复算主入口为 **[研究口径与复算说明 V2.8](method-v28.md)**（历史 V2.7 版保留于 [method-v27.md](method-v27.md)，V2.6 版保留于 [method-v26.md](method-v26.md)）。

## 版本解耦与封存基线
- **版本矩阵**：网页、托管估值剥离对账与二维几何识别交互 `V2.8`（固定版次 `20261130-v28`）；七资产双向耦合动力学引擎沿用 `V2.5`；双支柱高频桥接算法沿用 `V2.5`；观测 JSON Schema `v1`。新增定量分解与相图可视化绝不篡改已封存快照，更不会把历史留一法回验包装为前瞻成绩。
- **固定快照与历史封存零漂移**：`data/observations.json`（SHA-256: `19607928e6f60f45c6de785f95d2352f8845a7840bcb78b5e8d365a49c79b2da`）、`data/evidence-ledger.json`、`data/forecast-ledger.json`、`data/vintages/` 以及历史封存版 `editions/20261130-v26/`、`editions/20261130-v26-r2/`、`editions/20261130-v27/` 保持字节级零改动，可通过 `EDITION_ARCHIVE` 跨版对账跳转。

## 随包文档与离线复算脚本清单
1. **[method-v28.md](method-v28.md)**：V2.8 研究口径、TIC 表 5/表 1 托管估值剥离残差与广义托管篮子公式、临界中转容量反推（`capR*`）与 `(n_C, capR)` 二维可识别相图说明。
2. **[method-v27.md](method-v27.md)**：V2.7 历史研究口径说明（原样保留）。
3. **[method-v26.md](method-v26.md)**：V2.6 历史研究口径说明（原样保留）。
4. **[ledger-contract.md](ledger-contract.md)**：中美双侧独立证据账（`data/evidence-ledger.json`）读取合同、`.gz` 随包原件 SHA-256 校验与 `update-ledger.py` 离线重建指南。
5. **[forecast-maintenance.md](forecast-maintenance.md)**：可封存前瞻预测账（`data/forecast-ledger.json`）14 条记录哈希链、首发实测入库协议与 `scripts/audit-ledger.mjs` 审计命令。
6. **[engine.mjs](engine.mjs)**：与站点根目录 `engine.mjs` 字节级同步的七资产二阶保正守恒动力学及三区域精确部分识别（`identifyBounds`）ES 模块。
7. **[build-custody-residual.py](build-custody-residual.py)**：V2.8 新增脚本——从美国财政部 TIC 表 5、表 1 与每日国债平价收益率曲线 CSV 提取 7 单域 + 3 广义托管篮子月度存量、长期美债净买卖与基准利率变动，生成带源 SHA-256 校验码的 `data/custody-residual.json`。
8. **[build-sectors.py](build-sectors.py)**：从美国财政部 TIC 表 1 原始 TSV 提取官方（`99990`）、非官方（`99991`）与全球总额（`99996`）月度净买卖序列并绑定源表 SHA-256。
9. **[update-ledger.py](update-ledger.py)**：零外部依赖的证据账离线字节级重建与校验工具（运行 `python3 -B downloads/update-ledger.py --check` 验证零差异）。
10. **[update_data.py](update_data.py)**：9 路零密钥官方数据源采集与 LOOCV 高频桥接计算脚本。
11. **历史沿革留档**：[model-v2.md](model-v2.md)（早期七资产耦合微分方程推导底稿）与 [README-history-v23.md](README-history-v23.md)（V2.3 高频桥接接入记录），仅供历史追溯，现行口径一律以 `method-v28.md` 为准。
