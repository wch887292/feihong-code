# 研究脚本归档区

> 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹

本目录存放**一次性研究/评测脚本**，代码主流程不 import、package.json 未引用，但它们是历史评测（SWE-bench 跑分、路由调优实验）的**可复现资产**，故归档保留、不删除。

| 脚本 | 用途 | 文档依据 |
|---|---|---|
| `pytest_verify_resolved_rate.py` | SWE-bench 解决率校验 | docs/archive/SWE_BENCH_REPORT.md |
| `auto_tuning_controller.py` | 自动调参控制器 | docs/archive/P1.1-P3-P5工程实施总结.md |
| `bayesian_optimizer.py` | 贝叶斯优化实验 | docs/TECHNICAL-SPECIFICATION.md |
| `mab_engine.py` | 多臂老虎机路由实验 | docs/TECHNICAL-SPECIFICATION.md |
| `routing_integration.py` | 路由集成实验 | docs/archive/P1.1-P3-P5工程实施总结.md |
| `model_router.py` | 模型路由研究版 | docs/archive/SWE_BENCH_REPORT.md |
| `optimize_prompt.py` | 提示词优化实验 | docs/TECHNICAL-SPECIFICATION.md |

如需运行，请用 Python 3 直接执行脚本（非 npm scripts）。归档日期：2026-12-08。
