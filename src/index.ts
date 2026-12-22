import { createMcpHandler } from "agents/mcp/server";
import type { Env } from "./chesscom";
import { createServer } from "./mcp";

/** `/mcp` is the MCP server (Streamable HTTP). It only serves public chess.com data, so it has no sign-in. */
export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") {
      return createMcpHandler(() => createServer(env), { route: "/mcp" })(request, env, ctx);
    }
    if (pathname === "/") {
      return new Response("chess.com MCP server is running. Connect clients to /mcp.\n", {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
