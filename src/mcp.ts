import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  api, archiveMonths, gameId, gamesByMonth, localTime, moveCount, openingName, outcome, playedBy, withoutClocks,
  type Env, type Game, type Month,
} from "./chesscom";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
const json = (value: unknown) => text(JSON.stringify(value));

/** Turns a thrown error into a tool error the model can read. */
const guarded =
  <A>(fn: (args: A) => Promise<ReturnType<typeof text>>) =>
  async (args: A) => {
    try {
      return await fn(args);
    } catch (error) {
      return { ...text(error instanceof Error ? error.message : String(error)), isError: true };
    }
  };

const monthShape = {
  year: z.number().int().min(2007).max(2100).optional().describe("Give year and month together. Default: the most recent months with games (up to 3)."),
  month: z.number().int().min(1).max(12).optional(),
};

function monthOf(args: { year?: number; month?: number }): Month | undefined {
  if (args.year === undefined && args.month === undefined) return undefined;
  if (args.year === undefined || args.month === undefined) throw new Error("Give both year and month, or neither.");
  return { year: args.year, month: args.month };
}

export function createServer(env: Env): McpServer {
  const server = new McpServer({ name: "chess-com", version: "1.0.0" });
  const tz = env.TIMEZONE || "UTC";
  const time = (seconds: number) => localTime(seconds, tz);

  const player = z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,50}$/, "Letters, digits, - and _ only")
    .default(env.CHESS_USERNAME ?? "")
    .describe("chess.com username. Default: the owner of this server.");

  server.registerTool(
    "get_profile",
    {
      title: "Player profile",
      description: "A chess.com player's public profile: name, title, country, join date, last online.",
      inputSchema: z.object({ username: player }),
      annotations: READ_ONLY,
    },
    guarded(async ({ username }) => {
      const p = await api<Record<string, any>>(env, `player/${username}`);
      return json({
        username: p.username, name: p.name, title: p.title, url: p.url, country: p.country?.split("/").pop(),
        location: p.location, league: p.league, status: p.status, followers: p.followers,
        joined: time(p.joined), last_online: time(p.last_online), time_zone: tz,
      });
    }),
  );

  server.registerTool(
    "get_stats",
    {
      title: "Ratings and records",
      description: "Current and best rating with win/loss/draw record for each time control, plus puzzle ratings.",
      inputSchema: z.object({ username: player }),
      annotations: READ_ONLY,
    },
    guarded(async ({ username }) => {
      const stats = await api<Record<string, any>>(env, `player/${username}/stats`);
      const ratings: Record<string, unknown> = {};
      for (const [key, s] of Object.entries(stats)) {
        if (!s?.last) continue;
        ratings[key.replace(/^chess_/, "")] = {
          rating: s.last.rating, last_played: time(s.last.date),
          best: s.best && { rating: s.best.rating, date: time(s.best.date), game: s.best.game },
          record: s.record && { win: s.record.win, loss: s.record.loss, draw: s.record.draw },
        };
      }
      return json({
        username, time_zone: tz, ratings,
        puzzles: { highest: stats.tactics?.highest?.rating, puzzle_rush_best: stats.puzzle_rush?.best?.score },
        fide: stats.fide || undefined,
      });
    }),
  );

  server.registerTool(
    "list_games",
    {
      title: "List games",
      description:
        "Finished games, newest first, as a compact table seen from the player's side. Start here to find a game, then use get_pgn with its id for the moves. " +
        "ended_by is how the losing side lost, or why it was a draw. accuracy is [player, opponent] and only exists for games reviewed on chess.com.",
      inputSchema: z.object({
        username: player,
        ...monthShape,
        time_class: z.enum(["rapid", "blitz", "bullet", "daily"]).optional(),
        color: z.enum(["white", "black"]).optional().describe("Only games where the player had this color"),
        result: z.enum(["win", "loss", "draw"]).optional(),
        limit: z.number().int().min(1).max(100).default(20),
      }),
      annotations: READ_ONLY,
    },
    guarded(async (args) => {
      const rows: unknown[][] = [];
      search: for await (const games of gamesByMonth(env, args.username, monthOf(args))) {
        for (const g of games) {
          const color = playedBy(g, args.username);
          const opponent = color === "white" ? "black" : "white";
          const me = g[color];
          const them = g[opponent];
          const result = outcome(me.result);
          if (args.time_class && g.time_class !== args.time_class) continue;
          if (args.color && color !== args.color) continue;
          if (args.result && result !== args.result) continue;
          rows.push([
            gameId(g.url), time(g.end_time), g.rules === "chess" ? g.time_class : `${g.time_class} ${g.rules}`, g.time_control,
            color, me.rating, them.username, them.rating, result, result === "win" ? them.result : me.result,
            moveCount(g.fen), openingName(g.eco), g.accuracies ? [g.accuracies[color], g.accuracies[opponent]] : null,
          ]);
          if (rows.length === args.limit) break search;
        }
      }
      return json({
        username: args.username, time_zone: tz,
        columns: ["id", "ended", "time_class", "time_control", "color", "rating", "opponent", "opponent_rating", "result", "ended_by", "moves", "opening", "accuracy"],
        rows,
      });
    }),
  );

  server.registerTool(
    "get_pgn",
    {
      title: "Get PGN",
      description:
        "Full PGN of one or more finished games, by id or chess.com link. Leave games out to get the player's latest game. " +
        "The player must have taken part in the game. For games older than the 3 most recent months with games, also give year and month.",
      inputSchema: z.object({
        games: z.array(z.string()).min(1).max(10).optional().describe("Game ids from list_games, or chess.com game links"),
        username: player,
        ...monthShape,
        clocks: z.boolean().default(true).describe("Keep the clock time after each move. false makes the PGN much shorter."),
      }),
      annotations: READ_ONLY,
    },
    guarded(async (args) => {
      const wanted = args.games && new Set(args.games.map(gameId));
      const found: Game[] = [];
      for await (const games of gamesByMonth(env, args.username, monthOf(args))) {
        found.push(...(wanted ? games.filter((g) => wanted.delete(gameId(g.url))) : games.slice(0, 1)));
        if (wanted ? wanted.size === 0 : found.length) break;
      }
      const missing = wanted?.size ? `Not found for ${args.username}: ${[...wanted].join(", ")}. For an older game, give its year and month.` : "";
      if (!found.length) throw new Error(missing || `No finished games found for ${args.username}.`);
      const pgns = found.map((g) => (g.pgn ? (args.clocks ? g.pgn : withoutClocks(g.pgn)).trim() : `${g.url}: chess.com provides no PGN for this variant.`));
      return text([...pgns, missing].filter(Boolean).join("\n\n\n"));
    }),
  );

  server.registerTool(
    "list_months",
    {
      title: "List months with games",
      description: "The months in which a player finished games, oldest first (YYYY-MM). Use it to find older games.",
      inputSchema: z.object({ username: player }),
      annotations: READ_ONLY,
    },
    guarded(async ({ username }) => {
      const months = await archiveMonths(env, username);
      return json({ username, months: months.map((m) => `${m.year}-${String(m.month).padStart(2, "0")}`) });
    }),
  );

  return server;
}
