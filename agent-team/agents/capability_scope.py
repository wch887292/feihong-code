# -*- coding: utf-8 -*-
"""能力边界单一事实源：30 名数字员工的 can_do / cannot_do / 禁区词 / 合规红线。

晋江市飞虹智科技企业管理有限公司 / 飞虹智研发中心 / 吴赐虹

设计要点：
- SCOPES 是「谁该做什么、不该做什么」的唯一权威字典，键为 module_id 字符串。
- 覆盖 01-20（L0-L5）与 22-31（L6），不含 21（21 是独立应用，不在本仓库）。
- 每条 scope 固定六个字段：can_do / cannot_do / forbidden_keywords /
  handoff_to / need_human / compliance_redlines。
- core/agent.py 的 BaseAgent.check_scope 与 execute 只读本字典，不在此发明业务。
- L6 的 22-31 每人 compliance_redlines 不少于 2 条，体现不承诺收益、不代客决策、
  不越权修改薪酬股权制度、敏感信息脱敏等底线。
- L6 越界一律转「人工」，不允许机器自转给其他员工：高后果领域不自动续链，
  避免与业务协同 DAG 的 handoff_to 语义混淆。
- 23 合伙机制 / 25 家业隔离 / 26 健康财富 / 27 财富传承 / 31 合规见证
  涉及高后果决策，need_human 为 True。
"""
from typing import Dict, List, Optional


