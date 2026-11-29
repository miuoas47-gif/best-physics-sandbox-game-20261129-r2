// Tiny static server for local play-testing: serves game/ at the root.
//   node serve.ts [port]
// Then open http://localhost:8080/ in a desktop browser. Nothing here is
// part of the entry; the game itself is plain static files under game/.

import { createServer } from "node:http";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "game");
const port = Number(process.argv[2] || 8080);

const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
};

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url || "/", "http://localhost").pathname);
  const file = join(root, path === "/" ? "index.html" : path);
  if (!file.startsWith(root) || !existsSync(file) || !lstatSync(file).isFile()) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(port, () => console.log("Serving game/ at http://localhost:" + port + "/"));
