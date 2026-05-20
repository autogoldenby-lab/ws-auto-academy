const app = document.getElementById("app");

let state = {
  user: null,
  pages: [],
  current: null,
  markdown: "",
  searchTimer: null
};

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(options.headers || {})
    }
  });
  if (res.status === 401) {
    location.href = "/login";
    return null;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function pageIdFromPath() {
  const match = /^\/page\/([^/]+)/.exec(location.pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderShell() {
  const isAdmin = state.user?.role === "admin";
  app.innerHTML = `
    <aside class="sidebar" id="sidebar">
      <div class="brand">
        <div>
          <strong>WestAuto Academy</strong>
          <span>Закрытая база продаж</span>
        </div>
      </div>
      <div class="search">
        <input id="searchInput" placeholder="Поиск по базе">
        <div id="searchResults" class="search-results"></div>
      </div>
      <nav id="nav" class="nav"></nav>
    </aside>
    <main class="main">
      <header class="topbar">
        <button class="ghost mobile-only" id="menuBtn">Меню</button>
        <div class="crumb" id="crumb">Материалы</div>
        <div class="top-actions">
          ${isAdmin ? '<button class="ghost" id="newPageBtn">Новая страница</button><button class="ghost" id="usersBtn">Пользователи</button><button class="primary" id="editBtn">Редактировать</button>' : ""}
          <button class="ghost" id="logoutBtn">Выйти</button>
        </div>
      </header>
      <section class="content-wrap">
        <article id="reader" class="doc"></article>
        <section id="editor" class="editor hidden">
          <div class="editor-head">
            <div>
              <strong>Редактирование страницы</strong>
              <span>Изменения сохраняются в файлах GitBook</span>
            </div>
            <label class="title-edit">Название в меню<input id="pageTitleInput"></label>
          </div>
          <textarea id="markdownInput" spellcheck="false"></textarea>
          <div class="editor-actions">
            <button class="danger ghost" id="deletePageBtn">Удалить страницу</button>
            <span class="spacer"></span>
            <button class="ghost" id="cancelEditBtn">Отмена</button>
            <button class="primary" id="savePageBtn">Сохранить</button>
          </div>
        </section>
      </section>
    </main>
    <div id="modal" class="modal hidden"></div>
  `;

  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("menuBtn").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));
  document.getElementById("searchInput").addEventListener("input", onSearch);

  if (isAdmin) {
    document.getElementById("editBtn").addEventListener("click", openEditor);
    document.getElementById("savePageBtn").addEventListener("click", savePage);
    document.getElementById("cancelEditBtn").addEventListener("click", closeEditor);
    document.getElementById("deletePageBtn").addEventListener("click", deleteCurrentPage);
    document.getElementById("newPageBtn").addEventListener("click", newPage);
    document.getElementById("usersBtn").addEventListener("click", openUsers);
  }
}

function renderNav() {
  const nav = document.getElementById("nav");
  nav.innerHTML = state.pages.map((page) => `
    <a href="/page/${encodeURIComponent(page.id)}" data-id="${page.id}" class="${state.current?.id === page.id ? "active" : ""}">
      ${escapeHtml(page.title)}
    </a>
  `).join("");
  nav.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      loadPage(link.dataset.id, true);
      document.getElementById("sidebar").classList.remove("open");
    });
  });
}

async function loadPages() {
  const data = await api("/api/pages");
  state.pages = data.pages;
}

async function loadPage(id, push = false) {
  const pageId = id || state.pages[0]?.id;
  if (!pageId) return;
  const data = await api(`/api/page/${encodeURIComponent(pageId)}`);
  state.current = data.page;
  state.markdown = data.markdown;
  document.getElementById("reader").innerHTML = data.html;
  document.getElementById("crumb").textContent = data.page.title;
  closeEditor();
  renderNav();
  if (push) history.pushState({}, "", `/page/${encodeURIComponent(pageId)}`);
}

function openEditor() {
  if (!state.current) return;
  document.getElementById("reader").classList.add("hidden");
  document.getElementById("editor").classList.remove("hidden");
  document.getElementById("pageTitleInput").value = state.current.title;
  document.getElementById("markdownInput").value = state.markdown;
}

function closeEditor() {
  const editor = document.getElementById("editor");
  const reader = document.getElementById("reader");
  if (!editor || !reader) return;
  editor.classList.add("hidden");
  reader.classList.remove("hidden");
}

async function savePage() {
  const markdown = document.getElementById("markdownInput").value;
  const title = document.getElementById("pageTitleInput").value.trim();
  await api(`/api/page/${encodeURIComponent(state.current.id)}`, {
    method: "PUT",
    body: JSON.stringify({ markdown, title })
  });
  await loadPages();
  await loadPage(state.current.id);
}

async function deleteCurrentPage() {
  if (!state.current || state.current.file === "README.md") {
    alert("Стартовую страницу удалить нельзя.");
    return;
  }
  if (!confirm(`Удалить страницу "${state.current.title}"?`)) return;
  await api(`/api/page/${encodeURIComponent(state.current.id)}`, { method: "DELETE" });
  await loadPages();
  await loadPage(state.pages[0]?.id, true);
}

