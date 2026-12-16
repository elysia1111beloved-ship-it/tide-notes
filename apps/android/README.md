# 潮汐清单 Android 包装版

这是一个原生 WebView 包装 APK：应用启动后加载 `https://tide-notes-today.netlify.app`，同时把 `public/` 里的网页资源打包进 APK 作为离线应用外壳。

- 包名：`com.elysia.tidenotes`
- 应用名：`潮汐清单`
- 版本：`versionCode 4` / `versionName 1.1.1`（修复内置页面被当纯文本显示、改为规范 MIME 类型与 UTF-8 编码）
- `minSdkVersion 24` / `targetSdkVersion 35`
- 权限：`android.permission.INTERNET`
- 启动器图标：由 `public/icons/icon-512.png` 生成各密度 PNG，位于 `res/mipmap-*/ic_launcher.png`
- 离线页面：`public/` 会被复制到 `assets/public/` 并打包进 APK，WebView 拦截本站静态资源请求并从本地返回

## 环境要求

- Windows + PowerShell 7 或 Windows PowerShell 5.1
- JDK 17+（本机使用 JDK 21；脚本会自动寻找 `JAVA_HOME` 或常见 JDK 安装目录）
- Python 3（用于把 `classes.dex` 追加到 APK）
- 网络连接；如需代理，在构建时传入 `-Proxy 'http://127.0.0.1:7897'`（示例），脚本不会把代理地址写入仓库

脚本会下载并复用 Android SDK 命令行工具、`platform-tools`、`platforms;android-35` 与 `build-tools;35.0.0`，不需要 Android Studio 或 Gradle。

## 构建命令

在仓库根目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\apps\android\build.ps1
```

如果本机不需要代理：

```powershell
powershell -ExecutionPolicy Bypass -File .\apps\android\build.ps1 -Proxy ''
```

需要代理时：

```powershell
powershell -ExecutionPolicy Bypass -File .\apps\android\build.ps1 -Proxy 'http://127.0.0.1:7897'
```

构建产物：

- `releases/android/tide-notes-1.1.1.apk`
- `releases/android/SHA256SUMS.txt`

构建脚本会先调用 `scripts/generate-icons.py` 重新生成图标、把仓库 `public/` 复制到 `assets/public/`，再编译资源；中间日志与验证证据位于 `apps/android/build/`：`apksigner-verify.txt`、`aapt2-badging.txt`。badging 中应能看到 `application: label='潮汐清单' icon='res/mipmap-mdpi-v4/ic_launcher.png'`。

## 安装方式

方式一：把 APK 传到手机后点击安装，并在系统提示中允许“未知来源”安装。

方式二：已安装 `adb` 时执行：

```powershell
adb install -r .\releases\android\tide-notes-1.1.1.apk
```

## 签名说明

本 APK 使用构建脚本首次运行时自动生成的 `apps/android/keystore/release.jks` 中的**自签名演示密钥**签名，证书主题为 `CN=Tide Notes Self Signed, OU=Tide Notes, O=Tide Notes, L=Shanghai, ST=Shanghai, C=CN`。该密钥只保存在本地，已加入 `.gitignore`，不会提交到仓库。它是仅供下载安装演示的本地密钥，**不是 Google Play 可信证书**，不会获得 Play 商店的官方信任链。

构建脚本请求 v1、v2、v3 签名；由于 `minSdkVersion 24`，`apksigner` 实际只对这套配置保留 v2/v3 签名，验证输出为 v2 `true`、v3 `true`、v1 `false`。脚本用 `apksigner verify --verbose --print-certs` 验证。正式发布到应用商店时，应替换为项目自己的正式签名密钥并妥善保管，不要使用仓库中的演示密钥。

## 已知限制

- 页面资源已内置，断网也能打开；但账号登录、云端读取/同步仍需要网络。离线期间的改动会进入本地队列，联网后自动重放。
- 站内 `http(s)` 链接留在 WebView 内，非 `http(s)` 链接与下载请求交给系统浏览器/外部应用处理。
- 没有推送通知、原生账号体系、后台同步等原生能力。
- 自签名 APK 在部分 Android 版本/厂商系统上会提示“未知来源”“风险应用”或要求额外确认。
