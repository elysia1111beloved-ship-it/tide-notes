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
  todayTab: $("today-tab"),
  historyTab: $("history-tab"),
  todayPanel: $("today-panel"),
  historyPanel: $("history-panel"),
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
  overdueGroup: $("overdue-group"),
  overdueToggle: $("overdue-toggle"),
  overdueList: $("overdue-list"),
  overdueCount: $("overdue-count"),
  activeGroup: $("active-group"),
  doneGroup: $("done-group"),
  activeCount: $("active-count"),
  doneCount: $("done-count"),
  activeList: $("active-list"),
  doneList: $("done-list"),
  cloudState: $("cloud-state"),
  cloudText: $("cloud-text"),
  historyHeading: $("history-heading"),
  historyAvgRate: $("history-avg-rate"),
  historyOverallRate: $("history-overall-rate"),
  historyRecordedDays: $("history-recorded-days"),
  historyTotalTasks: $("history-total-tasks"),
  historyRegion: $("history-region"),
  historyLoading: $("history-loading"),
  historyError: $("history-error"),
  historyErrorText: $("history-error-text"),
  historyRetry: $("history-retry"),
  historyReady: $("history-ready"),
  historyEmpty: $("history-empty"),
  historyDays: $("history-days"),
  historyLoadMore: $("history-load-more"),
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
const MAX_REPLAYS = 5;
const HISTORY_PAGE_SIZE = 30;
const STORAGE_PREFIX = "tide.";

const defaultHistoryStats = () => ({
  recordedDays: 0,
  totalTasks: 0,
  completedTasks: 0,
  avgCompletionRate: 0,
  overallRate: 0,
});

const state = {
  user: null,
  epoch: 0,
  authMode: "login",
  authPending: false,
  view: "today",
  tasks: [],
  date: "",
  loaded: false,
  loadingTodos: false,
  refreshing: false,
  loadSeq: 0,
  addPending: false,
  loggingOut: false,
  overdueTasks: [],
  overdueExpanded: true,
  historyDays: [],
  historyStats: defaultHistoryStats(),
  historyLoaded: false,
  historyLoading: false,
  historyHasMore: false,
  historyBefore: null,
  historyError: "",
  pendingOps: [],
  syncing: false,
  syncError: false,
  cloudError: false,
  retryTimer: null,
  mutationSeq: 0,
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

const historyDateFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "UTC",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "long",
});

