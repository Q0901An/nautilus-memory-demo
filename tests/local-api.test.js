const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "..");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

async function startServer(dataDir, port) {
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      NAUTILUS_DATA_DIR: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) {
        return child;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill("SIGTERM");
  throw new Error(`server did not start\n${output}`);
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) {
    return;
  }
  child.kill("SIGTERM");
  await new Promise((resolve) => child.once("exit", resolve));
}

async function request(baseUrl, pathname, options) {
  const response = await fetch(`${baseUrl}${pathname}`, options);
  const data = await response.json().catch(() => null);
  return { response, data };
}

function requestWithHost(port, pathname, host) {
  return new Promise((resolve, reject) => {
    const req = http.get({
      host: "127.0.0.1",
      port,
      path: pathname,
      headers: { Host: host },
    }, (response) => {
      response.resume();
      response.once("end", () => resolve(response.statusCode));
    });
    req.once("error", reject);
  });
}

test("local API persists messages, settings, diary, memory, handoff, and library files", async () => {
  const dataDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "nautilus-local-test-"));
  const externalDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "nautilus-external-test-"));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let server;

  try {
    server = await startServer(dataDir, port);

    const initial = await request(baseUrl, "/api/stats");
    assert.equal(initial.response.status, 200);
    assert.equal(initial.data.messages, 0);
    assert.equal(initial.data.dataDir, dataDir);

    const messages = {
      messages: [
        {
          timestamp: "2026-12-01T20:30:00+08:00",
          role: "user",
          threadId: "thread-test",
          threadTitle: "测试线程",
          text: "记住蓝色文件夹。",
        },
        {
          timestamp: "2026-12-01T20:30:12+08:00",
          role: "assistant",
          threadId: "thread-test",
          threadTitle: "测试线程",
          text: "已经记住蓝色文件夹。",
        },
      ],
    };
    const imported = await request(baseUrl, "/api/import/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(messages),
    });
    assert.equal(imported.response.status, 200);
    assert.equal(imported.data.added, 2);

    const duplicate = await request(baseUrl, "/api/import/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(messages),
    });
    assert.equal(duplicate.data.added, 0);
    assert.equal(duplicate.data.skipped, 2);

    const timeline = await request(baseUrl, "/api/timeline?limit=10");
    assert.equal(timeline.data.rows.length, 2);
    assert.equal(timeline.data.rows[0].id, 2);

    const search = await request(baseUrl, "/api/search?q=%E8%93%9D%E8%89%B2");
    assert.equal(search.data.rows.length, 2);

    await request(baseUrl, "/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: { userName: "测试用户", assistantName: "测试助手" } }),
    });
    await request(baseUrl, "/api/diary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: "2026-12-01", content: "# 今天\n\n保存本地日记。" }),
    });
    await request(baseUrl, "/api/memory-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Identity.md", content: "# 身份\n\n- 用户称呼：测试用户" }),
    });

    const savedMemory = await request(baseUrl, "/api/memory-file?name=Identity.md");
    assert.match(savedMemory.data.content, /测试用户/);

    const uploaded = await request(baseUrl, "/api/library/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "本地 note.txt",
        mime: "text/plain",
        data: Buffer.from("local attachment").toString("base64"),
      }),
    });
    assert.equal(uploaded.response.status, 201);
    assert.equal(uploaded.data.item.name, "本地 note.txt");

    const library = await request(baseUrl, "/api/library");
    assert.equal(library.data.files.length, 1);
    const asset = await fetch(`${baseUrl}/api/library/asset?path=${encodeURIComponent(uploaded.data.item.relativePath)}`);
    assert.equal(asset.status, 200);
    assert.equal(await asset.text(), "local attachment");

    const traversal = await fetch(`${baseUrl}/api/library/asset?path=${encodeURIComponent("../memory.json")}`);
    assert.equal(traversal.status, 403);
    await fs.promises.writeFile(path.join(externalDir, "private.txt"), "must not be exposed");
    await fs.promises.symlink(externalDir, path.join(dataDir, "library", "outside"));
    const symlinkTraversal = await fetch(`${baseUrl}/api/library/asset?path=${encodeURIComponent("outside/private.txt")}`);
    assert.equal(symlinkTraversal.status, 403);
    const rebindingStatus = await requestWithHost(port, "/api/settings", "attacker.example");
    assert.equal(rebindingStatus, 403);
    const privateFile = await fetch(`${baseUrl}/local-store.js`);
    assert.equal(privateFile.status, 404);

    const rebuilt = await request(baseUrl, "/api/handoff/rebuild", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.match(rebuilt.data.content, /蓝色文件夹/);

    await stopServer(server);
    server = await startServer(dataDir, port);

    const persistedStats = await request(baseUrl, "/api/stats");
    assert.equal(persistedStats.data.messages, 2);
    assert.equal(persistedStats.data.profile.userName, "测试用户");
    const persistedDiary = await request(baseUrl, "/api/diary-entries");
    assert.equal(persistedDiary.data.rows.length, 1);
    const persistedLibrary = await request(baseUrl, "/api/library");
    assert.equal(persistedLibrary.data.files.length, 1);
  } finally {
    await stopServer(server);
    await fs.promises.rm(dataDir, { recursive: true, force: true });
    await fs.promises.rm(externalDir, { recursive: true, force: true });
  }
});
