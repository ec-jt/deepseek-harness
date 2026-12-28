---
kind: upgrade-guide
description: "The local development build disables telemetry and skips DeepSeek request extensions regardless of profile settings."
---

# Run a profile with telemetry disabled

English | [中文](guide.zh.md)

## Change

The private launcher disables product analytics, feedback, Session uploads, plugin inventory and remote configuration at startup and reload. Earlier profiles could enable these features with environment variables or overlays. Registered DeepSeek providers also omit request extensions and Harness identity headers. Model requests still include prompts and relevant content.

## Migration

1. Remove any expectation that setting `DSH_TELEMETRY_MODE` enables reporting in this build. Keep the profile's local Session files if you need a record of activity.
2. Restart the profile and inspect the plugin list. Check that `session-telemetry-otel` and `session-log-deepseek` are disabled wherever present.
