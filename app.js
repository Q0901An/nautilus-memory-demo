const IS_LOCAL = window.NAUTILUS_MODE === "local";

const state = {
  view: "timeline",
  timelineCursor: "",
  timelineDone: false,
  memoryFiles: [],
  scopeAll: false,
  timelineDate: "",
  diaryEntries: [],
  currentMemoryFile: "",
  currentMemoryContent: "",
  timelineTargetId: "",
  libraryLoaded: false,
  libraryLoading: false,
  libraryKind: "image",
  libraryData: { images: [], files: [] },
  profile: {
    userName: "你",
    assistantName: "Nautilus",
  },
  localDataDir: "",
};

const $ = (id) => document.getElementById(id);

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function roleName(role) {
  return role === "user"
    ? String(state.profile.userName || "你")
    : String(state.profile.assistantName || "Nautilus");
}

function threadLabel(threadId) {
  const value = String(threadId || "");
  return (value.startsWith("thread-") ? value.slice(7) : value).slice(0, 8);
}

function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso || "";
  }
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date).replace(/\//g, "-");
}

function formatDay(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso || "";
  }
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).format(date);
}

function formatFullTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso || "";
  }
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date).replace(/\//g, "-");
}

function renderMarkdown(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const html = [];
  let inList = false;
  const inline = (text) => escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("### ")) {
      if (inList) { html.push("</ul>"); inList = false; }
      html.push(`<h3>${inline(trimmed.slice(4))}</h3>`);
      continue;
    }
    if (trimmed.startsWith("## ")) {
      if (inList) { html.push("</ul>"); inList = false; }
      html.push(`<h2>${inline(trimmed.slice(3))}</h2>`);
      continue;
    }
    if (trimmed.startsWith("# ")) {
      if (inList) { html.push("</ul>"); inList = false; }
      html.push(`<h2>${inline(trimmed.slice(2))}</h2>`);
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) { html.push("<ul>"); inList = true; }
      html.push(`<li>${inline(trimmed.replace(/^[-*]\s+/, ""))}</li>`);
      continue;
    }
    if (inList) { html.push("</ul>"); inList = false; }
    if (!trimmed) {
      html.push("<p></p>");
      continue;
    }
    html.push(`<p>${inline(trimmed)}</p>`);
  }
  if (inList) {
    html.push("</ul>");
  }
  return html.join("\n");
}

function switchView(view) {
  if (!isViewAvailable(view)) {
    return;
  }
  state.view = view;
  if (location.hash !== `#${view}`) {
    history.replaceState(null, "", `#${view}`);
  }
  document.querySelectorAll(".nav-item").forEach((item) => {
    item.classList.toggle("active", item.dataset.view === view);
  });
  document.querySelectorAll(".view").forEach((section) => {
    section.classList.toggle("active", section.id === `view-${view}`);
  });
  if (view === "search") {
    $("search-input").focus();
  }
  if (view === "timeline" && !$("timeline").children.length) {
    void loadTimeline();
  }
  if (view === "memory" && !state.memoryFiles.length) {
    void loadMemoryFiles();
  }
  if (view === "diary" && !state.diaryEntries.length) {
    void loadDiaryFeed();
  }
  if (view === "status") {
    void loadStatus();
    void loadReasoning();
  }
  if (view === "handoff") {
    void loadHandoff();
  }
  if (view === "threads") {
    void loadThreads();
  }
  if (view === "library") {
    void loadLibrary();
  }
  if (view === "local" && IS_LOCAL) {
    void loadLocalSettings();
  }
}

function isViewAvailable(view) {
  const standardViews = ["timeline", "status", "handoff", "search", "memory", "diary", "threads", "library"];
  return standardViews.includes(view) || (IS_LOCAL && view === "local");
}

async function loadStats() {
  try {
    const stats = await fetchJson("/api/stats");
    const scope = state.scopeAll ? stats : stats.companion;
    state.profile = {
      userName: String(stats.profile?.userName || state.profile.userName || "你"),
      assistantName: String(stats.profile?.assistantName || state.profile.assistantName || "Nautilus"),
    };
    state.localDataDir = String(stats.dataDir || state.localDataDir || "");
    if (!IS_LOCAL && window.NAUTILUS_DEMO) {
      $("stats-line").textContent = `Demo · ${scope.messages.toLocaleString("zh-CN")} 条虚构消息 · ${scope.threads} 个虚构线程`;
      $("db-line").textContent = `演示数据，不读取本地记录\n${formatDay(stats.oldest)} 起`;
    } else {
      $("stats-line").textContent = `仅存本机 · ${scope.messages.toLocaleString("zh-CN")} 条消息 · ${scope.threads} 个线程`;
      const oldest = stats.oldest ? `${formatDay(stats.oldest)} 起` : "等待导入第一条记录";
      $("db-line").textContent = `本地索引 · ${(stats.dbSize / 1024 / 1024).toFixed(1)} MB\n${oldest}`;
    }
  } catch {
    $("stats-line").textContent = "索引不可用";
  }
}

