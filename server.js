#!/usr/bin/env node
const fs = require("fs");
const http = require("http");
const path = require("path");
const { createLocalStore } = require("./local-store");

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4173);
const ROOT = __dirname;
const MAX_JSON_BODY = 40 * 1024 * 1024;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const PUBLIC_FILES = new Set([
  "/.nojekyll",
  "/app.js",
  "/demo-api.js",
  "/demo-data.js",
  "/examples/messages.example.json",
  "/index.html",
  "/README.md",
  "/styles.css",
]);
const STATIC_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

if (!LOOPBACK_HOSTS.has(HOST) && process.env.NAUTILUS_ALLOW_REMOTE !== "1") {
  console.error("Refusing to expose private memory on a non-local host.");
  console.error("Use HOST=127.0.0.1, or explicitly set NAUTILUS_ALLOW_REMOTE=1.");
  process.exit(1);
}

function json(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
  });
  res.end(body);
}

function requestHostIsLocal(req) {
  const host = String(req.headers.host || "").trim();
  if (!host) {
    return false;
  }
  try {
    const hostname = new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return LOOPBACK_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_JSON_BODY) {
      const error = new Error("request body is too large");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) {
    return {};
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("invalid JSON body");
    error.statusCode = 400;
    throw error;
  }
}

function methodNotAllowed(res, allowed) {
  res.setHeader("Allow", allowed.join(", "));
  json(res, 405, { error: "method not allowed" });
}

async function serveStatic(req, res, pathname) {
  const requestPath = pathname === "/" ? "/index.html" : pathname;
  const isAsset = requestPath.startsWith("/assets/");
  if (!PUBLIC_FILES.has(requestPath) && !isAsset) {
    json(res, 404, { error: "not found" });
    return;
  }
  const filePath = path.resolve(ROOT, `.${requestPath}`);
  const relative = path.relative(ROOT, filePath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    json(res, 403, { error: "forbidden" });
    return;
  }
  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch (error) {
    json(res, error.code === "ENOENT" ? 404 : 500, { error: error.code === "ENOENT" ? "not found" : "server error" });
    return;
  }
  if (!stat.isFile()) {
    json(res, 404, { error: "not found" });
    return;
  }
  res.writeHead(200, {
    "Content-Type": STATIC_TYPES[path.extname(filePath)] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

async function serveLibraryFile(res, store, searchParams, method) {
  const file = await store.libraryFile(searchParams.get("path"));
  const download = searchParams.get("download") === "1";
  const safeName = file.name
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\\r\n]/g, "-") || "attachment";
  res.writeHead(200, {
    "Content-Type": file.mime,
    "Content-Length": file.size,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(file.path).pipe(res);
}

async function handleApi(req, res, url, store) {
  const method = req.method || "GET";

  if (method === "GET" && url.pathname === "/api/health") {
    json(res, 200, { ok: true, mode: "local" });
    return;
  }

  if (method === "GET" && url.pathname === "/api/stats") {
    json(res, 200, await store.stats());
    return;
  }

  if (url.pathname === "/api/timeline") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, { rows: store.timeline(url.searchParams) });
    return;
  }

  if (url.pathname === "/api/search") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, { rows: store.search(url.searchParams.get("q"), url.searchParams.get("limit")) });
    return;
  }

  if (/^\/api\/message\/[^/]+$/.test(url.pathname)) {
    if (method !== "DELETE") return methodNotAllowed(res, ["DELETE"]);
    const id = decodeURIComponent(url.pathname.slice("/api/message/".length));
    const deleted = await store.deleteMessage(id);
    json(res, deleted ? 200 : 404, deleted
      ? { ok: true, deleted: true, deletedIds: [Number(id)] }
      : { error: "message not found" });
    return;
  }

  if (url.pathname === "/api/diary-entries") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, { rows: store.diaryEntries() });
    return;
  }

  if (url.pathname === "/api/diary") {
    if (method !== "POST") return methodNotAllowed(res, ["POST"]);
    const body = await readJson(req);
    const date = String(body.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      json(res, 400, { error: "invalid date" });
      return;
    }
    await store.saveDiary(date, body.content);
    json(res, 200, { ok: true, date });
    return;
  }

  if (url.pathname === "/api/status") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, await store.status());
    return;
  }

  if (url.pathname === "/api/reasoning") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, {
      rows: store.reasoning(url.searchParams.get("kind"), url.searchParams.get("limit")),
    });
    return;
  }

  if (url.pathname === "/api/handoff") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, await store.handoff());
    return;
  }

  if (url.pathname === "/api/handoff/rebuild") {
    if (method !== "POST") return methodNotAllowed(res, ["POST"]);
    await readJson(req);
    const handoff = await store.rebuildHandoff();
    json(res, 200, { ok: true, ...handoff });
    return;
  }

  if (url.pathname === "/api/memory-files") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, { rows: store.memoryFiles() });
    return;
  }

  if (url.pathname === "/api/memory-file") {
    const name = String(url.searchParams.get("name") || "");
    if (method === "GET") {
      const file = store.memoryFile(name);
      json(res, file ? 200 : 404, file ? { name, content: file.content } : { error: "not found" });
      return;
    }
    if (method === "POST") {
      const body = await readJson(req);
      const requestedName = String(body.name || name);
      const saved = await store.saveMemoryFile(requestedName, body.content);
      json(res, saved ? 200 : 400, saved ? { ok: true, name: requestedName } : { error: "invalid file name" });
      return;
    }
    methodNotAllowed(res, ["GET", "POST"]);
    return;
  }

  if (url.pathname === "/api/threads") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, { rows: store.threadRows() });
    return;
  }

  if (url.pathname.startsWith("/api/thread/")) {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    const threadId = decodeURIComponent(url.pathname.slice("/api/thread/".length));
    json(res, 200, {
      threadId,
      rows: store.threadMessages(threadId, url.searchParams.get("limit")),
    });
    return;
  }

  if (url.pathname === "/api/library") {
    if (method !== "GET") return methodNotAllowed(res, ["GET"]);
    json(res, 200, await store.listLibrary());
    return;
  }

  if (url.pathname === "/api/library/upload") {
    if (method !== "POST") return methodNotAllowed(res, ["POST"]);
    const body = await readJson(req);
    const item = await store.uploadLibrary(body);
    json(res, 201, { ok: true, item });
    return;
  }

  if (url.pathname === "/api/library/asset") {
    if (!["GET", "HEAD"].includes(method)) return methodNotAllowed(res, ["GET", "HEAD"]);
    await serveLibraryFile(res, store, url.searchParams, method);
    return;
  }

  if (url.pathname === "/api/library/delete") {
    if (method !== "DELETE") return methodNotAllowed(res, ["DELETE"]);
    const body = await readJson(req);
    await store.deleteLibrary(body.relativePath);
    json(res, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/settings") {
    if (method === "GET") {
      json(res, 200, { profile: store.settings(), dataDir: store.dataDir });
      return;
    }
    if (method === "POST") {
      const body = await readJson(req);
      json(res, 200, { ok: true, profile: await store.saveSettings(body.profile || body) });
      return;
    }
    methodNotAllowed(res, ["GET", "POST"]);
    return;
  }

  if (url.pathname === "/api/import/messages") {
    if (method !== "POST") return methodNotAllowed(res, ["POST"]);
    const body = await readJson(req);
    const result = await store.importMessages(body);
    json(res, 200, { ok: true, ...result });
    return;
  }

  json(res, 404, { error: "local endpoint not found" });
}