async function newPage() {
  const modal = document.getElementById("modal");
  modal.classList.remove("hidden");
  modal.innerHTML = `
    <div class="modal-card">
      <div class="modal-head">
        <h2>Новая страница</h2>
        <button class="ghost" id="closeModalBtn">Закрыть</button>
      </div>
      <form id="newPageForm" class="user-form">
        <input name="title" placeholder="Название в меню" required>
        <input name="slug" placeholder="Имя файла, например 13-training-cases">
        <textarea name="markdown" rows="10" placeholder="# Заголовок\\n\\nТекст страницы"></textarea>
        <button class="primary" type="submit">Создать страницу</button>
        <div class="form-error" id="newPageError"></div>
      </form>
    </div>
  `;
  document.getElementById("closeModalBtn").addEventListener("click", () => modal.classList.add("hidden"));
  document.getElementById("newPageForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") || "").trim();
    try {
      const data = await api("/api/pages", {
        method: "POST",
        body: JSON.stringify({
          title,
          slug: form.get("slug"),
          markdown: form.get("markdown") || `# ${title}\\n\\nНовая страница.`
        })
      });
      modal.classList.add("hidden");
      await loadPages();
      await loadPage(data.page.id, true);
      openEditor();
    } catch (error) {
      document.getElementById("newPageError").textContent = error.message;
    }
  });
}

async function onSearch(event) {
  clearTimeout(state.searchTimer);
  const query = event.target.value.trim();
  const box = document.getElementById("searchResults");
  if (!query) {
    box.innerHTML = "";
    box.classList.remove("open");
    return;
  }
  state.searchTimer = setTimeout(async () => {
    const data = await api(`/api/search?q=${encodeURIComponent(query)}`);
    box.classList.add("open");
    box.innerHTML = data.results.length
      ? data.results.map((item) => `
        <button data-id="${item.id}">
          <strong>${escapeHtml(item.title)}</strong>
          <span>${escapeHtml(item.snippet || "")}</span>
        </button>
      `).join("")
      : `<div class="empty-search">Ничего не найдено</div>`;
    box.querySelectorAll("button").forEach((button) => {
      button.addEventListener("click", () => {
        document.getElementById("searchInput").value = "";
        box.innerHTML = "";
        box.classList.remove("open");
        loadPage(button.dataset.id, true);
      });
    });
  }, 180);
}

async function openUsers() {
  const modal = document.getElementById("modal");
  modal.classList.remove("hidden");
  modal.innerHTML = `
    <div class="modal-card">
      <div class="modal-head">
        <h2>Пользователи</h2>
        <button class="ghost" id="closeModalBtn">Закрыть</button>
      </div>
      <div id="usersList" class="users-list"></div>
      <form id="userForm" class="user-form">
        <h3>Добавить доступ</h3>
        <input name="username" placeholder="Логин" required>
        <input name="password" placeholder="Пароль, минимум 8 символов" type="password" required>
        <select name="role">
          <option value="viewer">viewer: только чтение</option>
          <option value="admin">admin: чтение и редактирование</option>
        </select>
        <button class="primary" type="submit">Добавить</button>
        <div class="form-error" id="userError"></div>
      </form>
    </div>
  `;
  document.getElementById("closeModalBtn").addEventListener("click", () => modal.classList.add("hidden"));
  document.getElementById("userForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/users", {
        method: "POST",
        body: JSON.stringify({
          username: form.get("username"),
          password: form.get("password"),
          role: form.get("role")
        })
      });
      event.currentTarget.reset();
      await renderUsers();
    } catch (error) {
      document.getElementById("userError").textContent = error.message;
    }
  });
  await renderUsers();
}

async function renderUsers() {
  const data = await api("/api/users");
  const list = document.getElementById("usersList");
  list.innerHTML = data.users.map((user) => `
    <div class="user-row">
      <div>
        <strong>${escapeHtml(user.username)}</strong>
        <span>${escapeHtml(user.role)} · ${new Date(user.createdAt).toLocaleDateString("ru-RU")}</span>
      </div>
      <div class="user-actions">
        <button class="ghost" data-reset="${user.id}">Сбросить пароль</button>
        ${user.id === state.user.id ? "" : `<button class="ghost" data-role="${user.id}" data-next-role="${user.role === "admin" ? "viewer" : "admin"}">${user.role === "admin" ? "Сделать viewer" : "Сделать admin"}</button><button class="danger ghost" data-id="${user.id}">Удалить</button>`}
      </div>
    </div>
  `).join("");
  list.querySelectorAll("button[data-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Удалить пользователя?")) return;
      await api(`/api/users/${encodeURIComponent(button.dataset.id)}`, { method: "DELETE" });
      await renderUsers();
    });
  });
  list.querySelectorAll("button[data-role]").forEach((button) => {
    button.addEventListener("click", async () => {
      await api(`/api/users/${encodeURIComponent(button.dataset.role)}`, {
        method: "PATCH",
        body: JSON.stringify({ role: button.dataset.nextRole })
      });
      await renderUsers();
    });
  });
  list.querySelectorAll("button[data-reset]").forEach((button) => {
    button.addEventListener("click", async () => {
      const password = prompt("Новый пароль, минимум 8 символов");
      if (!password) return;
      await api(`/api/users/${encodeURIComponent(button.dataset.reset)}`, {
        method: "PATCH",
        body: JSON.stringify({ password })
      });
      alert("Пароль обновлен");
    });
  });
}

async function logout() {
  await api("/api/logout", { method: "POST", body: "{}" });
  location.href = "/login";
}

async function init() {
  const me = await api("/api/me");
  state.user = me.user;
  renderShell();
  await loadPages();
  const target = pageIdFromPath() || state.pages[0]?.id;
  renderNav();
  await loadPage(target);
}

window.addEventListener("popstate", () => loadPage(pageIdFromPath() || state.pages[0]?.id));
init().catch((error) => {
  app.innerHTML = `<div class="fatal"><h1>Ошибка</h1><p>${escapeHtml(error.message)}</p></div>`;
});
