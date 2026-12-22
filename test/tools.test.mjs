import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Response } from "miniflare";
import { startWorker } from "./helper.mjs";

const at = (iso) => Date.parse(iso) / 1000;

function game(id, ended, white, black, extra = {}) {
  return {
    url: `https://www.chess.com/game/live/${id}`,
    pgn: `[Event "Live Chess"]\n[Link "${id}"]\n\n1. e4 {[%clk 0:15:07.7]} 1... c6 {[%clk 0:15:08.6]} 2. Bc4 {[%clk 0:15:05.6]} 2... d5 {[%clk 0:14:51.3]} 0-1\n`,
    time_control: "900+10", end_time: at(ended), rated: true, time_class: "rapid", rules: "chess",
    fen: "8/8/8/8/8/8/8/K1k5 w - - 0 26",
    eco: "https://www.chess.com/openings/Caro-Kann-Defense-2.d4",
    white: { username: white[0], rating: white[1], result: white[2] },
    black: { username: black[0], rating: black[1], result: black[2] },
    ...extra,
  };
}

const months = {
  "2026/08": [game(1, "2026-08-01T00:00:00Z", ["Me", 400, "win"], ["old", 400, "timeout"])],
  "2026/10": [game(10, "2026-10-01T00:00:00Z", ["Me", 450, "agreed"], ["draw_guy", 455, "agreed"])],
  "2026/11": [game(20, "2026-11-01T00:00:00Z", ["blitzer", 480, "win"], ["Me", 470, "checkmated"], { time_class: "blitz" })],
  "2026/12": [
    game(30, "2026-12-01T20:00:00Z", ["Me", 490, "win"], ["a", 480, "resigned"], { eco: "https://www.chess.com/openings/Giuoco-Piano-Game-4.O-O-Nf6", accuracies: { white: 80.1, black: 60.2 } }),
    game(31, "2026-12-02T00:00:00Z", ["b", 490, "resigned"], ["Me", 503, "win"]),
  ],
};

let worker;
let userAgent;
let requests = [];

before(async () => {
  worker = await startWorker((path, request) => {
    userAgent = request.headers.get("user-agent");
    requests.push(path);
    if (path.startsWith("player/blocked")) return new Response("<html>", { status: 403 });
    if (path === "player/me") return Response.json({ username: "me", country: "https://api.chess.com/pub/country/TW", joined: 0, last_online: at("2026-12-22T05:49:54Z") });
    if (path === "player/me/stats") {
      return Response.json({
        chess_rapid: { last: { rating: 503, date: 0 }, best: { rating: 536, date: 0, game: "g" }, record: { win: 58, loss: 39, draw: 3 } },
        fide: 0, tactics: { highest: { rating: 1335 } }, puzzle_rush: {},
      });
    }
    if (path === "player/me/games/archives") return Response.json({ archives: Object.keys(months).map((m) => `https://api.chess.com/pub/player/me/games/${m}`) });
    const found = months[path.replace("player/me/games/", "")];
    return found ? Response.json({ games: found }) : new Response("{}", { status: 404 });
  });
});
after(() => worker.stop());

const rows = async (args) => {
  const { text } = await worker.call("list_games", args);
  const { columns, rows } = JSON.parse(text);
  return rows.map((r) => Object.fromEntries(r.map((v, i) => [columns[i], v])));
};

test("routes and tool list", async () => {
  assert.equal((await worker.get("/")).status, 200);
  assert.equal((await worker.get("/other")).status, 404);
  const { result } = await worker.rpc("tools/list", {});
  assert.deepEqual(result.tools.map((t) => t.name).sort(), ["get_pgn", "get_profile", "get_stats", "list_games", "list_months"]);
});

test("profile and stats default to the owner, and identify the client to chess.com", async () => {
  const profile = JSON.parse((await worker.call("get_profile")).text);
  assert.equal(profile.country, "TW");
  assert.equal(profile.last_online, "2026-12-22 13:49");
  assert.match(userAgent, /username: me/);
  const stats = JSON.parse((await worker.call("get_stats")).text);
  assert.equal(stats.ratings.rapid.rating, 503);
  assert.deepEqual(stats.ratings.rapid.record, { win: 58, loss: 39, draw: 3 });
  assert.equal(stats.puzzles.highest, 1335);
});

test("list_games shows the latest three months from the player's side, newest first", async () => {
  const games = await rows({});
  assert.deepEqual(games.map((g) => g.id), ["31", "30", "20", "10"]);
  assert.deepEqual(games[0], {
    id: "31", ended: "2026-12-02 08:00", time_class: "rapid", time_control: "900+10", color: "black", rating: 503, opponent: "b",
    opponent_rating: 490, result: "win", ended_by: "resigned", moves: 25, opening: "Caro Kann Defense 2.d4", accuracy: null,
  });
  assert.equal(games[1].opening, "Giuoco Piano Game 4.O-O Nf6");
  assert.deepEqual(games[1].accuracy, [80.1, 60.2]);
  assert.equal(games[2].ended_by, "checkmated");
  assert.equal(games[3].result, "draw");
});

test("list_games filters, and stops requesting once the limit is reached", async () => {
  assert.deepEqual((await rows({ color: "black", result: "loss" })).map((g) => g.id), ["20"]);
  assert.deepEqual((await rows({ time_class: "blitz" })).map((g) => g.id), ["20"]);
  assert.deepEqual((await rows({ year: 2026, month: 8 })).map((g) => g.id), ["1"]);
  requests = [];
  assert.equal((await rows({ limit: 1 })).length, 1);
  assert.deepEqual(requests, ["player/me/games/archives", "player/me/games/2026/12"]);
});

test("get_pgn finds games by id or link, and defaults to the latest", async () => {
  assert.match((await worker.call("get_pgn")).text, /\[Link "31"\]/);
  const { text } = await worker.call("get_pgn", { games: ["https://www.chess.com/game/live/20?move=3", "30", "1"], clocks: false });
  assert.match(text, /\[Link "30"\][\s\S]*\[Link "20"\]/);
  assert.match(text, /1\. e4 c6 2\. Bc4 d5 0-1/);
  assert.match(text, /Not found for me: 1\./);
  assert.match((await worker.call("get_pgn", { games: ["1"], year: 2026, month: 8 })).text, /\[Link "1"\]/);
});

test("problems come back as readable tool errors", async () => {
  for (const [tool, args, message] of [
    ["get_profile", { username: "nobody" }, /no data/],
    ["get_stats", { username: "blocked" }, /403/],
    ["list_games", { year: 2026 }, /both year and month/],
    ["get_pgn", { games: ["hello"] }, /not a chess.com game id/],
    ["get_profile", { username: "../x" }, /Letters, digits/],
  ]) {
    const { text, isError } = await worker.call(tool, args);
    assert.equal(isError, true, tool);
    assert.match(text, message);
  }
});

test("a missing CHESS_USERNAME is explained instead of calling chess.com", async () => {
  const unset = await startWorker(() => assert.fail("no request expected"), "");
  try {
    const { text, isError } = await unset.call("get_stats");
    assert.equal(isError, true);
    assert.match(text, /CHESS_USERNAME is not set/);
  } finally {
    await unset.stop();
  }
});
