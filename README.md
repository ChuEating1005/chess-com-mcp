# chess.com MCP server（Cloudflare Workers）

讓 Claude 直接讀 chess.com 的公開資料：等級分、對局列表、PGN。跑在你自己的 Cloudflare Worker 上，免費方案就夠。

參考 [pab1it0/chess-mcp](https://github.com/pab1it0/chess-mcp)（Python，在自己電腦上執行）用 TypeScript 重寫，改成可以從網路連線的 remote MCP，回傳內容也改成精簡表格。

## Tools（全部唯讀）

| Tool | 內容 |
| --- | --- |
| `list_games` | 對局列表，新的在前：時間、執白或執黑、雙方等級分、結果、怎麼結束的、步數、開局、accuracy。可以依月份、time class、顏色、結果篩選 |
| `get_pgn` | 一盤或多盤的完整 PGN，用對局 id 或 chess.com 連結都可以。不指定就給最近一盤 |
| `get_stats` | 各時間制目前和最高的等級分、勝負和紀錄、puzzle 等級分 |
| `get_profile` | 個人檔案 |
| `list_months` | 哪些月份有對局 |

不寫 `username` 時，預設是 `wrangler.jsonc` 裡的 `CHESS_USERNAME`。沒有指定月份時，會找最近 3 個有對局的月份。

## 設定

`wrangler.jsonc` 的 `vars`：

- `CHESS_USERNAME`：你的 chess.com 帳號。它也會放在送給 chess.com 的 `User-Agent` 裡，因為 [chess.com 要求 API 使用者附上聯絡資訊](https://www.chess.com/news/view/breaking-change-user-agent-contact-info-required)，沒有就回 403。
- `TIMEZONE`：回傳時間用的時區。

## 部署

**從 GitHub 部署（之後每次 push 到 `main` 會自動更新）**

1. 打開 Cloudflare 的 [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages)，選 **Create application** → **GitHub**。
2. 選這個 repo，專案名稱維持 `chess-com-mcp`，其他用預設值，按 **Save and Deploy**。

**或從自己的電腦部署**

```bash
npm install
npx wrangler login
npx wrangler deploy
```

## 加到 Claude

在 [Connectors](https://claude.ai/customize/connectors) 新增 custom connector，網址填 `https://chess-com-mcp.<你的子網域>.workers.dev/mcp`（要包含 `/mcp`），不需要登入。

## 安全

這個 server 沒有登入機制，知道網址的人都可以用。它只能讀 chess.com 本來就公開的資料，也不存任何東西；最壞的情況是有人用掉你的 Workers 每日免費額度。

## 開發

```bash
npm run dev         # http://localhost:8787/mcp
npm run typecheck
npm test            # 用模擬的 chess.com 回應測試，不需要網路
```

## 授權

[MIT](LICENSE)，保留原專案的著作權聲明。
