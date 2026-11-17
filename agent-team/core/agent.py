"""BaseAgent：所有 AI 员工模块的基类。

设计要点（支持 Skill 单独分发）：
- 每个模块的核心业务逻辑写在模块级纯函数 run_logic(input_data, llm) 中，
  不依赖类实例与数据库，可被 skill_packager 用 inspect.getsource 内嵌导出为独立 run.py。
- BaseAgent 负责：契约校验（输入/输出 schema）、trace 记录、LLM 注入、错误上抛。
"""
from typing import Any, Callable, Dict, List, Optional

from core.task import Task, TaskError

# 简化 JSON Schema：字段名 -> 描述/约束
EMPTY_SCHEMA: Dict[str, Any] = {}

# 能力边界检查跳过的内部注入字段：平台注入的知识包不算用户输入，不参与越界判定
_SCOPE_SKIP_KEYS = {"knowledge_context"}


def _collect_scope_text(value: Any) -> List[str]:
    """递归收集输入中的字符串值，用于保守的禁区词检测。"""
    parts: List[str] = []

    def walk(node: Any, key: Optional[str] = None) -> None:
        if key in _SCOPE_SKIP_KEYS:
            return
        if isinstance(node, str):
            parts.append(node)
        elif isinstance(node, dict):
            for k, sub in node.items():
                walk(sub, str(k))
        elif isinstance(node, (list, tuple)):
            for sub in node:
                walk(sub)

    walk(value)
    return parts