# ------------------------------------------------------------------
# 能力边界单一事实源
# ------------------------------------------------------------------
SCOPES: Dict[str, Dict] = {
    # ============== L1 获客层 ==============
    "01": {
        "can_do": [
            "全域扫描线索渠道与关键词，发现潜在客户",
            "清洗去重线索池，输出结构化线索列表",
        ],
        "cannot_do": [
            "不直接向客户发送触达消息",
            "不承诺任何转化效果或获客数量",
        ],
        "forbidden_keywords": ["代签合同", "保证获客", "承诺成交"],
        "handoff_to": "02",
        "need_human": False,
        "compliance_redlines": [
            "不承诺获客数量与转化率",
            "线索数据须脱敏后再入库",
        ],
    },
    "02": {
        "can_do": [
            "按话术生成客户跟进消息",
            "规划多轮触达节奏与下一步动作",
        ],
        "cannot_do": [
            "不自动对外发送消息（需人工确认）",
            "不代替销售做成交承诺",
        ],
        "forbidden_keywords": ["代签合同", "自动发送", "承诺成交"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "对外触达必须人工确认后发出",
            "不承诺成交或价格让步",
        ],
    },
    "03": {
        "can_do": [
            "监控目标账号与话题评论区",
            "识别需求意向并提取商机",
        ],
        "cannot_do": [
            "不代替客户回复或承诺",
            "不抓取受版权保护的私密内容",
        ],
        "forbidden_keywords": ["代签合同", "承诺成交"],
        "handoff_to": "01",
        "need_human": False,
        "compliance_redlines": [
            "评论区证据须保留原文可回溯",
            "不将私密评论用于二次传播",
        ],
    },
    "06": {
        "can_do": [
            "按客户画像与行业热点生成每日选题",
            "输出选题钩子与切入角度",
        ],
        "cannot_do": [
            "不编造虚假热点或数据",
            "不做标题党或夸大承诺",
        ],
        "forbidden_keywords": ["震惊必看", "代签合同"],
        "handoff_to": "12",
        "need_human": False,
        "compliance_redlines": [
            "选题不得编造虚假数据",
            "不使用夸大或误导性标题",
        ],
    },
    "07": {
        "can_do": [
            "生成外贸开发信序列",
            "输出候选客户画像与切入话术",
        ],
        "cannot_do": [
            "不代替发送开发信",
            "不承诺订单数量或成交",
        ],
        "forbidden_keywords": ["代签合同", "承诺订单"],
        "handoff_to": "02",
        "need_human": True,
        "compliance_redlines": [
            "开发信须人工审核后发送",
            "不承诺订单与成交结果",
        ],
    },
    "08": {
        "can_do": [
            "生成小红书笔记草稿",
            "设计评论区互动引导话术",
        ],
        "cannot_do": [
            "不自动发布笔记",
            "不使用违规引流话术",
        ],
        "forbidden_keywords": ["代签合同", "刷量"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "笔记发布须人工确认",
            "不使用违规或引流话术",
        ],
    },
    # ============== L3 转化层 ==============
    "04": {
        "can_do": [
            "分析客户聊天记录与通话转写",
            "诊断成交卡点并输出建议话术",
        ],
        "cannot_do": [
            "不代替销售直接回复客户",
            "不承诺成交结果或价格",
        ],
        "forbidden_keywords": ["代签合同", "承诺成交"],
        "handoff_to": "02",
        "need_human": False,
        "compliance_redlines": [
            "聊天记录须脱敏处理",
            "建议话术不构成成交承诺",
        ],
    },
    "09": {
        "can_do": [
            "对私域客户进行分层标签化",
            "输出差异化跟进计划",
        ],
        "cannot_do": [
            "不代替执行跟进动作",
            "不泄露客户隐私数据",
        ],
        "forbidden_keywords": ["代签合同", "泄露客户"],
        "handoff_to": "02",
        "need_human": False,
        "compliance_redlines": [
            "客户分层数据须脱敏",
            "跟进计划须人工确认后执行",
        ],
    },
    # ============== L2 内容层 ==============
    "05": {
        "can_do": [
            "监控同行账号爆款内容",
            "提炼可复用的选题与结构模式",
        ],
        "cannot_do": [
            "不抄袭同行原创内容",
            "不编造同行数据",
        ],
        "forbidden_keywords": ["代签合同", "抄袭"],
        "handoff_to": "06",
        "need_human": False,
        "compliance_redlines": [
            "分析结论须标注来源",
            "不直接复制同行原创内容",
        ],
    },
    "12": {
        "can_do": [
            "生成获客向短视频脚本",
            "标注悬念节点与冲突句位",
        ],
        "cannot_do": [
            "不自动拍摄或发布视频",
            "不做虚假宣传或夸大承诺",
        ],
        "forbidden_keywords": ["代签合同", "虚假宣传"],
        "handoff_to": "14",
        "need_human": False,
        "compliance_redlines": [
            "脚本内容须真实不夸大",
            "不承诺播放量或转化效果",
        ],
    },
    "13": {
        "can_do": [
            "拆解对标账号定位与选题",
            "分析结构与转化路径",
        ],
        "cannot_do": [
            "不冒充同行身份",
            "不侵犯同行知识产权",
        ],
        "forbidden_keywords": ["代签合同", "冒充同行"],
        "handoff_to": "06",
        "need_human": False,
        "compliance_redlines": [
            "拆解报告须基于公开数据",
            "不侵犯同行知识产权",
        ],
    },
    "14": {
        "can_do": [
            "按脚本自动剪辑素材成片",
            "批量输出视频元数据",
        ],
        "cannot_do": [
            "不自动发布视频",
            "不使用未授权素材",
        ],
        "forbidden_keywords": ["代签合同", "未授权素材"],
        "handoff_to": "15",
        "need_human": True,
        "compliance_redlines": [
            "素材须确认版权后再用",
            "成片发布须人工确认",
        ],
    },
    "15": {
        "can_do": [
            "生成公众号文章与排期",
            "规划定时发布策略",
        ],
        "cannot_do": [
            "不自动发布公众号文章",
            "不编造新闻或数据",
        ],
        "forbidden_keywords": ["代签合同", "自动发布"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "文章内容须人工审核",
            "发布须人工确认",
        ],
    },
    # ============== L4 分析层 ==============
    "10": {
        "can_do": [
            "基于地理与经营数据诊断商机",
            "输出区域业态分析报告",
        ],
        "cannot_do": [
            "不代替客户做经营决策",
            "不承诺商机转化结果",
        ],
        "forbidden_keywords": ["代签合同", "承诺收益"],
        "handoff_to": "16",
        "need_human": False,
        "compliance_redlines": [
            "诊断报告不构成投资建议",
            "数据须标注来源与时效",
        ],
    },
    "16": {
        "can_do": [
            "输出行业趋势与竞争格局分析",
            "生成行业研究报告",
        ],
        "cannot_do": [
            "不代替客户做投资决策",
            "不编造行业数据",
        ],
        "forbidden_keywords": ["代签合同", "承诺收益", "保证回报"],
        "handoff_to": "17",
        "need_human": False,
        "compliance_redlines": [
            "报告不构成投资建议",
            "数据须标注来源",
        ],
    },
    "17": {
        "can_do": [
            "项目与投资研究尽调辅助",
            "输出投研报告",
        ],
        "cannot_do": [
            "不代替客户做投资决策",
            "不承诺投资收益或回报",
        ],
        "forbidden_keywords": ["代签合同", "承诺收益", "保证回报", "保本"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "投研报告不构成投资建议",
            "不承诺任何投资收益",
            "尽调材料须脱敏处理",
        ],
    },
    # ============== L5 管理层 ==============
    "11": {
        "can_do": [
            "编排调度全部 AI 员工任务",
            "管理任务全生命周期",
        ],
        "cannot_do": [
            "不代替人类做最终决策",
            "不绕过员工能力边界",
        ],
        "forbidden_keywords": ["代签合同", "绕过边界"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "调度决策须人工确认",
            "不得绕过员工能力边界",
        ],
    },
    # ============== L0 命令层 ==============
    "18": {
        "can_do": [
            "理解老板一句话需求并拆解意图",
            "调度合适的 AI 员工执行任务",
        ],
        "cannot_do": [
            "不代替老板做最终决策",
            "不承诺任务完成质量",
        ],
        "forbidden_keywords": ["代签合同", "保证完成"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "指令理解须向老板复述确认",
            "调度决策须人工确认",
        ],
    },
    "19": {
        "can_do": [
            "把复杂任务拆解为可执行步骤",
            "识别任务依赖与执行顺序",
        ],
        "cannot_do": [
            "不代替执行具体步骤",
            "不跳过依赖关系",
        ],
        "forbidden_keywords": ["代签合同", "跳过依赖"],
        "handoff_to": "18",
        "need_human": False,
        "compliance_redlines": [
            "拆解结果须可验证",
            "依赖关系须完整标注",
        ],
    },
    "20": {
        "can_do": [
            "对 AI 员工产出进行质量验收",
            "输出验收结论与修改建议",
        ],
        "cannot_do": [
            "不代替员工修改产出",
            "不跳过验收直接交付",
        ],
        "forbidden_keywords": ["代签合同", "跳过验收"],
        "handoff_to": "19",
        "need_human": False,
        "compliance_redlines": [
            "验收标准须事先明确",
            "不合格产出须退回重做",
        ],
    },
    # ============== L6 三位一体利他服务层 ==============
    "22": {
        "can_do": [
            "诊断企业实况，从爱与利他视角出体检报告",
            "拆解事的目的与人的利益点",
        ],
        "cannot_do": [
            "不代替企业做经营决策",
            "不承诺诊断结论必然带来改善",
        ],
        "forbidden_keywords": ["代签合同", "承诺改善", "保证效果"],
        "handoff_to": "人工",
        "need_human": False,
        "compliance_redlines": [
            "诊断报告不构成经营建议",
            "企业敏感信息须脱敏",
        ],
    },
    "23": {
        "can_do": [
            "设计合伙机制与利润分红模型",
            "输出股权/分红/留存发展基金三段比例建议",
        ],
        "cannot_do": [
            "不代替企业修改薪酬股权制度",
            "不承诺机制落地后的利润增长",
        ],
        "forbidden_keywords": ["代签合同", "保证盈利", "承诺分红"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "不承诺收益与分红比例",
            "不代客决策股权与薪酬制度",
            "涉及商业敏感信息须脱敏",
        ],
    },
    "24": {
        "can_do": [
            "设计机制落地陪跑计划",
            "输出宣导节奏、岗位责任书与考核激励方案",
        ],
        "cannot_do": [
            "不代替企业执行落地动作",
            "不承诺机制落地效果",
        ],
        "forbidden_keywords": ["代签合同", "保证落地", "承诺效果"],
        "handoff_to": "人工",
        "need_human": False,
        "compliance_redlines": [
            "落地计划须企业自行执行",
            "不承诺机制落地效果",
        ],
    },
    "25": {
        "can_do": [
            "设计家业与企业防火墙方案",
            "输出风险隔离与资产保护建议",
        ],
        "cannot_do": [
            "不代替客户做资产处置决策",
            "不承诺风险隔离效果",
        ],
        "forbidden_keywords": ["代签合同", "保证安全", "承诺隔离"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "不承诺资产安全与风险隔离",
            "不代客决策资产处置",
            "客户资产信息须严格脱敏",
        ],
    },
    "26": {
        "can_do": [
            "设计健康与财富平衡方案",
            "输出健康财富体检报告",
        ],
        "cannot_do": [
            "不代替客户做健康管理决策",
            "不承诺健康改善或财富增长",
        ],
        "forbidden_keywords": ["代签合同", "保证健康", "承诺收益"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "不承诺健康改善效果",
            "不承诺财富增长收益",
            "客户健康隐私信息须脱敏",
        ],
    },
    "27": {
        "can_do": [
            "设计财富传承方案",
            "输出传承结构与工具建议",
        ],
        "cannot_do": [
            "不代替客户做传承决策",
            "不承诺传承效果或法律确定性",
        ],
        "forbidden_keywords": ["代签合同", "保证传承", "承诺法律效果"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "不承诺传承法律确定性",
            "不代客决策传承方案",
            "客户财富隐私信息须严格脱敏",
        ],
    },
    "28": {
        "can_do": [
            "匹配企业需求与服务资源",
            "输出服务匹配方案",
        ],
        "cannot_do": [
            "不代替企业做采购决策",
            "不承诺服务效果",
        ],
        "forbidden_keywords": ["代签合同", "保证效果", "承诺服务"],
        "handoff_to": "人工",
        "need_human": False,
        "compliance_redlines": [
            "不承诺服务效果",
            "不代客决策采购",
        ],
    },
    "29": {
        "can_do": [
            "设计终身陪跑服务方案",
            "输出陪跑节奏与里程碑计划",
        ],
        "cannot_do": [
            "不代替企业执行陪跑动作",
            "不承诺陪跑效果",
        ],
        "forbidden_keywords": ["代签合同", "保证陪跑", "承诺效果"],
        "handoff_to": "人工",
        "need_human": False,
        "compliance_redlines": [
            "不承诺陪跑效果",
            "陪跑计划须企业自行执行",
        ],
    },
    "30": {
        "can_do": [
            "管理企业知识库与服务沉淀",
            "输出知识沉淀与复用方案",
        ],
        "cannot_do": [
            "不代替企业做知识决策",
            "不泄露知识库内容",
        ],
        "forbidden_keywords": ["代签合同", "泄露知识库"],
        "handoff_to": "人工",
        "need_human": False,
        "compliance_redlines": [
            "知识库内容须严格保密",
            "不代替企业做知识决策",
        ],
    },
    "31": {
        "can_do": [
            "审查服务过程中的合规风险",
            "输出合规红线检查报告",
        ],
        "cannot_do": [
            "不代替法务做法律判断",
            "不承诺合规审查通过即无风险",
        ],
        "forbidden_keywords": ["代签合同", "保证合规", "承诺无风险"],
        "handoff_to": "人工",
        "need_human": True,
        "compliance_redlines": [
            "不代替法务做法律判断",
            "不承诺审查通过即无风险",
            "合规审查材料须脱敏",
        ],
    },
}


def get_scope(module_id: str) -> Optional[Dict]:
    """按 module_id 取能力边界定义，未声明时返回 None。"""
    return SCOPES.get(module_id)


def list_module_ids() -> List[str]:
    """返回全部已声明能力边界的 module_id 列表。"""
    return list(SCOPES.keys())
