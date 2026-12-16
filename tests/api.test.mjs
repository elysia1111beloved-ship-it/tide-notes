import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createApi } from "../server/app.mjs";
import { BlobRepository } from "../server/repository.mjs";
import { todayKey } from "../server/security.mjs";
import { MemoryBlobStore } from "./memory-store.mjs";

function harness({ start = Date.parse("2026-12-15T06:00:00.000Z") } = {}) {
  const clock = { now: start };
  const store = new MemoryBlobStore();
  const logs = [];
  const api = createApi({
    repository: new BlobRepository(store),
    now: () => clock.now,
    logger: { error: (...args) => logs.push(args) },
  });
  const request = (path, { method = "GET", body, cookie, headers = {} } = {}) => {
    const init = { method, headers: { ...headers } };
    if (body !== undefined) {
      if (!("content-type" in init.headers)) {
        init.headers["content-type"] = "application/json";
      }
      init.body = typeof body === "string" ? body : JSON.stringify(body);
    }
    if (cookie) init.headers.cookie = cookie;
    return api(new Request(`http://localhost${path}`, init));
  };
  return { api, store, clock, logs, request };
}

async function json(response) {
  return response.status === 204 ? null : response.json();
}

function sessionCookie(response, name = "tide_session") {
  const set = response.headers.get("set-cookie") ?? "";
  assert.match(set, new RegExp(`^${name}=`));
  return set.split(";")[0];
}

async function register(request, email, password = "whale-song-2026") {
  const response = await request("/api/auth/register", {
    method: "POST",
    body: { email, password },
  });
  assert.equal(response.status, 201);
  return { response, cookie: sessionCookie(response) };
}

