# chess.com MCP server (Cloudflare Workers)

Lets Claude, or any MCP client, read public chess.com data: ratings, game lists and PGNs. It runs on your own Cloudflare Worker, and the free plan is enough.

This is a TypeScript rewrite inspired by [pab1it0/chess-mcp](https://github.com/pab1it0/chess-mcp), a Python server that runs on your own computer. This version is a remote MCP server (Streamable HTTP), and it answers with compact tables that take little of the model's context.

## Tools (all read-only)

| Tool | Returns |
| --- | --- |
| `list_games` | Finished games, newest first: time, color, ratings, result, how it ended, number of moves, opening and accuracy. Filter by month, time class, color or result |
| `get_pgn` | Full PGN of up to 10 games, by game id or chess.com link. Without a game, returns the latest one. `clocks: false` removes the clock times |
| `get_stats` | Current and best rating with the win/loss/draw record for each time control, plus puzzle ratings |
| `get_profile` | Public profile |
| `list_months` | The months in which a player has games |

`username` defaults to `CHESS_USERNAME`. Without a year and month, the tools look through the 3 most recent months with games.

## Deploy

You need Node.js 22 or later and a Cloudflare account.

```bash
git clone https://github.com/ChuEating1005/chess-com-mcp.git
cd chess-com-mcp
npm install
npx wrangler login
npx wrangler deploy --var CHESS_USERNAME:<your chess.com username>
```

This prints your URL, such as `https://chess-com-mcp.<your-subdomain>.workers.dev`. Later deployments keep `CHESS_USERNAME`, so `npx wrangler deploy` is enough. You can also change it in the Cloudflare dashboard, under the Worker's **Settings > Variables and Secrets**.

| Variable | Where | Purpose |
| --- | --- | --- |
| `CHESS_USERNAME` | Cloudflare dashboard or `--var` | Default player. Also sent to chess.com in the `User-Agent` header, because [their API requires contact information](https://www.chess.com/news/view/breaking-change-user-agent-contact-info-required) |
| `TIMEZONE` | `wrangler.jsonc` | IANA time zone for the dates in the answers |

To deploy on every push, connect your copy of the repository under the Worker's **Settings > Builds**.

## Connect Claude

In [Connectors](https://claude.ai/customize/connectors), add a custom connector with the URL `https://chess-com-mcp.<your-subdomain>.workers.dev/mcp` (include `/mcp`). No sign-in is needed.

## Security

The server has no sign-in, so anyone who knows its URL can use it. It only reads data that chess.com already publishes, and it stores nothing. The worst case is that someone uses up your daily free Workers requests.

## Development

```bash
echo 'CHESS_USERNAME="<your chess.com username>"' > .dev.vars
npm run dev         # http://localhost:8787/mcp
npm run typecheck
npm test            # uses simulated chess.com responses, no network needed
```

## License

[MIT](LICENSE). Includes the copyright notice of the original project.