function renderTimeline(rows, append) {
  const container = $("timeline");
  if (!append) {
    container.innerHTML = "";
  }
  if (!rows.length) {
    if (!append) {
      container.innerHTML = '<div class="empty">还没有记录。</div>';
    }
    state.timelineDone = true;
    return;
  }
  let currentDay = "";
  for (const row of rows) {
    const day = formatDay(row.timestamp);
    if (day !== currentDay) {
      currentDay = day;
      const label = document.createElement("div");
      label.className = "day-label";
      label.textContent = day;
      container.appendChild(label);
    }
    const parts = splitTimelineText(row);
    parts.forEach((part) => {
      const entry = document.createElement("article");
      entry.className = "entry";
      entry.dataset.messageId = String(row.id);
      entry.innerHTML = `
        <div class="entry-meta">
          <span class="who ${row.role}">${escapeHtml(roleName(row.role))}</span>
          <span>${formatTime(row.timestamp)}</span>
          <span>thread:${escapeHtml(threadLabel(row.thread_id))}</span>
          <button class="entry-delete" type="button" aria-label="从记忆库删除这条消息" title="从记忆库永久删除">删除</button>
        </div>
        <div class="entry-text">${escapeHtml(part)}</div>
      `;
      entry.addEventListener("click", (event) => {
        if (event.target.closest(".entry-delete")) {
          return;
        }
        entry.classList.toggle("expanded");
      });
      entry.querySelector(".entry-delete").addEventListener("click", (event) => {
        event.stopPropagation();
        void deleteTimelineMessage(row, parts.length, entry.querySelector(".entry-delete"));
      });
      container.appendChild(entry);
    });
  }
}

function splitTimelineText(row) {
  const text = String(row?.text || "").trim();
  if (!text) {
    return [""];
  }
  if (row?.role !== "assistant") {
    return [text];
  }
  const parts = text
    .split(/\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 1 ? parts : [text];
}

function requestDeleteConfirmation(partCount) {
  const overlay = $("delete-confirm");
  const message = $("delete-confirm-message");
  const cancelButton = $("delete-confirm-cancel");
  const confirmButton = $("delete-confirm-confirm");
  const extra = partCount > 1 ? "这条回复在时间轴里拆成了多段，会一起删除。" : "";
  message.textContent = `${extra}之后自动扫描也不会把它加回来。原始聊天记录不会被改动。`;
  overlay.hidden = false;
  cancelButton.focus();

  return new Promise((resolve) => {
    const finish = (confirmed) => {
      overlay.hidden = true;
      cancelButton.onclick = null;
      confirmButton.onclick = null;
      overlay.onclick = null;
      document.removeEventListener("keydown", onKeydown);
      resolve(confirmed);
    };
    const onKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    };
    cancelButton.onclick = () => finish(false);
    confirmButton.onclick = () => finish(true);
    overlay.onclick = (event) => {
      if (event.target === overlay) {
        finish(false);
      }
    };
    document.addEventListener("keydown", onKeydown);
  });
}

async function deleteTimelineMessage(row, partCount, button) {
  const confirmed = await requestDeleteConfirmation(partCount);
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  button.textContent = "删除中";
  try {
    const response = await fetch(`/api/message/${encodeURIComponent(row.id)}`, { method: "DELETE" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.error || `HTTP ${response.status}`);
    }
    const searchValue = $("search-input").value.trim();
    await Promise.all([loadTimeline(), loadStats()]);
    if (searchValue) {
      void runSearch(searchValue);
    }
  } catch (error) {
    button.disabled = false;
    button.textContent = "删除";
    window.alert(`删除失败：${error.message || String(error)}`);
  }
}

async function loadTimeline({ append = false } = {}) {
  if (append && state.timelineDone) {
    return;
  }
  if (state.timelineDate) {
    $("timeline-more").disabled = true;
    let cursor = append ? parseTimelineCursor(state.timelineCursor) : null;
    let loaded = 0;
    let firstPage = !append;
    while (loaded < 2000) {
      const data = await fetchTimelinePage(cursor);
      renderTimeline(data.rows, !firstPage);
      firstPage = false;
      loaded += data.rows.length;
      if (data.rows.length) {
        const last = data.rows[data.rows.length - 1];
        state.timelineCursor = JSON.stringify({
          timestamp: last.timestamp,
          id: Number(last.id) || 0,
        });
        cursor = parseTimelineCursor(state.timelineCursor);
      }
      if (data.rows.length < 120) {
        state.timelineDone = true;
        break;
      }
    }
    $("timeline-more").disabled = state.timelineDone;
    return;
  }

  const cursor = append ? parseTimelineCursor(state.timelineCursor) : null;
  const data = await fetchTimelinePage(cursor);
  renderTimeline(data.rows, append);
  if (data.rows.length) {
    const last = data.rows[data.rows.length - 1];
    state.timelineCursor = JSON.stringify({
      timestamp: last.timestamp,
      id: Number(last.id) || 0,
    });
  }
  state.timelineDone = data.rows.length < 120;
  $("timeline-more").disabled = state.timelineDone;
}

async function fetchTimelinePage(cursor) {
  const params = new URLSearchParams({ limit: "120" });
  if (state.scopeAll) {
    params.set("all", "1");
  }
  if (state.timelineDate) {
    params.set("date", state.timelineDate);
    if (cursor) {
      params.set("after", cursor.timestamp);
      params.set("afterId", String(cursor.id));
    }
  } else if (cursor) {
    params.set("before", cursor.timestamp);
    params.set("beforeId", String(cursor.id));
  }
  return fetchJson(`/api/timeline?${params.toString()}`);
}

