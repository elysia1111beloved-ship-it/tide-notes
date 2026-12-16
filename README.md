# 潮汐清单 · Tide Notes

一个只专注“今天”的待办清单网站。用一杯茶的时间写下今天真正重要的几件事，登录后数据自动保存在云端，手机和电脑都能用。

**线上地址：<https://tide-notes-today.netlify.app>**

**GitHub 仓库：<https://github.com/elysia1111beloved-ship-it/tide-notes>**

**安装包下载：<https://github.com/elysia1111beloved-ship-it/tide-notes/releases/tag/v1.1.1>**

[![License: MIT](https://img.shields.io/badge/License-MIT-f38b6b.svg)](LICENSE)
[![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-1a6461.svg)](package.json)
[![No runtime dependencies](https://img.shields.io/badge/frontend-zero%20dependencies-f38b6b.svg)](public/app.js)

![桌面端今日清单](tests/artifacts/prod/desktop-tasks.png)

<p>
  <img src="tests/artifacts/prod/mobile-auth.png" alt="手机端登录页" width="320" />
  <img src="tests/artifacts/prod/mobile-tasks.png" alt="手机端今日清单" width="320" />
</p>

## 客户端安装包

同一套清单提供三个入口，数据共用同一个云端账号：

| 平台 | 入口 | 说明 |
| --- | --- | --- |
| 网页 | <https://tide-notes-today.netlify.app> | 手机浏览器可直接「添加到主屏幕」安装为 PWA |
| Android 7.0+（API 24） | GitHub Release 中的 `tide-notes-1.1.1.apk` | 原生 WebView 包装，内置离线页面资源；v1.1.1 修复内置 HTML 被显示为源码的问题，已用 v2/v3 方案自签名；下载后允许未知来源即可安装 |
| Windows 10/11 64 位 | GitHub Release 中的 `Tide Notes Setup 1.1.0.exe` / `Tide Notes 1.1.0 portable.exe` | Electron 桌面壳，已做 Authenticode 自签名；提供安装版与免安装版 |

安装包均为**自签名**，能保证文件未被篡改，但不会被 Android / Windows 默认信任：安装时会出现「未知来源」或「未知发布者」提示，确认来源后选择仍要安装/运行即可。签名私钥仅保存在构建环境本地，不进入仓库；若要正式发行，请替换为自己的可信代码签名证书。

可复现构建脚本与说明分别位于 [`apps/android/README.md`](apps/android/README.md) 与 [`apps/desktop/README.md`](apps/desktop/README.md)；Release 页面提供 SHA-256 校验和。

### 离线与同步

- **Android**：构建时把网页资源打包进 APK 的 `assets/public/`，WebView 拦截本站静态资源请求并从本地返回；因此**首次打开即使没有网络也能显示界面**。数据接口仍走网络，断网时界面使用本地缓存。
- **Windows / PWA**：通过 Service Worker 缓存应用外壳与只读接口；首次联网打开后即可离线进入并查看缓存数据。
- 三端共用同一套本地队列：离线时的新增/勾选/删除先写入本机并立即生效，恢复网络后自动重放，界面会显示「离线待同步 N 项」。
- 离线新增任务会生成 UUID 与当天（北京时间）的 `dayKey`，第二天同步时不会被误算成新任务；服务端对相同 UUID 幂等，重试不会产生重复项。

## 已实现的功能

- **账号登录**：邮箱 + 密码注册、登录、退出；登录状态在刷新后保持。未登录用户只能看到登录/注册页，API 不会返回任何待办数据。
- **今日待办**：支持点击或回车新增、勾选完成、取消完成、删除；删除后可在提示条里撤销。
- **顺延事项**：昨天及更早未完成的待办会在今天单独分组显示，并标注「已拖 N 天」；可以直接勾选完成或删除。
- **多日历史**：在「历史」标签页按日期倒序查看往日清单，每天显示完成率与任务明细，支持继续加载更早记录。
- **完成率统计**：历史页汇总「按日平均完成率」「总完成率」「记录天数」「累计任务数」。
- **剩余计数**：顶部实时显示还剩多少件未完成，并显示已完成数量、总数量、百分比进度环；全部完成后文案会变成“今天都完成啦”。
- **空白校验**：前端和后端都会先整理首尾空白、连续空白及不可见的零宽字符；只含空格、全角空格、换行或零宽字符的任务不会发送、不会入库。单条最多 120 个字符。
- **手机可用**：从 320px 到桌面宽度均无横向溢出；主要触控目标 ≥ 44px；输入框字号 16px 避免 iOS 自动缩放；适配刘海屏安全区；带 PWA manifest 与自托管图标、字体。
- **云端存储**：Netlify Functions + Netlify Blobs（强一致性），部署在 HTTPS 公网。每个账号的待办、会话与密码摘要相互隔离，每个自然日的清单独立归档。
- **安全**：
  - 密码使用随机盐的 `scrypt`（N=32768、r=8、p=1）保存，只保存摘要与盐；比较使用 `timingSafeEqual`；未知账号也执行同等推导，避免通过响应时间枚举账号。
  - 会话令牌为 32 字节随机值，只在服务端保存 SHA-256 摘要；生产 Cookie 为 `__Host-tide_session`，带 `Secure`、`HttpOnly`、`SameSite=Lax`、`Path=/`，有效期 30 天。
  - 登录失败按“IP + 邮箱”在 15 分钟窗口内限制到 8 次；超限返回 `429` 与 `Retry-After`。
  - 写操作校验同源 `Origin`；API 只接受 `application/json`，限制请求体大小，错误信息不回传内部异常或用户数据。
  - 返回 `CSP`、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`、`HSTS` 等响应头；应用自身没有任何内联脚本、内联样式或第三方运行时依赖。

## 线上验证

最后部署：**2026-12-16**，`https://tide-notes-today.netlify.app`，网页端版本 **v1.1.0**；Android APK 修复版 **v1.1.1**（仅替换 Android 壳的 MIME 处理，网页功能未变）。

API / 存储 / 安全单测 **16 项全部通过**（含历史分组与平均完成率、逾期天数、离线 UUID 幂等补录）。最终一轮公网浏览器端到端测试 **21 项全部通过**，覆盖桌面 1440×900 与手机 390×844、360px、320px 视口：匿名访客被拦截、注册、空白任务被拒、增删改与撤销、剩余计数、刷新持久化、跨天顺延标注「已拖 1 天」、历史视图与统计、顺延任务勾选/跨日删除/撤销、退出登录、错误密码提示、重新登录取回数据、两个账号的数据隔离、手机历史视图，以及 **Service Worker 缓存 + 断网重开 + 离线新增/勾选 + 联网自动同步** 和静态资源/安全头检查。报告位于 [`tests/artifacts/prod/report.json`](tests/artifacts/prod/report.json)，公网截图位于 `tests/artifacts/prod/`。

两点说明：

1. **Netlify 免费套餐徽章与严格 CSP**：上面链接是新建的 Netlify 免费站点，平台会在响应中注入一个 “Powered by Netlify” 徽章脚本（无法在当前套餐关闭）。本站的严格 `Content-Security-Policy` 会拦截该脚本创建内联样式的尝试，所以它不会出现在页面上，也不会遮挡手机端按钮；浏览器控制台会出现由平台徽章触发的 CSP 提示。公网 E2E 把这两条特定提示单独记入 `knownHostBadgeCspErrors`；离线测试时平台徽章脚本的加载失败单独记入 `knownHostBadgeOfflineErrors`，其余异常仍会导致测试失败。**这不影响本站任何功能。** 若以后升级套餐并关闭徽章，这些提示就会消失；若希望显示徽章，则需放宽 CSP 的 `style-src` 并为徽章脚本加哈希或 nonce。
2. **时区与归档**：一个“今日”固定按 `Asia/Shanghai`（中国标准时间）计算，避免同一账号跨设备看到的日期不一致。过了零点打开或停留在页面，会自动加载新一天的空白清单；昨天的未完成事项进入「顺延事项」并标注拖拽天数，已完成的留在历史记录里。撤销删除适用于任意日期的任务。

## 本地运行

要求 Node.js 22+（生产函数使用 Netlify Node 22 运行时）。

```powershell
npm install
npx netlify login   # 浏览器授权 Netlify CLI
npm run dev         # http://localhost:8888
```

本地 `netlify dev` 会模拟 Functions、Headers 与 Blob 存储（保存在 `.netlify/`）。应用不需要数据库迁移、外部 API key 或环境变量；Netlify 自动为同站点函数注入 Blob 存储凭据。

## 测试

```powershell
# 14 个 API/存储/安全单测：scrypt、会话、并发注册、限流、空白校验、越权隔离、跨日归档、CSRF 等
npm test

# 本地完整浏览器 E2E（需 npm run dev 正在运行）
$env:BASE_URL = "http://localhost:8888"
npm run test:e2e

# 公网完整 E2E（本次使用了本机代理；如直连可去掉 E2E_PROXY）
$env:BASE_URL = "https://tide-notes-today.netlify.app"
$env:E2E_PROXY = "http://127.0.0.1:7897"
$env:ARTIFACT_DIR = "tests/artifacts/prod"
npm run test:e2e
```

E2E 使用已安装的 Chrome（可用 `CHROME_PATH` 指定路径）和 `playwright-core`，每次运行会生成随机测试账号，并将截图和 `report.json` 写到 `ARTIFACT_DIR`。如需观察浏览器可设置 `HEADLESS=false`。

## 项目结构

```text
tide-todo/
├─ public/                    # 纯静态前端，无构建步骤、无第三方运行时
│  ├─ index.html              # 语义化页面、鲸鱼插画、任务模板
│  ├─ styles.css              # 深海绿 + 暖纸色设计、响应式/动效/焦点态
│  ├─ app.js                  # 视图、表单、乐观更新、撤销、跨日与可见性刷新
│  ├─ favicon.svg / icons/    # 站点图标与 PWA 图标
│  ├─ manifest.webmanifest    # 可安装 Web App 清单
│  └─ assets/fonts/           # 仅用于标题的 Noto Serif SC 字形子集（约 16 KB）与 SIL OFL 许可
├─ server/
│  ├─ app.mjs                 # Fetch API 风格路由、认证、校验、状态码
│  ├─ security.mjs            # scrypt、会话令牌、邮箱/任务整理、日期工具
│  └─ repository.mjs          # BlobRepository：所有数据访问与原子认领
├─ netlify/functions/api.mjs  # Netlify 入口，/api/* 全部路由到一个函数
├─ netlify.toml               # 发布目录、函数目录、CSP 等安全响应头
├─ scripts/generate-icons.mjs # 从同一 SVG 图形生成 PNG 图标
└─ tests/
   ├─ api.test.mjs            # Node 内置测试运行器
   ├─ memory-store.mjs        # 带条件写的 Blob 存储测试替身
   ├─ e2e.mjs                 # Playwright/Chrome 端到端与截图
   └─ artifacts/              # prod/ 线上报告与截图；local/ 本地测试产物
```

## API 概要

所有接口返回 JSON、`Cache-Control: no-store`；错误结构为 `{ "error": { "code", "message", "fields?" } }`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/auth/session` | 当前登录用户或 `null` |
| `POST` | `/api/auth/register` | 创建账号并登录；重复邮箱返回 `409` |
| `POST` | `/api/auth/login` | 登录；错误凭据 `401`，频繁失败 `429` |
| `POST` | `/api/auth/logout` | 撤销服务端会话并清除 Cookie，`204` |
| `GET` | `/api/todos` | 当天的任务与 `stats.remaining / completed / total` |
| `POST` | `/api/todos` | 新增当天任务；空任务 `422 TASK_REQUIRED` |
| `PATCH` | `/api/todos/:id` | `{ "completed": true/false }` 切换完成状态 |
| `DELETE` | `/api/todos/:id` | 软删除；返回删除前的任务快照 |
| `POST` | `/api/todos/:id/restore` | 撤销当天的删除 |

已删除或不存在的任务返回 `410 TASK_NOT_FOUND`（也用于跨账号访问，不泄露是否存在）；过期任务操作返回 `409 TASK_ARCHIVED`。

## 云端数据模型

Blob store 名称为 `tide-todo`，采用 strong consistency。所有键按用途分组，读取后始终校验归属：

```text
users/{uuid}                 # id、标准化邮箱、scrypt 摘要/盐、创建时间
email-index/{sha256(email)}  # -> { userId }，onlyIfNew 原子占位保证邮箱唯一
sessions/{sha256(token)}     # userId、expiresAt
todos/{userId}/{taskId}      # text、completed、dayKey、createdAt、updatedAt、deletedAt
throttle/{sha256(ip|email)}  # 失败次数与重置时间
```

注册时先 `onlyIfNew` 创建用户，再 `onlyIfNew` 认领邮箱索引；认领冲突则删除刚创建的用户并返回 `409`。任务用 UUID 单独成键，新增不会覆盖其他任务。软删除保留记录以支持撤销，目前不提供历史查询或永久清理；这是小型个人清单的简化取舍。

## 部署

```powershell
npx netlify sites:create --name <全局唯一站点名>
npx netlify deploy --no-build --prod
```

注意：2026 年新建的 Netlify 项目默认是 Private（需团队成员登录才可访问）。部署后需在 Netlify 项目的 **Project configuration → General → Visitor access** 改为 **Public**；命令行等价操作是对站点 API `PATCH /api/v1/sites/{site_id}`，请求体 `{ "sso_login": false }`。本项目已设为 Public 并通过匿名 HTTP 验证。

## 设计

“潮汐清单”把每日待办做成一张温润的纸质卡片：左侧是深海绿、珊瑚色落日与一条浮出水面的小鲸鱼，右侧是暖纸色的留白和珊瑚色行动按钮。标题使用自托管的中文衬线字形子集，正文使用系统无衬线字体，呼应“慢一点，也是在向前”。

视觉细节：鲸鱼轻轻起伏、喷水汽，空状态的小鲸尾摇摆；完成时复选框变为深海绿，任务以柔和删除线留在“已完成”分组；进度环从珊瑚色弧线展示完成百分比；系统开启 `prefers-reduced-motion` 时所有动效自动关闭。

未包含（本次范围之外）：找回密码、邮箱验证、第三方登录、多日历史视图、团队共享清单、原生 App。

## 开源许可

本项目以 [MIT License](LICENSE) 开源，欢迎 Issue、Fork 和 Pull Request。

标题字体使用 [Noto Serif SC](https://github.com/notofonts/noto-cjk) 的字形子集，按其自带的 [SIL Open Font License 1.1](public/assets/fonts/OFL.txt) 授权；页面运行时不需要访问 Google Fonts 或其他第三方服务。
