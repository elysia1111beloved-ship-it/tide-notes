# 潮汐清单 Tide Notes v1.1.1（Android 修复版）

本次仅更新 Android APK，修复 v1.1.0 在手机上打开后直接显示 HTML 源码、排版失效的问题。

## 修复内容

- 根因：离线设备上的 WebView 会优先从 APK 内置的 `assets/public/` 返回页面。旧实现把 `text/html; charset=utf-8` 整串当作 `WebResourceResponse` 的 MIME 类型，并漏传编码参数，WebView 因而没有按 HTML 渲染，而是把源码显示成纯文本。
- 修复：MIME 类型改为规范值（`text/html`、`application/javascript`、`text/css`、`application/json` 等），文本编码单独传入 `utf-8`；只拦截 `GET` 静态资源请求，接口仍走网络。
- 版本：`versionCode 4` / `versionName 1.1.1`，沿用原签名证书，可直接覆盖安装旧版，不影响账号与云端数据。

## 下载

| 平台 | 文件 | 说明 |
| --- | --- | --- |
| Android 7.0+（API 24） | `tide-notes-1.1.1.apk` | 下载后打开，允许「未知来源」安装；可直接覆盖旧版 |

Android 校验和：`android-SHA256SUMS.txt`。

Windows 桌面版（`Tide Notes Setup 1.1.0.exe` / `Tide Notes 1.1.0 portable.exe`）与网页端功能不受此问题影响，继续使用 [v1.1.0](https://github.com/elysia1111beloved-ship-it/tide-notes/releases/tag/v1.1.0)：

- 网页版：<https://tide-notes-today.netlify.app>
- Windows 校验和：v1.1.0 中的 `windows-SHA256SUMS.txt`

## v1.1.0 功能回顾

- 多日历史视图：按日期倒序查看往日清单与每日完成率，支持加载更早记录。
- 顺延标注：昨天及更早未完成的事项进入今天的「顺延事项」并显示「已拖 N 天」。
- 完成率统计：按日平均完成率、总完成率、记录天数、累计任务数。
- 离线与自动同步：内置页面外壳离线可开，离线操作进入本地队列，联网自动重放。

## 签名说明

APK 使用自签名证书：可保证文件未被篡改，但不是 CA 信任的正式证书。安装时可能提示「未知来源」，确认来源后允许安装即可。

完整源码与文档：<https://github.com/elysia1111beloved-ship-it/tide-notes>
