/* 潮汐清单 · browser application (no framework, no runtime dependencies) */

const $ = (id) => document.getElementById(id);

const els = {
  loadingView: $("loading-view"),
  loadingStatus: $("loading-status"),
  bootRetry: $("boot-retry"),
  authView: $("auth-view"),
  authTitle: $("auth-title"),
  authSubtitle: $("auth-subtitle"),
  authTabs: [...document.querySelectorAll(".auth-tab")],
  authForm: $("auth-form"),
  email: $("email"),
  password: $("password"),
  confirmPassword: $("confirm-password"),
  confirmField: $("confirm-field"),
  passwordHint: $("password-hint"),
  passwordToggles: [...document.querySelectorAll(".password-toggle")],
  authMessage: $("auth-message"),
  authSubmit: $("auth-submit"),
  authSubmitLabel: $("auth-submit-label"),
  todoView: $("todo-view"),
  userAvatar: $("user-avatar"),
  userEmail: $("user-email"),
  logoutButton: $("logout-button"),
  todayKicker: $("today-kicker"),
  todayHeading: $("today-heading"),
  todaySubheading: $("today-subheading"),
  progressCard: document.querySelector(".progress-card"),
  remainingCount: $("remaining-count"),
  progressCaption: $("progress-caption"),
  progressRing: $("progress-ring"),
  progressPercent: $("progress-percent"),
  addForm: $("add-form"),
  taskInput: $("task-input"),
  addButton: $("add-button"),
  taskError: $("task-error"),
  tasksRegion: $("tasks-region"),
  tasksLoading: $("tasks-loading"),
  listError: $("list-error"),
  listErrorText: $("list-error-text"),
  retryButton: $("retry-button"),
  tasksReady: $("tasks-ready"),
  emptyState: $("empty-state"),
  taskGroups: $("task-groups"),
  activeGroup: $("active-group"),
  doneGroup: $("done-group"),
  activeCount: $("active-count"),
  doneCount: $("done-count"),
  activeList: $("active-list"),
  doneList: $("done-list"),
  cloudState: $("cloud-state"),
  cloudText: $("cloud-text"),
  brandDate: $("brand-date"),
  brandWeekday: $("brand-weekday"),
  toast: $("toast"),
  toastMessage: $("toast-message"),
  toastAction: $("toast-action"),
  liveRegion: $("live-region"),
  taskTemplate: $("task-template"),
};

const DEFAULT_TITLE = "潮汐清单 · 把今天轻轻收好";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u;
const MAX_TASK_LENGTH = 120;
const MAX_PASSWORD_LENGTH = 128;
const MIN_PASSWORD_LENGTH = 8;

const state = {
  user: null,
  epoch: 0,
  authMode: "login",
  authPending: false,
  tasks: [],
  date: "",
  loaded: false,
  loadingTodos: false,
  loadSeq: 0,
  addPending: false,
  loggingOut: false,
  pendingIds: new Set(),
  animateId: null,
  toast: null,
  toastTimer: null,
  toastHideTimer: null,
  toastGeneration: 0,
  liveTimer: null,
  visibilityTimer: null,
};

class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields || null;
  }
}

async function api(path, { method = "GET", body } = {}) {
  const init = {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(16000),
  };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "网络好像起了点雾，请稍后再试。");
  }

  let payload = null;
  if (response.status !== 204) {
    try {
      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("application/json")) payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const info = payload?.error || {};
    const fallback =
      response.status >= 500
        ? "云端暂时开小差了，请稍后再试。"
        : "请求没有成功，请稍后再试。";
    throw new ApiError(
      response.status,
      info.code || "REQUEST_FAILED",
      info.message || fallback,
      info.fields,
    );
  }
  if (response.status !== 204 && payload === null) {
    throw new ApiError(502, "BAD_RESPONSE", "云端回了一句听不懂的话，请再试一次。");
  }
  return payload;
}

/* --------------------------------------------------------------------------
   Dates (the product's "today" is always the China Standard Time day)
   -------------------------------------------------------------------------- */

const dayKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const dayLabelFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "numeric",
  day: "numeric",
  weekday: "long",
});

