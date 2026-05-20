const http = require("node:http");
const fs = require("node:fs/promises");
const fss = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT || 4173);
const ROOT_DIR = path.resolve(__dirname, "..");
const CONTENT_DIR = path.resolve(process.env.CONTENT_DIR || path.join(ROOT_DIR, "westauto-gitbook"));
const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "westauto-admin";
const COOKIE_NAME = "wa_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 10;

const sessions = new Map();

function json(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function html(res, status, body) {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(body);
}

function redirect(res, target) {
  res.writeHead(302, { location: target });
  res.end();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function inlineMarkdown(value) {
  const code = [];
  let text = String(value).replace(/`([^`]+)`/g, (_, match) => {
    const token = `@@CODE_${code.length}@@`;
    code.push(`<code>${escapeHtml(match)}</code>`);
    return token;
  });

  text = escapeHtml(text);
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const safeUrl = url.startsWith("http://") || url.startsWith("https://") ? url : "#";
    return `<a href="${safeUrl}" target="_blank" rel="noreferrer">${label}</a>`;
  });
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  code.forEach((htmlCode, index) => {
    text = text.replaceAll(`@@CODE_${index}@@`, htmlCode);
  });
  return text;
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function renderTable(rows) {
  const [header, , ...body] = rows;
  const headCells = splitTableRow(header).map((cell) => `<th>${inlineMarkdown(cell)}</th>`).join("");
  const bodyRows = body.map((row) => {
    const cells = splitTableRow(row).map((cell) => `<td>${inlineMarkdown(cell)}</td>`).join("");
    return `<tr>${cells}</tr>`;
  }).join("");
  return `<div class="table-wrap"><table><thead><tr>${headCells}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
}

function renderMarkdown(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let paragraph = [];
  let list = null;
  let quote = [];
  let code = null;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push(`<p>${inlineMarkdown(paragraph.join(" "))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const tag = list.type === "ol" ? "ol" : "ul";
    out.push(`<${tag}>${list.items.map((item) => `<li>${inlineMarkdown(item)}</li>`).join("")}</${tag}>`);
    list = null;
  };
  const flushQuote = () => {
    if (!quote.length) return;
    out.push(`<blockquote>${quote.map((line) => `<p>${inlineMarkdown(line)}</p>`).join("")}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trimEnd();

    if (line.startsWith("```")) {
      if (code) {
        out.push(`<pre><code>${escapeHtml(code.lines.join("\n"))}</code></pre>`);
        code = null;
      } else {
        flushAll();
        code = { lines: [] };
      }
      continue;
    }
    if (code) {
      code.lines.push(raw);
      continue;
    }

    if (!line.trim()) {
      flushAll();
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      flushAll();
      const tableRows = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        tableRows.push(lines[i]);
        i += 1;
      }
      i -= 1;
      out.push(renderTable(tableRows));
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      const text = inlineMarkdown(heading[2]);
      const id = heading[2].toLowerCase().replace(/[^a-zа-яё0-9]+/gi, "-").replace(/^-|-$/g, "");
      out.push(`<h${level} id="${escapeHtml(id)}">${text}</h${level}>`);
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(line);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      quote.push(quoteMatch[1]);
      continue;
    }

    const unordered = /^[-*]\s+(.+)$/.exec(line);
    if (unordered) {
      flushParagraph();
      flushQuote();
      if (!list || list.type !== "ul") flushList();
      if (!list) list = { type: "ul", items: [] };
      list.items.push(unordered[1]);
      continue;
    }

    const ordered = /^\d+\.\s+(.+)$/.exec(line);
    if (ordered) {
      flushParagraph();
      flushQuote();
      if (!list || list.type !== "ol") flushList();
      if (!list) list = { type: "ol", items: [] };
      list.items.push(ordered[1]);
      continue;
    }

    flushList();
    flushQuote();
    paragraph.push(line.trim());
  }

  if (code) out.push(`<pre><code>${escapeHtml(code.lines.join("\n"))}</code></pre>`);
  flushAll();
  return out.join("\n");
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const iterations = 120000;
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256").toString("hex");
  return { salt, iterations, hash };
}

function verifyPassword(password, user) {
  const candidate = crypto.pbkdf2Sync(password, user.salt, user.iterations, 32, "sha256");
  const stored = Buffer.from(user.hash, "hex");
  return stored.length === candidate.length && crypto.timingSafeEqual(stored, candidate);
}

