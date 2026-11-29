// Momentum Yard — deterministic entrypoint for the make.fun physics sandbox bounty.
// Runs on Node 22 with no arguments, no network, no clock and no unseeded randomness.
// It validates the shipped game files and writes a deterministic build summary plus
// verbatim copies of the playable game into the output directory
// ($MAKEFUN_OUTPUT_DIR, or ./out when run locally).
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BOT_DIR = process.env.MAKEFUN_BOT_DIR || dirname(fileURLToPath(import.meta.url));
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || join(BOT_DIR, "out");

const GAME_FILES = ["index.html", "game.js", "style.css", "README.md", "LICENSE"];
const SCENES = [
  { id: "tower", name: "Tower Stack", bodies: 18 },
  { id: "domino", name: "Domino Run", bodies: 34 },
  { id: "bridge", name: "Bridge Break", bodies: 15 },
  { id: "pyramid", name: "Pyramid", bodies: 24 },
  { id: "pendulum", name: "Pendulum Swing", bodies: 14 },
  { id: "chaos", name: "Chaos Rain", bodies: 40 },
];
const TOOLS = ["grab", "ball", "box", "plank", "domino", "barrel", "eraser", "pin", "blast"];
const MATERIALS = ["wood", "steel", "rubber", "ice", "explosive"];

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function fail(message: string): never {
  console.error(`main.ts: ${message}`);
  process.exit(1);
}

const root = resolve(BOT_DIR);
const files: { path: string; bytes: number; sha256: string }[] = [];

for (const name of GAME_FILES) {
  const path = join(root, name);
  if (!existsSync(path)) fail(`missing required file ${name}`);
  const bytes = readFileSync(path);
  files.push({ path: name, bytes: bytes.length, sha256: sha256(bytes) });
}

const shotDir = join(root, "screenshots");
if (!existsSync(shotDir)) fail("missing screenshots/ directory");
const shots = readdirSync(shotDir)
  .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f))
  .sort();
if (shots.length < 3) fail(`need at least 3 screenshots, found ${shots.length}`);
for (const shot of shots) {
  const path = join(shotDir, shot);
  const bytes = readFileSync(path);
  if (bytes.length === 0) fail(`empty screenshot ${shot}`);
  files.push({ path: `screenshots/${shot}`, bytes: bytes.length, sha256: sha256(bytes) });
}

// The game must be self-contained: no external URLs in the shipped pages/scripts.
for (const name of ["index.html", "game.js", "style.css"]) {
  const text = readFileSync(join(root, name), "utf8");
  const external = text.match(/https?:\/\/[^\s"'<>]+/g) || [];
  const allowed = external.filter((u) => u.startsWith("https://make.fun"));
  if (external.length !== allowed.length) {
    fail(`${name} references an external URL outside make.fun: ${external.join(", ")}`);
  }
}

const summary = {
  game: "Momentum Yard",
  version: 2,
  competition: "best-physics-sandbox-game-20261129-0300",
  scenes: SCENES,
  tools: TOOLS,
  materials: MATERIALS,
  screenshots: shots,
  files: files.slice().sort((a, b) => (a.path < b.path ? -1 : 1)),
  total_bytes: files.reduce((n, f) => n + f.bytes, 0),
};

mkdirSync(OUT_DIR, { recursive: true });
for (const name of GAME_FILES) copyFileSync(join(root, name), join(OUT_DIR, basename(name)));
mkdirSync(join(OUT_DIR, "screenshots"), { recursive: true });
for (const shot of shots) copyFileSync(join(shotDir, shot), join(OUT_DIR, "screenshots", shot));
writeFileSync(join(OUT_DIR, "game.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
writeFileSync(
  join(OUT_DIR, "screenshots.json"),
  JSON.stringify({ screenshots: shots }, null, 2) + "\n",
  "utf8",
);
const size = statSync(join(OUT_DIR, "game.json")).size;
console.log(
  `Momentum Yard v2: ${files.length} files, ${summary.total_bytes} bytes, ` +
    `${shots.length} screenshots, ${SCENES.length} scenes, ${TOOLS.length} tools, ` +
    `game.json ${size} bytes -> ${OUT_DIR}`,
);