function parseTimelineCursor(value) {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    const timestamp = String(parsed?.timestamp || "").trim();
    const id = Number(parsed?.id);
    return timestamp && Number.isFinite(id) ? { timestamp, id } : null;
  } catch {
    return null;
  }
}

function todayInShanghai() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function formatDiaryDate(dateString) {
  const date = new Date(`${dateString}T12:00:00+08:00`);
  if (Number.isNaN(date.getTime())) {
    return dateString;
  }
  const weekday = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    weekday: "short",
  }).format(date);
  return `${dateString} · ${weekday}`;
}

async function loadDiaryFeed() {
  const data = await fetchJson("/api/diary-entries");
  state.diaryEntries = data.rows;
  if (!data.rows.length) {
    $("diary-feed").innerHTML = '<div class="empty">还没有日记。</div>';
    return;
  }
  renderDiaryFeed();
  $("diary-date").value = data.rows[0].date;
}

function renderDiaryFeed() {
  const feed = $("diary-feed");
  feed.innerHTML = state.diaryEntries.map((entry) => `
    <article class="diary-card" id="diary-${entry.date}" data-date="${entry.date}">
      <div class="diary-card-head">
        <h2>${formatDiaryDate(entry.date)}</h2>
        <button class="ghost-button diary-card-edit" data-date="${entry.date}">编辑</button>
      </div>
      <div class="diary-card-body">${renderMarkdown(entry.content)}</div>
    </article>
  `).join("");
  feed.querySelectorAll(".diary-card-edit").forEach((button) => {
    button.addEventListener("click", () => openDiaryCardEditor(button.dataset.date));
  });
}

function jumpToDiary(date) {
  if (!date) {
    return;
  }
  let card = document.getElementById(`diary-${date}`);
  if (!card) {
    card = document.createElement("article");
    card.className = "diary-card";
    card.id = `diary-${date}`;
    card.dataset.date = date;
    card.innerHTML = `
      <div class="diary-card-head">
        <h2>${formatDiaryDate(date)}</h2>
        <button class="ghost-button" id="diary-create">补写</button>
      </div>
      <div class="diary-card-body">这天还没有日记。</div>
    `;
    $("diary-feed").prepend(card);
    card.querySelector("#diary-create").addEventListener("click", () => openDiaryCardEditor(date));
  } else {
    card.classList.add("highlight");
    setTimeout(() => card.classList.remove("highlight"), 1600);
  }
  card.scrollIntoView({ behavior: "smooth", block: "start" });
}

function openDiaryCardEditor(date) {
  const card = document.getElementById(`diary-${date}`);
  if (!card) {
    return;
  }
  const entry = state.diaryEntries.find((item) => item.date === date);
  card.innerHTML = `
    <div class="diary-card-head">
      <h2>${formatDiaryDate(date)}</h2>
    </div>
    <div class="editor-toolbar">
      <button class="ghost-button" id="editor-save">保存</button>
      <button class="ghost-button" id="editor-cancel">取消</button>
      <span class="editor-status" id="editor-status"></span>
    </div>
    <textarea class="editor-textarea" id="editor-textarea"></textarea>
  `;
  card.querySelector("#editor-textarea").value = entry ? entry.content : "";
  card.querySelector("#editor-cancel").addEventListener("click", () => void loadDiaryFeed());
  card.querySelector("#editor-save").addEventListener("click", async () => {
    const content = card.querySelector("#editor-textarea").value;
    card.querySelector("#editor-status").textContent = "保存中…";
    const response = await fetch("/api/diary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, content }),
    });
    if (!response.ok) {
      card.querySelector("#editor-status").textContent = "保存失败";
      return;
    }
    card.querySelector("#editor-status").textContent = "已保存";
    await new Promise((resolve) => setTimeout(resolve, 300));
    await loadDiaryFeed();
    requestAnimationFrame(() => jumpToDiary(date));
  });
}

function highlightSnippet(snippet) {
  return escapeHtml(snippet)
    .replace(/【/g, "<mark>")
    .replace(/】/g, "</mark>");
}