function shanghaiDayKey(date = new Date()) {
  const values = Object.fromEntries(
    dayKeyFormatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function updateDateLabels() {
  const values = Object.fromEntries(
    dayLabelFormatter.formatToParts(new Date()).map((part) => [part.type, part.value]),
  );
  const dateLabel = `${Number(values.month)}月${Number(values.day)}日`;
  const weekday = values.weekday || "";
  els.brandDate.textContent = dateLabel;
  els.brandWeekday.textContent = weekday;
  els.todayKicker.textContent = weekday ? `${dateLabel} · ${weekday}` : dateLabel;
}

/* --------------------------------------------------------------------------
   Small UI helpers
   -------------------------------------------------------------------------- */

function showView(name) {
  els.loadingView.hidden = name !== "loading";
  els.authView.hidden = name !== "auth";
  els.todoView.hidden = name !== "todo";
  if (name !== "loading") els.loadingView.setAttribute("aria-busy", "false");
}

function announce(message) {
  window.clearTimeout(state.liveTimer);
  els.liveRegion.textContent = "";
  state.liveTimer = window.setTimeout(() => {
    els.liveRegion.textContent = message;
  }, 30);
}

function summarize() {
  const total = state.tasks.length;
  const completed = state.tasks.filter((task) => task.completed).length;
  return { total, completed, remaining: total - completed };
}

function setCloud(status) {
  const labels = {
    syncing: "正在同步…",
    synced: "已同步云端",
    error: "同步遇到点问题",
  };
  els.cloudState.dataset.state = status;
  els.cloudText.textContent = labels[status] || labels.synced;
}

function shorten(text, limit = 18) {
  const characters = Array.from(text);
  return characters.length > limit ? `${characters.slice(0, limit).join("")}…` : text;
}

/* --------------------------------------------------------------------------
   Toast + undo
   -------------------------------------------------------------------------- */

function clearToast() {
  window.clearTimeout(state.toastTimer);
  window.clearTimeout(state.toastHideTimer);
  state.toastTimer = null;
  state.toastHideTimer = null;
  state.toastGeneration += 1;
  state.toast = null;
  els.toast.classList.remove("is-visible", "has-action");
  els.toast.hidden = true;
  els.toastAction.hidden = true;
  els.toastAction.disabled = false;
  els.toastAction.onclick = null;
}

function hideToast(generation = state.toastGeneration) {
  if (generation !== state.toastGeneration) return;
  window.clearTimeout(state.toastTimer);
  state.toast = null;
  els.toast.classList.remove("is-visible");
  state.toastHideTimer = window.setTimeout(() => {
    if (generation === state.toastGeneration) els.toast.hidden = true;
  }, 220);
}

function showToast(message, { type = "info", actionLabel = "", onAction = null, duration = 5200 } = {}) {
  window.clearTimeout(state.toastTimer);
  window.clearTimeout(state.toastHideTimer);
  const generation = ++state.toastGeneration;
  state.toast = { onAction, generation };

  els.toastMessage.textContent = message;
  els.toast.dataset.type = type;
  els.toast.setAttribute("role", type === "error" ? "alert" : "status");

  if (actionLabel && typeof onAction === "function") {
    els.toastAction.textContent = actionLabel;
    els.toastAction.disabled = false;
    els.toastAction.hidden = false;
    els.toast.classList.add("has-action");
  } else {
    els.toastAction.hidden = true;
    els.toastAction.onclick = null;
    els.toast.classList.remove("has-action");
  }

  els.toast.hidden = false;
  els.toast.classList.remove("is-visible");
  // Restart the enter transition when a second toast replaces the first.
  void els.toast.offsetWidth;
  els.toast.classList.add("is-visible");

  state.toastTimer = window.setTimeout(() => hideToast(generation), duration);
}

function showUndoToast(task) {
  showToast(`已删除「${shorten(task.text)}」`, {
    duration: 6500,
    actionLabel: "撤销",
    onAction: () => undoDelete(task.id),
  });
}

/* --------------------------------------------------------------------------
   Authentication UI
   -------------------------------------------------------------------------- */

function setAuthFieldError(name, message) {
  const fieldMap = {
    email: { input: els.email, field: document.getElementById("email-field"), error: $("email-error") },
    password: { input: els.password, field: document.getElementById("password-field"), error: $("password-error") },
    "confirm-password": {
      input: els.confirmPassword,
      field: els.confirmField,
      error: $("confirm-error"),
    },
  };
  const target = fieldMap[name];
  if (!target) return;
  const hasError = Boolean(message);
  target.field.classList.toggle("has-error", hasError);
  target.error.textContent = message || "";
  target.error.hidden = !hasError;
  if (hasError) target.input.setAttribute("aria-invalid", "true");
  else target.input.removeAttribute("aria-invalid");
}

function setAuthMessage(message) {
  els.authMessage.textContent = message || "";
  els.authMessage.hidden = !message;
}

function clearAuthErrors() {
  setAuthFieldError("email", "");
  setAuthFieldError("password", "");
  setAuthFieldError("confirm-password", "");
  setAuthMessage("");
}

function resetPasswordVisibility() {
  for (const button of els.passwordToggles) {
    const input = $(button.dataset.passwordTarget);
    if (input) input.type = "password";
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", button.dataset.labelShow);
  }
}

function updateAuthSubmitLabel() {
  const busy = state.authPending;
  if (busy) {
    els.authSubmitLabel.textContent = state.authMode === "login" ? "正在登录…" : "正在创建账号…";
  } else {
    els.authSubmitLabel.textContent = state.authMode === "login" ? "进入今天" : "创建账号并开始";
  }
}

function setAuthBusy(busy) {
  els.authSubmit.disabled = busy;
  els.authSubmit.classList.toggle("is-loading", busy);
  els.authSubmit.setAttribute("aria-busy", String(busy));
  for (const tab of els.authTabs) tab.disabled = busy;
  updateAuthSubmitLabel();
}

function setAuthMode(mode, { resetFields = true } = {}) {
  state.authMode = mode === "register" ? "register" : "login";
  const isRegister = state.authMode === "register";
  for (const tab of els.authTabs) {
    tab.setAttribute("aria-pressed", String(tab.dataset.authMode === state.authMode));
  }
  els.authTitle.textContent = isRegister ? "从今天开始。" : "欢迎回来。";
  els.authSubtitle.textContent = isRegister
    ? "创建账号，把今天想完成的小事留在这里。"
    : "登录后，你的今日清单会在云端等你。";
  els.passwordHint.textContent = isRegister
    ? "至少 8 位字符，给账号加一把稳一点的锁。"
    : "输入注册时设置的密码。";
  els.password.placeholder = isRegister ? "至少 8 位字符" : "输入你的密码";
  els.password.autocomplete = isRegister ? "new-password" : "current-password";
  els.confirmField.hidden = !isRegister;
  els.confirmPassword.disabled = !isRegister;
  if (resetFields) {
    els.password.value = "";
    els.confirmPassword.value = "";
    resetPasswordVisibility();
    clearAuthErrors();
  }
  updateAuthSubmitLabel();
}

function showAuth(mode = "login", { message = "" } = {}) {
  showView("auth");
  state.authPending = false;
  setAuthBusy(false);
  setAuthMode(mode);
  if (message) setAuthMessage(message);
}

function resetSignedInState() {
  state.epoch += 1;
  state.loadSeq += 1;
  window.clearTimeout(state.visibilityTimer);
  state.visibilityTimer = null;
  state.user = null;
  state.tasks = [];
  state.date = "";
  state.loaded = false;
  state.loadingTodos = false;
  state.addPending = false;
  state.loggingOut = false;
  state.pendingIds.clear();
  state.animateId = null;
  state.authPending = false;
  clearToast();
  clearTaskError();
  window.clearTimeout(state.liveTimer);
  els.taskInput.value = "";
  els.taskInput.readOnly = false;
  els.addButton.disabled = false;
  els.addButton.classList.remove("is-loading");
  els.addButton.setAttribute("aria-busy", "false");
  els.logoutButton.disabled = false;
  els.userAvatar.textContent = "";
  els.userEmail.textContent = "";
  els.userEmail.removeAttribute("title");
  document.title = DEFAULT_TITLE;
}

function handleSessionExpired(epoch) {
  if (epoch !== state.epoch || !state.user) return;
  const email = state.user.email;
  resetSignedInState();
  els.email.value = email;
  showAuth("login", { message: "登录状态已过期，请重新登录。你的清单还在云端。" });
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  if (state.authPending) return;
  clearAuthErrors();

  const mode = state.authMode;
  const isRegister = mode === "register";
  const email = els.email.value.trim().toLowerCase();
  const password = els.password.value;
  const confirmation = els.confirmPassword.value;
  let firstInvalid = null;

  const flag = (name, message) => {
    setAuthFieldError(name, message);
    if (!firstInvalid) firstInvalid = $(name === "confirm-password" ? "confirm-password" : name);
  };

  if (!email) flag("email", "请先填写邮箱。");
  else if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    flag("email", "邮箱格式好像不太对，再检查一下。");
  }

  if (!password) flag("password", "请填写密码。");
  else if (password.length < MIN_PASSWORD_LENGTH && isRegister) {
    flag("password", `密码至少需要 ${MIN_PASSWORD_LENGTH} 位字符。`);
  } else if (password.length > MAX_PASSWORD_LENGTH) {
    flag("password", `密码请控制在 ${MAX_PASSWORD_LENGTH} 位以内。`);
  }

  if (isRegister) {
    if (!confirmation) flag("confirm-password", "再输入一次密码，确认没有打错。");
    else if (confirmation !== password) flag("confirm-password", "两次输入的密码不一样。");
  }

  if (firstInvalid) {
    firstInvalid.focus();
    return;
  }

  state.authPending = true;
  setAuthBusy(true);
  try {
    const data = await api(isRegister ? "/api/auth/register" : "/api/auth/login", {
      method: "POST",
      body: { email, password },
    });
    els.authForm.reset();
    resetPasswordVisibility();
    clearAuthErrors();
    state.authPending = false;
    setAuthBusy(false);
    await enterApp(data.user);
  } catch (error) {
    if (!(error instanceof ApiError)) {
      setAuthMessage("刚刚走神了一下，请再试一次。");
      return;
    }
    if (error.fields) {
      const order = ["email", "password", "confirm-password"];
      let focused = false;
      for (const name of order) {
        if (error.fields[name]) {
          setAuthFieldError(name, error.fields[name]);
          if (!focused) {
            const input = $(
              name === "confirm-password" ? "confirm-password" : name,
            );
            input?.focus();
            focused = true;
          }
        }
      }
      if (!focused) setAuthMessage(error.message);
    } else {
      setAuthMessage(error.message);
    }
  } finally {
    if (state.authPending) {
      state.authPending = false;
      setAuthBusy(false);
    }
  }
}

async function handleLogout() {
  if (state.loggingOut || !state.user) return;
  const epoch = state.epoch;
  const email = state.user.email;
  state.loggingOut = true;
  els.logoutButton.disabled = true;
  try {
    await api("/api/auth/logout", { method: "POST" });
    if (epoch !== state.epoch) return;
    resetSignedInState();
    els.email.value = email;
    showAuth("login");
    showToast("已退出，云端清单还在等你。", { duration: 3000 });
  } catch (error) {
    if (epoch !== state.epoch) return;
    state.loggingOut = false;
    els.logoutButton.disabled = false;
    showToast(error.message || "暂时没能退出，请稍后再试。", { type: "error" });
  }
}

/* --------------------------------------------------------------------------
   Todo rendering
   -------------------------------------------------------------------------- */

function renderSummary() {
  const { total, completed, remaining } = summarize();
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);

  els.remainingCount.textContent = String(remaining);
  els.progressCaption.textContent = `已完成 ${completed} / ${total}`;
  els.progressPercent.textContent = `${percent}%`;
  els.progressRing.setAttribute("stroke-dashoffset", String(100 - percent));
  els.progressCard.setAttribute(
    "aria-label",
    `今日进度：已完成 ${completed} / ${total}，还剩 ${remaining} 件小事`,
  );

  if (!state.loaded) {
    document.title = DEFAULT_TITLE;
    return;
  }

  if (total === 0) {
    els.todayHeading.textContent = "今天，想完成什么？";
    els.todaySubheading.textContent = "只写下今天真正重要的小事，剩下的交给时间。";
  } else if (remaining === 0) {
    els.todayHeading.textContent = "今天都完成啦。";
    els.todaySubheading.textContent = "清单已经清空，去吹吹风吧。";
  } else {
    els.todayHeading.textContent = "今天，慢慢来。";
    els.todaySubheading.textContent = "不用着急，一件一件把今天收好。";
  }
  document.title =
    total > 0 && remaining > 0
      ? `(${remaining}) 潮汐清单 · 把今天轻轻收好`
      : DEFAULT_TITLE;
}

