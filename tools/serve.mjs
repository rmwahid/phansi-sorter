// Zero dependency static file server for local development.
//
// The app is plain HTML/CSS/ES modules, so it needs nothing more than a server
// that hands out files with the right content types (ES modules do not load
// over file://).
//
// Run: node tools/serve.mjs [port]
//
// For a local blog-archive preview, point the app at a running archive API
// without editing index.html:
//
//   PHANSI_API_BASE=http://127.0.0.1:3920/ps node tools/serve.mjs
//
// The value is injected into the phansi-api-base meta tag while the file is
// served; the file on disk keeps an empty tag so a deployment stays unconfigured
// until someone fills it in deliberately.

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.argv[2] || 4173);
// Bind every interface, IPv6 included. Brave resolves localhost to ::1 first and
// an IPv4-only listener makes that attempt fail, which surfaces as a page whose
// module script never loads. "::" accepts both families on Windows and Linux.
const host = process.env.PHANSI_HOST || "::";
const apiBase = (process.env.PHANSI_API_BASE || "").trim();

// Local stand-in for the Pages Function: the app now asks for /img/... on its
// own origin, so the dev server has to answer that path too. It always reads
// from the production archive, which is what the UI is configured to browse.
const MEDIA_API_ORIGIN = "https://api.bokuao-playground.com";
const MEDIA_PATH =
  /^\/img\/([0-9]{1,6})\/((?:img|video)_[0-9]{1,3}\.(?:jpeg|jpg|png|gif|webp))$/;

const serveMedia = async (req, res, pathname) => {
  const match = pathname.match(MEDIA_PATH);
  if (!match) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
    return;
  }

  const target = new URL(`/ps/media/${match[1]}/${match[2]}`, MEDIA_API_ORIGIN);
  if (target.origin !== MEDIA_API_ORIGIN) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
    return;
  }

  const upstream = await fetch(target.toString(), {
    headers: { Accept: "image/*" },
    redirect: "manual",
  });

  if (upstream.status >= 300 && upstream.status < 400) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
    return;
  }
  if (!upstream.ok) {
    res
      .writeHead(upstream.status === 404 ? 404 : 502, {
        "content-type": "text/plain; charset=utf-8",
      })
      .end("not found");
    return;
  }

  const body = Buffer.from(await upstream.arrayBuffer());
  res.writeHead(200, {
    "content-type": upstream.headers.get("content-type") || "application/octet-stream",
    "content-length": body.byteLength,
    "cache-control": "public, max-age=3600",
    "x-content-type-options": "nosniff",
  });
  res.end(req.method === "HEAD" ? undefined : body);
};

/**
 * Inject the dev archive endpoint into index.html on the way out. The meta tag
 * is the single source of truth for the app; only this dev server rewrites it.
 */
const withApiBase = (body, target) => {
  if (!apiBase || extname(target).toLowerCase() !== ".html") return body;
  const html = body.toString("utf8");
  return html.replace(
    /(<meta\s+name="phansi-api-base"\s+content=")[^"]*(")/,
    `$1${apiBase.replace(/"/g, "&quot;")}$2`
  );
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const server = createServer(async (req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" }).end("method not allowed");
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || host}`);
  const requested = decodeURIComponent(url.pathname);

  if (requested.startsWith("/img/")) {
    try {
      await serveMedia(req, res, requested);
    } catch {
      res
        .writeHead(502, { "content-type": "text/plain; charset=utf-8" })
        .end("bad gateway");
    }
    return;
  }

  const relative = normalize(requested === "/" ? "index.html" : requested.replace(/^\/+/, ""));
  const target = resolve(join(root, relative));

  // Refuse anything that escapes the project directory.
  if (target !== root && !target.startsWith(root + sep)) {
    res.writeHead(403).end("forbidden");
    return;
  }

  try {
    const info = await stat(target);
    if (info.isDirectory()) {
      res.writeHead(404).end("not found");
      return;
    }
    const body = withApiBase(await readFile(target), target);
    res.writeHead(200, {
      "content-type": TYPES[extname(target).toLowerCase()] || "application/octet-stream",
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (error) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
  }
});

server.listen(port, host, () => {
  // Localhost is what gets typed; the bound address is just the listen target.
  console.log(`PhansiSorter on http://localhost:${port}/ (bound to ${host})`);
});
