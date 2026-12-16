import { randomUUID } from "node:crypto";
import { BlobRepository, STORE_NAME } from "./repository.mjs";
import {
  hashPassword,
  isValidEmail,
  newSessionToken,
  normalizeEmail,
  normalizeTaskText,
  sha256Hex,
  todayKey,
  verifyPassword,
} from "./security.mjs";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const MAX_TASK_LENGTH = 120;
const MAX_PASSWORD_LENGTH = 128;
const MIN_PASSWORD_LENGTH = 8;
const MAX_BODY_BYTES = 8 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASK_PATH = /^\/api\/todos\/([0-9a-f-]{36})(?:\/(restore))?\/?$/i;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOST_COOKIE = "__Host-tide_session";
const LOCAL_COOKIE = "tide_session";

class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const BASE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  Vary: "Cookie",
};

const STATUS_TEXT = {
  400: "请求格式不正确，请再试一次。",
  401: "登录状态已失效，请重新登录。",
  403: "请求来源未通过验证。",
  404: "没有找到这条内容。",
  405: "这个操作暂时不支持。",
  409: "内容刚刚发生了变化，请刷新后再试。",
  413: "提交的内容太长了。",
  415: "提交格式不正确。",
  422: "请检查填写的内容。",
  429: "操作太频繁，请稍后再试。",
  500: "云端暂时开小差了，请稍后再试。",
};

function json(status, payload, extraHeaders = {}) {
  const headers = new Headers(BASE_HEADERS);
  headers.set("Content-Type", "application/json; charset=utf-8");
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
  return new Response(JSON.stringify(payload), { status, headers });
}

function fail(status, code, message, fields) {
  const error = { code, message };
  if (fields) error.fields = fields;
  return json(status, { error });
}

function publicUser(user) {
  return { id: user.id, email: user.email };
}

function dayNumber(dayKey) {
  return Date.parse(`${dayKey}T00:00:00.000Z`) / DAY_MS;
}

function daysBetween(fromDayKey, toDayKey) {
  if (!DAY_PATTERN.test(fromDayKey) || !DAY_PATTERN.test(toDayKey)) return 0;
  const diff = dayNumber(toDayKey) - dayNumber(fromDayKey);
  return Number.isFinite(diff) ? Math.max(0, Math.round(diff)) : 0;
}

function publicTask(task, referenceDay) {
  return {
    id: task.id,
    text: task.text,
    completed: Boolean(task.completed),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    dayKey: task.dayKey,
    overdueDays:
      task.dayKey < referenceDay && !task.completed
        ? daysBetween(task.dayKey, referenceDay)
        : 0,
  };
}

function parseCookies(header) {
  const result = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key && !(key in result)) {
      try {
        result[key] = decodeURIComponent(value);
      } catch {
        result[key] = value;
      }
    }
  }
  return result;
}

function forwardedValue(req, name) {
  return (req.headers.get(name) ?? "").split(",")[0].trim();
}

function isHttpsRequest(req, url) {
  return forwardedValue(req, "x-forwarded-proto") === "https" || url.protocol === "https:";
}

function expectedOrigin(req, url) {
  const host = forwardedValue(req, "x-forwarded-host") || req.headers.get("host");
  const proto = forwardedValue(req, "x-forwarded-proto") || url.protocol.slice(0, -1);
  return host ? `${proto}://${host}` : url.origin;
}

function isSameOrigin(req, url) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  return origin === expectedOrigin(req, url);
}

function cookieHeader(req, url, token, maxAgeSeconds) {
  const secure = isHttpsRequest(req, url);
  const name = secure ? HOST_COOKIE : LOCAL_COOKIE;
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function clearedCookieHeaders(req, url) {
  const base = ["Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  return [
    [...[`${HOST_COOKIE}=`], ...base, "Secure"].join("; "),
    [...[`${LOCAL_COOKIE}=`], ...base].join("; "),
  ];
}

function sessionTokenFrom(req, url) {
  const cookies = parseCookies(req.headers.get("cookie"));
  const preferred = isHttpsRequest(req, url) ? HOST_COOKIE : LOCAL_COOKIE;
  return cookies[preferred] || cookies[HOST_COOKIE] || cookies[LOCAL_COOKIE] || null;
}

async function readJson(req) {
  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", STATUS_TEXT[415]);
  }
  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", STATUS_TEXT[413]);
  }
  const text = await req.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", STATUS_TEXT[413]);
  }
  if (!text) return {};
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new HttpError(400, "INVALID_JSON", STATUS_TEXT[400]);
    }
    return body;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "INVALID_JSON", STATUS_TEXT[400]);
  }
}

