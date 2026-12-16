# 潮汐清单 Tide Notes v1.0.1

一个只专注「今天」的待办清单。账号登录、手机友好、云端存储，今天的小事一件一件慢慢收好。

本次为 **Android 图标修复版**：v1.0.0 的 APK 未声明 `android:icon`，系统显示默认机器人图标；v1.0.1 已补上潮汐清单启动器图标并提升 `versionCode` 到 2，可直接覆盖安装。Windows 桌面版内容未变化，仍可使用 [v1.0.0 的 Windows 安装包](https://github.com/elysia1111beloved-ship-it/tide-notes/releases/tag/v1.0.0)。

## 下载安装

| 平台 | 文件 | 安装方式 |
| --- | --- | --- |
| Android 7.0+（API 24） | `tide-notes-1.0.1.apk` | 下载后打开，允许「未知来源」安装 |
| Windows 10/11 64 位 | `Tide Notes Setup 1.0.0.exe` | 双击安装；如出现「未知发布者」提示，选择「仍要运行」 |
| Windows 10/11 64 位（免安装） | `Tide Notes 1.0.0 portable.exe` | 下载后直接运行 |

本 Release 资源：Android `tide-notes-1.0.1.apk` 与 `android-SHA256SUMS.txt`。Windows 安装包与校验和见 v1.0.0。

也可以直接使用网页版：<https://tide-notes-today.netlify.app>

## 功能

- 邮箱注册、登录、退出，登录状态刷新后保持，账号之间数据隔离
- 新增、勾选完成、取消完成、删除与撤销删除
- 实时剩余数量、完成进度环、全部完成提示
- 空白任务（含空格、全角空格、零宽字符）前后端双重拦截
- 按北京时间自动切换「今日」，昨日任务云端归档
- 手机端 320px 起可用，支持 PWA 安装

## 安全与隐私

- 密码使用随机盐 scrypt 摘要保存，不保存明文
- 会话令牌只存 SHA-256 摘要，生产 Cookie 为 HttpOnly + Secure + SameSite
- 登录失败限流、同源检查、严格 CSP、无第三方运行时脚本

## 签名说明

安装包使用**自签名证书**签署，保证下载后文件未被篡改，并可用于直接安装。自签名证书不在操作系统/浏览器的受信任发布者列表中，因此：

- Android 会提示来源未知，需要手动允许安装；
- Windows SmartScreen / UAC 可能显示「未知发布者」，需要选择「仍要运行」。

这不是产品缺陷。若要消除提示，需要向 CA 购买代码签名证书并对安装包重新签名。

## 已知限制

- 手机与 PC 程序都是线上站点的原生 WebView / Electron 包装，需要联网使用；数据保存在云端。
- 当前不包含找回密码、多日历史视图、团队共享清单。

完整源码与文档：<https://github.com/elysia1111beloved-ship-it/tide-notes>