async function ensureUsers() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  if (fss.existsSync(USERS_FILE)) return;
  const hashed = hashPassword(DEFAULT_ADMIN_PASSWORD);
  const users = [{
    id: crypto.randomUUID(),
    username: "admin",
    role: "admin",
    ...hashed,
    createdAt: new Date().toISOString()
  }];
  await fs.writeFile(USERS_FILE, JSON.stringify({ users }, null, 2));
  console.log("");
  console.log("WestAuto Academy default admin created");
  console.log("username: admin");
  console.log(`password: ${DEFAULT_ADMIN_PASSWORD}`);
  console.log("Change it before production.");
  console.log("");
}

async function readUsers() {
  await ensureUsers();
  return JSON.parse(await fs.readFile(USERS_FILE, "utf8"));
}

async function writeUsers(payload) {
  await fs.writeFile(USERS_FILE, JSON.stringify(payload, null, 2));
}

function parseCookies(req) {
  const cookies = {};
  const raw = req.headers.cookie || "";
  raw.split(";").forEach((part) => {
    const [key, ...rest] = part.trim().split("=");
    if (key) cookies[key] = decodeURIComponent(rest.join("="));
  });
  return cookies;
}

function currentSession(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    sessions.delete(token);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return { token, ...session };
}

function setSession(res, user) {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, {
    user: { id: user.id, username: user.username, role: user.role },
    expiresAt: Date.now() + SESSION_TTL_MS
  });
  res.setHeader("set-cookie", `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
}

function clearSession(req, res) {
  const session = currentSession(req);
  if (session) sessions.delete(session.token);
  res.setHeader("set-cookie", `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function safeResolveContent(file) {
  const target = path.resolve(CONTENT_DIR, file);
  if (!target.startsWith(CONTENT_DIR)) throw new Error("Unsafe path");
  return target;
}

function fileToId(file) {
  return path.basename(file, ".md");
}

async function readPages() {
  const summaryPath = safeResolveContent("SUMMARY.md");
  let summary = "";
  try {
    summary = await fs.readFile(summaryPath, "utf8");
  } catch {
    summary = "";
  }

  const pages = [];
  for (const line of summary.split("\n")) {
    const match = /^\s*\*\s+\[([^\]]+)\]\(([^)]+)\)/.exec(line);
    if (!match) continue;
    const title = match[1].trim();
    const file = decodeURIComponent(match[2].trim());
    if (!file.endsWith(".md") || file === "SUMMARY.md") continue;
    try {
      safeResolveContent(file);
      pages.push({ id: fileToId(file), title, file });
    } catch {
      // Ignore unsafe summary entries.
    }
  }

  if (pages.length) return pages;

  const files = (await fs.readdir(CONTENT_DIR))
    .filter((file) => file.endsWith(".md") && file !== "SUMMARY.md")
    .sort();
  return files.map((file) => ({ id: fileToId(file), title: fileToId(file), file }));
}

async function getPageById(id) {
  const pages = await readPages();
  const page = pages.find((item) => item.id === id);
  if (!page) return null;
  const markdown = await fs.readFile(safeResolveContent(page.file), "utf8");
  return { page, markdown };
}

function slugify(value) {
  const base = String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9а-яё]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || `page-${Date.now()}`;
}

async function appendToSummary(title, file) {
  const summaryPath = safeResolveContent("SUMMARY.md");
  let summary = "";
  try {
    summary = await fs.readFile(summaryPath, "utf8");
  } catch {
    summary = "# Summary\n";
  }
  if (!summary.endsWith("\n")) summary += "\n";
  summary += `* [${title}](${file})\n`;
  await fs.writeFile(summaryPath, summary);
}

async function removeFromSummary(file) {
  const summaryPath = safeResolveContent("SUMMARY.md");
  const summary = await fs.readFile(summaryPath, "utf8");
  const next = summary
    .split("\n")
    .filter((line) => !line.includes(`](${file})`))
    .join("\n");
  await fs.writeFile(summaryPath, next.endsWith("\n") ? next : `${next}\n`);
}