class BaseAgent:
    module_id: str = ""
    name: str = ""
    layer: str = ""
    priority: str = "P1"          # P0 | P1 | P2 | P3 | 基建
    description: str = ""
    input_schema: Dict[str, str] = EMPTY_SCHEMA      # 必填字段: 说明
    output_keys: Dict[str, str] = EMPTY_SCHEMA       # 输出字段: 说明
    need_human: bool = False                          # 是否需人工确认
    input_type_hints: Dict[str, str] = {}   # 字段名 -> 期望类型(list/dict/str)，可选；用于从源头拦截畸形输入
    capability_scope: Dict[str, Any] = {}   # 能力边界定义（可空；为空时按 scope_module_id 查 SCOPES）
    scope_module_id: str = ""               # 对应的 module_id（能力边界单一事实源查询键）
    run_logic: Callable[[Dict[str, Any], Any], Dict[str, Any]] = staticmethod(
        lambda data, llm: {"result": data}
    )

    def __init__(self, llm: Optional[Any] = None):
        self.llm = llm

    # ------------------------------------------------------------------
    def validate_input(self, data: Any) -> Dict[str, Any]:
        if not isinstance(data, dict):
            raise TaskError(f"[{self.module_id}] 输入必须是 JSON 对象，收到 {type(data).__name__}")
        for field, desc in self.input_schema.items():
            if field not in data:
                raise TaskError(f"[{self.module_id}] 缺少必填输入字段 {field}（{desc}）")
            # 字段类型校验（可选）：从源头拦截畸形输入，避免下游 .get() 抛 AttributeError
            hint = self.input_type_hints.get(field)
            if hint:
                val = data[field]
                if hint == "list" and not isinstance(val, list):
                    raise TaskError(
                        f"[{self.module_id}] 字段 {field} 应为数组(list)，收到 {type(val).__name__}（已拦截，避免下游崩溃）"
                    )
                elif hint == "dict" and not isinstance(val, dict):
                    raise TaskError(
                        f"[{self.module_id}] 字段 {field} 应为对象(dict)，收到 {type(val).__name__}（已拦截，避免下游崩溃）"
                    )
                elif hint == "str" and isinstance(val, (list, dict)):
                    raise TaskError(
                        f"[{self.module_id}] 字段 {field} 应为字符串/标量(str)，收到 {type(val).__name__}（已拦截，避免下游崩溃）"
                    )
        return data

    def validate_output(self, output: Any) -> Dict[str, Any]:
        if not isinstance(output, dict):
            raise TaskError(f"[{self.module_id}] 输出必须是 JSON 对象，收到 {type(output).__name__}")
        return output

    # ------------------------------------------------------------------
    def _active_scope(self) -> Dict[str, Any]:
        """取当前生效的能力边界。

        优先级：类内显式 capability_scope > scope_module_id > 自身 module_id。
        以 module_id 兜底查表，保证所有在 SCOPES 登记的员工自动获得边界，
        新员工只要登记边界即生效，不会因漏挂类属性而失去保护。
        """
        if self.capability_scope:
            return self.capability_scope
        key = self.scope_module_id or self.module_id
        if key:
            from agents.capability_scope import get_scope
            return get_scope(key) or {}
        return {}

    def check_scope(self, data: Any) -> Dict[str, Any]:
        """能力边界检查：检测输入是否越界到禁区。

        未声明任何边界时直接放行（checked=False），保证向后兼容。
        只有明确命中 forbidden_keywords 才判越界，正常业务输入一律放行。
        平台注入的 knowledge_context 属内部知识包，不参与越界判定。
        """
        scope = self._active_scope()
        if not scope:
            return {"in_scope": True, "checked": False}

        text = " ".join(_collect_scope_text(data))
        matched = None
        for kw in scope.get("forbidden_keywords", []):
            if isinstance(kw, str) and kw and kw in text:
                matched = kw
                break

        if matched:
            handoff = scope.get("handoff_to", "人工")
            return {
                "in_scope": False,
                "checked": True,
                "matched": matched,
                "handoff_to": handoff,
                "reason": f"输入命中禁区词「{matched}」，已拦截并建议转交 {handoff}",
            }

        return {"in_scope": True, "checked": True}

    # ------------------------------------------------------------------
    def execute(self, task: Task) -> Dict[str, Any]:
        """调度官调用入口：契约校验 -> 能力边界检查 -> 纯函数执行 -> 输出校验 -> trace。"""
        data = self.validate_input(task.input_json)
        task.append_trace("validate_input", "ok")

        # 能力边界检查
        scope = self._active_scope()
        scope_result = self.check_scope(data)
        if not scope_result.get("in_scope", True):
            task.append_trace("check_scope", "violation")
            return {
                "scope_violation": True,
                "in_scope": False,
                "handoff_to": scope_result.get("handoff_to", "人工"),
                "reason": scope_result.get("reason", ""),
                "can_do": scope.get("can_do", []),
                "cannot_do": scope.get("cannot_do", []),
                "need_human": scope.get("need_human", False),
                "compliance_redlines": scope.get("compliance_redlines", []),
            }
        task.append_trace("check_scope", "ok")

        output = self.run_logic(data, self.llm)
        output = self.validate_output(output)
        task.append_trace("run_logic", f"output_keys={sorted(output.keys())}")

        # 在输出顶层追加能力边界信息（仅声明了边界的员工才有）
        if scope:
            output["能力边界"] = {
                "in_scope": True,
                "can_do": scope.get("can_do", []),
                "cannot_do": scope.get("cannot_do", []),
                "need_human": scope.get("need_human", False),
                "compliance_redlines": scope.get("compliance_redlines", []),
            }

        return output

    def persist(self, output: Dict[str, Any], task: Task) -> None:
        """可选持久化钩子：模块结果落库（leads/customers/content_assets）。

        仅主系统调度时调用；Skill 分发版 run.py 保持纯逻辑，由调用方决定落库。
        """
        return None

    def meta(self) -> Dict[str, Any]:
        return {
            "module_id": self.module_id,
            "name": self.name,
            "layer": self.layer,
            "priority": self.priority,
            "description": self.description,
            "input_schema": self.input_schema,
            "output_keys": self.output_keys,
            "need_human": self.need_human,
            "capability_scope": self._active_scope(),
        }
