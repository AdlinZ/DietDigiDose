# Preview 签名验证

## 2026-09-12 构建证据（历史）

2026-09-12 读取 GitHub Actions 成功运行日志，当时 HTTPS preview 已替代旧 preview-http：

| 运行 | 提交 | 日志中的profile及包名 | APK签名SHA-256 |
| --- | --- | --- | --- |
| [34490933958](https://github.com/AdlinZ/DietDigiDose/actions/runs/34490933958) | `865987cc2206bbdbcb4b725a64e128d4123cd1d4` | `preview` / `com.dietdigidose.app.preview` | `0c7b482180d86c3022a5295bdcfc02065b599ff4d5d96186149c52f07596590c` |
| [34143161394](https://github.com/AdlinZ/DietDigiDose/actions/runs/34143161394) | `ead90af3e462f4d15ccbd5938425b982d682521e` | `preview` / `com.dietdigidose.app.preview` | `0c7b482180d86c3022a5295bdcfc02065b599ff4d5d96186149c52f07596590c` |

两次`apksigner verify --verbose --print-certs`输出一致，且不同于工作流锁定的release摘要`7473251630e89fbad819b5193c07b857b3ac5b64244551c1bbad55460fbe9cd2`。这些是历史构建日志证据，不是当前开发分支的候选包验证，也不是设备覆盖安装证明。

当时核对的 `android-preview` Environment 中已存在preview keystore、密码、alias四项Secret和摘要变量。验收只读取配置名称，不导出私钥或密码。

## 构建门槛

工作流恢复持久preview密钥后，用`keytool -exportcert`导出公开证书，密码通过`-storepass:env`传入，不出现在命令参数中。`client/scripts/verify-preview-certificate.mjs`验证：

- 证书SHA-256与固定preview摘要一致。
- preview证书与release固定摘要不同。
- 当前时间处于有效期内，且剩余有效期至少365天。

脚本仅输出公开摘要、起止日期和有效期门槛。构建后继续由apksigner验证实际APK签名，apkanalyzer核对包名及构建号。有效期失败时不得通过自动生成新密钥绕过检查；需另行制定保持覆盖升级兼容性的处理方案。

`pnpm test:release`包含公开测试证书的规则回归。测试证书不是实际preview证书，仓库不含对应私钥，其有效期不代表真实签名有效期。

## #171 与 #185 共用的 Android 验收清单

### 先核定包身份

在已授权的隔离环境按 README 初始化，使用受信任的 HTTPS 测试 API。预览和正式应用的桌面名称都是“食光烙记”。请通过系统包名区分它们。旧环境文件如仍设置 `EXPO_PUBLIC_ANDROID_PACKAGE` 或 `EXPO_PUBLIC_IOS_BUNDLE_IDENTIFIER`，建议移除，让构建配置决定默认身份。指定了另一种发行身份时，配置解析会失败。

| EAS profile | 默认 Android 包名和 iOS bundle ID | 原生 APK 更新渠道 |
| --- | --- | --- |
| preview、china-preview、global-preview | `com.dietdigidose.app.preview` | preview |
| candidate | `com.dietdigidose.app` | candidate |
| production、china-production、global-production | `com.dietdigidose.app` | production |

candidate 与 production 共用包名，不能将二者当作一对可并存应用。单独的实验包名仅能验收该测试包。模拟器和无发布 profile 的本地开发不参与上述 APK 更新渠道。

- [ ] 先跑 `pnpm -w validate:release`、`pnpm -w test:release`。设置目标 profile 后，从 `client` 执行 `pnpm exec expo config --type introspect --json`，只摘录包身份、版本、原生更新元数据与无敏感信息的地址。不要保存整份环境或凭据。
- [ ] 核查 A、B 对应的独立发布记录。使用获准的持久 preview 签名流程，核实来源提交可从 main 追溯。每次真正打包按项目流程预留独立编号。配置解析不预留编号。以产物随附的 `release.json`、`build-identity.json`、`SHA256SUMS.txt` 和 APK 为准。仓库默认版本不能证明已发布的版本。
- [ ] 分别运行 `apksigner verify --verbose --print-certs`。对照渠道独立记录的固定 SHA-256，A、B 的唯一签名必须一致，并与正式签名不同。用上面的证书脚本检查公开证书的有效期，剩余至少 365 天。保留公开指纹、时间、文件字节数和文件摘要即可。不要导出私钥或临时换签。
- [ ] 用 `apkanalyzer manifest print` 检查两个包的 applicationId、versionName、versionCode 以及 `com.dietdigidose.updates.{channel,snapshot,origins}`。要求同一 preview 包名和渠道，`versionCode(B) > versionCode(A)`，快照和数字一一匹配。上海时区按 ISO 周计数，例 `26w53b` 对应 `265302`。

### 分开核对 API 与 APK 文件

1. **发现更新**　工作流的 `STAGING_BACKEND_BASE_URL` 进入 `EXPO_PUBLIC_BACKEND_BASE_URL`。核对 A、B 实际打包的 JS 配置。A 必须能向隔离 API 发出 `GET /api/v1/app-updates`，B 启动后也应能查询。核对本次候选与 staging 后端的来源提交 SHA。旧包可以来自更早的受信提交。
2. **下载文件**　`APK_DOWNLOAD_ORIGINS` 进入 `EXPO_PUBLIC_APK_DOWNLOAD_ORIGINS`。同一下载 origin 必须出现在 A、B 的原生白名单及服务端 `APP_UPDATE_ALLOWED_ORIGINS`。服务端使用规范化 HTTPS origin，带非默认端口时必须精确匹配。空白名单禁用下载。验证稳定文件 URL 直接返回完整 APK，核对 B 的文件大小和 SHA-256。
3. **设备可达**　两端可以不同域名。须在目标设备网络验证系统信任的证书链和主机名。仅桌面进程信任的证书、USB 回环、iOS 模拟器地址和仅允许生产来源的旧包，均不能证明小米可访问隔离环境。不得放宽 TLS 或修改生产指向。
4. **离线预检**　仅在已集成 #219 双包预检的版本，使用该分支的 Android 清单工具加 `--check-only --installed-apk` 校验真实 A 和候选 B。应返回 A 的 `installedBuildNumber` 以及 B 的 `buildNumber`。单包结果的旧版本为空，`hostedApkVerified: false` 仍需另验文件可达性。

### 获得设备授权后执行

- [ ] 记录受控设备已有的正式包与 preview 包。先确认没有覆盖、降级或清除既有安装的风险。若已有同包名更高版本，改用更高的合规候选。仅用获准的正式包核对并存，禁止向生产写入测试数据。
- [ ] 记录 A 的首次安装时间、版本和包名。在隔离环境登录合成账号，创建一条唯一测试记录，手动切换为非默认外观，重启确认基线。先留脱敏证据。
- [ ] 在 A 的“我的 → 关于食光烙记 → 检查应用更新”发现 B。下载校验后进入系统安装页，先取消，确认 A 和测试数据不变。再从应用内重试并确认更新。全程不卸载、不清数据。
- [ ] 打开 B，核对相同首次安装时间、更新后的版本与包名、合成账号登录态、测试记录和非默认外观。检查不再重复推荐 B，正式包依然独立且版本未变。保留取消、重试、系统确认及升级前后脱敏截图。默认值相同不足以证明自定义设置保留。

| 应记录的证据 | 正式包 | preview A | preview B |
| --- | --- | --- | --- |
| 来源 SHA、包名、渠道、快照及版本号 | 待填 | 待填 | 待填 |
| 证书指纹、有效期、文件摘要和大小 | 待填 | 待填 | 待填 |
| 隔离 API 与下载来源、端到端结果 | 无需在线操作 | 待填 | 待填 |
| 首次安装与更新时间、并存结果 | 待填 | 待填 | 待填 |
| 合成账号状态、标记记录、非默认设置 | 不操作 | 待填 | 待填 |

## 后续每个候选仍需提供的验收证据

以下是验收要求，不代表最新候选已完成或未完成；实际结果见[状态导航](status.md)。

- 在实际preview证书上运行新增有效期检查并保留构建输出。
- 真机上不卸载、不清数据安装下一版，核对账户和本地数据保持。
- iOS/Android同提交candidate产物与完整真机核心闭环。

2026-09-12 本机检查时 `adb`不在PATH，`xcrun devicectl`不可用；尚未获取可执行真机验收的设备入口。没有为本次校验触发构建、分配快照编号或改变签名Secret。