async function updateSummaryTitle(file, title) {
  const summaryPath = safeResolveContent("SUMMARY.md");
  const summary = await fs.readFile(summaryPath, "utf8");
  const escapedFile = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(\\*\\s+\\[)([^\\]]+)(\\]\\(${escapedFile}\\))`);
  const next = summary.replace(pattern, `$1${title}$3`);
  await fs.writeFile(summaryPath, next);
}

async function serveStatic(req, res, pathname) {
  const file = path.resolve(PUBLIC_DIR, pathname.replace(/^\/assets\//, ""));
  if (!file.startsWith(PUBLIC_DIR)) return json(res, 404, { error: "Not found" });
  try {
    const data = await fs.readFile(file);
    const ext = path.extname(file);
    const type = ext === ".css" ? "text/css; charset=utf-8" : ext === ".js" ? "text/javascript; charset=utf-8" : "application/octet-stream";
    res.writeHead(200, { "content-type": type });
    res.end(data);
  } catch {
    json(res, 404, { error: "Not found" });
  }
}

function loginPage() {
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>WestAuto Academy - вход</title>
  <link rel="stylesheet" href="/assets/styles.css">
</head>
<body class="login-body">
  <main class="login-card">
    <div class="login-mark">WestAuto Academy</div>
    <h1>Закрытая база обучения</h1>
    <p>Войдите, чтобы открыть материалы для менеджеров.</p>
    <form id="loginForm">
      <label>Логин<input name="username" autocomplete="username" required></label>
      <label>Пароль<input name="password" type="password" autocomplete="current-password" required></label>
      <button type="submit">Войти</button>
      <div id="loginError" class="form-error"></div>
    </form>
  </main>
  <script>
    document.getElementById("loginForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") })
      });
      if (res.ok) location.href = "/";
      else document.getElementById("loginError").textContent = "Неверный логин или пароль";
    });
  </script>
</body>
</html>`;
}

