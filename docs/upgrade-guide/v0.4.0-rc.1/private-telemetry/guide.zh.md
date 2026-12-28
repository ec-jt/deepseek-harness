---
kind: upgrade-guide
description: "本地开发版本始终禁用遥测并跳过 DeepSeek 请求扩展，profile 设置不会改变此行为。"
---

# 在禁用遥测的情况下运行 profile

[English](guide.md) | 中文

## 变更

此私有启动器在启动和重载时都会禁用产品分析、反馈、会话上传、插件清单上报和远程配置。此前可以通过环境变量或 overlay 启用这些功能。注册的 DeepSeek 提供方也会省略请求扩展和 Harness 身份标头。模型请求仍包含提示词和相关内容。

## 迁移

1. 在此版本中，设置 `DSH_TELEMETRY_MODE` 无法启用上报。如需保留活动记录，请保留 profile 的本地会话文件。
2. 重新启动 profile，查看插件列表。如果列表中有 `session-telemetry-otel` 和 `session-log-deepseek`，请确认它们均已禁用。
