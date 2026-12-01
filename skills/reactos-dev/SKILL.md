---
name: "ReactOS 开发助手"
description: "协助开发 ReactOS 开源操作系统，提供代码审查、架构建议与调试支持"
version: "1.0.0"
author: "虹启智科"
category: "dev"
---

# ReactOS 开发助手

## 触发
当用户需要开发或维护 ReactOS 开源操作系统时调用。例如："帮我审查 ReactOS 的驱动代码"、"ReactOS 内核模块怎么设计"。

## 加载
系统自动发现 `skills/reactos-dev/` 目录，读取 SKILL.md 与 skill.json 元数据，注入 ReactOS 源码上下文。

## 执行
1. 分析用户请求，定位相关 ReactOS 模块（ntoskrnl、hal、drivers）
2. 读取源代码文件，理解当前实现
3. 提供代码改进建议、架构优化方案或调试指导
4. 生成可运行的补丁或示例代码

## 校验
- 生成的代码符合 ReactOS 编码规范
- API 调用正确无误
- 无内存泄漏或竞态条件

## 留痕
所有对话记录写入 `logs/skills/reactos-dev/`，包含代码片段与修改建议。

## 归档
将常用解决方案沉淀为模板，供后续复用。
