import { device } from "@shared/device";
import { loadValues } from "@shared/settings";
import { measure } from "@busy-app/busy-lib";
import manifest from "./appmeta/manifest.json";
import { AsciiDecoder, fold } from "./text";

// Patch Day: the latest updates of the Steam games you actually play.
// With a SteamID64 and a Steam Web API key in the settings, it follows your most recently played games
// (IPlayerService/GetOwnedGames). Without them it runs a demo on popular games. For each game it reads the
// developers' announcements (ISteamNews/GetNewsForApp, no key needed) and keeps the newest patch, or the newest
// announced update, or else the newest news.

const APP = manifest.id;
const REFRESH_MS = 60 * 60 * 1000; // Steam news change on a scale of hours
// Reading speed (setting "speed"): how fast long lines scroll (px per minute) and the least time per game.
const SPEEDS: Record<string, { rate: number; min: number }> = {
  slow: { rate: 600, min: 20000 },
  normal: { rate: 900, min: 14000 },
  fast: { rate: 1300, min: 9000 },
};
let speed = SPEEDS.slow;
let paused = false;
const BACK_W = 146;
const NEW_MS = 48 * 3600 * 1000; // younger than this: "NOUVEAU"

const report = (err: unknown) =>
  console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

/** Games of the demo (no SteamID or key): popular games that update often. Their news is real. */
const DEMO_GAMES: Game[] = [
  { appid: 730, name: "Counter-Strike 2", last: 0 },
  { appid: 1086940, name: "Baldur's Gate 3", last: 0 },
  { appid: 553850, name: "HELLDIVERS 2", last: 0 },
  { appid: 1091500, name: "Cyberpunk 2077", last: 0 },
  { appid: 275850, name: "No Man's Sky", last: 0 },
  { appid: 892970, name: "Valheim", last: 0 },
  { appid: 413150, name: "Stardew Valley", last: 0 },
  { appid: 570, name: "Dota 2", last: 0 },
];

interface Game {
  appid: number;
  name: string;
  last: number; // last played, Unix seconds
}

type Kind = "PATCH" | "A VENIR" | "NEWS";

interface Entry {
  game: string;
  title: string;
  date: number; // Unix seconds
  kind: Kind;
}

// ---------- Text ----------

function ascii(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) out += fold(s.charCodeAt(i));
  return out.replace(/[\u0001\u0002]/g, '"').replace(/\s+/g, " ").trim();
}

function unescapeJson(s: string): string {
  return s.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_all: string, e: string) => {
    if (e.length === 5) return fold(parseInt(e.slice(1), 16));
    if (e === "n" || e === "t" || e === "r") return " ";
    return e;
  });
}

const MONTHS = ["janv.", "fevr.", "mars", "avr.", "mai", "juin", "juil.", "aout", "sept.", "oct.", "nov.", "dec."];