describe("auth and sessions", () => {
  test("unauthenticated visitors only receive a session hint, never todos", async () => {
    const { request } = harness();
    const session = await request("/api/auth/session");
    assert.equal(session.status, 200);
    assert.deepEqual(await session.json(), { user: null });
    assert.match(session.headers.get("cache-control"), /no-store/);

    const todos = await request("/api/todos");
    assert.equal(todos.status, 401);
    assert.equal((await todos.json()).error.code, "SESSION_REQUIRED");

    const create = await request("/api/todos", { method: "POST", body: { text: "不能写入" } });
    assert.equal(create.status, 401);
  });

  test("registration validates fields, normalizes email, and never leaks password data", async () => {
    const { request, store } = harness();
    const invalid = await request("/api/auth/register", {
      method: "POST",
      body: { email: "not-an-email", password: "short" },
    });
    assert.equal(invalid.status, 422);
    const problem = await invalid.json();
    assert.equal(problem.error.code, "VALIDATION_ERROR");
    assert.ok(problem.error.fields.email);
    assert.ok(problem.error.fields.password);

    const response = await request("/api/auth/register", {
      method: "POST",
      body: { email: "  Whale@Example.com ", password: "whale-song-2026" },
    });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.user.email, "whale@example.com");
    assert.deepEqual(Object.keys(body.user).sort(), ["email", "id"]);
    const serialized = JSON.stringify(body);
    assert.doesNotMatch(serialized, /password|hash|salt|whale-song-2026/i);

    const setCookie = response.headers.get("set-cookie");
    assert.match(setCookie, /^tide_session=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Max-Age=2592000/);
    assert.match(setCookie, /Path=\//);

    const persisted = JSON.stringify(store.dump());
    assert.doesNotMatch(persisted, /whale-song-2026/);
    assert.match(persisted, /scrypt-N32768-r8-p1/);
    assert.match(persisted, /passwordSalt/);
  });

  test("secure deployments issue a host-only Secure session cookie", async () => {
    const { request } = harness();
    const response = await request("/api/auth/register", {
      method: "POST",
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "tide.example.test",
      },
      body: { email: "secure@example.com", password: "whale-song-2026" },
    });
    assert.equal(response.status, 201);
    const cookie = response.headers.get("set-cookie");
    assert.match(cookie, /^__Host-tide_session=/);
    assert.match(cookie, /; Secure/);
    assert.doesNotMatch(cookie, /Domain=/i);
    const tokenCookie = sessionCookie(response, "__Host-tide_session");
    const session = await request("/api/auth/session", {
      cookie: tokenCookie,
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "tide.example.test" },
    });
    assert.equal((await session.json()).user.email, "secure@example.com");
  });

  test("duplicate email is rejected case-insensitively while concurrent signup has one winner", async () => {
    const { request } = harness();
    await register(request, "same@example.com");
    const duplicate = await request("/api/auth/register", {
      method: "POST",
      body: { email: "SAME@example.com", password: "another-password" },
    });
    assert.equal(duplicate.status, 409);
    const duplicateBody = await duplicate.json();
    assert.equal(duplicateBody.error.code, "EMAIL_TAKEN");
    assert.ok(duplicateBody.error.fields.email);

    const race = await Promise.all([
      request("/api/auth/register", {
        method: "POST",
        body: { email: "race@example.com", password: "first-password" },
      }),
      request("/api/auth/register", {
        method: "POST",
        body: { email: "Race@example.com", password: "second-password" },
      }),
    ]);
    assert.deepEqual(race.map((item) => item.status).sort(), [201, 409]);
  });

  test("login reports generic errors, supports case-insensitive email, and logout revokes the session", async () => {
    const { request, store } = harness();
    await register(request, "mira@example.com", "first-password");
    const wrong = await request("/api/auth/login", {
      method: "POST",
      body: { email: "mira@example.com", password: "wrong-password" },
    });
    assert.equal(wrong.status, 401);
    assert.equal((await wrong.json()).error.code, "INVALID_CREDENTIALS");

    const unknown = await request("/api/auth/login", {
      method: "POST",
      body: { email: "nobody@example.com", password: "first-password" },
    });
    assert.equal(unknown.status, 401);
    assert.equal((await unknown.json()).error.message, "邮箱或密码不正确，再检查一下？");

    const login = await request("/api/auth/login", {
      method: "POST",
      body: { email: "MIRA@example.com", password: "first-password" },
    });
    assert.equal(login.status, 200);
    const cookie = sessionCookie(login);

    const before = await request("/api/auth/session", { cookie });
    assert.equal((await before.json()).user.email, "mira@example.com");

    const logout = await request("/api/auth/logout", { method: "POST", cookie });
    assert.equal(logout.status, 204);
    const cleared = logout.headers.get("set-cookie");
    assert.match(cleared, /Max-Age=0/);
    assert.match(cleared, /HttpOnly/);

    const after = await request("/api/todos", { cookie });
    assert.equal(after.status, 401);
    const sessionAfter = await request("/api/auth/session", { cookie });
    assert.deepEqual(await sessionAfter.json(), { user: null });
    // The separate session issued during registration is still valid; only
    // the session used for this login was revoked.
    assert.equal(
      store.dump().filter(([key]) => key.startsWith("sessions/")).length,
      1,
    );
  });

  test("expired sessions are rejected and cleaned up", async () => {
    const h = harness();
    const { cookie } = await register(h.request, "expiry@example.com");
    h.clock.now += 30 * 24 * 60 * 60 * 1000 + 1;
    const todos = await h.request("/api/todos", { cookie });
    assert.equal(todos.status, 401);
    assert.equal(h.store.dump().filter(([key]) => key.startsWith("sessions/")).length, 0);
  });

  test("repeated wrong passwords are throttled and recover after the window", async () => {
    const h = harness();
    await register(h.request, "target@example.com", "correct-horse");
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await h.request("/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.9" },
        body: { email: "target@example.com", password: `wrong-${attempt}` },
      });
      assert.equal(response.status, 401);
    }
    const blocked = await h.request("/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9" },
      body: { email: "target@example.com", password: "correct-horse" },
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);

    const otherIp = await h.request("/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.10" },
      body: { email: "target@example.com", password: "correct-horse" },
    });
    assert.equal(otherIp.status, 200, "a different client should not inherit the block");

    h.clock.now += 15 * 60 * 1000 + 1;
    const recovered = await h.request("/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9" },
      body: { email: "target@example.com", password: "correct-horse" },
    });
    assert.equal(recovered.status, 200);
  });
});