function buildTaskItem(task) {
  const item = els.taskTemplate.content.firstElementChild.cloneNode(true);
  item.dataset.id = task.id;
  const pending = state.pendingIds.has(task.id);
  item.classList.toggle("is-pending", pending);
  if (task.id === state.animateId) item.classList.add("is-new");

  const checkbox = item.querySelector(".task-checkbox");
  checkbox.checked = Boolean(task.completed);
  checkbox.setAttribute(
    "aria-label",
    task.completed
      ? `把“${task.text}”恢复为未完成`
      : `把“${task.text}”标记为已完成`,
  );
  if (pending) checkbox.setAttribute("aria-disabled", "true");

  item.querySelector(".task-text").textContent = task.text;

  const deleteButton = item.querySelector(".task-delete");
  deleteButton.setAttribute("aria-label", `删除待办：${task.text}`);
  deleteButton.disabled = pending;
  return item;
}

function fillTaskList(list, tasks) {
  const fragment = document.createDocumentFragment();
  for (const task of tasks) fragment.appendChild(buildTaskItem(task));
  list.replaceChildren(fragment);
}

function renderTasks() {
  if (!state.loaded) {
    els.tasksReady.hidden = true;
    return;
  }

  // Re-rendering the list should not steal keyboard focus from a task toggle.
  const focused = document.activeElement;
  const refocusId =
    focused && focused.classList?.contains("task-checkbox")
      ? focused.closest(".task-item")?.dataset.id || null
      : null;

  const active = state.tasks.filter((task) => !task.completed);
  const done = state.tasks.filter((task) => task.completed);

  els.tasksReady.hidden = false;
  els.emptyState.hidden = state.tasks.length !== 0;
  els.taskGroups.hidden = state.tasks.length === 0;
  els.activeGroup.hidden = active.length === 0;
  els.doneGroup.hidden = done.length === 0;
  els.activeCount.textContent = String(active.length);
  els.doneCount.textContent = String(done.length);
  fillTaskList(els.activeList, active);
  fillTaskList(els.doneList, done);
  state.animateId = null;

  if (refocusId) {
    const next = els.todoView.querySelector(
      `.task-item[data-id="${refocusId}"] .task-checkbox`,
    );
    if (next) next.focus({ preventScroll: true });
  }
}

