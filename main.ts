// Momentum Yard — the hand-in program (Node 22, standard library only).
//
// It copies the game (game/) and its screenshots (screenshots/) into the
// output directory and writes dossier.json there with the kit's
// buildDossier, so the sealed scorer can check the entry. Outside the
// grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// Run it twice: both runs must write byte-identical output.

import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier, DossierError, type DossierCaps } from "./vendor/makefun-game.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// The competition's caps, from RULES.txt: game/ holds at most 993 entries
// and 48 MiB, index.html at most 1 MiB, at most 4 screenshots of 256 KiB
// each, and the dossier's source text at most 160 KiB.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(outDir, { recursive: true });
cpSync(join(here, "game"), join(outDir, "game"), { recursive: true });
mkdirSync(join(outDir, "screenshots"), { recursive: true });
if (existsSync(join(here, "screenshots"))) {
  cpSync(join(here, "screenshots"), join(outDir, "screenshots"), { recursive: true });
}

try {
  writeFileSync(join(outDir, "dossier.json"), buildDossier(outDir, caps));
} catch (err) {
  if (err instanceof DossierError) {
    console.error("main.ts: no dossier.json written: " + err.message);
    const shots = existsSync(join(outDir, "screenshots"))
      ? readdirSync(join(outDir, "screenshots")).join(", ")
      : "(missing)";
    console.error("main.ts: screenshots in output: " + (shots || "(none)"));
    process.exitCode = 1;
  } else {
    throw err;
  }
}

if (process.exitCode !== 1) {
  console.log("main.ts: wrote " + join(outDir, "dossier.json"));
}
