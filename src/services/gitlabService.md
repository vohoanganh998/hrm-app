# gitlabService.js (Frontend)

Gọi **Express backend** `/api/gitlab/*` — backend mới fetch GitLab + cache file `./gitlab_tasks/`.

## Chạy

```bash
npm run dev          # server :8787 + vite (proxy /api)
# hoặc
npm run server       # chỉ backend
npm run dev:vite     # chỉ frontend
```

## Backend cache

| Path | Mô tả |
|------|--------|
| `./gitlab_tasks/issue_{id}.json` | Cache mỗi issue |

```json
{
  "id": "104",
  "title": "Task title",
  "description": "...",
  "labels": ["HR", "Backend"],
  "author": "Username",
  "cachedAt": "2026-07-22T14:30:00.000Z",
  "comments": []
}
```

## API backend

| Method | Path | Mô tả |
|--------|------|--------|
| `GET` | `/api/health` | Health check |
| `POST` | `/api/gitlab/fetch` | Fetch GitLab → **strip images** → ghi `issue_{id}.json` |
| `GET` | `/api/gitlab/tasks` | List task summaries (newest `cachedAt`) |
| `GET` | `/api/gitlab/tasks/:id` | Full task detail |
| `GET` | `/api/gitlab/issues` | Legacy list |
| `GET` | `/api/gitlab/issues/:id` | Legacy detail |

Image strip: markdown `![...](...)`, `<img>`, base64 data-URI → `[Hình ảnh đã lọc]` / remove.

## URL hỗ trợ

- `.../-/issues/{iid}`
- `.../-/work_items/{iid}`
- Shorthand: `group/project#123`
- Numeric ID: cần `GITLAB_PROJECT_PATH` / `VITE_GITLAB_PROJECT_PATH`