function renderAll() {
  renderSummary();
  renderTasks();
}

function showTaskPanel(mode, message = "") {
  if (mode === "loading") {
    els.tasksLoading.hidden = false;
    els.listError.hidden = true;
    els.tasksReady.hidden = true;
    els.tasksRegion.setAttribute("aria-busy", "true");
  } else if (mode === "error") {
    els.tasksLoading.hidden = true;
    els.listError.hidden = false;
    els.tasksReady.hidden = true;
    els.listErrorText.textContent = message || "网络好像起了点雾，请稍后再试。";
    els.tasksRegion.setAttribute("aria-busy", "false");
  } else {
    els.tasksLoading.hidden = true;
    els.listError.hidden = true;
    els.tasksRegion.setAttribute("aria-busy", "false");
  }
}

async function enterApp(user) {
  state.epoch += 1;
  state.loadSeq += 1;
  window.clearTimeout(state.visibilityTimer);
  state.visibilityTimer = null;
  state.user = user;
  state.tasks = [];
  state.date = "";
  state.loaded = false;
  state.loadingTodos = false;
  state.addPending = false;
  state.loggingOut = false;
  state.pendingIds.clear();
  state.animateId = null;

  els.userEmail.textContent = user.email;
  els.userEmail.title = user.email;
  els.userAvatar.textContent = (user.email.trim()[0] || "·").toUpperCase();
  els.logoutButton.disabled = false;
  els.taskInput.value = "";
  els.taskInput.readOnly = false;
  els.addButton.disabled = false;
  els.addButton.classList.remove("is-loading");
  els.addButton.setAttribute("aria-busy", "false");
  els.addForm.setAttribute("aria-busy", "false");
  clearTaskError();
  clearToast();
  updateDateLabels();
  showView("todo");
  showTaskPanel("loading");
  renderSummary();
  setCloud("syncing");
  await loadTodos({ showLoading: true });
}