function requestIp(req, context) {
  return (
    req.headers.get("x-nf-client-connection-ip") ||
    context?.ip ||
    forwardedValue(req, "x-forwarded-for") ||
    req.headers.get("x-real-ip") ||
    "local"
  );
}

/**
 * Creates a Fetch API handler. Every deployment supplies a repository;
 * tests supply the same repository backed by an in-memory blob store.
 */
export function createApi({ repository, now = () => Date.now(), logger = console } = {}) {
  if (!(repository instanceof BlobRepository)) {
    throw new Error("createApi expects a BlobRepository");
  }

  async function resolveSession(req, url) {
    const token = sessionTokenFrom(req, url);
    if (!token || token.length > 256) return null;
    const tokenHash = sha256Hex(token);
    const session = await repository.getSession(tokenHash);
    if (!session) return null;
    if (session.expiresAt <= now()) {
      await repository.deleteSession(tokenHash);
      return null;
    }
    const user = await repository.getUser(session.userId);
    if (!user) return null;
    return { user, tokenHash };
  }

  const present = (task) => publicTask(task, todayKey(new Date(now())));

  async function requireUser(req, url) {
    const auth = await resolveSession(req, url);
    if (!auth) {
      throw new HttpError(401, "SESSION_REQUIRED", "请先登录，再查看你的清单。");
    }
    return auth;
  }

  async function issueSession(userId, req, url) {
    const { token, tokenHash } = newSessionToken();
    const issuedAt = now();
    await repository.createSession(tokenHash, {
      userId,
      createdAt: issuedAt,
      expiresAt: issuedAt + SESSION_TTL_MS,
    });
    return cookieHeader(req, url, token, Math.floor(SESSION_TTL_MS / 1000));
  }

  async function sessionInfo(req, url) {
    const auth = await resolveSession(req, url);
    return json(200, { user: auth ? publicUser(auth.user) : null });
  }

  async function register(req, url) {
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    const password = typeof body.password === "string" ? body.password : "";
    const fields = {};
    if (!isValidEmail(email)) fields.email = "请输入有效的邮箱地址。";
    if (password.length < MIN_PASSWORD_LENGTH) {
      fields.password = `密码至少需要 ${MIN_PASSWORD_LENGTH} 位字符。`;
    } else if (password.length > MAX_PASSWORD_LENGTH) {
      fields.password = `密码请控制在 ${MAX_PASSWORD_LENGTH} 位以内。`;
    }
    if (Object.keys(fields).length) {
      throw new HttpError(422, "VALIDATION_ERROR", "请检查标出的内容。", { fields });
    }

    const passwordData = await hashPassword(password);
    const user = {
      id: randomUUID(),
      email,
      ...passwordData,
      createdAt: now(),
    };
    const created = await repository.createUser(user);
    if (!created) {
      throw new HttpError(
        409,
        "EMAIL_TAKEN",
        "这个邮箱已经注册过了，可以直接登录。",
        { fields: { email: "这个邮箱已经注册过了。" } },
      );
    }
    const cookie = await issueSession(user.id, req, url);
    return json(201, { user: publicUser(user) }, { "Set-Cookie": cookie });
  }

  async function login(req, url, context) {
    const body = await readJson(req);
    const email = normalizeEmail(body.email);
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || !password) {
      const fields = {};
      if (!email) fields.email = "请填写邮箱。";
      if (!password) fields.password = "请填写密码。";
      throw new HttpError(422, "VALIDATION_ERROR", "请填写邮箱和密码。", { fields });
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      throw new HttpError(422, "VALIDATION_ERROR", "密码太长了。", {
        fields: { password: `密码请控制在 ${MAX_PASSWORD_LENGTH} 位以内。` },
      });
    }

    const throttleKey = sha256Hex(`${requestIp(req, context)}|${email}`);
    const current = now();
    const previous = await repository.getLoginThrottle(throttleKey);
    if (
      previous &&
      previous.resetAt > current &&
      previous.failures >= LOGIN_MAX_FAILURES
    ) {
      const retryAfter = Math.max(1, Math.ceil((previous.resetAt - current) / 1000));
      return json(
        429,
        { error: { code: "TOO_MANY_ATTEMPTS", message: "尝试次数有点多，请过一会儿再试。" } },
        { "Retry-After": String(retryAfter) },
      );
    }

    const user = await repository.getUserByEmail(email);
    const valid = await verifyPassword(password, user);
    if (!valid) {
      const failures = previous && previous.resetAt > current ? previous.failures + 1 : 1;
      const resetAt = previous && previous.resetAt > current
        ? previous.resetAt
        : current + LOGIN_WINDOW_MS;
      await repository.setLoginThrottle(throttleKey, { failures, resetAt });
      throw new HttpError(401, "INVALID_CREDENTIALS", "邮箱或密码不正确，再检查一下？");
    }

    if (previous) await repository.clearLoginThrottle(throttleKey);
    const cookie = await issueSession(user.id, req, url);
    return json(200, { user: publicUser(user) }, { "Set-Cookie": cookie });
  }

  async function logout(req, url) {
    const token = sessionTokenFrom(req, url);
    if (token && token.length <= 256) {
      await repository.deleteSession(sha256Hex(token));
    }
    const headers = new Headers(BASE_HEADERS);
    headers.set("Cache-Control", "no-store");
    for (const cookie of clearedCookieHeaders(req, url)) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 204, headers });
  }

  async function listTodos(req, url) {
    const { user } = await requireUser(req, url);
    const date = todayKey(new Date(now()));
    const records = await repository.listTasks(user.id);
    const tasks = records
      .filter(
        (task) =>
          task &&
          task.userId === user.id &&
          task.dayKey === date &&
          !task.deletedAt,
      )
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map(present);
    const completed = tasks.filter((task) => task.completed).length;
    return json(200, {
      date,
      tasks,
      stats: { total: tasks.length, remaining: tasks.length - completed, completed },
    });
  }

  async function historyTodos(req, url) {
    const { user } = await requireUser(req, url);
    const today = todayKey(new Date(now()));
    const requestedDays = Number(url.searchParams.get("days") || 30);
    const limitDays = Number.isFinite(requestedDays)
      ? Math.min(90, Math.max(1, Math.floor(requestedDays)))
      : 30;
    const before = url.searchParams.get("before");
    if (before && !DAY_PATTERN.test(before)) {
      throw new HttpError(422, "INVALID_DATE", "日期格式需要是 YYYY-MM-DD。");
    }

    const records = (await repository.listTasks(user.id)).filter(
      (task) =>
        task &&
        task.userId === user.id &&
        !task.deletedAt &&
        task.dayKey <= today &&
        (!before || task.dayKey < before),
    );
    const byDay = new Map();
    for (const task of records) {
      if (!byDay.has(task.dayKey)) byDay.set(task.dayKey, []);
      byDay.get(task.dayKey).push(task);
    }

    const days = [...byDay.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, limitDays)
      .map(([date, tasks]) => {
        const sorted = tasks.sort(
          (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
        );
        const completed = sorted.filter((task) => task.completed).length;
        const total = sorted.length;
        return {
          date,
          tasks: sorted.map(present),
          stats: {
            total,
            completed,
            remaining: total - completed,
            rate: total ? Math.round((completed / total) * 100) : 0,
          },
        };
      });

    const totalTasks = days.reduce((sum, day) => sum + day.stats.total, 0);
    const completedTasks = days.reduce((sum, day) => sum + day.stats.completed, 0);
    return json(200, {
      generatedAt: now(),
      days,
      stats: {
        recordedDays: days.length,
        totalTasks,
        completedTasks,
        avgCompletionRate: days.length
          ? Math.round(
              days.reduce((sum, day) => sum + day.stats.rate, 0) / days.length,
            )
          : 0,
        overallRate: totalTasks
          ? Math.round((completedTasks / totalTasks) * 100)
          : 0,
      },
    });
  }

  async function overdueTodos(req, url) {
    const { user } = await requireUser(req, url);
    const today = todayKey(new Date(now()));
    const tasks = (await repository.listTasks(user.id))
      .filter(
        (task) =>
          task &&
          task.userId === user.id &&
          !task.deletedAt &&
          !task.completed &&
          task.dayKey < today &&
          daysBetween(task.dayKey, today) <= 90,
      )
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.createdAt - b.createdAt)
      .map(present);
    return json(200, { date: today, tasks, stats: { count: tasks.length } });
  }

  async function createTodo(req, url) {
    const { user } = await requireUser(req, url);
    const body = await readJson(req);
    const text = normalizeTaskText(body.text);
    if (!text) {
      throw new HttpError(
        422,
        "TASK_REQUIRED",
        "先写点什么，再放进今天吧。",
        { fields: { text: "待办内容不能为空。" } },
      );
    }
    if (text.length > MAX_TASK_LENGTH) {
      throw new HttpError(
        422,
        "TASK_TOO_LONG",
        `这件小事有点长，请控制在 ${MAX_TASK_LENGTH} 个字符以内。`,
        { fields: { text: `最多 ${MAX_TASK_LENGTH} 个字符。` } },
      );
    }
    const requestedId = typeof body.id === "string" ? body.id.trim() : "";
    if (requestedId && !UUID_PATTERN.test(requestedId)) {
      throw new HttpError(422, "INVALID_TASK_ID", "离线任务的标识格式不正确。");
    }
    if (requestedId) {
      const existing = await repository.getTask(user.id, requestedId);
      if (existing && existing.userId === user.id && !existing.deletedAt) {
        return json(200, { task: present(existing) });
      }
    }

    const createdAt = now();
    let dayKey = todayKey(new Date(createdAt));
    const requestedDay = typeof body.dayKey === "string" ? body.dayKey : "";
    if (requestedDay) {
      if (!DAY_PATTERN.test(requestedDay)) {
        throw new HttpError(422, "INVALID_DATE", "日期格式需要是 YYYY-MM-DD。");
      }
      if (requestedDay > dayKey || daysBetween(requestedDay, dayKey) > 7) {
        throw new HttpError(422, "INVALID_DATE", "离线任务只能补录最近七天的日期。");
      }
      dayKey = requestedDay;
    }
    const task = {
      id: requestedId || randomUUID(),
      userId: user.id,
      text,
      completed: false,
      dayKey,
      createdAt,
      updatedAt: createdAt,
      deletedAt: null,
    };
    let created = false;
    for (let attempt = 0; attempt < 3 && !created; attempt += 1) {
      created = await repository.createTask(task);
      if (created) break;
      const existing = await repository.getTask(user.id, task.id);
      if (existing && existing.userId === user.id) {
        return json(200, { task: present(existing) });
      }
      if (requestedId) {
        throw new HttpError(409, "TASK_ID_TAKEN", "这条离线任务标识已被占用。");
      }
      task.id = randomUUID();
    }
    if (!created) throw new Error("Could not allocate a task identifier");
    return json(201, { task: present(task) });
  }

  async function loadOwnedTask(userId, taskId) {
    if (!UUID_PATTERN.test(taskId)) {
      throw new HttpError(410, "TASK_NOT_FOUND", "这条待办不存在，可能已经被删除了。");
    }
    const task = await repository.getTask(userId, taskId);
    if (!task || task.userId !== userId) {
      // 410 Gone is deliberate: it is semantically accurate for a removed
      // task and lets the host distinguish an API miss from a missing page.
      throw new HttpError(410, "TASK_NOT_FOUND", "这条待办不存在，可能已经被删除了。");
    }
    return task;
  }

  async function updateTodo(req, url, taskId) {
    const { user } = await requireUser(req, url);
    const body = await readJson(req);
    if (typeof body.completed !== "boolean") {
      throw new HttpError(422, "INVALID_STATUS", "完成状态需要是布尔值。");
    }
    const task = await loadOwnedTask(user.id, taskId);
    if (task.deletedAt) {
      throw new HttpError(410, "TASK_NOT_FOUND", "这条待办已经被删除了。");
    }
    if (Boolean(task.completed) !== body.completed) {
      task.completed = body.completed;
      task.updatedAt = now();
      await repository.saveTask(task);
    }
    return json(200, { task: present(task) });
  }

  async function deleteTodo(req, url, taskId) {
    const { user } = await requireUser(req, url);
    const task = await loadOwnedTask(user.id, taskId);
    if (task.deletedAt) {
      throw new HttpError(410, "TASK_NOT_FOUND", "这条待办已经被删除了。");
    }
    const at = now();
    task.deletedAt = at;
    task.updatedAt = at;
    await repository.saveTask(task);
    return json(200, { task: present(task) });
  }

  async function restoreTodo(req, url, taskId) {
    const { user } = await requireUser(req, url);
    const task = await loadOwnedTask(user.id, taskId);
    if (task.deletedAt) {
      task.deletedAt = null;
      task.updatedAt = now();
      await repository.saveTask(task);
    }
    return json(200, { task: present(task) });
  }

  async function route(req, context) {
    const url = new URL(req.url);
    const { pathname } = url;
    const method = req.method.toUpperCase();

    if (!pathname.startsWith("/api/")) {
      return fail(404, "NOT_FOUND", "没有找到这个接口。");
    }
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(method) &&
      !isSameOrigin(req, url)
    ) {
      return fail(403, "ORIGIN_MISMATCH", STATUS_TEXT[403]);
    }

    if (pathname === "/api/auth/session" && method === "GET") {
      return sessionInfo(req, url);
    }
    if (pathname === "/api/auth/register" && method === "POST") {
      return register(req, url);
    }
    if (pathname === "/api/auth/login" && method === "POST") {
      return login(req, url, context);
    }
    if (pathname === "/api/auth/logout" && method === "POST") {
      return logout(req, url);
    }
    if (pathname === "/api/todos" && method === "GET") {
      return listTodos(req, url);
    }
    if (pathname === "/api/todos/history" && method === "GET") {
      return historyTodos(req, url);
    }
    if (pathname === "/api/todos/overdue" && method === "GET") {
      return overdueTodos(req, url);
    }
    if (pathname === "/api/todos" && method === "POST") {
      return createTodo(req, url);
    }

    const taskMatch = TASK_PATH.exec(pathname);
    if (taskMatch) {
      const taskId = taskMatch[1];
      const isRestore = Boolean(taskMatch[2]);
      if (isRestore && method === "POST") return restoreTodo(req, url, taskId);
      if (!isRestore && method === "PATCH") return updateTodo(req, url, taskId);
      if (!isRestore && method === "DELETE") return deleteTodo(req, url, taskId);
    }

    return fail(404, "NOT_FOUND", "没有找到这个接口。");
  }

  return async function handle(req, context = {}) {
    try {
      return await route(req, context);
    } catch (error) {
      if (error instanceof HttpError) {
        return fail(error.status, error.code, error.message, error.extra.fields);
      }
      const requestId = randomUUID();
      try {
        logger.error("Unhandled API error", {
          requestId,
          method: req.method,
          path: new URL(req.url).pathname,
          name: error?.name,
          message: error?.message,
        });
      } catch {
        // Logging must never mask the original failure.
      }
      return json(500, {
        error: {
          code: "INTERNAL_ERROR",
          message: STATUS_TEXT[500],
          requestId,
        },
      });
    }
  };
}

export const internals = {
  HOST_COOKIE,
  LOCAL_COOKIE,
  MAX_TASK_LENGTH,
  SESSION_TTL_MS,
  STORE_NAME,
};
