# configService.js

Đọc/ghi API keys vào file **`config.txt`** (Electron IPC → main process `fs`).

## File path

| Môi trường | Path |
|------------|------|
| Dev | `{projectRoot}/config.txt` |
| Prod | `{userData}/config.txt` |

## Format

```text
Access cursor={CURSOR_KEY}
acces gitlab={GITLAB_TOKEN}
```

## API

```js
import { getSettings, saveSettings, hasValidKeys } from './configService'

// Đọc
const { cursorKey, gitlabToken } = await getSettings()

// Ghi
await saveSettings({ cursorKey: '...', gitlabToken: '...' })

// Cả 2 key đều non-empty?
const ok = await hasValidKeys()
```

| Function | Mô tả |
|----------|--------|
| `getSettings()` | Parse file → `{ cursorKey, gitlabToken }` |
| `saveSettings({ cursorKey, gitlabToken })` | Ghi đúng format key-value |
| `hasValidKeys()` | `true` chỉ khi cả 2 key đều có |
| `peekSettings()` | Đọc cache sync (sau khi đã load) |

Fallback (không có Electron): lưu cùng format text trong `localStorage`.