async function loadTodos({ showLoading = !state.loaded } = {}) {
  if (!state.user || state.loadingTodos) return;
  const epoch = state.epoch;
  const sequence = ++state.loadSeq;
  state.loadingTodos = true;
  if (showLoading) showTaskPanel("loading");
  setCloud("syncing");

  try {
    const data = await api("/api/todos");
    if (epoch !== state.epoch || sequence !== state.loadSeq) return;
    state.date = data.date;
    state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
    state.loaded = true;
    state.pendingIds.clear();
    showTaskPanel("ready");
    renderAll();
    setCloud("synced");
  } catch (error) {
    if (epoch !== state.epoch || sequence !== state.loadSeq) return;
    if (error.status === 401) {
      handleSessionExpired(epoch);
      return;
    }
    setCloud("error");
    if (!state.loaded || showLoading) {
      showTaskPanel("error", error.message);
    } else {
      showToast(error.message || "暂时没能同步云端，稍后再试试。", { type: "error" });
    }
  } finally {
    if (epoch === state.epoch && sequence === state.loadSeq) {
      state.loadingTodos = false;
    }
  }
}

/* --------------------------------------------------------------------------
   Adding, completing, deleting and restoring
   -------------------------------------------------------------------------- */

function cleanTaskText(value) {
  return String(value)
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .replace(/\s+/gu, " ")
    .replace(/^[\s\u200b\u2060\ufeff]+|[\s\u200b\u2060\ufeff]+$/gu, "")
    .trim();
}