function shanghaiDayKey(date = new Date()) {
  const values = Object.fromEntries(
    dayKeyFormatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function formatHistoryDate(dayKey) {
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return dayKey;
  const values = Object.fromEntries(
    historyDateFormatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${Number(values.month)}月${Number(values.day)}日 · ${values.weekday || ""}`.trim();
}

function daysBetweenKeys(fromDayKey, toDayKey) {
  const from = Date.parse(`${fromDayKey}T00:00:00.000Z`);
  const to = Date.parse(`${toDayKey}T00:00:00.000Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.max(0, Math.round((to - from) / 86400000));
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
   Local cache (all keys are prefixed with tide.)
   -------------------------------------------------------------------------- */

function storageKey(name) {
  return `${STORAGE_PREFIX}${state.user?.id || "anon"}.${name}`;
}

function readLocal(name, fallback) {
  try {
    const raw = localStorage.getItem(storageKey(name));
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal(name, value) {
  try {
    localStorage.setItem(storageKey(name), JSON.stringify(value));
  } catch {
    // A full or disabled localStorage must never break the live UI.
  }
}

function readLastUser() {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}lastUser`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearLocalData() {
  try {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(STORAGE_PREFIX));
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Ignore unavailable storage.
  }
}

function persistLocal() {
  if (!state.user) return;
  writeLocal("today", { date: state.date, tasks: state.tasks, savedAt: Date.now() });
  writeLocal("overdue", { tasks: state.overdueTasks, savedAt: Date.now() });
  writeLocal("history", {
    days: state.historyDays,
    stats: state.historyStats,
    hasMore: state.historyHasMore,
    before: state.historyBefore,
    savedAt: Date.now(),
  });
  writeLocal("pendingOps", state.pendingOps);
  try {
    localStorage.setItem(`${STORAGE_PREFIX}lastUser`, JSON.stringify(state.user));
  } catch {
    // Ignore unavailable storage.
  }
}

function hydrateLocal() {
  const today = readLocal("today", null);
  const overdue = readLocal("overdue", null);
  const history = readLocal("history", null);
  const pending = readLocal("pendingOps", []);

  state.tasks = Array.isArray(today?.tasks) ? today.tasks : [];
  state.date = today?.date || "";
  state.loaded = Boolean(today?.savedAt);
  state.overdueTasks = Array.isArray(overdue?.tasks) ? overdue.tasks : [];
  state.historyDays = Array.isArray(history?.days) ? history.days : [];
  state.historyStats = history?.stats || defaultHistoryStats();
  state.historyHasMore = Boolean(history?.hasMore);
  state.historyBefore = history?.before || null;
  state.historyLoaded = Boolean(history?.savedAt || state.historyDays.length);
  state.pendingOps = Array.isArray(pending)
    ? pending.filter((op) => op && typeof op.type === "string")
    : [];
  state.syncError = state.pendingOps.some((op) => Number(op.attempts) >= MAX_REPLAYS);
  if (state.loaded && state.date && state.date < shanghaiDayKey()) {
    rolloverLocalDay();
  }
}

/**
 * When the clock crosses midnight while offline (or before the first online
 * refresh returns), move yesterday's unfinished local tasks into "顺延事项"
 * immediately so the UI never presents yesterday's list as today's.
 */
function rolloverLocalDay(today = shanghaiDayKey()) {
  if (!state.user || !state.loaded || !state.date || state.date >= today) return false;
  const previousDay = state.date;
  const previousTasks = state.tasks.map((task) => ({ ...task }));

  if (previousTasks.length > 0) {
    let day = state.historyDays.find((item) => item.date === previousDay);
    if (!day) {
      day = { date: previousDay, tasks: [], stats: {} };
      state.historyDays.push(day);
    }
    if (!Array.isArray(day.tasks)) day.tasks = [];
    for (const task of previousTasks) {
      const taskDay = task.dayKey || previousDay;
      if (taskDay === previousDay && !task.completed) {
        task.overdueDays = daysBetweenKeys(previousDay, today);
      }
      if (taskDay === previousDay && !day.tasks.some((item) => item.id === task.id)) {
        day.tasks.push(task);
      }
      if (
        taskDay === previousDay &&
        !task.completed &&
        !state.overdueTasks.some((item) => item.id === task.id)
      ) {
        state.overdueTasks.push(task);
      }
    }
  }

  state.tasks = [];
  state.date = today;
  recalcHistoryDerived();
  persistLocal();
  return true;
}

function createUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // This fallback should only be reached on a non-secure development origin.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/gu, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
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

function updateCloudStatus() {
  if (!els.cloudState || !els.cloudText) return;
  let status = "synced";
  let label = "已同步云端";

  if (state.syncing || state.refreshing) {
    status = "syncing";
    label = "同步中…";
  } else if (state.pendingOps.length > 0) {
    status = state.syncError ? "error" : "pending";
    label = state.syncError
      ? "同步遇到问题"
      : `离线待同步 ${state.pendingOps.length} 项`;
  } else if (navigator.onLine === false) {
    status = "offline";
    label = "离线 · 使用本地缓存";
  } else if (state.cloudError) {
    status = "error";
    label = "同步遇到问题";
  }

  els.cloudState.dataset.state = status;
  els.cloudText.textContent = label;
}

function setCloud(status) {
  if (status === "error") state.cloudError = true;
  if (status === "synced") state.cloudError = false;
  updateCloudStatus();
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
  void els.toast.offsetWidth;
  els.toast.classList.add("is-visible");
  state.toastTimer = window.setTimeout(() => hideToast(generation), duration);
}

function showUndoToast(task) {
  showToast(`已删除「${shorten(task.text)}」`, {
    duration: 6500,
    actionLabel: "撤销",
    onAction: () => undoDelete(task),
  });
}

/* --------------------------------------------------------------------------
   Service worker messaging
   -------------------------------------------------------------------------- */

function postSwMessage(message) {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready
    .then((registration) => {
      const worker = registration.active || registration.waiting || registration.installing;
      worker?.postMessage(message);
    })
    .catch(() => {});
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then(() => {
        // Never overwrite a persisted user scope with "anon" while boot is
        // still restoring the session. enterApp() sends the real scope.
        if (state.user?.id) postSwMessage({ type: "tide.scope", scope: state.user.id });
      })
      .catch(() => {});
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
  window.clearTimeout(state.retryTimer);
  state.visibilityTimer = null;
  state.retryTimer = null;
  state.user = null;
  state.view = "today";
  state.tasks = [];
  state.date = "";
  state.loaded = false;
  state.loadingTodos = false;
  state.refreshing = false;
  state.addPending = false;
  state.loggingOut = false;
  state.overdueTasks = [];
  state.overdueExpanded = true;
  state.historyDays = [];
  state.historyStats = defaultHistoryStats();
  state.historyLoaded = false;
  state.historyLoading = false;
  state.historyHasMore = false;
  state.historyBefore = null;
  state.historyError = "";
  state.pendingOps = [];
  state.syncing = false;
  state.syncError = false;
  state.cloudError = false;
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
  updateCloudStatus();
}

function handleSessionExpired(epoch) {
  if (epoch !== state.epoch || !state.user) return;
  const email = state.user.email;
  const hadPending = state.pendingOps.length > 0;
  postSwMessage({ type: "tide.clearApi" });
  resetSignedInState();
  els.email.value = email;
  showAuth("login", {
    message: hadPending
      ? "登录状态已过期，请重新登录。离线改动仍保存在本机，登录后会继续同步。"
      : "登录状态已过期，请重新登录。",
  });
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
  if (state.pendingOps.length > 0) {
    if (navigator.onLine === false) {
      showToast(`还有 ${state.pendingOps.length} 项离线改动未同步，联网同步后再退出吧。`, {
        type: "error",
        duration: 6000,
      });
      return;
    }
    await syncPendingOps();
    if (epoch !== state.epoch) return;
    if (state.pendingOps.length > 0) {
      showToast(`还有 ${state.pendingOps.length} 项改动没同步成功，请稍后再退出。`, {
        type: "error",
        duration: 6000,
      });
      return;
    }
  }
  state.loggingOut = true;
  els.logoutButton.disabled = true;
  try {
    await api("/api/auth/logout", { method: "POST" });
    if (epoch !== state.epoch) return;
    clearLocalData();
    postSwMessage({ type: "tide.clearApi" });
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
   Task collection helpers
   -------------------------------------------------------------------------- */

function findTaskEverywhere(taskId) {
  const collections = [state.tasks, state.overdueTasks];
  for (const day of state.historyDays) collections.push(day.tasks || []);
  for (const list of collections) {
    const task = list.find((item) => item?.id === taskId);
    if (task) return task;
  }
  return null;
}

function updateTaskEverywhere(taskId, patch) {
  const collections = [state.tasks, state.overdueTasks];
  for (const day of state.historyDays) collections.push(day.tasks || []);
  for (const list of collections) {
    for (const task of list) {
      if (task?.id === taskId) Object.assign(task, patch);
    }
  }
  recalcHistoryDerived();
}

function removeTaskEverywhere(taskId) {
  const collections = [state.tasks, state.overdueTasks];
  for (const day of state.historyDays) collections.push(day.tasks || []);
  let removed = null;
  for (const list of collections) {
    const index = list.findIndex((item) => item?.id === taskId);
    if (index >= 0) {
      removed = removed || list[index];
      list.splice(index, 1);
    }
  }
  recalcHistoryDerived();
  return removed;
}

function insertTaskLocal(task) {
  const targetDay = task.dayKey || shanghaiDayKey();
  const isToday = targetDay === (state.date || shanghaiDayKey());

  if (isToday) {
    if (!state.tasks.some((item) => item.id === task.id)) state.tasks.push(task);
  } else if (!task.completed) {
    if (!state.overdueTasks.some((item) => item.id === task.id)) state.overdueTasks.push(task);
  }

  let day = state.historyDays.find((item) => item.date === targetDay);
  if (!day) {
    day = { date: targetDay, tasks: [], stats: {} };
    state.historyDays.push(day);
  }
  if (!Array.isArray(day.tasks)) day.tasks = [];
  if (!day.tasks.some((item) => item.id === task.id)) day.tasks.push(task);
  recalcHistoryDerived();
}

/* --------------------------------------------------------------------------
   Rendering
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

function buildTaskItem(task, { showOverdueBadge = false } = {}) {
  const item = els.taskTemplate.content.firstElementChild.cloneNode(true);
  item.dataset.id = task.id;
  if (task.id === state.animateId) item.classList.add("is-new");

  const checkbox = item.querySelector(".task-checkbox");
  checkbox.checked = Boolean(task.completed);
  checkbox.setAttribute(
    "aria-label",
    task.completed
      ? `把“${task.text}”恢复为未完成`
      : `把“${task.text}”标记为已完成`,
  );

  const textNode = item.querySelector(".task-text");
  textNode.textContent = task.text;

  if (showOverdueBadge && Number(task.overdueDays) > 0) {
    const badge = document.createElement("span");
    badge.className = "overdue-badge";
    badge.textContent = `已拖 ${task.overdueDays} 天`;
    textNode.insertAdjacentElement("afterend", badge);
  }

  const deleteButton = item.querySelector(".task-delete");
  deleteButton.setAttribute("aria-label", `删除待办：${task.text}`);
  return item;
}

function fillTaskList(list, tasks, options = {}) {
  const fragment = document.createDocumentFragment();
  for (const task of tasks) fragment.appendChild(buildTaskItem(task, options));
  list.replaceChildren(fragment);
}

function renderTasks() {
  if (!state.loaded) {
    els.tasksReady.hidden = true;
    return;
  }

  const focused = document.activeElement;
  const refocusId =
    focused && focused.classList?.contains("task-checkbox")
      ? focused.closest(".task-item")?.dataset.id || null
      : null;

  const active = state.tasks.filter((task) => !task.completed);
  const done = state.tasks.filter((task) => task.completed);
  const overdue = state.overdueTasks.filter((task) => !task.completed);
  const hasAny = active.length + done.length + overdue.length > 0;

  els.tasksReady.hidden = false;
  els.emptyState.hidden = state.tasks.length !== 0;
  els.taskGroups.hidden = !hasAny;

  els.overdueGroup.hidden = overdue.length === 0;
  els.overdueCount.textContent = String(overdue.length);
  els.overdueToggle.setAttribute("aria-expanded", String(state.overdueExpanded));
  els.overdueList.hidden = !state.overdueExpanded;
  fillTaskList(els.overdueList, overdue, { showOverdueBadge: true });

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

function computeHistoryStats(days) {
  const totalTasks = days.reduce((sum, day) => sum + (day.stats?.total || 0), 0);
  const completedTasks = days.reduce((sum, day) => sum + (day.stats?.completed || 0), 0);
  return {
    recordedDays: days.length,
    totalTasks,
    completedTasks,
    avgCompletionRate: days.length
      ? Math.round(
          days.reduce((sum, day) => sum + (day.stats?.rate || 0), 0) / days.length,
        )
      : 0,
    overallRate: totalTasks ? Math.round((completedTasks / totalTasks) * 100) : 0,
  };
}

function recalcHistoryDerived() {
  for (const day of state.historyDays) {
    const tasks = Array.isArray(day.tasks) ? day.tasks : [];
    const total = tasks.length;
    const completed = tasks.filter((task) => task.completed).length;
    day.stats = {
      total,
      completed,
      remaining: total - completed,
      rate: total ? Math.round((completed / total) * 100) : 0,
    };
  }
  state.historyDays = state.historyDays
    .filter((day) => (day.tasks || []).length > 0)
    .sort((a, b) => b.date.localeCompare(a.date));
  state.historyStats = computeHistoryStats(state.historyDays);
  if (state.historyDays.length > 0) {
    state.historyBefore = state.historyDays.at(-1).date;
  }
}

function renderHistory() {
  const stats = state.historyStats || defaultHistoryStats();
  els.historyAvgRate.textContent = `${stats.avgCompletionRate || 0}%`;
  els.historyOverallRate.textContent = `${stats.overallRate || 0}%`;
  els.historyRecordedDays.textContent = String(stats.recordedDays || 0);
  els.historyTotalTasks.textContent = String(stats.totalTasks || 0);

  els.historyLoading.hidden = !state.historyLoading;
  els.historyError.hidden = !state.historyError;
  els.historyErrorText.textContent = state.historyError || "";
  els.historyRegion.setAttribute("aria-busy", String(state.historyLoading));
  els.historyReady.hidden = state.historyLoading || Boolean(state.historyError) || !state.historyLoaded;
  if (els.historyReady.hidden) return;

  els.historyEmpty.hidden = state.historyDays.length !== 0;
  const fragment = document.createDocumentFragment();

  for (const day of state.historyDays) {
    const section = document.createElement("section");
    section.className = "history-day";
    section.dataset.date = day.date;

    const head = document.createElement("header");
    head.className = "history-day-head";
    const title = document.createElement("h3");
    title.textContent = formatHistoryDate(day.date);
    const rate = document.createElement("span");
    const dayStats = day.stats || { total: 0, completed: 0, rate: 0 };
    rate.textContent = `${dayStats.rate || 0}% · ${dayStats.completed || 0}/${dayStats.total || 0}`;
    head.append(title, rate);

    const list = document.createElement("ul");
    list.className = "task-list history-task-list";
    for (const task of day.tasks || []) {
      list.appendChild(buildTaskItem(task, { showOverdueBadge: true }));
    }

    section.append(head, list);
    fragment.appendChild(section);
  }

  els.historyDays.replaceChildren(fragment);
  els.historyLoadMore.hidden = !state.historyHasMore;
  els.historyLoadMore.disabled = state.historyLoading;
}

function renderAll() {
  renderSummary();
  renderTasks();
  if (state.view === "history") renderHistory();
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

function switchView(name) {
  if (name !== "today" && name !== "history") return;
  state.view = name;
  const isHistory = name === "history";

  els.todayTab.setAttribute("aria-selected", String(!isHistory));
  els.historyTab.setAttribute("aria-selected", String(isHistory));
  els.todayPanel.hidden = isHistory;
  els.historyPanel.hidden = !isHistory;

  if (isHistory) {
    els.historyHeading.setAttribute("tabindex", "-1");
    els.historyHeading.focus({ preventScroll: true });
    if (!state.historyLoaded && !state.historyLoading) void loadHistory({ reset: true });
    else renderHistory();
  } else {
    els.todayHeading.setAttribute("tabindex", "-1");
    els.todayHeading.focus({ preventScroll: true });
  }
}

/* --------------------------------------------------------------------------
   Snapshot loading and history pagination
   -------------------------------------------------------------------------- */

async function refreshSnapshots({ showLoading = false, silent = false } = {}) {
  if (!state.user || state.loadingTodos || state.refreshing) return;
  const epoch = state.epoch;
  const sequence = ++state.loadSeq;
  const mutationAtStart = state.mutationSeq;
  state.loadingTodos = true;
  state.refreshing = true;
  if (showLoading) showTaskPanel("loading");
  updateCloudStatus();

  try {
    const [today, overdue, history] = await Promise.all([
      api("/api/todos"),
      api("/api/todos/overdue"),
      api("/api/todos/history?days=30"),
    ]);
    if (epoch !== state.epoch || sequence !== state.loadSeq) return;
    // A local mutation happened while the snapshot was in flight. Its queued
    // operation owns the optimistic state; replay will refresh again later.
    if (state.mutationSeq !== mutationAtStart || state.pendingOps.length > 0) return;

    state.date = today.date || shanghaiDayKey();
    state.tasks = Array.isArray(today.tasks) ? today.tasks : [];
    state.overdueTasks = Array.isArray(overdue.tasks) ? overdue.tasks : [];
    state.historyDays = Array.isArray(history.days) ? history.days : [];
    state.historyStats = history.stats || computeHistoryStats(state.historyDays);
    state.historyHasMore = state.historyDays.length === HISTORY_PAGE_SIZE;
    state.historyBefore = state.historyDays.at(-1)?.date || null;
    state.historyLoaded = true;
    state.historyError = "";
    state.loaded = true;
    state.cloudError = false;

    persistLocal();
    showTaskPanel("ready");
    renderAll();
  } catch (error) {
    if (epoch !== state.epoch || sequence !== state.loadSeq) return;
    if (error.status === 401) {
      handleSessionExpired(epoch);
      return;
    }
    state.cloudError = true;
    if (!state.loaded || showLoading) {
      showTaskPanel("error", error.message);
    } else if (!silent) {
      showToast(error.message || "暂时没能同步云端，稍后再试试。", { type: "error" });
    }
  } finally {
    if (epoch === state.epoch && sequence === state.loadSeq) {
      state.loadingTodos = false;
      state.refreshing = false;
      updateCloudStatus();
    }
  }
}

async function loadTodos({ showLoading = !state.loaded } = {}) {
  await refreshSnapshots({ showLoading });
}

async function loadHistory({ reset = false } = {}) {
  if (!state.user || state.historyLoading) return;
  if (!reset && !state.historyHasMore) return;

  const epoch = state.epoch;
  const before = reset ? null : state.historyBefore;
  state.historyLoading = true;
  state.historyError = "";
  renderHistory();

  try {
    const query = reset
      ? "/api/todos/history?days=30"
      : `/api/todos/history?days=30&before=${encodeURIComponent(before || "")}`;
    const data = await api(query);
    if (epoch !== state.epoch) return;

    if (reset) {
      state.historyDays = Array.isArray(data.days) ? data.days : [];
      state.historyStats = data.stats || computeHistoryStats(state.historyDays);
    } else {
      const known = new Set(state.historyDays.map((day) => day.date));
      for (const day of data.days || []) {
        if (!known.has(day.date)) {
          state.historyDays.push(day);
          known.add(day.date);
        }
      }
      state.historyDays.sort((a, b) => b.date.localeCompare(a.date));
      state.historyStats = computeHistoryStats(state.historyDays);
    }
    state.historyHasMore = (data.days || []).length === HISTORY_PAGE_SIZE;
    state.historyBefore = state.historyDays.at(-1)?.date || null;
    state.historyLoaded = true;
    state.cloudError = false;
    persistLocal();
  } catch (error) {
    if (epoch !== state.epoch) return;
    if (error.status === 401) {
      handleSessionExpired(epoch);
      return;
    }
    state.historyError = error.message || "历史记录暂时没能回来。";
    state.cloudError = true;
  } finally {
    if (epoch === state.epoch) {
      state.historyLoading = false;
      renderHistory();
      updateCloudStatus();
    }
  }
}

/* --------------------------------------------------------------------------
   Offline queue and replay
   -------------------------------------------------------------------------- */

function scheduleSync(delay = 0) {
  window.clearTimeout(state.retryTimer);
  state.retryTimer = window.setTimeout(() => {
    state.retryTimer = null;
    void syncPendingOps();
  }, delay);
}

function queueOp(type, payload = {}, taskId = null) {
  if (!state.user) return;
  state.mutationSeq += 1;
  state.pendingOps.push({
    id: createUuid(),
    type,
    payload,
    taskId,
    attempts: 0,
    nextAt: 0,
    createdAt: Date.now(),
  });
  state.syncError = false;
  persistLocal();
  updateCloudStatus();
  void syncPendingOps();
}

async function replayOp(op) {
  if (op.type === "create") {
    return api("/api/todos", { method: "POST", body: op.payload });
  }
  if (op.type === "patch") {
    return api(`/api/todos/${encodeURIComponent(op.taskId)}`, {
      method: "PATCH",
      body: op.payload,
    });
  }
  if (op.type === "delete") {
    return api(`/api/todos/${encodeURIComponent(op.taskId)}`, { method: "DELETE" });
  }
  if (op.type === "restore") {
    return api(`/api/todos/${encodeURIComponent(op.taskId)}/restore`, { method: "POST" });
  }
  throw new ApiError(422, "UNKNOWN_OP", "未知的离线操作。");
}

async function syncPendingOps() {
  if (!state.user || state.syncing || state.loggingOut) return;
  if (navigator.onLine === false) {
    updateCloudStatus();
    return;
  }
  if (state.pendingOps.length === 0) {
    updateCloudStatus();
    return;
  }

  const epoch = state.epoch;
  state.syncing = true;
  updateCloudStatus();

  try {
    while (state.pendingOps.length > 0 && epoch === state.epoch) {
      const op = state.pendingOps[0];
      if (Number(op.nextAt || 0) > Date.now()) break;

      try {
        await replayOp(op);
        state.pendingOps.shift();
        state.syncError = false;
        persistLocal();
      } catch (error) {
        if (epoch !== state.epoch) return;
        if (error.status === 401) {
          handleSessionExpired(epoch);
          return;
        }
        if (
          error.status === 410 &&
          ["patch", "delete", "restore"].includes(op.type)
        ) {
          state.pendingOps.shift();
          state.syncError = false;
          persistLocal();
          continue;
        }
        if (error.status >= 400 && error.status < 500 && error.status !== 429) {
          // Validation and conflict answers cannot become valid by retrying.
          state.pendingOps.shift();
          state.syncError = true;
          persistLocal();
          continue;
        }

        op.attempts = Number(op.attempts || 0) + 1;
        op.nextAt = Date.now() + Math.min(30000, 500 * 2 ** op.attempts);
        if (op.attempts >= MAX_REPLAYS) state.syncError = true;
        persistLocal();
        break;
      }
    }

    if (epoch === state.epoch && state.pendingOps.length === 0 && !state.syncError) {
      await refreshSnapshots({ showLoading: false, silent: true });
    }
  } finally {
    if (epoch === state.epoch) {
      state.syncing = false;
      if (state.pendingOps.length > 0) scheduleSync(8000);
      updateCloudStatus();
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

function handleAddSubmit(event) {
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

  state.addPending = true;
  const now = Date.now();
  const dayKey = shanghaiDayKey();
  const task = {
    id: createUuid(),
    text,
    completed: false,
    createdAt: now,
    updatedAt: now,
    dayKey,
    overdueDays: 0,
  };

  state.tasks.push(task);
  state.animateId = task.id;
  els.taskInput.value = "";
  clearTaskError();
  renderAll();
  queueOp("create", { text, id: task.id, dayKey }, task.id);
  announce(`已加入：${task.text}。还剩 ${summarize().remaining} 件小事。`);
  els.taskInput.focus({ preventScroll: true });
  state.addPending = false;
}

function handleToggle(taskId, completed) {
  if (!state.user) return;
  const task = findTaskEverywhere(taskId);
  if (!task || Boolean(task.completed) === Boolean(completed)) return;

  updateTaskEverywhere(taskId, { completed: Boolean(completed), updatedAt: Date.now() });
  renderAll();
  queueOp("patch", { completed: Boolean(completed) }, taskId);
  announce(
    completed
      ? `已完成：${task.text}。还剩 ${summarize().remaining} 件小事。`
      : `已恢复：${task.text}。还剩 ${summarize().remaining} 件小事。`,
  );
}

function handleDelete(taskId) {
  if (!state.user) return;
  const removed = removeTaskEverywhere(taskId);
  if (!removed) return;
  renderAll();
  queueOp("delete", {}, taskId);
  showUndoToast(removed);
  announce(`已删除：${removed.text}。还剩 ${summarize().remaining} 件小事。`);
}

function undoDelete(task) {
  if (!state.user) return;
  insertTaskLocal({ ...task, deletedAt: null });
  renderAll();
  queueOp("restore", {}, task.id);
  clearToast();
  announce(`已恢复：${task.text}。还剩 ${summarize().remaining} 件小事。`);
}

/* --------------------------------------------------------------------------
   Refresh / rollover
   -------------------------------------------------------------------------- */

async function refreshIfNeeded() {
  updateDateLabels();
  if (state.user && state.loaded && state.date && state.date < shanghaiDayKey()) {
    rolloverLocalDay();
    renderAll();
  }
  if (
    !state.user ||
    document.hidden ||
    state.loggingOut ||
    state.addPending ||
    state.syncing ||
    state.pendingOps.length > 0 ||
    state.loadingTodos
  ) {
    return;
  }
  const dayChanged = state.loaded && state.date !== shanghaiDayKey();
  await refreshSnapshots({ showLoading: !state.loaded || dayChanged });
}

function handleVisibilityChange() {
  window.clearTimeout(state.visibilityTimer);
  state.visibilityTimer = null;
  if (document.hidden) return;
  state.visibilityTimer = window.setTimeout(() => {
    state.visibilityTimer = null;
    if (!document.hidden) {
      void syncPendingOps();
      void refreshIfNeeded();
    }
  }, 140);
}

/* --------------------------------------------------------------------------
   Enter app and boot
   -------------------------------------------------------------------------- */

async function enterApp(user, { offline = false } = {}) {
  state.epoch += 1;
  state.loadSeq += 1;
  window.clearTimeout(state.visibilityTimer);
  window.clearTimeout(state.retryTimer);
  state.visibilityTimer = null;
  state.retryTimer = null;
  state.user = user;
  state.view = "today";
  state.tasks = [];
  state.date = "";
  state.loaded = false;
  state.loadingTodos = false;
  state.refreshing = false;
  state.addPending = false;
  state.loggingOut = false;
  state.overdueTasks = [];
  state.overdueExpanded = true;
  state.historyDays = [];
  state.historyStats = defaultHistoryStats();
  state.historyLoaded = false;
  state.historyLoading = false;
  state.historyHasMore = false;
  state.historyBefore = null;
  state.historyError = "";
  state.pendingOps = [];
  state.syncing = false;
  state.syncError = false;
  state.cloudError = false;
  state.animateId = null;
  clearToast();

  hydrateLocal();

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
  updateDateLabels();
  switchView("today");
  showView("todo");
  renderSummary();
  renderTasks();
  renderHistory();
  updateCloudStatus();
  postSwMessage({ type: "tide.scope", scope: user.id || "anon" });

  if (offline) {
    if (state.loaded) showTaskPanel("ready");
    else showTaskPanel("error", "离线时还没有可用缓存，请联网后再试。");
    return;
  }

  if (state.pendingOps.length > 0) {
    showTaskPanel(state.loaded ? "ready" : "loading");
    await syncPendingOps();
    if (state.pendingOps.length > 0) {
      if (state.loaded) showTaskPanel("ready");
      else showTaskPanel("error", "离线改动还没同步成功，请检查网络后再试。");
      return;
    }
  }
  await refreshSnapshots({ showLoading: !state.loaded });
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
    const lastUser =
      error.status === 0 || error.status === 503 || error.code === "OFFLINE"
        ? readLastUser()
        : null;
    if (lastUser?.id && lastUser?.email) {
      await enterApp(lastUser, { offline: true });
      return;
    }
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

/* --------------------------------------------------------------------------
   Event wiring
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

  els.todayTab.addEventListener("click", () => switchView("today"));
  els.historyTab.addEventListener("click", () => switchView("history"));
  els.overdueToggle.addEventListener("click", () => {
    state.overdueExpanded = !state.overdueExpanded;
    renderTasks();
  });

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
  els.historyRetry.addEventListener("click", () => loadHistory({ reset: true }));
  els.historyLoadMore.addEventListener("click", () => loadHistory({ reset: false }));
  els.bootRetry.addEventListener("click", () => boot({ retry: true }));

  els.toastAction.addEventListener("click", () => {
    const action = state.toast?.onAction;
    if (typeof action !== "function") return;
    els.toastAction.disabled = true;
    action();
  });

  window.addEventListener("online", () => {
    updateCloudStatus();
    void syncPendingOps();
    void refreshIfNeeded();
  });
  window.addEventListener("offline", () => updateCloudStatus());

  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.setInterval(() => {
    if (!document.hidden && state.user) {
      updateDateLabels();
      if (state.date !== shanghaiDayKey()) void refreshIfNeeded();
      if (state.pendingOps.length > 0) void syncPendingOps();
    }
  }, 15000);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.toast) {
      const generation = state.toastGeneration;
      hideToast(generation);
    }
  });
}

updateDateLabels();
bindEvents();
registerServiceWorker();
void boot();