function ageText(date: number): string {
  const min = Math.floor((Date.now() / 1000 - date) / 60);
  if (min < 60) return `${Math.max(1, min)} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 60) return `${d} j`;
  return `${Math.floor(d / 30)} mois`;
}

function dateText(date: number): string {
  const d = new Date(date * 1000);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function wrap(text: string, maxLines: number): string[] {
  // One measure per word (measuring whole lines again and again is slow on the BUSY Bar).
  const width = (s: string) => measure({ type: "text", id: "m", text: s, font: "small" } as never).width;
  const space = width("a a") - width("aa");
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  let lineW = 0;
  for (const w of words) {
    const ww = width(w);
    if (line && lineW + space + ww > BACK_W) {
      lines.push(line);
      line = w;
      lineW = ww;
    } else {
      lineW = line ? lineW + space + ww : ww;
      line = line ? line + " " + w : w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S*$/, "") + "...";
    return kept;
  }
  return lines;
}
// ---------- Steam ----------

/**
 * The player's most recently played games. The answer lists every game owned (it can pass 100 KiB), so it is read
 * as a stream and only the best `count` games are kept.
 */
async function recentGames(steamid: string, key: string, count: number): Promise<Game[]> {
  const url =
    "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?include_appinfo=true&include_played_free_games=true" +
    `&key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(steamid)}`;
  const res = await fetch(url);
  if (res.status === 401 || res.status === 403) throw new Error("cle API Steam refusee");
  if (!res.ok) throw new Error(`Steam a repondu ${res.status}`);
  const body = res.body as unknown as { getReader(): { read(): Promise<{ done: boolean; value?: unknown }> } } | null;
  if (!body) throw new Error("reponse vide");
  const reader = body.getReader();
  const decoder = new AsciiDecoder();
  const best: Game[] = [];
  const MARK = '{"appid":';

  const take = (obj: string) => {
    const id = /"appid":(\d+)/.exec(obj);
    const name = /"name":"((?:[^"\\]|\\.)*)"/.exec(obj);
    const last = /"rtime_last_played":(\d+)/.exec(obj);
    if (!id || !name) return;
    const g: Game = { appid: +id[1], name: ascii(unescapeJson(name[1])), last: last ? +last[1] : 0 };
    if (best.length < count || g.last > best[best.length - 1].last) {
      best.push(g);
      best.sort((a, b) => b.last - a.last);
      if (best.length > count) best.pop();
    }
  };

  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      if (typeof value === "string") throw new Error(value);
      break;
    }
    buf += typeof value === "string" ? value : decoder.push(value as Uint8Array);
    let start = buf.indexOf(MARK);
    if (start < 0) {
      buf = buf.slice(-16); // keep a possible half of the marker
      continue;
    }
    let next = buf.indexOf(MARK, start + 1);
    while (next >= 0) {
      take(buf.slice(start, next));
      start = next;
      next = buf.indexOf(MARK, start + 1);
    }
    buf = buf.slice(start);
    if (buf.length > 8192) buf = buf.slice(0, 8192); // one game is far smaller: never grow without bound
  }
  if (buf.indexOf(MARK) === 0) take(buf);
  return best;
}

const PATCH_RE = /patch|hotfix|update|mise a jour|\bmaj\b|changelog|release notes|\bv?\d+\.\d+(\.\d+)?\b/i;
const SOON_RE = /coming|upcoming|roadmap|next update|soon|preview|teaser|a venir|bientot|prochaine/i;

/** The newest relevant announcement of one game. */
async function latestNews(game: Game): Promise<Entry | null> {
  const url =
    `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${game.appid}` +
    "&count=8&maxlength=1&feeds=steam_community_announcements";
  const res = await fetch(url);
  if (!res.ok) throw new Error(`news ${game.appid}: ${res.status}`);
  const data = (await res.json()) as {
    appnews?: { newsitems?: { title?: string; date?: number; tags?: string[] }[] };
  };
  const items = (data.appnews && data.appnews.newsitems) || [];
  let soon: Entry | null = null;
  let news: Entry | null = null;
  for (const it of items) {
    const title = ascii(it.title || "");
    const date = it.date || 0;
    if (!title || !date) continue;
    const tagged = (it.tags || []).indexOf("patchnotes") >= 0;
    if (SOON_RE.test(title) && !soon) soon = { game: game.name, title, date, kind: "A VENIR" };
    else if (tagged || PATCH_RE.test(title)) {
      const patch: Entry = { game: game.name, title, date, kind: "PATCH" };
      // An announced update newer than the latest patch is the more interesting news.
      return soon && soon.date > date ? soon : patch;
    }
    if (!news) news = { game: game.name, title, date, kind: "NEWS" };
  }
  return soon || news;
}

// ---------- State and drawing ----------

let entries: Entry[] = [];
let index = 0;
let demo = true;
let status = "";
let loading = false;
let stopped = false;
let rotateTimer: ReturnType<typeof setTimeout> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let drawing: Promise<void> = Promise.resolve();

function queue(elements: unknown[]): void {
  drawing = drawing
    .then(() => device.DisplayDraw({ application_name: APP, priority: 50, elements } as never))
    .then(() => undefined)
    .catch(report);
}

const KIND_COLOR: Record<Kind, string> = { PATCH: "#50E070FF", "A VENIR": "#FFB040FF", NEWS: "#80B0FFFF" };

function drawFront(): void {
  if (!entries.length) {
    queue([
      { id: "f-name", type: "text", text: "PATCH DAY", font: "small", color: "#FFFFFFFF", x: 1, y: 0, align: "top_left", width: 70 },
      { id: "f-info", type: "text", text: status || " ", font: "tiny", color: "#A0A0A0FF", x: 1, y: 10, align: "top_left", width: 70, scroll_rate: speed.rate, scroll_start_delay: 2000, scroll_repeat_delay: 3000 },
    ]);
    return;
  }
  const e = entries[index];
  const unseen = isUnseen(e);
  const fresh = unseen || Date.now() - e.date * 1000 < NEW_MS;
  const badge = unseen ? "NEW!" : fresh ? "NOUVEAU" : ageText(e.date);
  queue([
    { id: "f-name", type: "text", text: e.game, font: "small", color: "#FFFFFFFF", x: 1, y: 0, align: "top_left", width: 70, scroll_rate: speed.rate, scroll_start_delay: 2500, scroll_repeat_delay: 3000 },
    { id: "f-info", type: "text", text: `${badge} - ${e.title}`, font: "tiny", color: fresh ? "#FFFF60FF" : KIND_COLOR[e.kind], x: 1, y: 10, align: "top_left", width: 70, scroll_rate: speed.rate, scroll_start_delay: 2500, scroll_repeat_delay: 3000 },
  ]);
}

function drawBack(): void {
  const t = (id: string, text: string, y: number, font: string, extra?: object) => ({
    id, type: "text", text: text || " ", font, color: "#FFFFFFFF", x: 1, y, align: "top_left", display: "back", ...extra,
  });
  const fresh = entries.filter(isUnseen).length;
  const head = (demo ? "PATCH DAY - Steam (demo)" : "PATCH DAY - Steam") + (fresh ? ` - ${fresh} NEW!` : "");
  if (!entries.length) {
    queue([
      t("b-head", head, 0, "tiny"),
      t("b-name", "Chargement", 9, "bold"),
      t("b-kind", status, 22, "small", { width: BACK_W }),
      t("b-l0", " ", 32, "small"), t("b-l1", " ", 41, "small"), t("b-l2", " ", 50, "small"),
      t("b-date", demo ? "Ajoute SteamID64 + cle API dans les reglages" : " ", 62, "tiny", { width: BACK_W }),
      t("b-keys", " ", 73, "tiny"),
    ]);
    return;
  }
  const e = entries[index];
  const lines = wrap(e.title, 3);
  queue([
    t("b-head", head, 0, "tiny"),
    t("b-name", e.game, 9, "bold", { width: BACK_W, scroll_rate: speed.rate, scroll_start_delay: 2500, scroll_repeat_delay: 3000 }),
    t("b-kind", `${isUnseen(e) ? "NEW! " : ""}${e.kind} - il y a ${ageText(e.date)}`, 22, "small"),
    t("b-l0", lines[0] || " ", 32, "small"),
    t("b-l1", lines[1] || " ", 41, "small"),
    t("b-l2", lines[2] || " ", 50, "small"),
    t("b-date", `Publie le ${dateText(e.date)}`, 62, "tiny"),
    t("b-keys", `${index + 1}/${entries.length}${paused ? " PAUSE" : ""}  molette: jeux  Start: pause`, 73, "tiny"),
  ]);
}

// ---------- "Since your last visit" ----------
// The newest date seen at the previous launch is kept on the bar; news newer than it gets a NEW! badge for
// this whole session. The very first launch has nothing to compare with, so it marks nothing.

let seenBefore = -1; // unix seconds, -1: first launch
try {
  const raw = localStorage.getItem("seen");
  if (raw) seenBefore = parseInt(raw, 10) || -1;
} catch (err) {
  report(err);
}
let seenSaved = seenBefore;

function isUnseen(e: Entry): boolean {
  return seenBefore >= 0 && e.date > seenBefore;
}

function rememberSeen(list: Entry[]): void {
  let newest = 0;
  for (const e of list) if (e.date > newest) newest = e.date;
  if (newest <= seenSaved) return;
  seenSaved = newest;
  try {
    localStorage.setItem("seen", String(newest));
  } catch (err) {
    report(err);
  }
}

function show(): void {
  drawFront();
  drawBack();
}

function rotate(): void {
  rotateTimer = null;
  if (stopped) return;
  if (entries.length > 1) {
    index = (index + 1) % entries.length;
    show();
  }
  rotateTimer = setTimeout(rotate, dwell());
}

/** How long the current game stays: long enough to read its whole line twice at the chosen speed. */
function dwell(): number {
  if (!entries.length) return speed.min;
  const e = entries[index];
  const w = measure({ type: "text", id: "m", text: `XXXXXXX - ${e.title}`, font: "tiny" } as never).width;
  const overflow = Math.max(0, w - 70);
  const once = 2500 + (overflow / speed.rate) * 60000 + 3000;
  return Math.max(speed.min, Math.round(once * 2));
}

async function refresh(): Promise<void> {
  if (loading) return;
  loading = true;
  try {
    const values = (await loadValues()) ?? {};
    const steamid = typeof values.steamid === "string" ? values.steamid.trim() : "";
    const key = typeof values.apikey === "string" ? values.apikey.trim() : "";
    if (typeof values.speed === "string" && SPEEDS[values.speed]) speed = SPEEDS[values.speed];
    const count = typeof values.games === "number" ? Math.max(3, Math.min(12, values.games)) : 8;
    demo = !steamid || !key;
    // The demo pretends your last visit was 3 days ago, so the NEW! badges show.
    if (demo && seenBefore < 0) seenBefore = Math.floor(Date.now() / 1000) - 3 * 86400;
    let games = DEMO_GAMES.slice(0, count);
    if (!demo) {
      status = "Lecture de tes jeux Steam...";
      if (!entries.length) show();
      games = await recentGames(steamid, key, count);
      if (!games.length) throw new Error("aucun jeu : profil Steam prive ?");
    }
    const found: Entry[] = [];
    for (let i = 0; i < games.length && !stopped; i++) {
      status = `Nouvelles ${i + 1}/${games.length} : ${games[i].name}`;
      if (!entries.length) drawFront();
      try {
        const e = await latestNews(games[i]);
        if (e) found.push(e);
      } catch (err) {
        report(err); // one game failing does not stop the others
      }
    }
    if (stopped) return;
    // What came out since the last visit first, then the newest.
    found.sort((a, b) => (isUnseen(b) ? 1 : 0) - (isUnseen(a) ? 1 : 0) || b.date - a.date);
    if (found.length) rememberSeen(found);
    if (found.length) {
      entries = found;
      index = 0;
      status = "";
    } else {
      status = "Aucune nouvelle trouvee";
    }
    show();
  } catch (err) {
    status = `Erreur : ${err instanceof Error ? err.message : String(err)}`;
    report(err);
    show();
  } finally {
    loading = false;
    if (!stopped) {
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void refresh();
      }, REFRESH_MS);
    }
  }
}

function main(): void {
  status = "Connexion a Steam...";
  show();
  void refresh();
  rotateTimer = setTimeout(rotate, speed.min);

  const unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "encoder") {
      if (!entries.length) return;
      index = (index + event.delta + entries.length) % entries.length;
      show();
      if (rotateTimer !== null) clearTimeout(rotateTimer);
      if (!paused) rotateTimer = setTimeout(rotate, dwell() + 10000); // let the person read
      return;
    }
    if (event.action !== "short") return;
    if (event.key === "ok") void refresh();
    else if (event.key === "start") {
      // Start: stay on this game, or go on turning
      paused = !paused;
      if (rotateTimer !== null) clearTimeout(rotateTimer);
      rotateTimer = paused ? null : setTimeout(rotate, dwell());
      drawBack();
    }
    else if (event.key === "back") {
      stopped = true;
      if (rotateTimer !== null) clearTimeout(rotateTimer);
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      rotateTimer = refreshTimer = null;
      setTimeout(unbind, 0);
    }
  });
}

main();