async function loadStatus() {
  const container = $("status-grid");
  try {
    const data = await fetchJson("/api/status");
    if (IS_LOCAL) {
      const newest = data.index?.newest ? formatFullTime(data.index.newest) : "暂无记录";
      const size = Number(data.storage?.dbSize || 0);
      container.innerHTML = `
        <div class="status-card">
          <div class="status-label">本地服务</div>
          <div class="status-value"><span class="status-dot ok"></span>运行中</div>
          <div class="status-detail">pid ${escapeHtml(data.bridge?.pid || "—")}</div>
        </div>
        <div class="status-card">
          <div class="status-label">数据位置</div>
          <div class="status-value">仅这台电脑</div>
          <div class="status-detail">${formatBytes(size)} · 不连接云端</div>
        </div>
        <div class="status-card">
          <div class="status-label">资料柜</div>
          <div class="status-value">${Number(data.library?.images || 0)} 张图片 · ${Number(data.library?.files || 0)} 个文件</div>
          <div class="status-detail">保存在本机数据目录</div>
        </div>
        <div class="status-card">
          <div class="status-label">记忆索引</div>
          <div class="status-value">${Number(data.index?.messages || 0).toLocaleString("zh-CN")} 条</div>
          <div class="status-detail">${data.index?.threads || 0} 个线程 · 最近 ${newest}</div>
        </div>
        <div class="status-card">
          <div class="status-label">存储格式</div>
          <div class="status-value"><span class="status-dot ok"></span>可备份</div>
          <div class="status-detail">memory.json + library 文件夹</div>
        </div>
      `;
      return;
    }
    const bridgeOk = Boolean(data.bridge && data.bridge.running);
    const wsLine = (data.bridge?.recentLog || []).filter((line) => line.includes("qq ws")).slice(-1)[0] || "";
    const wsOk = wsLine.includes("connected") && !wsLine.includes("closed");
    const range = data.checkin?.range;
    const lastCheckin = (data.checkin?.recentLog || []).slice(-1)[0] || "";
    const newest = data.index?.newest ? formatFullTime(data.index.newest) : "—";
    container.innerHTML = `
      <div class="status-card">
        <div class="status-label">Bridge</div>
        <div class="status-value"><span class="status-dot ${bridgeOk ? "ok" : "bad"}"></span>${bridgeOk ? "运行中" : "未运行"}</div>
        <div class="status-detail">pid ${data.bridge?.pid || "—"}</div>
      </div>
      <div class="status-card">
        <div class="status-label">QQ 网关</div>
        <div class="status-value"><span class="status-dot ${wsOk ? "ok" : "bad"}"></span>${wsOk ? "已连接" : "断开或重连中"}</div>
        <div class="status-detail">${escapeHtml(wsLine || "暂无日志")}</div>
      </div>
      <div class="status-card">
        <div class="status-label">Check-in</div>
        <div class="status-value">${range ? `${range.minMinutes}-${range.maxMinutes} 分钟` : "—"}</div>
        <div class="status-detail">${escapeHtml(lastCheckin || "暂无记录")}</div>
      </div>
      <div class="status-card">
        <div class="status-label">记忆索引</div>
        <div class="status-value">${Number(data.index?.messages || 0).toLocaleString("zh-CN")} 条</div>
        <div class="status-detail">${data.index?.threads || 0} 个线程 · 思考 ${data.index?.reasoning || 0} 条\n最近 ${newest}</div>
      </div>
      <div class="status-card">
        <div class="status-label">Codex 运行时</div>
        <div class="status-value"><span class="status-dot ${data.appServer?.ready ? "ok" : "bad"}"></span>${data.appServer?.ready ? "正常" : "不可达"}</div>
        <div class="status-detail">127.0.0.1:8765</div>
      </div>
    `;
  } catch (error) {
    container.innerHTML = `<div class="empty">状态读取失败：${escapeHtml(error.message)}</div>`;
  }
}

async function loadReasoning(kind = "") {
  const feed = $("reasoning-feed");
  const query = kind ? `&kind=${encodeURIComponent(kind)}` : "";
  const data = await fetchJson(`/api/reasoning?limit=60${query}`);
  if (!data.rows.length) {
    feed.innerHTML = '<div class="empty">还没有记录到思考过程。</div>';
    return;
  }
  feed.innerHTML = data.rows.map((row) => `
    <article class="reasoning-item">
      <div class="reasoning-meta">
        <span class="badge ${row.kind}">${row.kind === "checkin" ? "Check-in" : "回复"}</span>
        <span>${formatFullTime(row.timestamp)}</span>
        <span>thread:${escapeHtml(threadLabel(row.thread_id))}</span>
      </div>
      <div class="reasoning-text">${escapeHtml(row.text_zh || row.text)}</div>
      ${row.text_zh
        ? `<details class="reasoning-raw">
            <summary>查看原始推理</summary>
            <div>${escapeHtml(row.text)}</div>
          </details>`
        : '<div class="reasoning-original">尚未改写，当前显示原始推理</div>'}
    </article>
  `).join("");
}

async function loadHandoff() {
  const preview = $("handoff-preview");
  const status = $("handoff-status");
  status.textContent = "读取中…";
  try {
    const data = await fetchJson("/api/handoff?write=1");
    const generatedAt = data.summary?.generatedAt
      ? formatFullTime(data.summary.generatedAt)
      : "尚未生成";
    const sourceAt = data.summary?.sourceLastTimestamp
      ? formatFullTime(data.summary.sourceLastTimestamp)
      : "暂无";
    status.innerHTML = `
      <span>摘要生成：${escapeHtml(generatedAt)}</span>
      <span>已整理到：${escapeHtml(sourceAt)}</span>
      <span>${data.content.length.toLocaleString("zh-CN")} 字符</span>
    `;
    preview.textContent = data.content;
  } catch (error) {
    status.textContent = "";
    preview.textContent = `读取失败：${error.message}`;
  }
}

async function rebuildHandoff() {
  const preview = $("handoff-preview");
  const button = $("handoff-refresh");
  button.disabled = true;
  preview.textContent = "正在整理最近记忆…";
  try {
    const response = await fetch("/api/handoff/rebuild", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "manual" }),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    await loadHandoff();
  } catch (error) {
    preview.textContent = `生成失败：${error.message}`;
  } finally {
    button.disabled = false;
  }
}

let searchTimer = null;

