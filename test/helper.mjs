import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const bundle = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/** Runs the built Worker (dist/index.js). `chesscom(path, request)` stands in for api.chess.com. */
export async function startWorker(chesscom, username = "me") {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: [{ type: "ESModule", path: "index.js", contents: readFileSync(bundle, "utf8") }],
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    bindings: { CHESS_USERNAME: username, TIMEZONE: "Asia/Taipei" },
    outboundService: (request) => chesscom(new URL(request.url).pathname.replace("/pub/", ""), request),
  }));
  const rpc = async (method, params) => {
    const response = await mf.dispatchFetch("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await response.text();
    return JSON.parse(body.startsWith("{") ? body : body.split("\n").find((l) => l.startsWith("data:")).slice(5));
  };
  return {
    stop: () => mf.dispose(),
    get: (path) => mf.dispatchFetch(`http://localhost${path}`),
    rpc,
    /** Calls a tool; returns { text, isError }. */
    call: async (name, args = {}) => {
      const message = await rpc("tools/call", { name, arguments: args });
      if (message.error) return { text: JSON.stringify(message.error), isError: true };
      return { text: message.result.content[0].text, isError: message.result.isError ?? false };
    },
  };
}
