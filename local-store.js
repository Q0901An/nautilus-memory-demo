#!/usr/bin/env node
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const fsp = fs.promises;
const IMAGE_EXTENSIONS = new Set([".avif", ".bmp", ".gif", ".jpeg", ".jpg", ".png", ".svg", ".webp"]);
const MIME_TYPES = {
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".csv": "text/csv; charset=utf-8",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function dateKey(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function normalizeRole(value) {
  const role = String(value || "").trim().toLowerCase();
  if (["user", "human", "me", "用户", "我"].includes(role)) {
    return "user";
  }
  if (["assistant", "ai", "bot", "model", "助手", "ai助手"].includes(role)) {
    return "assistant";
  }
  return "";
}

function normalizeTimestamp(value) {
  if (typeof value === "number") {
    const milliseconds = value < 10_000_000_000 ? value * 1000 : value;
    const date = new Date(milliseconds);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  }
  const date = new Date(String(value || ""));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function sanitizeFileName(value, fallback = "file") {
  const base = path.basename(String(value || fallback))
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim();
  return (base || fallback).slice(0, 180);
}

function extensionOf(name) {
  return path.extname(String(name || "")).toLowerCase();
}

function mimeOf(name) {
  return MIME_TYPES[extensionOf(name)] || "application/octet-stream";
}

function isPathInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function defaultMemoryFiles(now) {
  return [
    {
      name: "Identity.md",
      content: "# 身份\n\n- 用户称呼：\n- AI 称呼：\n- 需要长期保留的身份信息：\n",
      mtime: now,
    },
    {
      name: "Relationship.md",
      content: "# 关系\n\n- 相处方式：\n- 重要约定：\n- 不希望被怎样对待：\n",
      mtime: now,
    },
    {
      name: "Preferences.md",
      content: "# 偏好\n\n- 沟通习惯：\n- 喜欢的内容：\n- 需要避免的内容：\n",
      mtime: now,
    },
    {
      name: "Open loops.md",
      content: "# 未完成的事\n\n- \n",
      mtime: now,
    },
    {
      name: "Sources.md",
      content: "# 记忆来源\n\n- 这里可以记录聊天记录、日记和资料的来源。\n",
      mtime: now,
    },
  ];
}

function createEmptyDatabase() {
  const now = new Date().toISOString();
  return {
    version: 1,
    createdAt: now,
    updatedAt: now,
    nextMessageId: 1,
    profile: {
      userName: "你",
      assistantName: "Nautilus",
    },
    messages: [],
    threads: [],
    memoryFiles: defaultMemoryFiles(now),
    diary: [],
    reasoning: [],
    handoff: {
      content: "# 线程连续性交接\n\n还没有足够的本地记忆。先导入聊天记录，或在记忆档案里补充长期信息。\n",
      generatedAt: now,
      sourceLastTimestamp: "",
    },
  };
}

class LocalStore {
  constructor({ rootDir, dataDir } = {}) {
    this.rootDir = path.resolve(rootDir || __dirname);
    this.dataDir = path.resolve(dataDir || process.env.NAUTILUS_DATA_DIR || path.join(os.homedir(), ".nautilus-memory"));
    this.dbPath = path.join(this.dataDir, "memory.json");
    this.libraryDir = path.join(this.dataDir, "library");
    this.db = null;
    this.saveQueue = Promise.resolve();
  }

  async init() {
    await fsp.mkdir(this.dataDir, { recursive: true });
    await fsp.mkdir(this.libraryDir, { recursive: true });

    try {
      const content = await fsp.readFile(this.dbPath, "utf8");
      this.db = this.normalizeDatabase(JSON.parse(content));
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      this.db = createEmptyDatabase();
      await this.flush();
    }
    return this;
  }

  normalizeDatabase(value) {
    const fallback = createEmptyDatabase();
    const db = value && typeof value === "object" ? value : fallback;
    const memoryFiles = Array.isArray(db.memoryFiles) ? db.memoryFiles : fallback.memoryFiles;
    return {
      ...fallback,
      ...db,
      profile: {
        ...fallback.profile,
        ...(db.profile || {}),
      },
      messages: Array.isArray(db.messages) ? db.messages.map((message) => ({
        ...message,
        id: Number(message.id),
        role: normalizeRole(message.role) || "assistant",
        timestamp: normalizeTimestamp(message.timestamp),
        threadId: String(message.threadId || "thread-import"),
        text: String(message.text || ""),
      })).filter((message) => Number.isFinite(message.id) && message.timestamp) : [],
      threads: Array.isArray(db.threads) ? db.threads : [],
      memoryFiles: memoryFiles.map((file) => ({
        ...file,
        name: String(file.name || "Memory.md"),
        content: String(file.content || ""),
        mtime: file.mtime || fallback.createdAt,
      })),
      diary: Array.isArray(db.diary) ? db.diary : [],
      reasoning: Array.isArray(db.reasoning) ? db.reasoning : [],
      handoff: {
        ...fallback.handoff,
        ...(db.handoff || {}),
      },
      nextMessageId: Number(db.nextMessageId) || 1,
    };
  }

  async flush() {
    this.db.updatedAt = new Date().toISOString();
    const temporaryPath = `${this.dbPath}.${process.pid}.tmp`;
    await fsp.writeFile(temporaryPath, `${JSON.stringify(this.db, null, 2)}\n`, "utf8");
    await fsp.rename(temporaryPath, this.dbPath);
  }

  async update(mutator) {
    let result;
    const operation = this.saveQueue
      .catch(() => {})
      .then(async () => {
        result = await mutator(this.db);
        await this.flush();
      });
    this.saveQueue = operation;
    await operation;
    return result;
  }

  sortedMessages() {
    return this.db.messages.slice().sort((left, right) => {
      const timeDifference = Date.parse(left.timestamp) - Date.parse(right.timestamp);
      return timeDifference || left.id - right.id;
    });
  }

  timeline(searchParams) {
    const limit = Math.min(Math.max(Number(searchParams.get("limit")) || 120, 1), 500);
    const requestedDate = String(searchParams.get("date") || "").trim();
    const before = String(searchParams.get("before") || "").trim();
    const beforeId = Number(searchParams.get("beforeId")) || 0;
    const after = String(searchParams.get("after") || "").trim();
    const afterId = Number(searchParams.get("afterId")) || 0;
    let rows = this.sortedMessages();

    if (/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
      rows = rows.filter((row) => dateKey(row.timestamp) === requestedDate);
      if (after) {
        const afterTime = Date.parse(after);
        rows = rows.filter((row) => Date.parse(row.timestamp) > afterTime
          || (Date.parse(row.timestamp) === afterTime && row.id > afterId));
      }
    } else {
      rows.reverse();
      if (before) {
        const beforeTime = Date.parse(before);
        rows = rows.filter((row) => Date.parse(row.timestamp) < beforeTime
          || (Date.parse(row.timestamp) === beforeTime && row.id < beforeId));
      }
    }
    return rows.slice(0, limit).map((row) => clone(row));
  }

  search(query, limit = 40) {
    const normalized = String(query || "").trim().toLocaleLowerCase("zh-CN");
    if (!normalized) {
      return [];
    }
    return this.sortedMessages()
      .filter((row) => row.text.toLocaleLowerCase("zh-CN").includes(normalized))
      .reverse()
      .slice(0, Math.min(Math.max(Number(limit) || 40, 1), 100))
      .map((row) => {
        const text = row.text.toLocaleLowerCase("zh-CN");
        const index = text.indexOf(normalized);
        const start = Math.max(0, index - 42);
        const end = Math.min(row.text.length, index + normalized.length + 58);
        return {
          ...clone(row),
          snippet: `${start > 0 ? "…" : ""}${row.text.slice(start, index)}【${row.text.slice(index, index + normalized.length)}】${row.text.slice(index + normalized.length, end)}${end < row.text.length ? "…" : ""}`,
        };
      });
  }

  async deleteMessage(id) {
    return this.update((db) => {
      const numericId = Number(id);
      const index = db.messages.findIndex((message) => message.id === numericId);
      if (index < 0) {
        return false;
      }
      db.messages.splice(index, 1);
      return true;
    });
  }

  diaryEntries() {
    return this.db.diary
      .slice()
      .sort((left, right) => String(right.date).localeCompare(String(left.date)))
      .map((entry) => clone(entry));
  }

  async saveDiary(date, content) {
    return this.update((db) => {
      const now = new Date().toISOString();
      const existing = db.diary.find((entry) => entry.date === date);
      if (existing) {
        existing.content = String(content || "");
        existing.mtime = now;
      } else {
        const heading = String(content || "").split("\n").find((line) => /^#\s+/.test(line));
        db.diary.push({
          date,
          title: heading ? heading.replace(/^#\s+/, "") : "日记",
          content: String(content || ""),
          mtime: now,
        });
      }
      return true;
    });
  }

  memoryFiles() {
    return this.db.memoryFiles
      .map((file) => ({
        name: file.name,
        size: Buffer.byteLength(file.content, "utf8"),
        mtime: file.mtime,
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  memoryFile(name) {
    return this.db.memoryFiles.find((file) => file.name === name) || null;
  }

  async saveMemoryFile(name, content) {
    return this.update((db) => {
      const file = db.memoryFiles.find((item) => item.name === name);
      if (!file) {
        return false;
      }
      file.content = String(content || "");
      file.mtime = new Date().toISOString();
      return true;
    });
  }

  threadRows() {
    const byThread = new Map();
    for (const message of this.sortedMessages()) {
      if (!byThread.has(message.threadId)) {
        byThread.set(message.threadId, []);
      }
      byThread.get(message.threadId).push(message);
    }
    return [...byThread.entries()].map(([threadId, messages]) => {
      const metadata = this.db.threads.find((thread) => thread.id === threadId) || {};
      const latest = messages[messages.length - 1];
      return {
        thread_id: threadId,
        cwd: metadata.title || "本地导入",
        created_at: messages[0].timestamp,
        message_count: messages.length,
        last_at: latest.timestamp,
        last_text: latest.text,
      };
    }).sort((left, right) => Date.parse(right.last_at) - Date.parse(left.last_at));
  }

  threadMessages(threadId, limit = 500) {
    return this.sortedMessages()
      .filter((message) => message.threadId === threadId)
      .slice(-Math.min(Math.max(Number(limit) || 500, 1), 2000))
      .map((message) => clone(message));
  }

  reasoning(kind = "", limit = 60) {
    return this.db.reasoning
      .filter((row) => !kind || row.kind === kind)
      .slice(0, Math.min(Math.max(Number(limit) || 60, 1), 100))
      .map((row) => ({
        ...clone(row),
        thread_id: row.thread_id || "thread-local",
        text_zh: row.text_zh || "",
      }));
  }

  async importMessages(input) {
    const messages = Array.isArray(input) ? input : input?.messages;
    if (!Array.isArray(messages)) {
      const error = new Error("messages must be an array");
      error.statusCode = 400;
      throw error;
    }

    return this.update((db) => {
      const existingKeys = new Set(db.messages.map((message) => message.importKey).filter(Boolean));
      let added = 0;
      let skipped = 0;
      for (const raw of messages) {
        const timestamp = normalizeTimestamp(raw?.timestamp || raw?.time || raw?.createdAt);
        const role = normalizeRole(raw?.role || raw?.sender);
        const text = String(raw?.text || raw?.content || raw?.message || "").trim();
        if (!timestamp || !role || !text) {
          skipped += 1;
          continue;
        }
        const threadId = String(raw?.threadId || raw?.thread_id || raw?.thread || "thread-import").trim() || "thread-import";
        const threadTitle = String(raw?.threadTitle || raw?.thread_title || "").trim();
        const importKey = crypto.createHash("sha256")
          .update(`${timestamp}\u0000${role}\u0000${threadId}\u0000${text}`)
          .digest("hex");
        if (existingKeys.has(importKey)) {
          skipped += 1;
          continue;
        }
        db.messages.push({
          id: db.nextMessageId,
          timestamp,
          role,
          threadId,
          text,
          scope: String(raw?.scope || "companion"),
          importKey,
        });
        db.nextMessageId += 1;
        existingKeys.add(importKey);
        added += 1;

        let thread = db.threads.find((item) => item.id === threadId);
        if (!thread) {
          thread = { id: threadId, title: threadTitle || "本地导入" };
          db.threads.push(thread);
        } else if (threadTitle) {
          thread.title = threadTitle;
        }
      }
      return { added, skipped, total: messages.length };
    });
  }

  settings() {
    return clone(this.db.profile);
  }

  async saveSettings(profile) {
    return this.update((db) => {
      db.profile.userName = String(profile.userName || db.profile.userName || "你").trim().slice(0, 60) || "你";
      db.profile.assistantName = String(profile.assistantName || db.profile.assistantName || "Nautilus").trim().slice(0, 60) || "Nautilus";
      return clone(db.profile);
    });
  }

  async walkLibrary(directory = this.libraryDir) {
    let entries;
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") {
        return [];
      }
      throw error;
    }
    const files = [];
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        files.push(...await this.walkLibrary(fullPath));
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
    return files;
  }

  async libraryItem(filePath) {
    const stat = await fsp.stat(filePath);
    const relativePath = path.relative(this.libraryDir, filePath).split(path.sep).join("/");
    const extension = extensionOf(filePath).replace(/^\./, "");
    return {
      name: path.basename(filePath),
      relativePath,
      absolutePath: filePath,
      modifiedAt: stat.mtime.toISOString(),
      size: stat.size,
      kind: IMAGE_EXTENSIONS.has(extensionOf(filePath)) ? "image" : "file",
      extension,
      mime: mimeOf(filePath),
    };
  }

  async listLibrary() {
    const files = await this.walkLibrary();
    const items = await Promise.all(files.map((filePath) => this.libraryItem(filePath)));
    return {
      images: items.filter((item) => item.kind === "image").sort((left, right) => Date.parse(right.modifiedAt) - Date.parse(left.modifiedAt)),
      files: items.filter((item) => item.kind === "file").sort((left, right) => Date.parse(right.modifiedAt) - Date.parse(left.modifiedAt)),
    };
  }

  async libraryPath(relativePath) {
    const normalized = String(relativePath || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const libraryRoot = await fsp.realpath(this.libraryDir);
    const candidate = path.resolve(libraryRoot, normalized);
    const resolved = await fsp.realpath(candidate);
    if (!isPathInside(libraryRoot, resolved)) {
      const error = new Error("invalid library path");
      error.statusCode = 403;
      throw error;
    }
    return resolved;
  }

  async uploadLibrary({ name, data, mime } = {}) {
    const safeName = sanitizeFileName(name, "attachment");
    const base64 = String(data || "").replace(/^data:[^,]+,/, "");
    const content = Buffer.from(base64, "base64");
    if (!content.length) {
      const error = new Error("empty file");
      error.statusCode = 400;
      throw error;
    }
    if (content.length > 25 * 1024 * 1024) {
      const error = new Error("file is larger than 25 MB");
      error.statusCode = 413;
      throw error;
    }
    const folder = new Date().toISOString().slice(0, 7);
    const targetDirectory = path.join(this.libraryDir, folder);
    await fsp.mkdir(targetDirectory, { recursive: true });
    const extension = path.extname(safeName);
    const stem = path.basename(safeName, extension);
    let target = path.join(targetDirectory, safeName);
    let suffix = 2;
    while (true) {
      try {
        await fsp.writeFile(target, content, { flag: "wx" });
        break;
      } catch (error) {
        if (error.code !== "EEXIST") {
          throw error;
        }
        target = path.join(targetDirectory, `${stem}-${suffix}${extension}`);
        suffix += 1;
      }
    }
    if (mime && String(mime).startsWith("image/")) {
      const current = await this.libraryItem(target);
      current.mime = String(mime);
      return current;
    }
    return this.libraryItem(target);
  }

  async deleteLibrary(relativePath) {
    const target = await this.libraryPath(relativePath);
    const stat = await fsp.lstat(target);
    if (!stat.isFile()) {
      throw new Error("not a file");
    }
    await fsp.unlink(target);
  }

  async libraryFile(relativePath) {
    const target = await this.libraryPath(relativePath);
    const stat = await fsp.lstat(target);
    if (!stat.isFile()) {
      throw new Error("not a file");
    }
    return {
      path: target,
      name: path.basename(target),
      size: stat.size,
      mime: mimeOf(target),
    };
  }

  buildHandoff() {
    const messages = this.sortedMessages();
    const recent = messages.slice(-24);
    const recentDiary = this.diaryEntries().slice(0, 5);
    const profile = this.db.profile;
    const lines = [
      "# 线程连续性交接",
      "",
      "## 当前身份",
      `- 用户称呼：${profile.userName}`,
      `- AI 称呼：${profile.assistantName}`,
      "",
      "## 最近上下文",
    ];
    if (recent.length) {
      for (const message of recent) {
        const name = message.role === "user" ? profile.userName : profile.assistantName;
        lines.push(`- ${message.timestamp} · ${name}：${message.text.replace(/\s+/g, " ").slice(0, 240)}`);
      }
    } else {
      lines.push("- 暂无聊天记录。");
    }
    lines.push("", "## 长期记忆");
    for (const file of this.db.memoryFiles) {
      const compact = file.content.trim();
      if (compact) {
        lines.push("", `### ${file.name.replace(/\.md$/i, "")}`, compact);
      }
    }
    lines.push("", "## 最近日记");
    if (recentDiary.length) {
      for (const entry of recentDiary) {
        lines.push(`- ${entry.date}：${entry.content.replace(/\s+/g, " ").slice(0, 240)}`);
      }
    } else {
      lines.push("- 暂无日记。");
    }
    lines.push("", "## 来源范围");
    lines.push(`${messages.length} 条本地消息 · ${this.db.threads.length} 个线程 · 生成于 ${new Date().toISOString()}`);
    return {
      content: lines.join("\n"),
      generatedAt: new Date().toISOString(),
      sourceLastTimestamp: messages[messages.length - 1]?.timestamp || "",
    };
  }

  async rebuildHandoff() {
    return this.update((db) => {
      db.handoff = this.buildHandoff();
      return clone(db.handoff);
    });
  }

  async handoff() {
    if (!this.db.handoff?.content) {
      await this.rebuildHandoff();
    }
    return clone(this.db.handoff);
  }

  async dataSize() {
    let total = 0;
    try {
      total += (await fsp.stat(this.dbPath)).size;
    } catch {}
    const files = await this.walkLibrary();
    for (const filePath of files) {
      try {
        total += (await fsp.stat(filePath)).size;
      } catch {}
    }
    return total;
  }

  async stats() {
    const messages = this.sortedMessages();
    const threads = new Set(messages.map((message) => message.threadId));
    return {
      messages: messages.length,
      threads: threads.size,
      oldest: messages[0]?.timestamp || "",
      newest: messages[messages.length - 1]?.timestamp || "",
      companion: {
        messages: messages.length,
        threads: threads.size,
      },
      dbSize: await this.dataSize(),
      profile: clone(this.db.profile),
      dataDir: this.dataDir,
    };
  }

  async status() {
    const stats = await this.stats();
    const library = await this.listLibrary();
    return {
      bridge: { running: true, pid: `local-${process.pid}`, recentLog: ["本地单用户模式"] },
      appServer: { ready: true },
      checkin: { range: null, recentLog: ["本地版不包含自动 check-in"] },
      index: {
        messages: stats.messages,
        threads: stats.threads,
        newest: stats.newest,
        reasoning: this.db.reasoning.length,
      },
      library: {
        images: library.images.length,
        files: library.files.length,
      },
      storage: {
        dataDir: this.dataDir,
        dbSize: stats.dbSize,
      },
      now: new Date().toISOString(),
    };
  }
}

function createLocalStore(options) {
  return new LocalStore(options).init();
}

module.exports = {
  LocalStore,
  createLocalStore,
};
