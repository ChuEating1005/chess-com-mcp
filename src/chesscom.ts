/** Client for the chess.com Published-Data API (public, read-only, no API key). */

export interface Env {
  /** Default player, and the contact name sent to chess.com in the User-Agent header. Set in the Cloudflare dashboard. */
  CHESS_USERNAME?: string;
  /** IANA time zone for dates in the answers, e.g. "Asia/Taipei". */
  TIMEZONE: string;
}

interface Side {
  username: string;
  rating: number;
  result: string;
}

export interface Game {
  url: string;
  /** Missing for some variants. */
  pgn?: string;
  time_control: string;
  end_time: number;
  rated: boolean;
  time_class: string;
  rules: string;
  fen: string;
  eco?: string;
  accuracies?: { white: number; black: number };
  white: Side;
  black: Side;
}

export interface Month {
  year: number;
  month: number;
}

const BASE = "https://api.chess.com/pub";
/** How many recent months to look through when the caller does not name one. */
const MAX_MONTHS = 3;

export async function api<T>(env: Env, path: string): Promise<T> {
  if (!env.CHESS_USERNAME) {
    throw new Error("CHESS_USERNAME is not set on this server. Add it in the Cloudflare dashboard, under the Worker's Settings > Variables and Secrets.");
  }
  const response = await fetch(`${BASE}/${path}`, {
    headers: {
      Accept: "application/json",
      "User-Agent": `chess-com-mcp/1.0 (personal MCP server; chess.com username: ${env.CHESS_USERNAME})`,
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.ok) return response.json<T>();

  await response.body?.cancel();
  switch (response.status) {
    case 404:
      throw new Error(`chess.com has no data for "${path}". Check the username and month.`);
    case 403:
      throw new Error("chess.com refused the request (403). It may be blocking this server's network.");
    case 429:
      throw new Error("chess.com rate limit reached (429). Wait a minute and try again.");
    default:
      throw new Error(`chess.com returned HTTP ${response.status} for "${path}".`);
  }
}

/** Months that have games, oldest first. */
export async function archiveMonths(env: Env, username: string): Promise<Month[]> {
  const { archives } = await api<{ archives: string[] }>(env, `player/${username}/games/archives`);
  return archives.map((url) => {
    const [year, month] = url.split("/").slice(-2).map(Number);
    return { year, month };
  });
}

/** Games newest first, one month at a time: the given month, or else the most recent months with games. */
export async function* gamesByMonth(env: Env, username: string, month?: Month): AsyncGenerator<Game[]> {
  const months = month ? [month] : (await archiveMonths(env, username)).slice(-MAX_MONTHS).reverse();
  for (const m of months) {
    const path = `player/${username}/games/${m.year}/${String(m.month).padStart(2, "0")}`;
    const { games } = await api<{ games: Game[] }>(env, path);
    yield games.sort((a, b) => b.end_time - a.end_time);
  }
}

/** Accepts a game id or any chess.com game link, and returns the id. */
export function gameId(idOrUrl: string): string {
  const match = /^\s*(\d+)\s*$/.exec(idOrUrl) ?? /\/game\/(?:[a-z]+\/)?(\d+)/.exec(idOrUrl);
  if (!match) throw new Error(`"${idOrUrl}" is not a chess.com game id or link.`);
  return match[1];
}

export function playedBy(game: Game, username: string): "white" | "black" {
  return game.white.username.toLowerCase() === username.toLowerCase() ? "white" : "black";
}

export function outcome(result: string): "win" | "loss" | "draw" {
  if (result === "win") return "win";
  const draws = ["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"];
  return draws.includes(result) ? "draw" : "loss";
}

/** Number of moves played, read from the final position. */
export function moveCount(fen: string): number | null {
  const [, turn, , , , fullmove] = fen.split(" ");
  const n = Number(fullmove);
  if (!n) return null;
  return turn === "b" ? n : n - 1;
}

/** ".../openings/Giuoco-Piano-Game-4.O-O-Nf6" -> "Giuoco Piano Game 4.O-O Nf6" */
export function openingName(eco?: string): string | null {
  return eco?.split("/openings/")[1]?.replace(/(?<!O)-|-(?!O)/g, " ") ?? null;
}

/** Removes clock comments, and the "1..." numbers that are only needed after a comment. */
export function withoutClocks(pgn: string): string {
  return pgn.replace(/ ?\{\[%clk [^\]]*\]\}/g, "").replace(/ \d+\.\.\./g, "");
}

export function localTime(seconds: number, timeZone: string): string {
  // sv-SE formats as "2026-12-22 13:51".
  return new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" }).format(seconds * 1000);
}