async function main() {
  const store = await createLocalStore({ rootDir: ROOT });
  const server = http.createServer(async (req, res) => {
    try {
      if (LOOPBACK_HOSTS.has(HOST) && !requestHostIsLocal(req)) {
        json(res, 403, { error: "invalid host" });
        return;
      }
      const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
      if (url.pathname === "/runtime-config.js") {
        const body = Buffer.from('window.NAUTILUS_MODE = "local";\n');
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
          "Content-Length": body.length,
          "Cache-Control": "no-store",
        });
        res.end(body);
        return;
      }
      if (url.pathname.startsWith("/api/")) {
        await handleApi(req, res, url, store);
        return;
      }
      if (!["GET", "HEAD"].includes(req.method || "GET")) {
        methodNotAllowed(res, ["GET", "HEAD"]);
        return;
      }
      await serveStatic(req, res, decodeURIComponent(url.pathname));
    } catch (error) {
      const status = Number(error.statusCode) || (error.code === "ENOENT" ? 404 : 500);
      if (status >= 500) {
        console.error(error);
      }
      if (!res.headersSent) {
        json(res, status, { error: error.message || "server error" });
      } else {
        res.end();
      }
    }
  });

  let activePort = PORT;
  const listen = () => server.listen(activePort, HOST, () => {
    console.log(`Nautilus local memory: http://${HOST}:${activePort}`);
    console.log(`Private data: ${store.dataDir}`);
  });
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE" && !process.env.PORT && activePort < PORT + 10) {
      activePort += 1;
      listen();
      return;
    }
    throw error;
  });
  listen();
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