function isBlankText(text) {
  return text.replace(/[\s\u200b-\u200d\u2060\ufeff]/gu, "") === "";
}

function showTaskError(message) {
  els.taskError.textContent = message;
  els.taskError.hidden = false;
  els.addForm.classList.add("has-error");
  els.taskInput.setAttribute("aria-invalid", "true");
}

function clearTaskError() {
  els.taskError.textContent = "";
  els.taskError.hidden = true;
  els.addForm.classList.remove("has-error");
  els.taskInput.removeAttribute("aria-invalid");
}

function setAddBusy(busy) {
  els.addButton.disabled = busy;
  els.taskInput.readOnly = busy;
  els.addButton.classList.toggle("is-loading", busy);
  els.addButton.setAttribute("aria-busy", String(busy));
  els.addForm.setAttribute("aria-busy", String(busy));
}

async function handleAddSubmit(event) {
  event.preventDefault();
  if (!state.user || state.addPending) return;
  clearTaskError();

  const text = cleanTaskText(els.taskInput.value);
  if (isBlankText(text)) {
    showTaskError("先写点什么，再把它放进今天吧。");
    els.taskInput.focus();
    return;
  }
  if (text.length > MAX_TASK_LENGTH) {
    showTaskError(`这件小事有点长，请控制在 ${MAX_TASK_LENGTH} 个字符以内。`);
    els.taskInput.focus();
    return;
  }

  const epoch = state.epoch;
  state.addPending = true;
  setAddBusy(true);
  setCloud("syncing");
  try {
    const data = await api("/api/todos", { method: "POST", body: { text } });
    if (epoch !== state.epoch) return;
    const task = data.task;
    state.tasks.push(task);
    state.animateId = task.id;
    els.taskInput.value = "";
    clearTaskError();
    renderAll();
    setCloud("synced");
    announce(`已加入：${task.text}。还剩 ${summarize().remaining} 件小事。`);
    els.taskInput.focus({ preventScroll: true });
  } catch (error) {
    if (epoch !== state.epoch) return;
    if (error.status === 401) {
      handleSessionExpired(epoch);
      return;
    }
    if (
      error.code === "TASK_REQUIRED" ||
      error.code === "TASK_TOO_LONG" ||
      error.code === "VALIDATION_ERROR"
    ) {
      showTaskError(error.message);
      setCloud("synced");
      els.taskInput.focus();
    } else {
      setCloud(error.status === 0 || error.status >= 500 ? "error" : "synced");
      showToast(error.message || "没能放进清单，请再试一次。", { type: "error" });
    }
  } finally {
    if (epoch === state.epoch) {
      state.addPending = false;
      setAddBusy(false);
    }
  }
}

