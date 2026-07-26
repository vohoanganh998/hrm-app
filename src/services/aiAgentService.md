# aiAgentService.js

Requirement Analyst & QA Agent — **browser-safe REST** (`axios`), không dùng `@cursor/sdk` (Node/Bun native → lỗi Vite).

## Vì sao không dùng Cursor SDK?

`@cursor/sdk` phụ thuộc `bun:sqlite` / `node:sqlite` → Vite/esbuild client bundle fail.  
Service này gọi OpenAI-compatible Chat Completions qua HTTP.

## Env / Settings

| Nguồn | Key |
|-------|-----|
| Settings (`config.txt`) | `cursorKey` → Bearer token |
| `VITE_AI_API_BASE` | API base (default `https://api.openai.com`) |
| `VITE_AI_MODEL` / `VITE_CURSOR_MODEL` | model (default `gpt-4o-mini`) |

```bash
# .env (Vite)
VITE_AI_API_BASE=https://api.openai.com
VITE_AI_MODEL=gpt-4o-mini
```

Hoặc lưu key trong Settings UI → `Access cursor=...` trong `config.txt`.

## API (giữ nguyên chữ ký cho HomeView)

### `analyzeRequirement(issueData)` → `{ status, summary, questions }`

### `generateTestCases(issueData, userClarifications)` → `[{ id, module, title, steps, expectedResult, priority }]`

`priority`: `P1` | `P2` | `P3` · `steps`: string nhiều dòng.

## Fallback mock

Nếu thiếu key / 401 / network / parse fail → **không throw ra UI**, trả mock hợp lệ:

- Analysis: heuristic theo độ dài/mơ hồ của description  
- Test cases: 3 case sample (happy / negative / edge)

Log warning: `[aiAgentService] ... fallback mock`

## Vite

`vite.config.js` đã `exclude` / `external` `@cursor/sdk` để tránh vô tình bundle lại.