describe("today tasks", () => {
  test("blank tasks are rejected on the server and are never persisted", async () => {
    const h = harness();
    const { cookie } = await register(h.request, "blank@example.com");
    for (const text of [
      "",
      "   ",
      "\t\n",
      "\u3000\u00a0",
      "\u0000\u001f",
      "\u200b\u200c\u200d\u2060\ufeff",
    ]) {
      const response = await h.request("/api/todos", {
        method: "POST",
        cookie,
        body: { text },
      });
      assert.equal(response.status, 422, `expected rejection for ${JSON.stringify(text)}`);
      const payload = await response.json();
      assert.equal(payload.error.code, "TASK_REQUIRED");
    }
    for (const body of [{}, { text: 42 }, { text: null }, { text: ["x"] }]) {
      const response = await h.request("/api/todos", { method: "POST", cookie, body });
      assert.equal(response.status, 422);
    }
    const list = await h.request("/api/todos", { cookie });
    assert.deepEqual((await list.json()).stats, { total: 0, remaining: 0, completed: 0 });
    assert.equal(
      h.store.dump().filter(([key]) => key.startsWith("todos/")).length,
      0,
    );
  });

  test("add, trim, complete, reopen, delete and restore update the remaining count", async () => {
    const h = harness();
    const { cookie } = await register(h.request, "tide@example.com");

    const first = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: { text: "  给妈妈  打电话\n" },
    });
    assert.equal(first.status, 201);
    const firstTask = (await first.json()).task;
    assert.equal(firstTask.text, "给妈妈 打电话");
    assert.equal(firstTask.completed, false);
    assert.match(firstTask.id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(Object.keys(firstTask).sort(), [
      "completed",
      "createdAt",
      "dayKey",
      "id",
      "overdueDays",
      "text",
      "updatedAt",
    ]);

    h.clock.now += 1000;
    const second = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: { text: "散步二十分钟" },
    });
    const secondTask = (await second.json()).task;

    let list = await (await h.request("/api/todos", { cookie })).json();
    assert.equal(list.date, "2026-12-15");
    assert.deepEqual(list.tasks.map((t) => t.text), ["给妈妈 打电话", "散步二十分钟"]);
    assert.deepEqual(list.stats, { total: 2, remaining: 2, completed: 0 });

    h.clock.now += 1000;
    const completed = await h.request(`/api/todos/${firstTask.id}`, {
      method: "PATCH",
      cookie,
      body: { completed: true },
    });
    assert.equal(completed.status, 200);
    assert.equal((await completed.json()).task.completed, true);
    list = await (await h.request("/api/todos", { cookie })).json();
    assert.deepEqual(list.stats, { total: 2, remaining: 1, completed: 1 });

    const reopened = await h.request(`/api/todos/${firstTask.id}`, {
      method: "PATCH",
      cookie,
      body: { completed: false },
    });
    assert.equal((await reopened.json()).task.completed, false);
    list = await (await h.request("/api/todos", { cookie })).json();
    assert.deepEqual(list.stats, { total: 2, remaining: 2, completed: 0 });

    const removed = await h.request(`/api/todos/${secondTask.id}`, {
      method: "DELETE",
      cookie,
    });
    assert.equal(removed.status, 200);
    list = await (await h.request("/api/todos", { cookie })).json();
    assert.deepEqual(list.tasks.map((t) => t.text), ["给妈妈 打电话"]);
    assert.deepEqual(list.stats, { total: 1, remaining: 1, completed: 0 });

    const deletedAgain = await h.request(`/api/todos/${secondTask.id}`, {
      method: "PATCH",
      cookie,
      body: { completed: true },
    });
    assert.equal(deletedAgain.status, 410);
    const deleteAgain = await h.request(`/api/todos/${secondTask.id}`, {
      method: "DELETE",
      cookie,
    });
    assert.equal(deleteAgain.status, 410);

    const restored = await h.request(`/api/todos/${secondTask.id}/restore`, {
      method: "POST",
      cookie,
    });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).task.text, "散步二十分钟");
    list = await (await h.request("/api/todos", { cookie })).json();
    assert.deepEqual(list.stats, { total: 2, remaining: 2, completed: 0 });

    const restoredTwice = await h.request(`/api/todos/${secondTask.id}/restore`, {
      method: "POST",
      cookie,
    });
    assert.equal(restoredTwice.status, 200);
    const invalidStatus = await h.request(`/api/todos/${firstTask.id}`, {
      method: "PATCH",
      cookie,
      body: { completed: "yes" },
    });
    assert.equal(invalidStatus.status, 422);

    const tooLong = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: { text: "浪".repeat(121) },
    });
    assert.equal(tooLong.status, 422);
    assert.equal((await tooLong.json()).error.code, "TASK_TOO_LONG");
    const maxLength = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: { text: "浪".repeat(120) },
    });
    assert.equal(maxLength.status, 201);
  });

  test("tasks and sessions are private to their owner", async () => {
    const h = harness();
    const alice = await register(h.request, "alice@example.com");
    const bob = await register(h.request, "bob@example.com");
    const created = await h.request("/api/todos", {
      method: "POST",
      cookie: alice.cookie,
      body: { text: "只属于 Alice 的待办" },
    });
    const task = (await created.json()).task;

    const bobList = await (await h.request("/api/todos", { cookie: bob.cookie })).json();
    assert.deepEqual(bobList.tasks, []);
    assert.equal(bobList.stats.remaining, 0);
    for (const [method, path, body] of [
      ["PATCH", `/api/todos/${task.id}`, { completed: true }],
      ["DELETE", `/api/todos/${task.id}`, undefined],
      ["POST", `/api/todos/${task.id}/restore`, undefined],
    ]) {
      const response = await h.request(path, { method, cookie: bob.cookie, body });
      assert.equal(response.status, 410, `${method} must not cross accounts`);
      assert.equal((await response.json()).error.code, "TASK_NOT_FOUND");
    }
    const aliceList = await (await h.request("/api/todos", { cookie: alice.cookie })).json();
    assert.equal(aliceList.tasks[0].completed, false);
    assert.equal(aliceList.stats.remaining, 1);

    const forged = await h.request("/api/todos/not-a-valid-id", {
      method: "DELETE",
      cookie: alice.cookie,
    });
    assert.equal(forged.status, 404);
  });

  test("a new Shanghai day starts with a fresh list and archives yesterday's items", async () => {
    const h = harness({ start: Date.parse("2026-12-15T15:59:00.000Z") });
    assert.equal(todayKey(new Date(h.clock.now)), "2026-12-15");
    const { cookie } = await register(h.request, "night@example.com");
    const oldTask = (
      await (
        await h.request("/api/todos", {
          method: "POST",
          cookie,
          body: { text: "今天最后一件小事" },
        })
      ).json()
    ).task;
    assert.equal(oldTask.id.length, 36);

    h.clock.now = Date.parse("2026-12-15T16:01:00.000Z");
    assert.equal(todayKey(new Date(h.clock.now)), "2026-12-16");
    let list = await (await h.request("/api/todos", { cookie })).json();
    assert.equal(list.date, "2026-12-16");
    assert.deepEqual(list.tasks, []);
    assert.deepEqual(list.stats, { total: 0, remaining: 0, completed: 0 });

    const overdue = await (await h.request("/api/todos/overdue", { cookie })).json();
    assert.equal(overdue.date, "2026-12-16");
    assert.equal(overdue.tasks.length, 1);
    assert.equal(overdue.tasks[0].id, oldTask.id);
    assert.equal(overdue.tasks[0].overdueDays, 1);

    const staleToggle = await h.request(`/api/todos/${oldTask.id}`, {
      method: "PATCH",
      cookie,
      body: { completed: true },
    });
    assert.equal(staleToggle.status, 200);
    assert.equal((await staleToggle.json()).task.completed, true);
    const overdueAfter = await (await h.request("/api/todos/overdue", { cookie })).json();
    assert.equal(overdueAfter.tasks.length, 0);

    const fresh = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: { text: "新的一天，新的清单" },
    });
    assert.equal(fresh.status, 201);
    list = await (await h.request("/api/todos", { cookie })).json();
    assert.deepEqual(list.tasks.map((t) => t.text), ["新的一天，新的清单"]);
    assert.equal(list.stats.remaining, 1);
  });

  test("history groups days, computes per-day and average completion rates", async () => {
    const h = harness({ start: Date.parse("2026-12-10T04:00:00.000Z") });
    const { cookie } = await register(h.request, "history@example.com");
    const add = (text, completed = false) =>
      h.request("/api/todos", {
        method: "POST",
        cookie,
        body: { text, ...(completed ? {} : {}) },
      });

    const day10a = (await (await add("第一天完成")).json()).task;
    await h.request(`/api/todos/${day10a.id}`, {
      method: "PATCH",
      cookie,
      body: { completed: true },
    });
    await add("第一天未完成");

    h.clock.now = Date.parse("2026-12-12T04:00:00.000Z");
    await add("第三天");

    const before = await (await h.request("/api/todos/history?days=7", { cookie })).json();
    assert.deepEqual(before.days.map((d) => d.date), ["2026-12-12", "2026-12-10"]);
    assert.deepEqual(before.days[1].stats, { total: 2, completed: 1, remaining: 1, rate: 50 });
    assert.deepEqual(before.stats, {
      recordedDays: 2,
      totalTasks: 3,
      completedTasks: 1,
      avgCompletionRate: 25,
      overallRate: 33,
    });

    const limited = await (await h.request("/api/todos/history?days=1", { cookie })).json();
    assert.equal(limited.days.length, 1);
    assert.equal(limited.days[0].date, "2026-12-12");
    assert.equal(limited.stats.recordedDays, 1);

    const paged = await (await h.request("/api/todos/history?before=2026-12-12", { cookie })).json();
    assert.deepEqual(paged.days.map((d) => d.date), ["2026-12-10"]);

    const invalid = await h.request("/api/todos/history?days=9999", { cookie });
    assert.equal(invalid.status, 200);
    assert.ok((await invalid.json()).days.length <= 90);
  });

  test("offline-created tasks are idempotent and keep their original day", async () => {
    const h = harness({ start: Date.parse("2026-12-14T04:00:00.000Z") });
    const { cookie } = await register(h.request, "offline@example.com");
    const clientId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const body = {
      id: clientId,
      text: "离线时写下的小事",
      dayKey: "2026-12-14",
    };
    const first = await h.request("/api/todos", { method: "POST", cookie, body });
    assert.equal(first.status, 201);
    assert.equal((await first.json()).task.id, clientId);

    h.clock.now = Date.parse("2026-12-16T04:00:00.000Z");
    const retry = await h.request("/api/todos", { method: "POST", cookie, body });
    assert.equal(retry.status, 200);
    const retryTask = (await retry.json()).task;
    assert.equal(retryTask.id, clientId);
    assert.equal(retryTask.dayKey, "2026-12-14");
    assert.equal(retryTask.overdueDays, 2);

    const overdue = await (await h.request("/api/todos/overdue", { cookie })).json();
    assert.deepEqual(overdue.tasks.map((t) => t.id), [clientId]);
    assert.equal(overdue.tasks[0].overdueDays, 2);

    const badId = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: { id: "not-a-uuid", text: "无效离线标识" },
    });
    assert.equal(badId.status, 422);
    assert.equal((await badId.json()).error.code, "INVALID_TASK_ID");

    const future = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: { id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff", text: "未来的事", dayKey: "2027-01-01" },
    });
    assert.equal(future.status, 422);
    assert.equal((await future.json()).error.code, "INVALID_DATE");
  });
});

