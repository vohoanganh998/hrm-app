# Planned feature: Mongo workspace + tools

> Status: Out of V1 · Moved from HR Orbit runtime · 2026-07-26

## Summary

Cấu hình MongoDB trong Workspace Settings; test connect / sample / distinct / query / aggregate qua Express; freeform Agent Chat gọi tool `LIST_MONGO` / `MONGO_*`.

## Đã từng có trong app

- UI `WorkspaceSettingsPanel` (URI, DB, collection)
- Client `workspaceSettingsService` + localStorage `hr-orbit-workspace-settings`
- Server `server/mongo.js` + routes `/api/mongo/*`
- Dependency `mongodb`
- Quick prompts demo Mongo; freeform tools Mongo trong `runFreeformAgentChat`

## Vì sao cắt khỏi V1

Vision V1 không bao gồm Database / Insert Database / report data tooling. Agent Chat V1 giữ hỏi đáp + coding pipeline, không gắn Mongo.

## Khi nào xem lại

Khi cần IDE kết nối data source cho verify / report — tách module Infrastructure riêng, không nhét vào Orchestrator coding.
