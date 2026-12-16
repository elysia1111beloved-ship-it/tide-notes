/**
 * End-to-end checks against a running Tide Notes deployment.
 *
 * Local:  npm run test:e2e
 * Remote: $env:BASE_URL="https://your-site.netlify.app"; npm run test:e2e
 *
 * Optional:
 *   E2E_PROXY=http://127.0.0.1:7897   network proxy for remote tests
 *   HEADLESS=false                    watch the browser
 *   ARTIFACT_DIR=tests/artifacts/prod
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseUrl = (process.env.BASE_URL || "http://localhost:8888").replace(/\/+$/, "");
const isHttps = baseUrl.startsWith("https://");
const artifactDir = path.resolve(root, process.env.ARTIFACT_DIR || "tests/artifacts/local");
await mkdir(artifactDir, { recursive: true });

const chromeCandidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const executablePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!executablePath) throw new Error("Chrome was not found. Set CHROME_PATH.");

const launchOptions = { executablePath, headless: process.env.HEADLESS !== "false" };
if (process.env.E2E_PROXY) {
  launchOptions.proxy = { server: process.env.E2E_PROXY, bypass: "localhost,127.0.0.1" };
}

const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const passwordA = "Tide-song-2026!";
const passwordB = "Moon-tide-2026!";
const report = {
  baseUrl,
  startedAt: new Date().toISOString(),
  runId,
  screenshots: [],
  checks: [],
  consoleMessages: [],
  knownHostBadgeCspErrors: [],
  knownHostBadgeOfflineErrors: [],
  failedRequests: [],
};
const unexpectedErrors = [];
const steps = [];
let currentStepName = "startup";
let allowExpectedOfflineFailure = false;

const browser = await chromium.launch(launchOptions);
const contextA = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  locale: "zh-CN",
  colorScheme: "light",
});
const pageA = await contextA.newPage();
pageA.setDefaultTimeout(16000);

function attachDiagnostics(page, label) {
  if (process.env.E2E_DEBUG) {
    page.on("request", (request) => {
      if (request.url().includes("/api/todos")) {
        console.log(`\n  [req ${label}] ${request.method()} ${request.url().replace(baseUrl, "")} (${currentStepName})`);
      }
    });
    page.on("requestfinished", (request) => {
      if (request.url().includes("/api/todos")) {
        console.log(`\n  [done ${label}] ${request.method()} ${request.url().replace(baseUrl, "")} (${currentStepName})`);
      }
    });
  }
  page.on("pageerror", (error) => {
    unexpectedErrors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      report.consoleMessages.push({ page: label, type: message.type(), text: message.text() });
      const text = message.text();
      // Netlify's free plan injects a "Powered by Netlify" badge at the edge.
      // This project's strict CSP deliberately blocks the badge's inline
      // script/style. Record those host-generated messages separately so an
      // inline-code regression in our own application still fails the suite.
      if (
        message.type() === "error" &&
        /^(Applying inline style|Executing inline script) violates the following Content Security Policy directive '(style|script)-src 'self''/.test(
          text,
        )
      ) {
        report.knownHostBadgeCspErrors.push(text);
        return;
      }
      const expectedNetworkStatus =
        /status of (401|409|410|422|429)\b/.test(text) &&
        text.startsWith("Failed to load resource:");
      // Netlify's free plan injects its badge script at the edge. While the
      // test is deliberately offline that host script cannot load; record it
      // separately so app-generated failures still fail the suite.
      if (
        message.type() === "error" &&
        text.includes("net::ERR_INTERNET_DISCONNECTED") &&
        String(message.location().url || "").includes("/.netlify/scripts/hud")
      ) {
        report.knownHostBadgeOfflineErrors.push(text);
        return;
      }
      if (!expectedNetworkStatus && !text.includes("favicon.ico")) {
        unexpectedErrors.push(`[${label}] console ${message.type()}: ${text}`);
      }
    }
  });
  page.on("requestfailed", (request) => {
    report.failedRequests.push({ page: label, step: currentStepName, url: request.url(), error: request.failure()?.errorText });
    if (allowExpectedOfflineFailure && request.url().includes("/.netlify/scripts/hud")) return;
    if (allowExpectedOfflineFailure && request.url().includes("/api/todos")) return;
    unexpectedErrors.push(`[${label}] (${currentStepName}) request failed: ${request.method()} ${request.url()} ${request.failure()?.errorText}`);
  });
}
attachDiagnostics(pageA, "desktop");

async function step(name, fn) {
  process.stdout.write(`• ${name} ... `);
  currentStepName = name;
  const started = Date.now();
  await fn();
  const elapsed = Date.now() - started;
  steps.push({ name, elapsed });
  report.checks.push({ name, status: "passed", elapsedMs: elapsed });
  process.stdout.write(`ok (${elapsed} ms)\n`);
}

async function waitText(page, selector, expected) {
  await page.waitForFunction(
    ([sel, text]) => document.querySelector(sel)?.textContent.trim() === text,
    [selector, expected],
  );
}

async function waitIdle(page) {
  await page.waitForFunction(
    () =>
      document.querySelector("#cloud-state")?.dataset.state === "synced" &&
      document.querySelector("#tasks-region")?.getAttribute("aria-busy") === "false" &&
      document.querySelectorAll(".task-item.is-pending").length === 0 &&
      document.querySelector("#add-button")?.disabled === false &&
      document.querySelector("#add-button")?.getAttribute("aria-busy") === "false",
  );
}

async function poll(callback, message, timeout = 9000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await callback();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${message}${lastError ? ` (${lastError.message})` : ""}`);
}

function shanghaiDayKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDayKey(dayKey, deltaDays) {
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyWidth: document.body.scrollWidth,
    offenders: [...document.querySelectorAll("body *")]
      .filter((element) => {
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden" || style.position === "fixed") return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (rect.right > window.innerWidth + 1 || rect.left < -1);
      })
      .slice(0, 6)
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return `${element.tagName.toLowerCase()}.${String(element.className).split(" ").slice(0, 2).join(".")} [${Math.round(rect.left)}, ${Math.round(rect.right)}]`;
      }),
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `${label}: horizontal overflow ${JSON.stringify(metrics)}`,
  );
}

async function assertA11yBasics(page, label) {
  const issues = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.display !== "none";
    };
    const result = [];
    for (const input of document.querySelectorAll("input")) {
      if (!visible(input) || input.type === "hidden") continue;
      const labelled =
        input.getAttribute("aria-label") ||
        input.getAttribute("aria-labelledby") ||
        (input.labels && input.labels.length > 0);
      if (!labelled) result.push(`unlabelled input #${input.id}`);
    }
    for (const button of document.querySelectorAll("button")) {
      if (!visible(button)) continue;
      const name =
        button.getAttribute("aria-label") ||
        button.innerText.trim() ||
        button.getAttribute("title") ||
        button.textContent.trim();
      if (!name) result.push(`button without accessible name: ${button.outerHTML.slice(0, 90)}`);
    }
    const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (duplicates.length) result.push(`duplicate ids: ${[...new Set(duplicates)].join(", ")}`);
    if (!document.documentElement.lang.startsWith("zh")) result.push("missing zh lang");
    if (!document.querySelector("h1")) result.push("missing h1");
    return result;
  });
  assert.deepEqual(issues, [], `${label}: accessibility basics ${JSON.stringify(issues)}`);
}

async function screenshot(page, name, { fullPage = false } = {}) {
  if (fullPage) {
    // Chromium's full-page capture can misplace fixed elements when the page is
    // scrolled; start from the top for a faithful stitched view.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(260);
  const file = path.join(artifactDir, name);
  await page.screenshot({ path: file, fullPage });
  report.screenshots.push(path.relative(root, file).replaceAll("\\", "/"));
}

function taskIn(scope, text) {
  return scope.locator(".task-item").filter({ has: scope.page().locator(".task-text", { hasText: text }) }).first();
}

async function registerThroughUi(page, { email, password, mode = "register" }) {
  await page.locator("#auth-view").waitFor({ state: "visible" });
  if (mode === "register") await page.locator("#register-tab").click();
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  if (mode === "register") await page.locator("#confirm-password").fill(password);
  await page.locator("#auth-submit").click();
}

const emailA = `tide.e2e.${runId}@example.com`;
const emailB = `moon.e2e.${runId}@example.com`;

try {
  await step("访客打开网站：登录页可见、未登录拿不到清单", async () => {
    await pageA.goto(baseUrl, { waitUntil: "networkidle" });
    await pageA.locator("#auth-view").waitFor({ state: "visible" });
    assert.equal(await pageA.locator("#auth-title").innerText(), "欢迎回来。");
    assert.equal(await pageA.locator("#login-tab").getAttribute("aria-pressed"), "true");
    assert.equal(await pageA.locator("#todo-view").isHidden(), true);
    assert.equal(await pageA.locator("#loading-view").isHidden(), true);
    const unauth = await pageA.evaluate(async () => {
      const response = await fetch("/api/todos", { cache: "no-store" });
      return { status: response.status, body: await response.json() };
    });
    assert.equal(unauth.status, 401);
    assert.equal(unauth.body.error.code, "SESSION_REQUIRED");
    assert.equal(await pageA.evaluate(() => document.cookie.includes("tide_session")), false);
    await assertNoHorizontalOverflow(pageA, "desktop auth");
    await assertA11yBasics(pageA, "desktop auth");
    await screenshot(pageA, "desktop-auth.png");
  });

  await step("注册表单：前端校验、密码显示切换、空白不可注册", async () => {
    await pageA.locator("#register-tab").click();
    assert.equal(await pageA.locator("#auth-title").innerText(), "从今天开始。");
    assert.equal(await pageA.locator("#confirm-field").isVisible(), true);
    await pageA.locator("#email").fill("not-an-email");
    await pageA.locator("#password").fill("short");
    await pageA.locator("#confirm-password").fill("different");
    await pageA.locator("#auth-submit").click();
    assert.match(await pageA.locator("#email-error").innerText(), /邮箱格式/);
    assert.match(await pageA.locator("#password-error").innerText(), /至少需要 8 位/);
    assert.match(await pageA.locator("#confirm-error").innerText(), /不一样/);
    assert.equal(await pageA.locator("#email").getAttribute("aria-invalid"), "true");
    assert.equal(await pageA.locator("#email").evaluate((input) => input === document.activeElement), true);

    await pageA.locator("#password").fill(passwordA);
    await pageA.locator('[data-password-target="password"]').click();
    assert.equal(await pageA.locator("#password").getAttribute("type"), "text");
    assert.equal(await pageA.locator('[data-password-target="password"]').getAttribute("aria-pressed"), "true");
    await pageA.locator('[data-password-target="password"]').click();
    assert.equal(await pageA.locator("#password").getAttribute("type"), "password");
    await pageA.locator("#email").fill(emailA);
    await pageA.locator("#confirm-password").fill(passwordA);
  });

  await step("创建账号并进入空清单，云端会话已建立", async () => {
    await pageA.locator("#auth-submit").click();
    await pageA.locator("#todo-view").waitFor({ state: "visible" });
    await pageA.locator("#empty-state").waitFor({ state: "visible" });
    await waitIdle(pageA);
    assert.equal(await pageA.locator("#user-email").innerText(), emailA);
    assert.equal(await pageA.locator("#remaining-count").innerText(), "0");
    assert.equal(await pageA.locator("#progress-caption").innerText(), "已完成 0 / 0");
    assert.equal(await pageA.locator("#progress-percent").innerText(), "0%");
    assert.equal(await pageA.locator("#today-heading").innerText(), "今天，想完成什么？");
    assert.match(await pageA.locator("#today-kicker").innerText(), /\d+月\d+日 · 星期[一二三四五六日天]/);
    await assertNoHorizontalOverflow(pageA, "desktop empty");
    await assertA11yBasics(pageA, "desktop empty");
    const cookies = await contextA.cookies(baseUrl);
    const session = cookies.find((cookie) => cookie.name.includes("tide_session"));
    assert.ok(session, "session cookie should exist");
    assert.equal(session.httpOnly, true);
    assert.equal(session.sameSite, "Lax");
    if (isHttps) {
      assert.equal(session.secure, true);
      assert.equal(session.name, "__Host-tide_session");
    }
    await screenshot(pageA, "desktop-empty.png");
  });

  await step("空白任务不提交、不添加，也不发请求", async () => {
    let postCount = 0;
    const countPosts = (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/todos") postCount += 1;
    };
    pageA.on("request", countPosts);
    await pageA.locator("#task-input").fill("");
    await pageA.locator("#add-button").click();
    assert.match(await pageA.locator("#task-error").innerText(), /先写点什么/);
    assert.equal(await pageA.locator("#remaining-count").innerText(), "0");

    for (const blank of ["   ", "\u3000\u3000", "\u200b\u200d\u2060"]) {
      await pageA.locator("#task-input").fill(blank);
      await pageA.locator("#add-button").click();
      assert.equal(await pageA.locator("#task-error").isVisible(), true);
    }
    await pageA.locator("#add-button").evaluate((button) => button.click());
    assert.equal(await pageA.locator("#task-error").isVisible(), true);
    assert.equal(postCount, 0, "blank tasks must not reach the network");
    assert.equal(await pageA.locator(".task-item").count(), 0);
    assert.equal(await pageA.locator("#remaining-count").innerText(), "0");
    pageA.off("request", countPosts);

    await pageA.locator("#task-input").fill("  \u2003 ");
    await pageA.locator("#task-input").press("Enter");
    assert.equal(postCount, 0);
    assert.equal(await pageA.locator("#empty-state").isVisible(), true);
  });

  let firstTaskId;
  await step("新增两项待办：回车与按钮都可用，计数实时更新", async () => {
    await pageA.locator("#task-input").fill("  完成周报  ");
    const responsePromise = pageA.waitForResponse(
      (response) => response.url().endsWith("/api/todos") && response.request().method() === "POST",
    );
    await pageA.locator("#task-input").press("Enter");
    const response = await responsePromise;
    assert.equal(response.status(), 201);
    firstTaskId = (await response.json()).task.id;
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "1");
    assert.equal(await pageA.locator("#empty-state").isHidden(), true);
    assert.equal(await pageA.locator("#task-input").inputValue(), "");
    assert.equal(await taskIn(pageA.locator("#active-list"), "完成周报").count(), 1);
    const firstItem = taskIn(pageA.locator("#active-list"), "完成周报");
    assert.equal(await firstItem.locator(".task-text").innerText(), "完成周报");
    assert.equal(await pageA.locator("#task-error").isHidden(), true);

    await pageA.locator("#task-input").fill("散步二十分钟");
    await pageA.locator("#add-button").click();
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "2");
    await waitText(pageA, "#progress-caption", "已完成 0 / 2");
    assert.equal(await pageA.locator("#active-list .task-item").count(), 2);
    assert.equal(await pageA.locator("#today-heading").innerText(), "今天，慢慢来。");
    assert.match(await pageA.title(), /^\(2\) 潮汐清单/);
    await assertNoHorizontalOverflow(pageA, "desktop tasks");
    await assertA11yBasics(pageA, "desktop tasks");
    await screenshot(pageA, "desktop-tasks.png");
  });

  await step("勾选完成、撤回完成、全部完成：剩余计数与进度环正确", async () => {
    const first = taskIn(pageA.locator("#active-list"), "完成周报");
    await first.locator(".task-toggle").click();
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "1");
    await waitText(pageA, "#progress-caption", "已完成 1 / 2");
    await waitText(pageA, "#progress-percent", "50%");
    assert.equal(await pageA.locator("#progress-ring").getAttribute("stroke-dashoffset"), "50");
    assert.equal(await pageA.locator("#done-list .task-item").count(), 1);
    assert.equal(await pageA.locator("#active-list .task-item").count(), 1);
    const completedFirst = taskIn(pageA.locator("#done-list"), "完成周报");
    assert.equal(await completedFirst.locator(".task-checkbox").isChecked(), true);
    assert.equal(
      await completedFirst.locator(".task-text").evaluate((node) => getComputedStyle(node).textDecorationLine.includes("line-through")),
      true,
    );
    assert.equal(await pageA.locator("#today-heading").innerText(), "今天，慢慢来。");
    assert.equal(
      await pageA.locator(".progress-card").getAttribute("aria-label"),
      "今日进度：已完成 1 / 2，还剩 1 件小事",
    );
    await screenshot(pageA, "desktop-progress.png");

    await completedFirst.locator(".task-toggle").click();
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "2");
    await waitText(pageA, "#progress-caption", "已完成 0 / 2");
    assert.equal(await pageA.locator("#done-group").isHidden(), true);
    assert.equal(await pageA.locator("#active-list .task-item").count(), 2);

    await taskIn(pageA.locator("#active-list"), "完成周报").locator(".task-toggle").click();
    await waitIdle(pageA);
    await taskIn(pageA.locator("#active-list"), "散步二十分钟").locator(".task-toggle").click();
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "0");
    await waitText(pageA, "#progress-caption", "已完成 2 / 2");
    await waitText(pageA, "#progress-percent", "100%");
    assert.equal(await pageA.locator("#today-heading").innerText(), "今天都完成啦。");
    assert.equal(await pageA.locator("#active-group").isHidden(), true);
    assert.equal(await pageA.locator("#done-list .task-item").count(), 2);
    assert.equal(await pageA.title(), "潮汐清单 · 把今天轻轻收好");
    await screenshot(pageA, "desktop-all-done.png");

    await taskIn(pageA.locator("#done-list"), "散步二十分钟").locator(".task-toggle").click();
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "1");
    await waitText(pageA, "#progress-caption", "已完成 1 / 2");
    assert.equal(await pageA.locator("#active-list .task-item").count(), 1);
    assert.equal(await pageA.locator("#done-list .task-item").count(), 1);
  });

  await step("删除待办、撤销删除，云端状态与界面一致", async () => {
    const target = taskIn(pageA.locator("#active-list"), "散步二十分钟");
    const responsePromise = pageA.waitForResponse(
      (response) =>
        response.url().includes(`/api/todos/${firstTaskId}`) === false &&
        response.request().method() === "DELETE" &&
        response.status() === 200,
    );
    await target.locator(".task-delete").click();
    const deleteResponse = await responsePromise;
    const deleted = await deleteResponse.json();
    assert.equal(deleted.task.text, "散步二十分钟");
    const deletedId = deleted.task.id;
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "0");
    assert.equal(await pageA.locator("#toast").isVisible(), true);
    assert.match(await pageA.locator("#toast-message").innerText(), /已删除「散步二十分钟」/);
    assert.equal(await pageA.locator("#toast-action").innerText(), "撤销");
    assert.equal(await taskIn(pageA.locator("#tasks-ready"), "散步二十分钟").count(), 0);
    await screenshot(pageA, "desktop-undo-toast.png");

    const restorePromise = pageA.waitForResponse(
      (response) =>
        response.url().includes(`/api/todos/${deletedId}/restore`) &&
        response.request().method() === "POST" &&
        response.status() === 200,
    );
    await pageA.locator("#toast-action").click();
    await restorePromise;
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "1");
    assert.equal(await taskIn(pageA.locator("#tasks-ready"), "散步二十分钟").count(), 1);
    assert.equal(await pageA.locator("#toast").isHidden(), true);

    // A permanent delete is used for the following persistence check.
    const secondDelete = pageA.waitForResponse(
      (response) =>
        response.request().method() === "DELETE" &&
        response.url().includes(`/api/todos/${deletedId}`) &&
        response.status() === 200,
    );
    await taskIn(pageA.locator("#active-list"), "散步二十分钟").locator(".task-delete").click();
    await secondDelete;
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "0");
    assert.equal(await pageA.locator("#done-list .task-item").count(), 1);
    assert.equal(await pageA.locator("#active-list .task-item").count(), 0);
  });

  await step("刷新页面后会话与云端清单仍然保留", async () => {
    await pageA.reload({ waitUntil: "networkidle" });
    await pageA.locator("#todo-view").waitFor({ state: "visible" });
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "0");
    await waitText(pageA, "#progress-caption", "已完成 1 / 1");
    assert.equal(await pageA.locator("#done-list .task-item").count(), 1);
    const persisted = taskIn(pageA.locator("#done-list"), "完成周报");
    assert.equal(await persisted.locator(".task-checkbox").isChecked(), true);
    assert.equal(await pageA.locator("#today-heading").innerText(), "今天都完成啦。");
  });

  let yesterdayKey = "";
  let carriedText = "";
  let carriedId = "";
  await step("跨天顺延：过去的 dayKey 出现在顺延分组并显示已拖天数", async () => {
    yesterdayKey = shiftDayKey(shanghaiDayKey(), -1);
    carriedText = `昨日顺延 ${runId}`;
    carriedId = randomUUID();
    const created = await pageA.evaluate(
      async ({ id, text, dayKey }) => {
        const response = await fetch("/api/todos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, text, dayKey }),
        });
        return { status: response.status, body: await response.json() };
      },
      { id: carriedId, text: carriedText, dayKey: yesterdayKey },
    );
    assert.ok([200, 201].includes(created.status), JSON.stringify(created));

    await pageA.reload({ waitUntil: "networkidle" });
    await pageA.locator("#todo-view").waitFor({ state: "visible" });
    await waitIdle(pageA);
    await pageA.locator("#overdue-group").waitFor({ state: "visible" });
    const carried = taskIn(pageA.locator("#overdue-list"), carriedText);
    assert.equal(await carried.count(), 1);
    assert.match(await carried.locator(".overdue-badge").innerText(), /已拖 1 天/);
    await screenshot(pageA, "desktop-overdue.png");
  });

  await step("历史视图：按日期倒序列出旧任务并显示平均完成率", async () => {
    await pageA.locator("#history-tab").click();
    await pageA.locator("#history-panel").waitFor({ state: "visible" });
    await pageA.locator(`.history-day[data-date="${yesterdayKey}"]`).waitFor({ state: "visible" });
    const avgRate = await pageA.locator("#history-avg-rate").innerText();
    assert.match(avgRate, /^\d+%$/);
    assert.notEqual(avgRate, "0%");
    assert.ok((await pageA.locator(".history-day").count()) >= 2);
    assert.equal(
      await taskIn(pageA.locator(`.history-day[data-date="${yesterdayKey}"]`), carriedText).count(),
      1,
    );
    await assertNoHorizontalOverflow(pageA, "desktop history");
    await assertA11yBasics(pageA, "desktop history");
    await screenshot(pageA, "desktop-history.png", { fullPage: true });
  });

  await step("顺延事项可勾选完成、跨日删除与撤销", async () => {
    await pageA.locator("#today-tab").click();
    const carried = taskIn(pageA.locator("#overdue-list"), carriedText);
    await carried.locator(".task-toggle").click();
    await waitIdle(pageA);
    assert.equal(await pageA.locator("#overdue-group").isHidden(), true);

    await pageA.locator("#history-tab").click();
    const historic = taskIn(pageA.locator(`.history-day[data-date="${yesterdayKey}"]`), carriedText);
    assert.equal(await historic.locator(".task-checkbox").isChecked(), true);

    const deleteResponse = pageA.waitForResponse(
      (response) =>
        response.url().includes(`/api/todos/${carriedId}`) &&
        response.request().method() === "DELETE" &&
        response.status() === 200,
    );
    await historic.locator(".task-delete").click();
    await deleteResponse;
    await waitIdle(pageA);
    assert.equal(
      await pageA.locator(`.history-day[data-date="${yesterdayKey}"] .task-item`).count(),
      0,
    );

    await pageA.locator("#toast-action").click();
    await waitIdle(pageA);
    assert.equal(
      await taskIn(pageA.locator(`.history-day[data-date="${yesterdayKey}"]`), carriedText).count(),
      1,
    );
    await pageA.locator("#today-tab").click();
  });

  await step("退出登录：会话失效、受保护数据不可再取", async () => {
    const responsePromise = pageA.waitForResponse(
      (response) => response.url().endsWith("/api/auth/logout") && response.request().method() === "POST",
    );
    await pageA.locator("#logout-button").click();
    assert.equal((await responsePromise).status(), 204);
    await pageA.locator("#auth-view").waitFor({ state: "visible" });
    assert.equal(await pageA.locator("#login-tab").getAttribute("aria-pressed"), "true");
    assert.equal(await pageA.locator("#todo-view").isHidden(), true);
    const afterLogout = await pageA.evaluate(async () => {
      const response = await fetch("/api/todos", { cache: "no-store" });
      const body = await response.json();
      return { status: response.status, body };
    });
    assert.equal(afterLogout.status, 401);
    assert.equal(afterLogout.body.error.code, "SESSION_REQUIRED");
    await pageA.reload({ waitUntil: "networkidle" });
    await pageA.locator("#auth-view").waitFor({ state: "visible" });
    assert.equal(await taskIn(pageA.locator("#todo-view"), "完成周报").count(), 0);
  });

  await step("错误密码有明确提示，正确密码可重新登录并取回清单", async () => {
    await pageA.locator("#email").fill(emailA);
    await pageA.locator("#password").fill("wrong-password-123");
    await pageA.locator("#auth-submit").click();
    await pageA.locator("#auth-message").waitFor({ state: "visible" });
    assert.match(await pageA.locator("#auth-message").innerText(), /邮箱或密码不正确/);
    assert.equal(await pageA.locator("#password").getAttribute("aria-invalid"), null);

    await pageA.locator("#password").fill(passwordA);
    await pageA.locator("#auth-submit").click();
    await pageA.locator("#todo-view").waitFor({ state: "visible" });
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "0");
    assert.equal(await pageA.locator("#done-list .task-item").count(), 1);
    assert.equal(await taskIn(pageA.locator("#done-list"), "完成周报").count(), 1);
  });

  const contextB = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "zh-CN",
    colorScheme: "light",
  });
  const pageB = await contextB.newPage();
  pageB.setDefaultTimeout(16000);
  attachDiagnostics(pageB, "mobile");

  await step("手机 390px：登录页可用、无横向溢出、触控目标够大", async () => {
    await pageB.goto(baseUrl, { waitUntil: "networkidle" });
    await pageB.locator("#auth-view").waitFor({ state: "visible" });
    await assertNoHorizontalOverflow(pageB, "mobile auth 390");
    await assertA11yBasics(pageB, "mobile auth 390");
    for (const selector of ["#login-tab", "#register-tab", "#auth-submit", ".password-toggle"]) {
      const box = await pageB.locator(selector).first().boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, `${selector} is too small: ${JSON.stringify(box)}`);
    }
    await screenshot(pageB, "mobile-auth.png");
  });

  await step("手机端：注册第二个账号，与第一个账号的数据完全隔离", async () => {
    await registerThroughUi(pageB, { email: emailB, password: passwordB });
    await pageB.locator("#todo-view").waitFor({ state: "visible" });
    await pageB.locator("#empty-state").waitFor({ state: "visible" });
    await waitIdle(pageB);
    assert.equal(await pageB.locator("#user-email").innerText(), emailB);
    assert.equal(await pageB.locator("#remaining-count").innerText(), "0");
    const leaked = await pageB.locator(".task-text").allInnerTexts();
    assert.deepEqual(leaked, []);
    await assertNoHorizontalOverflow(pageB, "mobile empty 390");
    await screenshot(pageB, "mobile-empty.png", { fullPage: true });
  });

  await step("手机端：建议填入、新增、勾选、删除与撤销全部可用", async () => {
    const chip = pageB.locator('.suggestion-chip[data-suggestion="喝够八杯水"]');
    assert.ok((await chip.boundingBox()).height >= 44);
    await chip.tap();
    assert.equal(await pageB.locator("#task-input").inputValue(), "喝够八杯水");
    assert.equal(await pageB.locator("#task-input").evaluate((input) => input === document.activeElement), true);
    const inputBox = await pageB.locator("#task-input").boundingBox();
    const buttonBox = await pageB.locator("#add-button").boundingBox();
    assert.ok(buttonBox.y >= inputBox.y + inputBox.height - 1, "add button should stack below the input on phones");
    assert.ok(buttonBox.width >= 300 && buttonBox.height >= 48);

    await pageB.locator("#add-button").tap();
    await waitIdle(pageB);
    await waitText(pageB, "#remaining-count", "1");
    assert.equal(await taskIn(pageB.locator("#active-list"), "喝够八杯水").count(), 1);
    await pageB.locator("#task-input").fill("给自己泡一杯热茶");
    await pageB.locator("#task-input").press("Enter");
    await waitIdle(pageB);
    await waitText(pageB, "#remaining-count", "2");
    assert.equal(await pageB.locator("#active-list .task-item").count(), 2);

    await assertNoHorizontalOverflow(pageB, "mobile tasks 390");
    await assertA11yBasics(pageB, "mobile tasks 390");
    const deleteBox = await pageB.locator(".task-delete").first().boundingBox();
    assert.ok(deleteBox.width >= 44 && deleteBox.height >= 44, "delete target should be at least 44px");
    const logoutBox = await pageB.locator("#logout-button").boundingBox();
    assert.ok(logoutBox.height >= 44, "logout target should be at least 44px tall");
    await screenshot(pageB, "mobile-tasks.png", { fullPage: true });

    await taskIn(pageB.locator("#active-list"), "喝够八杯水").locator(".task-toggle").tap();
    await waitIdle(pageB);
    await waitText(pageB, "#remaining-count", "1");
    await waitText(pageB, "#progress-caption", "已完成 1 / 2");
    assert.equal(await taskIn(pageB.locator("#done-list"), "喝够八杯水").locator(".task-checkbox").isChecked(), true);
    await screenshot(pageB, "mobile-progress.png", { fullPage: true });

    const deleteResponse = pageB.waitForResponse(
      (response) =>
        response.url().includes("/api/todos/") &&
        response.request().method() === "DELETE" &&
        response.status() === 200,
    );
    await taskIn(pageB.locator("#active-list"), "给自己泡一杯热茶").locator(".task-delete").tap();
    await deleteResponse;
    await waitIdle(pageB);
    await waitText(pageB, "#remaining-count", "0");
    await pageB.locator("#toast-action").tap();
    await waitIdle(pageB);
    await waitText(pageB, "#remaining-count", "1");
    assert.equal(await taskIn(pageB.locator("#active-list"), "给自己泡一杯热茶").count(), 1);
    assert.equal(await pageB.locator("#toast").isHidden(), true);

    await pageB.reload({ waitUntil: "networkidle" });
    await pageB.locator("#todo-view").waitFor({ state: "visible" });
    await waitIdle(pageB);
    await waitText(pageB, "#remaining-count", "1");
    assert.equal(await pageB.locator("#today-panel .task-item").count(), 2);
    await assertNoHorizontalOverflow(pageB, "mobile reload 390");
  });

  await step("手机端历史视图：统计卡与往日清单不溢出、可切换回今天", async () => {
    await pageB.locator("#history-tab").tap();
    await pageB.locator("#history-panel").waitFor({ state: "visible" });
    await pageB.waitForFunction(
      () => document.querySelector("#history-ready")?.hidden === false,
    );
    assert.match(await pageB.locator("#history-avg-rate").innerText(), /^\d+%$/);
    assert.match(await pageB.locator("#history-recorded-days").innerText(), /^[1-9]\d*$/);
    assert.ok((await pageB.locator(".history-day").count()) >= 1);
    await assertNoHorizontalOverflow(pageB, "mobile history 390");
    await screenshot(pageB, "mobile-history.png", { fullPage: true });
    await pageB.locator("#today-tab").tap();
    await pageB.locator("#today-panel").waitFor({ state: "visible" });
    await waitText(pageB, "#remaining-count", "1");
  });

  await step("窄屏 360px / 320px 与横屏宽度下仍无横向溢出", async () => {
    for (const width of [360, 320]) {
      await pageB.setViewportSize({ width, height: 800 });
      await pageB.waitForTimeout(180);
      await assertNoHorizontalOverflow(pageB, `mobile tasks ${width}`);
      const progress = await pageB.locator(".progress-card").boundingBox();
      assert.ok(progress.x >= 0 && progress.x + progress.width <= width + 0.5);
      const addBox = await pageB.locator("#add-button").boundingBox();
      assert.ok(addBox.x >= 0 && addBox.x + addBox.width <= width + 0.5);
    }
    await screenshot(pageB, "mobile-320-tasks.png", { fullPage: true });
    await pageB.setViewportSize({ width: 360, height: 780 });
    await pageB.waitForTimeout(180);
    await screenshot(pageB, "mobile-360-tasks.png", { fullPage: true });

    // Signed-out auth view at the smallest supported width.
    await pageB.evaluate(() => window.scrollTo(0, 0));
    await pageB.locator("#logout-button").tap();
    await pageB.locator("#auth-view").waitFor({ state: "visible" });
    await pageB.setViewportSize({ width: 320, height: 700 });
    await pageB.waitForTimeout(180);
    await assertNoHorizontalOverflow(pageB, "mobile auth 320");
    const authButton = await pageB.locator("#auth-submit").boundingBox();
    assert.ok(authButton.x >= 0 && authButton.x + authButton.width <= 320 + 0.5);
    await pageB.locator("#toast").waitFor({ state: "hidden", timeout: 6000 });
    await screenshot(pageB, "mobile-320-auth.png", { fullPage: true });
  });

  await step("桌面端确认第一个账号仍保留自己的数据（服务端隔离）", async () => {
    await pageA.bringToFront();
    await pageA.waitForTimeout(650);
    await waitIdle(pageA);
    await pageA.reload({ waitUntil: "networkidle" });
    await pageA.locator("#todo-view").waitFor({ state: "visible" });
    await waitIdle(pageA);
    await waitText(pageA, "#remaining-count", "0");
    assert.equal(await pageA.locator("#done-list .task-item").count(), 1);
    assert.equal(await taskIn(pageA.locator("#done-list"), "完成周报").count(), 1);
    assert.equal(await pageA.locator("#user-email").innerText(), emailA);
    const foreign = await pageA.evaluate(async () => {
      const response = await fetch("/api/todos/00000000-0000-4000-8000-000000000000", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return { status: response.status, body: await response.json() };
    });
    assert.equal(foreign.status, 410);
    assert.equal(foreign.body.error.code, "TASK_NOT_FOUND");
  });

  const contextC = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    deviceScaleFactor: 1,
    locale: "zh-CN",
    colorScheme: "light",
  });
  const pageC = await contextC.newPage();
  pageC.setDefaultTimeout(16000);
  attachDiagnostics(pageC, "offline");

  await step("离线使用：新增与勾选立即生效、断网重开仍在，联网后自动同步", async () => {
    await pageC.goto(baseUrl, { waitUntil: "networkidle" });
    await registerThroughUi(pageC, {
      email: `offline.e2e.${runId}@example.com`,
      password: "Offline-tide-2026!",
    });
    await pageC.locator("#todo-view").waitFor({ state: "visible" });
    await waitIdle(pageC);

    // Ensure the service worker controls the page and has cached this account's
    // API snapshots before going offline.
    await pageC.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((resolve) => {
          navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true });
          setTimeout(resolve, 3000);
        });
      }
    });
    await pageC.reload({ waitUntil: "networkidle" });
    await pageC.locator("#todo-view").waitFor({ state: "visible" });
    await waitIdle(pageC);

    allowExpectedOfflineFailure = true;
    await contextC.setOffline(true);
    await pageC.locator("#task-input").fill("离线也要记得喝水");
    await pageC.locator("#add-button").click();
    await pageC.waitForFunction(() =>
      document.querySelector("#active-list")?.textContent.includes("离线也要记得喝水"),
    );
    await waitText(pageC, "#cloud-text", "离线待同步 1 项");

    // Reloading while still offline must boot from the cached shell + local data.
    await pageC.reload({ waitUntil: "domcontentloaded" });
    await pageC.locator("#todo-view").waitFor({ state: "visible" });
    assert.equal(await taskIn(pageC.locator("#active-list"), "离线也要记得喝水").count(), 1);
    await waitText(pageC, "#cloud-text", "离线待同步 1 项");

    // Checking a task offline is also queued and applied immediately.
    await taskIn(pageC.locator("#active-list"), "离线也要记得喝水").locator(".task-toggle").click();
    await waitText(pageC, "#remaining-count", "0");
    await waitText(pageC, "#cloud-text", "离线待同步 2 项");

    await contextC.setOffline(false);
    await pageC.evaluate(() => window.dispatchEvent(new Event("online")));
    await waitIdle(pageC);
    await waitText(pageC, "#cloud-text", "已同步云端");

    await pageC.reload({ waitUntil: "networkidle" });
    await pageC.locator("#todo-view").waitFor({ state: "visible" });
    await waitIdle(pageC);
    const synced = taskIn(pageC.locator("#done-list"), "离线也要记得喝水");
    assert.equal(await synced.count(), 1);
    assert.equal(await synced.locator(".task-checkbox").isChecked(), true);

    const swState = await pageC.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return {
        controlled: Boolean(navigator.serviceWorker.controller),
        caches: await caches.keys(),
      };
    });
    assert.ok(swState.caches.some((key) => key.startsWith("tide-notes-v3")));
    allowExpectedOfflineFailure = false;
    await screenshot(pageC, "desktop-offline-synced.png");
  });

  await step("静态资源与安全响应头：CSP、图标、manifest", async () => {
    const checks = await pageA.evaluate(async () => {
      const paths = ["/favicon.svg", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/assets/fonts/tide-serif.woff2"];
      const results = {};
      for (const item of paths) {
        const response = await fetch(item);
        results[item] = { status: response.status, size: (await response.arrayBuffer()).byteLength };
      }
      const manifest = await (await fetch("/manifest.webmanifest")).json();
      return { results, manifestName: manifest.name, display: manifest.display };
    });
    for (const [resource, info] of Object.entries(checks.results)) {
      assert.equal(info.status, 200, resource);
      assert.ok(info.size > 500, resource);
    }
    assert.match(checks.manifestName, /潮汐清单/);
    assert.equal(checks.display, "standalone");
    const headlineFont = await pageA.locator("#today-heading").evaluate((node) => getComputedStyle(node).fontFamily);
    assert.match(headlineFont, /Tide Serif/);
    const fontLoaded = await pageA.evaluate(async () => {
      await document.fonts.ready;
      return document.fonts.check('600 40px "Tide Serif"', "今天慢慢来");
    });
    assert.equal(fontLoaded, true, "self-hosted display font should load");

    const headers = await pageA.evaluate(async () => {
      const response = await fetch("/");
      return Object.fromEntries(response.headers.entries());
    });
    const csp = headers["content-security-policy"] || "";
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.equal(headers["x-frame-options"], "DENY");
    const apiHeaders = await pageA.evaluate(async () => {
      const response = await fetch("/api/auth/session");
      return Object.fromEntries(response.headers.entries());
    });
    assert.equal(apiHeaders["cache-control"], "no-store");
  });

  assert.deepEqual(
    unexpectedErrors,
    [],
    `Unexpected browser errors:\n${unexpectedErrors.join("\n")}`,
  );
  report.finishedAt = new Date().toISOString();
  report.passed = true;
  report.testedTasks = { text: "完成周报", completed: true };
  await writeFile(path.join(artifactDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`\n全部 ${steps.length} 项端到端检查通过：${baseUrl}`);
  console.log(`截图与报告：${artifactDir}`);
} catch (error) {
  report.finishedAt = new Date().toISOString();
  report.passed = false;
  report.error = error.stack || String(error);
  await writeFile(path.join(artifactDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8").catch(() => {});
  try {
    await pageA.screenshot({ path: path.join(artifactDir, "failure-desktop.png"), fullPage: true });
  } catch {}
  try {
    if (typeof pageB !== "undefined") {
      await pageB.screenshot({ path: path.join(artifactDir, "failure-mobile.png"), fullPage: true });
    }
  } catch {}
  console.error(`\n端到端检查失败：${error.stack || error}`);
  if (unexpectedErrors.length) console.error(`浏览器异常：\n${unexpectedErrors.join("\n")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