describe("request hardening", () => {
  test("cross-origin writes are refused before reaching the session", async () => {
    const h = harness();
    const { cookie } = await register(h.request, "origin@example.com");
    const response = await h.request("/api/todos", {
      method: "POST",
      cookie,
      headers: { origin: "https://evil.example" },
      body: { text: "不要接受跨站写入" },
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, "ORIGIN_MISMATCH");
    const list = await (await h.request("/api/todos", { cookie })).json();
    assert.equal(list.stats.total, 0);

    const sameOrigin = await h.request("/api/todos", {
      method: "POST",
      cookie,
      headers: { origin: "http://localhost" },
      body: { text: "同源请求可以写入" },
    });
    assert.equal(sameOrigin.status, 201);

    const logout = await h.request("/api/auth/logout", {
      method: "POST",
      cookie,
      headers: { origin: "https://evil.example" },
    });
    assert.equal(logout.status, 403);
    const stillSignedIn = await h.request("/api/auth/session", { cookie });
    assert.equal((await stillSignedIn.json()).user.email, "origin@example.com");
  });

  test("malformed and oversized payloads fail cleanly", async () => {
    const h = harness();
    const { cookie } = await register(h.request, "payload@example.com");
    const malformed = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: "{not-json",
    });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, "INVALID_JSON");

    const wrongType = await h.request("/api/todos", {
      method: "POST",
      cookie,
      headers: { "content-type": "text/plain" },
      body: '{"text":"nope"}',
    });
    assert.equal(wrongType.status, 415);

    const huge = await h.request("/api/todos", {
      method: "POST",
      cookie,
      body: JSON.stringify({ text: "a".repeat(9000) }),
    });
    assert.equal(huge.status, 413);
  });

  test("unexpected storage failures return a safe generic error", async () => {
    const h = harness();
    const original = h.store.list.bind(h.store);
    h.store.list = () => {
      throw new Error("disk exploded with secret detail");
    };
    const { cookie } = await register(h.request, "boom@example.com");
    const response = await h.request("/api/todos", { cookie });
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.equal(body.error.code, "INTERNAL_ERROR");
    assert.doesNotMatch(JSON.stringify(body), /secret detail|exploded/i);
    assert.ok(body.error.requestId);
    assert.equal(h.logs.length, 1);
    h.store.list = original;

    const wrongMethod = await h.request("/api/todos", { method: "DELETE", cookie });
    assert.equal(wrongMethod.status, 404);
    const missing = await h.request("/api/not-there");
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), "no-store");
    assert.equal(missing.headers.get("x-content-type-options"), "nosniff");
  });
});
