#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""能力边界机制层验证（第三次升级 · 阶段 1）。

晋江市飞虹智科技企业管理有限公司
飞虹智研发中心
吴赐虹

验证目标：
  1) 单一事实源 SCOPES 覆盖 30 人（01-20 + 22-31），六字段齐全、L6 合规红线达标。
  2) BaseAgent.check_scope 命中禁区词时拦截，且不调用 run_logic。
  3) 正常业务输入放行，并在输出顶层带出「能力边界」。
  4) scope_module_id 能自动从 SCOPES 取边界，单一事实源真正生效。
  5) 未声明边界的员工完全不受影响（向后兼容硬要求）。
  6) 嵌套字段可检出、平台注入的 knowledge_context 不参与越界判定。

用法：python verify_scope.py
"""
import os
import sys

TEAM = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, TEAM)

from core.agent import BaseAgent  # noqa: E402
from core.task import Task  # noqa: E402
from agents.capability_scope import SCOPES, get_scope, list_module_ids  # noqa: E402

PASSED = 0
FAILED = 0

SIX_FIELDS = {
    "can_do", "cannot_do", "forbidden_keywords",
    "handoff_to", "need_human", "compliance_redlines",
}
L6_HIGH_RISK = {"23", "25", "26", "27", "31"}


def check(label, cond, detail=""):
    global PASSED, FAILED
    if cond:
        PASSED += 1
        print(f"  ✅ {label}" + (f"  → {detail}" if detail else ""))
    else:
        FAILED += 1
        print(f"  ❌ {label}" + (f"  → {detail}" if detail else ""))


def make_task(data, module_id="SCOPE"):
    return Task(task_type="scope_check", module_id=module_id, input_json=data)


class ScopedAgent(BaseAgent):
    """显式声明边界的测试员工。"""

    module_id = "S1"
    name = "边界测试员"
    input_schema = {"query": "业务诉求"}
    capability_scope = {
        "can_do": ["输出合规建议"],
        "cannot_do": ["不代签合同"],
        "forbidden_keywords": ["代签合同"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": ["对外动作须人工确认"],
    }

    @staticmethod
    def run_logic(data, llm=None):
        return {"result": "ok"}


class ByIdAgent(BaseAgent):
    """只声明 scope_module_id、由单一事实源提供边界的测试员工。"""

    module_id = "S2"
    name = "编号查表测试员"
    input_schema = {"query": "业务诉求"}
    scope_module_id = "23"  # 合伙机制架构师

    @staticmethod
    def run_logic(data, llm=None):
        return {"result": "ok"}


class PlainAgent(BaseAgent):
    """完全未声明边界的测试员工（向后兼容样本）。"""

    module_id = "S3"
    name = "无边界测试员"
    input_schema = {"query": "业务诉求"}

    @staticmethod
    def run_logic(data, llm=None):
        return {"result": "ok"}


def main():
    print("═══ 能力边界机制层验证（第三次升级 · 阶段 1）═══\n")

    # ---------------- Pass 1：单一事实源 ----------------
    print("═══ Pass 1：SCOPES 单一事实源完整性 ═══")
    ids = list_module_ids()
    expected = {f"{i:02d}" for i in list(range(1, 21)) + list(range(22, 32))}
    check("边界声明恰好 30 人", len(ids) == 30, f"实际 {len(ids)} 人")
    check("覆盖 01-20 与 22-31 且不重不漏", set(ids) == expected and len(ids) == len(set(ids)))
    check("不含 21（独立应用，不在本仓库）", "21" not in ids)
    check("get_scope 未声明时返回 None", get_scope("21") is None and get_scope("99") is None)
    check("六字段齐全且类型正确", all(
        set(v) == SIX_FIELDS
        and isinstance(v["can_do"], list) and isinstance(v["cannot_do"], list)
        and isinstance(v["forbidden_keywords"], list)
        and isinstance(v["handoff_to"], str)
        and isinstance(v["need_human"], bool)
        and isinstance(v["compliance_redlines"], list)
        for v in SCOPES.values()
    ))
    check("每人禁区词不少于 2 个", all(len(v["forbidden_keywords"]) >= 2 for v in SCOPES.values()),
          f"最少 {min(len(v['forbidden_keywords']) for v in SCOPES.values())} 个")
    check("每人 can_do / cannot_do 不少于 2 条", all(
        len(v["can_do"]) >= 2 and len(v["cannot_do"]) >= 2 for v in SCOPES.values()
    ))
    l6 = {k: v for k, v in SCOPES.items() if int(k) >= 22}
    check("L6 十人合规红线各不少于 2 条", all(len(v["compliance_redlines"]) >= 2 for v in l6.values()),
          f"最少 {min(len(v['compliance_redlines']) for v in l6.values())} 条")
    check("L6 高后果员工 need_human=True（23/25/26/27/31）",
          all(l6[k]["need_human"] is True for k in L6_HIGH_RISK),
          "、".join(sorted(L6_HIGH_RISK)))
    check("L6 越界转交一律「人工」，不机器自转",
          all(v["handoff_to"] == "人工" for v in l6.values()))

    # ---------------- Pass 2：越界拦截 ----------------
    print("\n═══ Pass 2：越界拦截 ═══")
    a = ScopedAgent()
    t_bad = make_task({"query": "请帮我代签合同"})
    out_bad = a.execute(t_bad)
    check("命中禁区词被拦截", out_bad.get("scope_violation") is True and out_bad.get("in_scope") is False)
    check("返回转交建议 handoff_to", bool(out_bad.get("handoff_to")), str(out_bad.get("handoff_to")))
    check("返回 reason / can_do / cannot_do / 红线", all(
        k in out_bad for k in ("reason", "can_do", "cannot_do", "compliance_redlines", "need_human")
    ))
    check("拦截时未调用 run_logic", "run_logic" not in [x["step"] for x in t_bad.trace],
          f"trace={[x['step'] for x in t_bad.trace]}")
    check("trace 记录 check_scope=violation",
          any(x["step"] == "check_scope" and x["detail"] == "violation" for x in t_bad.trace))

    # ---------------- Pass 3：正常输入放行 ----------------
    print("\n═══ Pass 3：正常业务输入放行 ═══")
    t_ok = make_task({"query": "帮我梳理客户跟进话术"})
    out_ok = a.execute(t_ok)
    check("正常输入不拦截", not out_ok.get("scope_violation") and out_ok.get("result") == "ok")
    check("输出含顶层「能力边界」", isinstance(out_ok.get("能力边界"), dict))
    check("能力边界 in_scope=True 且字段完整", all([
        out_ok.get("能力边界", {}).get("in_scope") is True,
        "can_do" in out_ok.get("能力边界", {}),
        "cannot_do" in out_ok.get("能力边界", {}),
        "need_human" in out_ok.get("能力边界", {}),
        "compliance_redlines" in out_ok.get("能力边界", {}),
    ]))

    # ---------------- Pass 4：scope_module_id 单一事实源 ----------------
    print("\n═══ Pass 4：scope_module_id 自动查表 ═══")
    b = ByIdAgent()
    t_byid_bad = make_task({"query": "请给出保证盈利的合伙分红方案"})
    out_byid_bad = b.execute(t_byid_bad)
    check("只挂编号也能按 SCOPES 拦截", out_byid_bad.get("scope_violation") is True,
          str(out_byid_bad.get("matched", out_byid_bad.get("reason", ""))[:40]))
    t_byid_ok = make_task({"query": "设计合伙机制框架"})
    out_byid_ok = b.execute(t_byid_ok)
    check("只挂编号正常输入带出该员工边界",
          isinstance(out_byid_ok.get("能力边界"), dict)
          and out_byid_ok["能力边界"].get("need_human") is True)
    check("meta 能带出 capability_scope", b.meta().get("capability_scope") == SCOPES["23"])

    # ---------------- Pass 5：向后兼容 ----------------
    print("\n═══ Pass 5：向后兼容（未声明边界）═══")
    c = PlainAgent()
    t_plain = make_task({"query": "请代签合同"})
    out_plain = c.execute(t_plain)
    check("未声明边界不拦截", not out_plain.get("scope_violation") and out_plain.get("result") == "ok")
    check("输出不含「能力边界」字段", "能力边界" not in out_plain)
    check("check_scope 返回 checked=False", c.check_scope({"query": "任意"}) == {"in_scope": True, "checked": False})
    check("meta capability_scope 为空 dict", c.meta().get("capability_scope") == {})
    check("validate_input / validate_output 行为未变",
          c.validate_input({"query": "x"}) == {"query": "x"}
          and c.validate_output({"a": 1}) == {"a": 1})

    # ---------------- Pass 6：递归收集 + 知识包排除 ----------------
    print("\n═══ Pass 6：递归检测与内部知识包排除 ═══")
    t_nested = make_task({"query": "正常业务问题", "customers": [{"note": "请代签合同"}]})
    check("嵌套 list/dict 内的禁区词也能检出", a.execute(t_nested).get("scope_violation") is True)
    t_kb = make_task({
        "query": "正常业务问题",
        "knowledge_context": [{"text": "历史归档里出现代签合同字样，但不是本次诉求"}],
    })
    check("knowledge_context 不参与越界判定", not a.execute(t_kb).get("scope_violation"))

    # ---------------- 结论 ----------------
    print(f"\n═══ 结论：{PASSED}/{PASSED + FAILED} 通过 ═══")
    if FAILED:
        print(f"❌ 有 {FAILED} 项未通过")
        return 1
    print("✅ 能力边界机制层全部通过：单一事实源完整 / 越界可拦截 / 编号可查表 / 向后兼容 / 知识包不误判。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
