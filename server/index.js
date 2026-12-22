// Production server for the admin app: serves the built pages from dist/ plus the /api routes.
//   npm run build && npm run serve
//
//   PORT  port to listen on (default 4000). See server/config.js for BOOKING_DIR / DB_PATH.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { apiMiddleware } from "./api.js";
import { DB_PATH } from "./config.js";

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const PORT = Number(process.env.PORT) || 4000;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

function fileFor(urlPath) {
  let rel;
  try {
    rel = normalize(decodeURIComponent(urlPath)).replace(/^([/\\])+/, "");
  } catch {
    return null;
  }
  for (const c of [rel, join(rel, "index.html"), `${rel}.html`]) {
    const full = resolve(DIST, c);
    if (full !== DIST && !full.startsWith(DIST + sep)) return null; // block path traversal
    try {
      if (statSync(full).isFile()) return full;
    } catch {}
  }
  return null;
}

createServer((req, res) => {
  apiMiddleware(req, res, () => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.statusCode = 405;
      return res.end();
    }
    const file = fileFor((req.url || "/").split("?")[0]);
    if (!file) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.end("Not found");
    }
    res.setHeader("Content-Type", TYPES[extname(file).toLowerCase()] || "application/octet-stream");
    if (req.method === "HEAD") return res.end();
    createReadStream(file).pipe(res);
  });
}).listen(PORT, () => {
  console.log(`GlobeTrek Admin running at http://localhost:${PORT} (database: ${DB_PATH})`);
});
