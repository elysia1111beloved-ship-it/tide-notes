# 潮汐清单 / Tide Notes Windows 桌面版

版本：`1.1.0`。这是一个 Electron 桌面壳，加载线上站点 <https://tide-notes-today.netlify.app>，窗口默认 1280×800，最小 380×640。

## 下载与安装

构建产物位于仓库根目录的 `releases/windows/`：

- `Tide Notes Setup 1.1.0.exe`：NSIS 安装器。双击安装，默认按用户安装，可修改安装目录，并创建桌面/开始菜单快捷方式。
- `Tide Notes 1.1.0 portable.exe`：免安装 portable 可执行文件。双击即可运行，不写入安装目录。
- `SHA256SUMS.txt`：上面两个 exe 的 SHA256。

建议下载后先核对 SHA256：

```powershell
Get-FileHash '.\Tide Notes Setup 1.1.0.exe' -Algorithm SHA256
Get-FileHash '.\Tide Notes 1.1.0 portable.exe' -Algorithm SHA256
```

## 签名与 SmartScreen 说明

本项目的 Windows PE 文件会由 `build.ps1` 使用本地生成的一次性/演示用自签名代码签名证书做 Authenticode 签名，签名算法为 SHA256。签名工具来自 NuGet 包 `Microsoft.Windows.SDK.BuildTools` 中的 `signtool.exe`，构建脚本会自动下载并缓存到 `apps/desktop/.tools/`。

- 这是自签名证书，不是购买的 EV 或 OV 代码签名证书。
- Windows 可能显示“未知发布者”或 SmartScreen 警告；这是预期行为，并不表示文件一定损坏。
- 用户需要确认来源是本项目后，选择“仍要运行”/“更多信息”→“仍要运行”。
- 证书私钥只生成在当前用户的证书存储中，构建脚本不导出私钥到仓库；本目录不包含可冒充正式发行者的私钥。
- 若未来把任何 `.pfx`/`.pem` 放进本目录，均只应视为本地自签名演示材料，不能用于冒充正式发行者。

`build.ps1` 会在签名后调用 `Get-AuthenticodeSignature` 和 `signtool verify /v` 输出验证信息。由于证书链未被 Windows 默认信任，`signtool verify /pa` 之类的严格信任链检查可能返回“不受信任的根证书”；这不代表签名本身无效。

## 已知限制

- 首次需要联网加载并注册 Service Worker；此后应用外壳与缓存数据可离线打开。
- 断网时的新增/勾选/删除会进入本地同步队列，恢复网络后自动重放；账号登录仍需网络。
- 不提供自动更新。升级需要手动下载新版本安装包。
- 外部链接会用系统默认浏览器打开，不会在桌面壳内替换当前页面。
- 当前只提供 Windows x64 产物。

## 安全设置

- `nodeIntegration: false`
- `contextIsolation: true`
- `sandbox: true`
- 未引入 `electron-updater`，未配置 publish provider，因此没有自动更新通道。
- 仅允许加载应用同源页面；站外链接交给系统浏览器处理。

## 本地开发

```powershell
cd apps/desktop
npm ci
npm start
```

生成图标：

```powershell
npm run icon
```

完整构建（图标、依赖、NSIS、portable、签名、SHA256SUMS）：

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

如果你的环境需要代理，请在运行命令前设置 `HTTPS_PROXY`、`HTTP_PROXY`、`NODE_USE_ENV_PROXY` 等环境变量；本仓库不保存任何代理地址或凭据。

依赖版本由同目录 `package-lock.json` 固定。构建脚本下载的 `signtool.exe` 版本固定在 `10.0.26100.3916`，缓存目录 `.tools/` 不纳入版本控制。