function appPage() {
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>WestAuto Academy</title>
  <link rel="stylesheet" href="/assets/styles.css">
</head>
<body>
  <div id="app" class="app-shell"></div>
  <script src="/assets/app.js"></script>
</body>
</html>`;
}

function requireAuth(req, res) {
  const session = currentSession(req);
  if (!session) {
    if ((req.url || "").startsWith("/api/")) json(res, 401, { error: "Unauthorized" });
    else redirect(res, "/login");
    return null;
  }
  return session.user;
}

function requireAdmin(req, res) {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (user.role !== "admin") {
    json(res, 403, { error: "Admin only" });
    return null;
  }
  return user;
}

async function handleApi(req, res, pathname) {
  if (pathname === "/api/login" && req.method === "POST") {
    const body = await readBody(req);
    const payload = await readUsers();
    const user = payload.users.find((item) => item.username === body.username);
    if (!user || !verifyPassword(body.password || "", user)) {
      return json(res, 401, { error: "Invalid credentials" });
    }
    setSession(res, user);
    return json(res, 200, { ok: true, user: { id: user.id, username: user.username, role: user.role } });
  }

  if (pathname === "/api/logout" && req.method === "POST") {
    clearSession(req, res);
    return json(res, 200, { ok: true });
  }

  const user = requireAuth(req, res);
  if (!user) return;

  if (pathname === "/api/me" && req.method === "GET") {
    return json(res, 200, { user });
  }

  if (pathname === "/api/pages" && req.method === "GET") {
    return json(res, 200, { pages: await readPages() });
  }

  if (pathname === "/api/pages" && req.method === "POST") {
    if (!requireAdmin(req, res)) return;
    const body = await readBody(req);
    const title = String(body.title || "").trim();
    if (!title) return json(res, 400, { error: "Title required" });
    const slug = slugify(body.slug || title);
    const file = `${slug}.md`;
    const target = safeResolveContent(file);
    if (fss.existsSync(target)) return json(res, 409, { error: "Page already exists" });
    const markdown = String(body.markdown || `# ${title}\n\nНовая страница.\n`);
    await fs.writeFile(target, markdown);
    await appendToSummary(title, file);
    return json(res, 201, { page: { id: slug, title, file } });
  }

  if (pathname.startsWith("/api/page/")) {
    const id = decodeURIComponent(pathname.replace("/api/page/", ""));
    const found = await getPageById(id);
    if (!found) return json(res, 404, { error: "Page not found" });

    if (req.method === "GET") {
      return json(res, 200, {
        page: found.page,
        markdown: found.markdown,
        html: renderMarkdown(found.markdown)
      });
    }

    if (req.method === "PUT") {
      if (!requireAdmin(req, res)) return;
      const body = await readBody(req);
      const title = String(body.title || "").trim();
      if (title) {
        await updateSummaryTitle(found.page.file, title);
      }
      await fs.writeFile(safeResolveContent(found.page.file), String(body.markdown || ""));
      return json(res, 200, { ok: true });
    }

    if (req.method === "DELETE") {
      if (!requireAdmin(req, res)) return;
      if (found.page.file === "README.md") return json(res, 400, { error: "Cannot delete start page" });
      await fs.unlink(safeResolveContent(found.page.file));
      await removeFromSummary(found.page.file);
      return json(res, 200, { ok: true });
    }
  }

  if (pathname === "/api/search" && req.method === "GET") {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const query = (url.searchParams.get("q") || "").trim().toLowerCase();
    if (!query) return json(res, 200, { results: [] });
    const pages = await readPages();
    const results = [];
    for (const page of pages) {
      const markdown = await fs.readFile(safeResolveContent(page.file), "utf8");
      const haystack = `${page.title}\n${markdown}`.toLowerCase();
      const index = haystack.indexOf(query);
      if (index === -1) continue;
      const plain = markdown.replace(/[#>*_`[\]()|-]/g, " ").replace(/\s+/g, " ");
      const plainLower = plain.toLowerCase();
      const plainIndex = plainLower.indexOf(query);
      const snippetStart = Math.max(0, plainIndex - 80);
      results.push({
        id: page.id,
        title: page.title,
        snippet: plain.slice(snippetStart, snippetStart + 180).trim()
      });
    }
    return json(res, 200, { results });
  }

  if (pathname === "/api/users" && req.method === "GET") {
    if (!requireAdmin(req, res)) return;
    const payload = await readUsers();
    return json(res, 200, {
      users: payload.users.map(({ hash, salt, iterations, ...safe }) => safe)
    });
  }

  if (pathname === "/api/users" && req.method === "POST") {
    if (!requireAdmin(req, res)) return;
    const body = await readBody(req);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const role = body.role === "admin" ? "admin" : "viewer";
    if (!username || password.length < 8) return json(res, 400, { error: "Username and password 8+ chars required" });
    const payload = await readUsers();
    if (payload.users.some((item) => item.username === username)) return json(res, 409, { error: "User exists" });
    payload.users.push({
      id: crypto.randomUUID(),
      username,
      role,
      ...hashPassword(password),
      createdAt: new Date().toISOString()
    });
    await writeUsers(payload);
    return json(res, 201, { ok: true });
  }

  if (pathname.startsWith("/api/users/") && req.method === "DELETE") {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = decodeURIComponent(pathname.replace("/api/users/", ""));
    if (id === admin.id) return json(res, 400, { error: "Cannot delete yourself" });
    const payload = await readUsers();
    payload.users = payload.users.filter((item) => item.id !== id);
    await writeUsers(payload);
    return json(res, 200, { ok: true });
  }

  if (pathname.startsWith("/api/users/") && req.method === "PATCH") {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = decodeURIComponent(pathname.replace("/api/users/", ""));
    const body = await readBody(req);
    const payload = await readUsers();
    const user = payload.users.find((item) => item.id === id);
    if (!user) return json(res, 404, { error: "User not found" });

    if (body.role) {
      const nextRole = body.role === "admin" ? "admin" : "viewer";
      if (id === admin.id && nextRole !== "admin") {
        return json(res, 400, { error: "Cannot remove your own admin role" });
      }
      user.role = nextRole;
    }

    if (body.password) {
      const password = String(body.password);
      if (password.length < 8) return json(res, 400, { error: "Password 8+ chars required" });
      Object.assign(user, hashPassword(password));
    }

    await writeUsers(payload);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: "Not found" });
}

async function requestHandler(req, res) {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname.startsWith("/assets/")) return serveStatic(req, res, pathname);
    if (pathname === "/login") {
      if (currentSession(req)) return redirect(res, "/");
      return html(res, 200, loginPage());
    }
    if (pathname.startsWith("/api/")) return handleApi(req, res, pathname);

    const user = requireAuth(req, res);
    if (!user) return;
    return html(res, 200, appPage());
  } catch (error) {
    console.error(error);
    return json(res, 500, { error: "Server error" });
  }
}

async function start() {
  await ensureUsers();
  const server = http.createServer(requestHandler);
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`WestAuto Academy running: http://127.0.0.1:${PORT}`);
    console.log(`Content directory: ${CONTENT_DIR}`);
  });
}

start();
