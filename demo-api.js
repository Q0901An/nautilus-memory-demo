(() => {
  if (window.NAUTILUS_MODE !== "demo") {
    return;
  }
  const seed = window.NAUTILUS_DEMO;
  const originalFetch = window.fetch.bind(window);
  const demoMeta = seed.meta || {};
  const now = demoMeta.generatedAt || new Date().toISOString();
  const timeline = seed.timeline.map((row, index) => ({
    ...row,
    id: index + 1,
    thread_id: row.threadId,
    scope: "companion",
  }));
  const memoryFiles = seed.memoryFiles.map((file) => ({
    ...file,
    name: `${file.name}.md`,
    mtime: now,
  }));
  const memoryContent = new Map(memoryFiles.map((file) => [file.name, file.content]));
  const diary = seed.diary.map((entry) => ({
    ...entry,
    content: `# ${entry.title}\n\n${entry.content}`,
    mtime: `${entry.date}T23:50:00+08:00`,
  }));

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function jsonResponse(data, status = 200) {
    return Promise.resolve(new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }));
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

  function timelineRows(url) {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 120, 1), 500);
    const date = String(url.searchParams.get("date") || "").trim();
    const before = String(url.searchParams.get("before") || "").trim();
    const after = String(url.searchParams.get("after") || "").trim();
    let rows = timeline.slice();

    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      rows = rows
        .filter((row) => dateKey(row.timestamp) === date)
        .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp));
      if (after) {
        rows = rows.filter((row) => Date.parse(row.timestamp) > Date.parse(after));
      }
    } else {
      rows.sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp));
      if (before) {
        rows = rows.filter((row) => Date.parse(row.timestamp) < Date.parse(before));
      }
    }
    return rows.slice(0, limit);
  }

  function memoryFileRows() {
    return memoryFiles.map((file) => ({
      name: file.name,
      size: new Blob([memoryContent.get(file.name) || ""]).size,
      mtime: file.mtime,
    })).sort((left, right) => left.name.localeCompare(right.name));
  }

  function threadRows() {
    return seed.threads.map((thread) => ({
      thread_id: thread.id,
      cwd: thread.subtitle,
      created_at: thread.messages[0]?.timestamp || thread.updatedAt,
      message_count: thread.messageCount || thread.messages.length,
      last_at: thread.updatedAt,
      last_text: thread.messages[thread.messages.length - 1]?.text || thread.summary,
    })).sort((left, right) => Date.parse(right.last_at) - Date.parse(left.last_at));
  }

  function statusPayload() {
    const newest = timeline.reduce((latest, row) => (
      !latest || Date.parse(row.timestamp) > Date.parse(latest) ? row.timestamp : latest
    ), "");
    return {
      bridge: { running: true, pid: "demo", recentLog: ["qq ws demo connected"] },
      appServer: { ready: true },
      checkin: { range: { minMinutes: 100, maxMinutes: 120 }, recentLog: ["演示数据 · 自动 check-in"] },
      index: {
        messages: demoMeta.messageCount || timeline.length,
        threads: demoMeta.threadCount || seed.threads.length,
        newest,
        reasoning: seed.reasoning.length,
      },
      now,
    };
  }

  async function parseBody(init) {
    if (!init?.body) {
      return {};
    }
    try {
      return JSON.parse(String(init.body));
    } catch {
      return {};
    }
  }

  async function handleApi(input, init = {}) {
    const requestUrl = typeof input === "string" ? input : input.url;
    const url = new URL(requestUrl, window.location.href);
    const method = String(init.method || "GET").toUpperCase();

    if (method === "GET" && url.pathname === "/api/stats") {
      const oldest = timeline.reduce((value, row) => (
        !value || Date.parse(row.timestamp) < Date.parse(value) ? row.timestamp : value
      ), "");
      const newest = timeline.reduce((value, row) => (
        !value || Date.parse(row.timestamp) > Date.parse(value) ? row.timestamp : value
      ), "");
      return jsonResponse({
        messages: demoMeta.messageCount || timeline.length,
        threads: demoMeta.threadCount || seed.threads.length,
        oldest,
        newest,
        companion: {
          messages: demoMeta.messageCount || timeline.length,
          threads: demoMeta.threadCount || seed.threads.length,
        },
        dbSize: 1_286_144,
      });
    }

    if (method === "GET" && url.pathname === "/api/timeline") {
      return jsonResponse({ rows: timelineRows(url) });
    }

    if (method === "GET" && url.pathname === "/api/search") {
      const query = String(url.searchParams.get("q") || "").trim().toLocaleLowerCase("zh-CN");
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 40, 1), 100);
      if (!query) {
        return jsonResponse({ rows: [] });
      }
      const rows = timeline
        .filter((row) => row.text.toLocaleLowerCase("zh-CN").includes(query))
        .sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp))
        .slice(0, limit)
        .map((row) => {
          const index = row.text.toLocaleLowerCase("zh-CN").indexOf(query);
          const start = Math.max(0, index - 42);
          const end = Math.min(row.text.length, index + query.length + 58);
          const snippet = `${start > 0 ? "…" : ""}${row.text.slice(start, index)}【${row.text.slice(index, index + query.length)}】${row.text.slice(index + query.length, end)}${end < row.text.length ? "…" : ""}`;
          return { ...row, snippet };
        });
      return jsonResponse({ rows });
    }

    if (method === "DELETE" && /^\/api\/message\/\d+$/.test(url.pathname)) {
      const id = Number(url.pathname.split("/").pop());
      const index = timeline.findIndex((row) => row.id === id);
      if (index < 0) {
        return jsonResponse({ error: "message not found" }, 404);
      }
      timeline.splice(index, 1);
      return jsonResponse({ ok: true, deleted: true, deletedIds: [id] });
    }

    if (method === "GET" && url.pathname === "/api/diary-entries") {
      const rows = diary.slice().sort((left, right) => right.date.localeCompare(left.date));
      return jsonResponse({ rows: clone(rows) });
    }

    if (method === "POST" && url.pathname === "/api/diary") {
      const body = await parseBody(init);
      const date = String(body.date || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return jsonResponse({ error: "invalid date" }, 400);
      }
      const existing = diary.find((entry) => entry.date === date);
      if (existing) {
        existing.content = String(body.content || "");
        existing.mtime = new Date().toISOString();
      } else {
        diary.push({ date, title: "补写", content: String(body.content || ""), mtime: new Date().toISOString() });
      }
      return jsonResponse({ ok: true, date });
    }

    if (method === "GET" && url.pathname === "/api/status") {
      return jsonResponse(statusPayload());
    }

    if (method === "GET" && url.pathname === "/api/reasoning") {
      const kind = String(url.searchParams.get("kind") || "");
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 60, 1), 100);
      const rows = seed.reasoning
        .filter((row) => !kind || row.kind === kind)
        .slice(0, limit)
        .map((row) => ({
          ...row,
          thread_id: "thread-demo",
          text_zh: row.text,
        }));
      return jsonResponse({ rows });
    }

    if (method === "GET" && url.pathname === "/api/handoff") {
      return jsonResponse({
        content: seed.handoff,
        summary: {
          generatedAt: demoMeta.generatedAt,
          sourceLastTimestamp: timeline.reduce((latest, row) => (
            !latest || Date.parse(row.timestamp) > Date.parse(latest) ? row.timestamp : latest
          ), ""),
        },
      });
    }

    if (method === "POST" && url.pathname === "/api/handoff/rebuild") {
      return jsonResponse({ ok: true, content: seed.handoff });
    }

    if (method === "GET" && url.pathname === "/api/library") {
      return jsonResponse({
        images: clone(seed.library?.images || []),
        files: clone(seed.library?.files || []),
      });
    }

    if (method === "GET" && url.pathname === "/api/memory-files") {
      return jsonResponse({ rows: memoryFileRows() });
    }

    if (method === "GET" && url.pathname === "/api/memory-file") {
      const name = String(url.searchParams.get("name") || "");
      if (!memoryContent.has(name)) {
        return jsonResponse({ error: "not found" }, 404);
      }
      return jsonResponse({ name, content: memoryContent.get(name) });
    }

    if (method === "POST" && url.pathname === "/api/memory-file") {
      const body = await parseBody(init);
      const name = String(body.name || "");
      if (!memoryContent.has(name)) {
        return jsonResponse({ error: "invalid file name" }, 400);
      }
      memoryContent.set(name, String(body.content || ""));
      return jsonResponse({ ok: true, name });
    }

    if (method === "GET" && url.pathname === "/api/threads") {
      return jsonResponse({ rows: threadRows() });
    }

    if (method === "GET" && url.pathname.startsWith("/api/thread/")) {
      const threadId = decodeURIComponent(url.pathname.slice("/api/thread/".length));
      const thread = seed.threads.find((item) => item.id === threadId);
      if (!thread) {
        return jsonResponse({ rows: [], threadId });
      }
      return jsonResponse({
        threadId,
        rows: thread.messages.map((row, index) => ({
          ...row,
          id: `${threadId}-${index + 1}`,
          thread_id: threadId,
        })),
      });
    }

    return jsonResponse({ error: "demo endpoint not found" }, 404);
  }

  window.fetch = (input, init) => {
    const requestUrl = typeof input === "string" ? input : input.url;
    const url = new URL(requestUrl, window.location.href);
    if (url.pathname.startsWith("/api/")) {
      return handleApi(input, init);
    }
    return originalFetch(input, init);
  };
})();