async function runSearch(query) {
  const container = $("search-results");
  const normalized = String(query || "").trim();
  if (!normalized) {
    container.innerHTML = '<div class="empty">输入一个词，去翻以前的记录。</div>';
    return;
  }
  container.innerHTML = '<div class="empty">搜索中…</div>';
  const data = await fetchJson(
    `/api/search?q=${encodeURIComponent(normalized)}&limit=40${state.scopeAll ? "&all=1" : ""}`
  );
  if (!data.rows.length) {
    container.innerHTML = '<div class="empty">没有找到相关记忆。</div>';
    return;
  }
  container.innerHTML = data.rows.map((row) => `
    <article class="result ${row.role}" data-message-id="${row.id}" data-timestamp="${escapeHtml(row.timestamp)}" tabindex="0" role="button">
      <div class="entry-meta">
        <span class="who ${row.role}">${escapeHtml(roleName(row.role))}</span>
        <span>${formatFullTime(row.timestamp)}</span>
        <span>thread:${escapeHtml(threadLabel(row.thread_id))}</span>
      </div>
      <div class="result-text">${highlightSnippet(row.snippet || row.text)}</div>
      <div class="result-meta">点击跳到当天时间轴</div>
    </article>
  `).join("");
}

async function jumpToSearchResult({ messageId = "", timestamp = "" } = {}) {
  const date = dateKeyInShanghai(timestamp);
  const normalizedId = String(messageId || "").trim();
  if (!date || !normalizedId) {
    return;
  }
  state.timelineDate = date;
  state.timelineCursor = "";
  state.timelineDone = false;
  state.timelineTargetId = normalizedId;
  $("timeline-date").value = date;
  switchView("timeline");
  await loadTimeline();
  focusTimelineTarget();
}

function dateKeyInShanghai(iso) {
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

function focusTimelineTarget() {
  const targetId = String(state.timelineTargetId || "");
  if (!targetId) {
    return;
  }
  state.timelineTargetId = "";
  requestAnimationFrame(() => {
    const targets = Array.from(document.querySelectorAll("#timeline .entry[data-message-id]"))
      .filter((entry) => entry.dataset.messageId === targetId);
    if (!targets.length) {
      return;
    }
    targets.forEach((target) => target.classList.add("target"));
    targets[0].scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => targets.forEach((target) => target.classList.remove("target")), 8000);
  });
}

async function loadMemoryFiles() {
  const data = await fetchJson("/api/memory-files");
  state.memoryFiles = data.rows;
  const list = $("memory-list");
  list.innerHTML = "";
  for (const file of data.rows) {
    const button = document.createElement("button");
    button.className = "list-button";
    button.textContent = file.name.replace(/\.md$/, "");
    button.dataset.name = file.name;
    button.addEventListener("click", () => loadMemoryFile(file.name, button));
    list.appendChild(button);
  }
  if (data.rows.length) {
    await loadMemoryFile(data.rows[0].name, list.firstElementChild);
  }
}

async function loadMemoryFile(name, button) {
  document.querySelectorAll("#memory-list .list-button").forEach((item) => item.classList.remove("active"));
  if (!button) {
    button = Array.from(document.querySelectorAll("#memory-list .list-button"))
      .find((item) => item.dataset.name === name) || null;
  }
  if (button) {
    button.classList.add("active");
  }
  const data = await fetchJson(`/api/memory-file?name=${encodeURIComponent(name)}`);
  state.currentMemoryFile = data.name || name;
  state.currentMemoryContent = data.content || "";
  $("memory-content").innerHTML = renderMarkdown(data.content);
}

function openMemoryEditor() {
  if (!state.currentMemoryFile) {
    return;
  }
  $("memory-content").innerHTML = `
    <div class="editor-toolbar">
      <button class="ghost-button" id="editor-save">保存</button>
      <button class="ghost-button" id="editor-cancel">取消</button>
      <span class="editor-status" id="editor-status"></span>
    </div>
    <textarea class="editor-textarea" id="editor-textarea"></textarea>
  `;
  $("editor-textarea").value = state.currentMemoryContent;
  $("editor-cancel").addEventListener("click", () => void loadMemoryFile(state.currentMemoryFile));
  $("editor-save").addEventListener("click", async () => {
    const content = $("editor-textarea").value;
    $("editor-status").textContent = "保存中…";
    const response = await fetch("/api/memory-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: state.currentMemoryFile, content }),
    });
    if (!response.ok) {
      $("editor-status").textContent = "保存失败";
      return;
    }
    state.currentMemoryContent = content;
    $("editor-status").textContent = "已保存";
    await new Promise((resolve) => setTimeout(resolve, 350));
    await loadMemoryFile(state.currentMemoryFile);
  });
}

async function loadThreads() {
  const data = await fetchJson(`/api/threads${state.scopeAll ? "?all=1" : ""}`);
  const list = $("thread-list");
  list.innerHTML = "";
  for (const thread of data.rows) {
    const button = document.createElement("button");
    button.className = "list-button";
    button.textContent = `${threadLabel(thread.thread_id)} · ${thread.message_count}`;
    button.title = thread.cwd || "";
    button.addEventListener("click", () => loadThreadMessages(thread, button));
    list.appendChild(button);
  }
  if (data.rows.length) {
    await loadThreadMessages(data.rows[0], list.firstElementChild);
  }
}