async function handleToggle(taskId, completed) {
  if (!state.user) return;
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) return;
  if (state.pendingIds.has(taskId)) {
    renderTasks();
    return;
  }
  if (task.completed === completed) return;

  const epoch = state.epoch;
  const previous = task.completed;
  state.pendingIds.add(taskId);
  task.completed = completed;
  task.updatedAt = Date.now();
  setCloud("syncing");
  renderAll();

  try {
    const data = await api(`/api/todos/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: { completed },
    });
    if (epoch !== state.epoch) return;
    const current = state.tasks.find((item) => item.id === taskId);
    if (current) {
      current.completed = Boolean(data.task.completed);
      current.updatedAt = data.task.updatedAt;
    }
    setCloud("synced");
    if (current) {
      announce(
        current.completed
          ? `已完成：${current.text}。还剩 ${summarize().remaining} 件小事。`
          : `已恢复：${current.text}。还剩 ${summarize().remaining} 件小事。`,
      );
    }
  } catch (error) {
    if (epoch !== state.epoch) return;
    if (error.status === 401) {
      handleSessionExpired(epoch);
      return;
    }
    const current = state.tasks.find((item) => item.id === taskId);
    if (current) current.completed = previous;
    setCloud(error.status === 0 || error.status >= 500 ? "error" : "synced");
    showToast(error.message || "没能保存这次勾选，请再试一次。", { type: "error" });
  } finally {
    if (epoch === state.epoch) {
      state.pendingIds.delete(taskId);
      renderAll();
    }
  }
}

async function handleDelete(taskId) {
  if (!state.user || state.pendingIds.has(taskId)) return;
  const index = state.tasks.findIndex((task) => task.id === taskId);
  if (index < 0) return;
  const epoch = state.epoch;
  const [removed] = state.tasks.splice(index, 1);
  state.pendingIds.add(taskId);
  clearToast();
  setCloud("syncing");
  renderAll();

  try {
    await api(`/api/todos/${encodeURIComponent(taskId)}`, { method: "DELETE" });
    if (epoch !== state.epoch) return;
    state.pendingIds.delete(taskId);
    setCloud("synced");
    showUndoToast(removed);
    announce(`已删除：${removed.text}。还剩 ${summarize().remaining} 件小事。`);
  } catch (error) {
    if (epoch !== state.epoch) return;
    state.pendingIds.delete(taskId);
    if (error.status === 401) {
      handleSessionExpired(epoch);
      return;
    }
    if (!state.tasks.some((task) => task.id === taskId)) {
      state.tasks.splice(Math.min(index, state.tasks.length), 0, removed);
    }
    renderAll();
    setCloud(error.status === 0 || error.status >= 500 ? "error" : "synced");
    showToast(error.message || "这次删除没有成功，请再试一次。", { type: "error" });
  }
}

async function undoDelete(taskId) {
  if (!state.user || state.pendingIds.has(taskId)) return;
  const epoch = state.epoch;
  state.pendingIds.add(taskId);
  setCloud("syncing");

  let restored = null;
  try {
    const data = await api(`/api/todos/${encodeURIComponent(taskId)}/restore`, {
      method: "POST",
    });
    if (epoch !== state.epoch) return;
    restored = data.task;
    if (!state.tasks.some((task) => task.id === taskId)) state.tasks.push(restored);
    state.tasks.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  } catch (error) {
    if (epoch !== state.epoch) return;
    setCloud(error.status === 0 || error.status >= 500 ? "error" : "synced");
    if (error.status === 401) {
      handleSessionExpired(epoch);
      return;
    }
    showToast(error.message || "没能撤销，这条待办可能暂时回不来了。", { type: "error" });
  } finally {
    if (epoch === state.epoch) {
      state.pendingIds.delete(taskId);
      if (restored) {
        state.animateId = restored.id;
        renderAll();
        setCloud("synced");
        announce(`已恢复：${restored.text}。还剩 ${summarize().remaining} 件小事。`);
        clearToast();
      }
    }
  }
}

/* --------------------------------------------------------------------------
   Refresh / rollover
   -------------------------------------------------------------------------- */

async function refreshIfNeeded() {
  updateDateLabels();
  if (
    !state.user ||
    document.hidden ||
    state.loggingOut ||
    state.addPending ||
    state.pendingIds.size > 0 ||
    state.loadingTodos
  ) {
    return;
  }
  const dayChanged = state.loaded && state.date !== shanghaiDayKey();
  await loadTodos({ showLoading: !state.loaded || dayChanged });
}

function handleVisibilityChange() {
  window.clearTimeout(state.visibilityTimer);
  state.visibilityTimer = null;
  if (document.hidden) return;
  // A tiny pause avoids firing a refresh that would immediately be cancelled
  // by a quick tab switch or page reload.
  state.visibilityTimer = window.setTimeout(() => {
    state.visibilityTimer = null;
    if (!document.hidden) refreshIfNeeded();
  }, 140);
}

/* --------------------------------------------------------------------------
   Event wiring + boot
   -------------------------------------------------------------------------- */

function bindEvents() {
  for (const tab of els.authTabs) {
    tab.addEventListener("click", () => {
      if (state.authPending || tab.dataset.authMode === state.authMode) return;
      setAuthMode(tab.dataset.authMode);
    });
  }

  for (const button of els.passwordToggles) {
    button.addEventListener("click", () => {
      const input = $(button.dataset.passwordTarget);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.setAttribute("aria-pressed", String(show));
      button.setAttribute("aria-label", show ? button.dataset.labelHide : button.dataset.labelShow);
      input.focus({ preventScroll: true });
    });
  }

  const clearFieldOnInput = (input, name) => {
    input.addEventListener("input", () => {
      setAuthFieldError(name, "");
      setAuthMessage("");
    });
  };
  clearFieldOnInput(els.email, "email");
  clearFieldOnInput(els.password, "password");
  clearFieldOnInput(els.confirmPassword, "confirm-password");

  els.authForm.addEventListener("submit", handleAuthSubmit);
  els.logoutButton.addEventListener("click", handleLogout);

  els.taskInput.addEventListener("input", clearTaskError);
  els.addForm.addEventListener("submit", handleAddSubmit);

  els.todoView.addEventListener("click", (event) => {
    const suggestion = event.target.closest?.(".suggestion-chip");
    if (suggestion) {
      if (state.addPending || !suggestion.dataset.suggestion) return;
      els.taskInput.value = suggestion.dataset.suggestion;
      clearTaskError();
      els.taskInput.focus({ preventScroll: true });
      els.taskInput.setSelectionRange(
        els.taskInput.value.length,
        els.taskInput.value.length,
      );
      return;
    }
    const deleteButton = event.target.closest?.(".task-delete");
    if (deleteButton) {
      const id = deleteButton.closest(".task-item")?.dataset.id;
      if (id) handleDelete(id);
    }
  });

  els.todoView.addEventListener("change", (event) => {
    const checkbox = event.target.closest?.(".task-checkbox");
    if (!checkbox) return;
    const id = checkbox.closest(".task-item")?.dataset.id;
    if (id) handleToggle(id, checkbox.checked);
  });

  els.retryButton.addEventListener("click", () => loadTodos({ showLoading: true }));
  els.bootRetry.addEventListener("click", () => boot({ retry: true }));

  els.toastAction.addEventListener("click", () => {
    const action = state.toast?.onAction;
    if (typeof action !== "function") return;
    els.toastAction.disabled = true;
    action();
  });

  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.setInterval(() => {
    if (!document.hidden && state.user && state.loaded) {
      updateDateLabels();
      if (state.date !== shanghaiDayKey()) refreshIfNeeded();
    }
  }, 15000);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.toast) {
      const generation = state.toastGeneration;
      hideToast(generation);
    }
  });
}

async function boot({ retry = false } = {}) {
  showView("loading");
  els.loadingView.classList.remove("has-error");
  els.loadingView.setAttribute("aria-busy", "true");
  els.loadingStatus.textContent = retry ? "正在重新连接云端…" : "正在打捞今天的清单…";
  els.bootRetry.hidden = true;
  updateDateLabels();

  try {
    const data = await api("/api/auth/session");
    if (data?.user) {
      await enterApp(data.user);
    } else {
      state.user = null;
      state.loaded = false;
      showAuth("login");
    }
  } catch (error) {
    showView("loading");
    els.loadingView.classList.add("has-error");
    els.loadingView.setAttribute("aria-busy", "false");
    els.loadingStatus.textContent =
      error.status === 0
        ? "网络好像起了点雾，没能连上云端。"
        : "云端暂时没有回应，请稍后再试。";
    els.bootRetry.hidden = false;
  }
}

updateDateLabels();
bindEvents();
boot();
