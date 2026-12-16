/**
 * Publishes the v1.0.0 GitHub release with the signed installers.
 *
 * The GitHub token is read from Git Credential Manager; it is never printed
 * or written to disk by this script.
 *
 * Usage:
 *   $env:NODE_USE_ENV_PROXY="1"   # 如本机需要代理，再设置 HTTPS_PROXY/HTTP_PROXY
 *   node scripts/publish-release.mjs
 */
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = process.env.GITHUB_REPOSITORY || "elysia1111beloved-ship-it/tide-notes";
const tag = process.env.RELEASE_TAG || "v1.0.0";
const api = "https://api.github.com";
const uploadApi = "https://uploads.github.com";
const userAgent = "tide-notes-release-publisher";

function getToken() {
  const result = spawnSync(
    "git",
    ["credential", "fill"],
    {
      input: "protocol=https\nhost=github.com\n\n",
      encoding: "utf8",
      timeout: 20000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    },
  );
  if (result.status !== 0) throw new Error("无法从 Git 凭证管理器读取 GitHub 凭据");
  const fields = Object.fromEntries(
    (result.stdout || "")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
      }),
  );
  if (!fields.password) throw new Error("GitHub 凭据为空");
  return fields.password;
}

const token = getToken();
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "User-Agent": userAgent,
  "X-GitHub-Api-Version": "2022-11-28",
};

async function request(url, options = {}) {
  let response;
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      response = await fetch(url, {
        ...options,
        headers: { ...headers, ...(options.headers || {}) },
        signal: AbortSignal.timeout(180000),
      });
      if (response.status < 500 && response.status !== 429) break;
      lastError = new Error(`${response.status} 服务暂时不可用`);
    } catch (error) {
      lastError = error;
    }
    if (attempt === 4) throw lastError;
    const delay = attempt * 2000;
    console.log(`  网络波动，${delay / 1000}s 后重试（${attempt}/4）…`);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const detail = typeof body === "string" ? body : JSON.stringify(body);
    throw new Error(`${response.status} ${url}: ${detail.slice(0, 800)}`);
  }
  return body;
}

const releaseNotes = await readFile(path.join(root, "releases", "RELEASE_NOTES.md"), "utf8");

let release;
try {
  release = await request(`${api}/repos/${repo}/releases`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tag_name: tag,
      name: `潮汐清单 Tide Notes ${tag}`,
      body: releaseNotes,
      draft: false,
      prerelease: false,
      generate_release_notes: false,
    }),
  });
  console.log(`已创建 Release ${tag}`);
} catch (error) {
  if (!String(error.message).includes("already_exists")) throw error;
  release = await request(`${api}/repos/${repo}/releases/tags/${tag}`);
  console.log(`Release ${tag} 已存在，更新安装包`);
  const existing = await request(`${api}/repos/${repo}/releases/${release.id}/assets`);
  for (const asset of existing) {
    await request(`${api}/repos/${repo}/releases/assets/${asset.id}`, { method: "DELETE" });
    console.log(`  删除旧资源 ${asset.name}`);
  }
}

const assetDirs = (process.env.RELEASE_ASSET_DIRS || "android,windows")
  .split(",")
  .map((name) => path.join(root, "releases", name.trim()))
  .filter(Boolean);
const assets = [];
for (const dir of assetDirs) {
  for (const name of await readdir(dir)) {
    const file = path.join(dir, name);
    if ((await stat(file)).isFile()) {
      // Both platform folders contain a SHA256SUMS.txt; disambiguate them.
      const assetName =
        name.toLowerCase() === "sha256sums.txt"
          ? `${path.basename(dir)}-SHA256SUMS.txt`
          : name;
      assets.push({ name: assetName, file });
    }
  }
}
if (!assets.some((asset) => asset.name.endsWith(".apk"))) {
  throw new Error("缺少 Android APK，发布中止");
}
const includesWindows = assetDirs.some((dir) => path.basename(dir) === "windows");
if (includesWindows && !assets.some((asset) => /\.exe$/i.test(asset.name))) {
  throw new Error("缺少 Windows 安装包，发布中止");
}

for (const asset of assets.sort((a, b) => a.name.localeCompare(b.name))) {
  const bytes = await readFile(asset.file);
  const uploaded = await request(
    `${uploadApi}/repos/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(asset.name)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    },
  );
  console.log(`  已上传 ${asset.name} (${(bytes.length / 1024 / 1024).toFixed(2)} MB) -> ${uploaded.browser_download_url}`);
}

console.log(`\nRelease 地址：${release.html_url}`);