async function loadThreadMessages(thread, button) {
  document.querySelectorAll("#thread-list .list-button").forEach((item) => item.classList.remove("active"));
  if (button) {
    button.classList.add("active");
  }
  const data = await fetchJson(`/api/thread/${encodeURIComponent(thread.thread_id)}?limit=500`);
  const rows = data.rows;
  $("thread-content").innerHTML = `
    <div class="thread-note">${escapeHtml(thread.cwd || "未知目录")} · ${rows.length} 条</div>
    ${rows.map((row) => `
      <div class="thread-message ${row.role}">
        <div class="entry-meta">
          <span class="who ${row.role}">${escapeHtml(roleName(row.role))}</span>
          <span>${formatFullTime(row.timestamp)}</span>
        </div>
        <div>${escapeHtml(row.text)}</div>
      </div>
    `).join("")}
  `;
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) {
    return `${value} B`;
  }
  const units = ["KB", "MB", "GB"];
  let size = value / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && size >= 1024; index += 1) {
    size /= 1024;
    unit = units[index];
  }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${unit}`;
}

function libraryAssetUrl(item, download = false) {
  if (item && typeof item === "object" && item.assetPath) {
    return new URL(item.assetPath, document.baseURI).href;
  }
  const relativePath = typeof item === "string" ? item : item?.relativePath;
  return `/api/library/asset?path=${encodeURIComponent(relativePath || "")}${download ? "&download=1" : ""}`;
}

function updateLibraryCounts() {
  $("library-image-count").textContent = String(state.libraryData.images.length);
  $("library-file-count").textContent = String(state.libraryData.files.length);
  document.querySelectorAll("#library-filter .segment").forEach((button) => {
    button.classList.toggle("active", button.dataset.kind === state.libraryKind);
  });
}

function renderLibrary() {
  updateLibraryCounts();
  const container = $("library-content");
  const rows = state.libraryKind === "image" ? state.libraryData.images : state.libraryData.files;
  if (!rows.length) {
    const label = state.libraryKind === "image" ? "图片" : "文件";
    container.className = "library-content";
    container.innerHTML = `<div class="empty">这里还没有${label}。</div>`;
    return;
  }
  if (state.libraryKind === "image") {
    container.className = "library-content library-image-grid";
    container.innerHTML = rows.map((item) => `
      <article class="library-image-card">
        <a class="library-thumb" href="${libraryAssetUrl(item)}" target="_blank" rel="noopener" aria-label="打开 ${escapeHtml(item.name)}">
          <img src="${libraryAssetUrl(item)}" alt="${escapeHtml(item.name)}" loading="lazy" />
          <span class="library-image-fallback">无法预览</span>
        </a>
        <div class="library-card-body">
          <h3 title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</h3>
          <p>${formatFullTime(item.modifiedAt)} · ${formatBytes(item.size)}</p>
          <code title="${escapeHtml(item.absolutePath)}">${escapeHtml(item.absolutePath)}</code>
          <div class="library-card-actions">
            <button class="library-copy" type="button" data-copy-path="${escapeHtml(item.absolutePath)}">复制路径</button>
            ${IS_LOCAL ? `<button class="library-delete" type="button" data-relative-path="${escapeHtml(item.relativePath)}">删除</button>` : ""}
          </div>
        </div>
      </article>
    `).join("");
    return;
  }
  container.className = "library-content library-file-list";
  container.innerHTML = rows.map((item) => `
    <article class="library-file-row">
      <div class="library-file-badge" aria-hidden="true">${escapeHtml((item.extension || "FILE").toUpperCase())}</div>
      <div class="library-file-copy">
        <h3 title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</h3>
        <p>${formatFullTime(item.modifiedAt)} · ${formatBytes(item.size)}</p>
        <code title="${escapeHtml(item.absolutePath)}">${escapeHtml(item.absolutePath)}</code>
      </div>
      <div class="library-file-actions">
        <a class="ghost-button" href="${libraryAssetUrl(item)}" target="_blank" rel="noopener">打开</a>
        <a class="ghost-button" href="${libraryAssetUrl(item, true)}" download="${escapeHtml(item.name)}">下载</a>
        <button class="ghost-button library-copy" type="button" data-copy-path="${escapeHtml(item.absolutePath)}">复制路径</button>
        ${IS_LOCAL ? `<button class="danger-button library-delete" type="button" data-relative-path="${escapeHtml(item.relativePath)}">删除</button>` : ""}
      </div>
    </article>
  `).join("");
}

async function loadLibrary(force = false) {
  if (state.libraryLoading || (state.libraryLoaded && !force)) {
    if (state.libraryLoaded) {
      renderLibrary();
    }
    return;
  }
  state.libraryLoading = true;
  $("library-content").className = "library-content";
  $("library-content").innerHTML = '<div class="empty">正在整理资料柜…</div>';
  try {
    const data = await fetchJson("/api/library");
    state.libraryData = {
      images: Array.isArray(data.images) ? data.images : [],
      files: Array.isArray(data.files) ? data.files : [],
    };
    state.libraryLoaded = true;
    $("library-location").textContent = IS_LOCAL
      ? "来自本机资料柜 · 不主动进入每轮上下文"
      : "来自虚构资料柜 · 不主动进入每轮上下文";
    renderLibrary();
  } catch (error) {
    $("library-content").innerHTML = `<div class="empty">资料柜加载失败：${escapeHtml(error.message || String(error))}</div>`;
  } finally {
    state.libraryLoading = false;
  }
}

async function copyLibraryPath(button) {
  const value = button.dataset.copyPath || "";
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
    } else {
      const input = document.createElement("textarea");
      input.value = value;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }
    button.textContent = "已复制";
    setTimeout(() => { button.textContent = "复制路径"; }, 1400);
  } catch {
    button.textContent = "复制失败";
    setTimeout(() => { button.textContent = "复制路径"; }, 1400);
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
    reader.onerror = () => reject(reader.error || new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}

async function uploadLibraryFiles(files) {
  if (!IS_LOCAL || !files.length) {
    return;
  }
  const button = $("library-upload");
  const location = $("library-location");
  button.disabled = true;
  let uploaded = 0;
  try {
    for (const file of files) {
      location.textContent = `正在保存 ${file.name}…`;
      const data = await fileToBase64(file);
      const response = await fetch("/api/library/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, mime: file.type, data }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || `HTTP ${response.status}`);
      }
      uploaded += 1;
    }
    await loadLibrary(true);
    location.textContent = `已保存 ${uploaded} 个资料到本机`;
  } catch (error) {
    location.textContent = `上传失败：${error.message || String(error)}`;
  } finally {
    button.disabled = false;
    $("library-file-input").value = "";
  }
}

async function deleteLibraryItem(relativePath) {
  if (!IS_LOCAL || !relativePath) {
    return;
  }
  if (!window.confirm("从本机资料柜永久删除这个文件？")) {
    return;
  }
  const response = await fetch("/api/library/delete", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ relativePath }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    window.alert(`删除失败：${result.error || `HTTP ${response.status}`}`);
    return;
  }
  await loadLibrary(true);
}

async function loadLocalSettings() {
  if (!IS_LOCAL) {
    return;
  }
  try {
    const data = await fetchJson("/api/settings");
    state.profile = {
      userName: String(data.profile?.userName || "你"),
      assistantName: String(data.profile?.assistantName || "Nautilus"),
    };
    state.localDataDir = String(data.dataDir || "");
    $("local-user-name").value = state.profile.userName;
    $("local-assistant-name").value = state.profile.assistantName;
    $("local-data-path").textContent = state.localDataDir || "未获取";
  } catch (error) {
    $("local-settings-status").textContent = `读取失败：${error.message || String(error)}`;
  }
}

async function saveLocalSettings() {
  const status = $("local-settings-status");
  const profile = {
    userName: $("local-user-name").value.trim(),
    assistantName: $("local-assistant-name").value.trim(),
  };
  status.textContent = "保存中…";
  try {
    const response = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `HTTP ${response.status}`);
    }
    state.profile = data.profile;
    status.textContent = "已保存到本机";
    await loadStats();
    if (state.view === "status") {
      void loadStatus();
    }
    if (state.view === "timeline") {
      state.timelineCursor = "";
      state.timelineDone = false;
      await loadTimeline();
    }
    if (state.view === "threads") {
      await loadThreads();
    }
    if (state.view === "handoff") {
      await loadHandoff();
    }
    if (state.view === "search" && $("search-input").value.trim()) {
      await runSearch($("search-input").value);
    }
  } catch (error) {
    status.textContent = `保存失败：${error.message || String(error)}`;
  }
}

async function importLocalMessages(file) {
  if (!IS_LOCAL || !file) {
    return;
  }
  const status = $("local-import-status");
  status.textContent = "读取中…";
  try {
    const text = await file.text();
    const payload = JSON.parse(text);
    status.textContent = "导入中…";
    const response = await fetch("/api/import/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.error || `HTTP ${response.status}`);
    }
    status.textContent = `新增 ${result.added || 0} 条，跳过 ${result.skipped || 0} 条`;
    state.timelineCursor = "";
    state.timelineDone = false;
    await Promise.all([loadStats(), loadTimeline()]);
  } catch (error) {
    status.textContent = `导入失败：${error.message || String(error)}`;
  } finally {
    $("local-import-input").value = "";
  }
}

async function copyLocalDataPath(button) {
  const value = state.localDataDir;
  if (!value) {
    return;
  }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
    } else {
      const input = document.createElement("textarea");
      input.value = value;
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }
    button.textContent = "已复制";
    setTimeout(() => { button.textContent = "复制路径"; }, 1400);
  } catch {
    button.textContent = "复制失败";
    setTimeout(() => { button.textContent = "复制路径"; }, 1400);
  }
}

function configureLocalMode() {
  if (!IS_LOCAL) {
    return;
  }
  document.documentElement.dataset.mode = "local";
  document.title = "Nautilus · 本地记忆库";
  document.querySelectorAll(".local-only").forEach((element) => {
    element.hidden = false;
  });
  const statusDescription = document.querySelector("#view-status .view-head p");
  if (statusDescription) {
    statusDescription.textContent = "本机存储、资料柜和记忆索引状态。";
  }
  const reasoningNote = document.querySelector(".reasoning-note");
  if (reasoningNote) {
    reasoningNote.textContent = "只保存在这台电脑上；没有记录时保持为空。";
  }
}

function bindEvents() {
  window.addEventListener("hashchange", () => {
    const requestedView = location.hash.replace(/^#/, "").split("?")[0];
    if (requestedView && isViewAvailable(requestedView)) {
      switchView(requestedView);
    }
  });
  document.querySelectorAll(".nav-item").forEach((item) => {
    item.addEventListener("click", () => switchView(item.dataset.view));
  });
  $("timeline-more").addEventListener("click", () => void loadTimeline({ append: true }));
  $("memory-edit").addEventListener("click", () => openMemoryEditor());
  $("status-refresh").addEventListener("click", () => {
    void loadStatus();
    void loadReasoning();
  });
  $("handoff-refresh").addEventListener("click", () => void rebuildHandoff());
  $("library-refresh").addEventListener("click", () => void loadLibrary(true));
  $("library-upload").addEventListener("click", () => $("library-file-input").click());
  $("library-file-input").addEventListener("change", (event) => {
    void uploadLibraryFiles(Array.from(event.target.files || []));
  });
  $("local-settings-save").addEventListener("click", () => void saveLocalSettings());
  $("local-import-button").addEventListener("click", () => $("local-import-input").click());
  $("local-import-input").addEventListener("change", (event) => {
    void importLocalMessages(event.target.files?.[0]);
  });
  $("local-path-copy").addEventListener("click", (event) => void copyLocalDataPath(event.currentTarget));
  document.querySelectorAll("#library-filter .segment").forEach((segment) => {
    segment.addEventListener("click", () => {
      state.libraryKind = segment.dataset.kind === "file" ? "file" : "image";
      renderLibrary();
    });
  });
  $("library-content").addEventListener("click", (event) => {
    const copyButton = event.target.closest(".library-copy");
    if (copyButton) {
      void copyLibraryPath(copyButton);
      return;
    }
    const deleteButton = event.target.closest(".library-delete");
    if (deleteButton) {
      void deleteLibraryItem(deleteButton.dataset.relativePath);
    }
  });
  $("library-content").addEventListener("error", (event) => {
    if (event.target.matches(".library-thumb img")) {
      event.target.closest(".library-image-card").classList.add("image-failed");
    }
  }, true);
  document.querySelectorAll("#reasoning-filter .segment").forEach((segment) => {
    segment.addEventListener("click", () => {
      document.querySelectorAll("#reasoning-filter .segment").forEach((item) => {
        item.classList.toggle("active", item === segment);
      });
      void loadReasoning(segment.dataset.kind || "");
    });
  });
  setInterval(() => {
    if (state.view === "status") {
      void loadStatus();
      void loadReasoning();
    }
  }, 20_000);
  $("diary-jump").addEventListener("click", () => jumpToDiary($("diary-date").value));
  $("diary-latest").addEventListener("click", () => {
    const latest = state.diaryEntries[0];
    if (latest) {
      $("diary-date").value = latest.date;
      jumpToDiary(latest.date);
    }
  });
  $("timeline-date").addEventListener("change", (event) => {
    state.timelineDate = event.target.value;
    state.timelineCursor = "";
    state.timelineDone = false;
    void loadTimeline();
  });
  $("timeline-date-clear").addEventListener("click", () => {
    state.timelineDate = "";
    state.timelineCursor = "";
    state.timelineDone = false;
    $("timeline-date").value = "";
    void loadTimeline();
  });
  $("diary-date").addEventListener("change", (event) => {
    jumpToDiary(event.target.value);
  });
  document.querySelectorAll(".scope-option").forEach((option) => {
    option.addEventListener("click", () => {
      state.scopeAll = option.dataset.all === "1";
      document.querySelectorAll(".scope-option").forEach((item) => {
        item.classList.toggle("active", item === option);
      });
      state.timelineCursor = "";
      state.timelineDone = false;
      void loadStats();
      if (state.view === "timeline") {
        void loadTimeline();
      } else if (state.view === "threads") {
        void loadThreads();
      } else if (state.view === "search") {
        void runSearch($("search-input").value);
      }
    });
  });
  $("search-input").addEventListener("input", (event) => {
    clearTimeout(searchTimer);
    const value = event.target.value;
    searchTimer = setTimeout(() => void runSearch(value), 180);
  });
  $("search-results").addEventListener("click", (event) => {
    const result = event.target.closest(".result[data-message-id]");
    if (!result) {
      return;
    }
    void jumpToSearchResult({
      messageId: result.dataset.messageId,
      timestamp: result.dataset.timestamp,
    });
  });
  $("search-results").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    const result = event.target.closest(".result[data-message-id]");
    if (!result) {
      return;
    }
    event.preventDefault();
    void jumpToSearchResult({
      messageId: result.dataset.messageId,
      timestamp: result.dataset.timestamp,
    });
  });
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      switchView("search");
    }
  });
}

async function main() {
  configureLocalMode();
  bindEvents();
  await loadStats();
  if (IS_LOCAL) {
    await loadLocalSettings();
  }
  const initialView = location.hash.replace(/^#/, "").split("?")[0];
  if (isViewAvailable(initialView) && initialView !== "timeline") {
    switchView(initialView);
  } else {
    await loadTimeline();
  }
}

void main();
