# VsMReader 移动端工程初始化、云端构建与 iOS 提审指南

本文档说明 **Android / iOS 原生工程模板（`gen/android`、`gen/apple`）**、**原生锁屏后台 TTS 插件（`src-tauri/plugins/native-tts/`）**、**GitHub Actions 云端一键构建** 以及 **iOS 侧载 / TestFlight / App Store 审核避坑清单**。

---

## 一、Git 追踪边界：`gen/` 与 `plugins/` 的分工

| 目录 / 文件 | 是否纳入 Git 追踪 | 说明 |
|---|---|---|
| `src-tauri/gen/` | ❌ 忽略（`.gitignore`） | 由 `pnpm tauri android init` / `pnpm tauri ios init` 动态生成的宿主工程、Gradle 缓存与前端拷贝产物。 |
| `src-tauri/plugins/native-tts/` | ✅ 追踪 | 最小化 Tauri v2 原生锁屏后台 TTS 插件（Rust 桥接层、ACL 权限定义、Android Kotlin `TextToSpeech + MediaSession` 前台服务、iOS Swift `AVSpeechSynthesizer + MPNowPlayingInfoCenter`）。 |
| `src-tauri/plugins/native-tts/**/build/`、`.tauri/`、`.gradle/`、`.build/`、`Package.resolved` | ❌ 忽略 | 插件构建过程自动复制的 `tauri-api` 与原生编译缓存。 |
| `scripts/patch-mobile-gen.mjs` | ✅ 追踪 | 每次 `tauri android/ios init` 后执行的幂等工程补丁脚本（支持 `pnpm mobile:patch` 与 `--app-store`）。 |
| `.github/workflows/build-*.yml` | 本地 `.github/` 忽略（需 `git add -f`） | Android / iOS / 全平台 Release 云端构建流水线。 |

> **关键设计**：不要手改 `src-tauri/gen/android` 或 `src-tauri/gen/apple` 并指望它随 Git 同步。所有原生权限与服务配置都沉淀在两个可追踪位置：
> 1. `src-tauri/plugins/native-tts/`（Android Manifest Merger + iOS `build.rs` `update_info_plist` + `PrivacyInfo.xcprivacy`）；
> 2. `scripts/patch-mobile-gen.mjs`（宿主 `AndroidManifest.xml` 与 `Info.plist` 幂等补丁）。

---

## 二、本地初始化 `gen/android` 与 `gen/apple` 模板说明

### 1. Android（Windows / macOS / Linux 均可）

```bash
# 1. 添加 Rust 移动目标
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android

# 2. 初始化 Tauri Android 工程（生成 src-tauri/gen/android/）
pnpm tauri android init --ci --skip-targets-install

# 3. 执行幂等补丁（注入 android:usesCleartextTraffic="true"）
pnpm mobile:patch

# 4. 编译 ARM64 APK
pnpm tauri android build --apk --target aarch64 --ci
```

原生锁屏 TTS 权限与前台服务（`FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MEDIA_PLAYBACK`、`WAKE_LOCK`、`POST_NOTIFICATIONS`、`<queries>` TTS_SERVICE、`NativeTtsService`）已写在 `src-tauri/plugins/native-tts/android/src/main/AndroidManifest.xml`，会在 Gradle 合并阶段自动注入最终 APK，无需手改 `gen/android`。

### 2. iOS（需 macOS + Xcode + `xcodegen`）

```bash
# 1. 添加 Rust iOS 目标与 XcodeGen
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
brew install xcodegen

# 2. 初始化 Tauri iOS 工程（生成 src-tauri/gen/apple/）
pnpm tauri ios init --ci

# 3. 执行幂等补丁（侧载/内测默认模式；正式提审 App Store 加 --app-store）
pnpm mobile:patch
# 或：node scripts/patch-mobile-gen.mjs --app-store

# 4. 编译真机包（无证书侧载）或正式导出
pnpm tauri ios build --target aarch64 --no-sign --ci
# 或（配置证书/API Key 后）：
pnpm tauri ios build --export-method app-store-connect --target aarch64 --ci
```

`pnpm mobile:patch` 会自动幂等写入：
- `UIBackgroundModes`: `["audio"]`（锁屏后台 TTS 必需）
- `NSLocalNetworkUsageDescription`（局域网扫码秒传 & 本地 NAS WebDAV）
- `ITSAppUsesNonExemptEncryption`: `false`（免除每次上传 TestFlight 手动填写出口合规问卷）
- `UIFileSharingEnabled` 与 `LSSupportsOpeningDocumentsInPlace`: `true`（支持 iOS “文件”App 直传电子书）
- `NSAppTransportSecurity`：默认允许 `NSAllowsLocalNetworking` + `NSAllowsArbitraryLoads`（方便侧载用户连接 HTTP NAS）；传入 `--app-store` 时收敛为仅开启 `NSAllowsLocalNetworking`
- `PrivacyInfo.xcprivacy`：声明 `NSPrivacyTracking = false` 及 Required Reason API（`C617.1` 文件时间戳、`CA92.1` UserDefaults）

---

## 三、GitHub Actions 云端构建与 Secrets 字典

### 1. 工作流一览
- **`.github/workflows/build-android.yml`**：手动触发，在 `ubuntu-latest` 编译并对齐签名 `vsmreader_android_arm64.apk`。
- **`.github/workflows/build-ios.yml`**：手动触发，在 `macos-latest` 支持选择：
  - `export_method`：`unsigned-sideload`（默认免证书侧载版）、`app-store-connect`、`release-testing`、`debugging`
  - `app_store_strict_ats`：是否启用 App Store 严格 ATS 模式
  - `upload_testflight`：签名构建后是否自动 `xcrun altool --upload-app` 直传 TestFlight
- **`.github/workflows/build-release.yml`**：打 `v*` 标签时并行产出 Windows、macOS（ARM64/Intel）、Android APK 与 iOS IPA（若未配 Apple 证书则自动产侧载版）。

### 2. GitHub Repository Secrets 配置清单

#### Android 正式签名（可选；不配则 CI 自动用临时 keystore 签名）
| Secret 名 | 说明 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `.jks` / `.keystore` 的 Base64 编码 |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 密码 |
| `ANDROID_KEY_ALIAS` | key 别名 |
| `ANDROID_KEY_PASSWORD` | key 密码 |

#### iOS 签名与 TestFlight 上传（可选；不配则默认出 `vsmreader_ios_arm64_unsigned.ipa`）
| Secret 名 | 说明 |
|---|---|
| `APPLE_DEVELOPMENT_TEAM` | 10 位 Apple Developer Team ID |
| `APPLE_CERTIFICATE_BASE64` | Apple Distribution `.p12` 证书 Base64 |
| `APPLE_CERTIFICATE_PASSWORD` | `.p12` 导出密码 |
| `APPLE_PROVISIONING_PROFILE_BASE64` | App Store / Ad Hoc `.mobileprovision` 描述文件 Base64 |
| `APPLE_API_KEY` | App Store Connect API Key ID |
| `APPLE_API_ISSUER` | App Store Connect Issuer ID |
| `APPLE_API_KEY_P8_BASE64` | `AuthKey_<KEY>.p8` 文件内容 Base64 |

> **Base64 导出示例（macOS / Linux）**：`base64 -i cert.p12 | tr -d '\n'`
> **Windows PowerShell**：`[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.p12"))`

---

## 四、iOS 真机侧载（免付费开发者账号）

若尚未购买 Apple Developer 年度会员（\$99/年），可直接下载 CI 产出的 `vsmreader_ios_arm64_unsigned.ipa`，使用以下任意免费工具用个人 Apple ID 重签安装：
- **AltStore / SideStore**（推荐，支持局域网/VPN 自动 7 天续签）
- **Sideloadly**（Windows / macOS 桌面拖拽重签）
- **TrollStore**（兼容系统版本的永久签名安装）

---

## 五、TestFlight & App Store 提审避坑清单

1. **Guideline 2.5.4 — `UIBackgroundModes: audio`（核心红线）**
   - Apple 会人工核验后台音频模式是否确有持续可听内容。
   - **提审审核备注模板（可直接复制到 App Store Connect → App Review Information）**：
     > VsMReader includes a built-in offline e-book audiobook reader (TTS) powered by `AVSpeechSynthesizer` and `MPNowPlayingInfoCenter`. Users can open any Markdown / TXT / EPUB / MOBI / FB2 document, tap the headphones icon (听书) to start reading aloud, lock the screen, and control playback (play/pause/previous sentence/next sentence) from the Lock Screen, Control Center, or AirPods. `UIBackgroundModes: audio` is strictly used for continuous spoken-audio playback.
   - 审核录屏建议演示：打开一本书 → 点 `听书` → 锁定屏幕 → 通过锁屏控制中心点“下一句/暂停”。

2. **ITMS-91053 — 隐私清单 `PrivacyInfo.xcprivacy`**
   - 已在 `src-tauri/plugins/native-tts/ios/Sources/Resources/PrivacyInfo.xcprivacy` 与 `scripts/patch-mobile-gen.mjs` 双处提供：
     - `NSPrivacyTracking = false`
     - `NSPrivacyAccessedAPICategoryFileTimestamp` → `C617.1`
     - `NSPrivacyAccessedAPICategoryUserDefaults` → `CA92.1`
   - 若未来在 Tauri 中接入带追踪 SDK 的第三方库，务必重新审计并补充清单。

3. **出口加密合规 — `ITSAppUsesNonExemptEncryption`**
   - 已设为 `false`（仅使用 iOS 系统标准 TLS / ATS，无自定义专有加密），上传 TestFlight 后无需每次手动勾选合规问卷。

4. **ATS（App Transport Security）与公网 HTTP 审查**
   - 正式提交 App Store 审核时，**务必在 workflow 中勾选 `app_store_strict_ats = true`（或本地运行 `node scripts/patch-mobile-gen.mjs --app-store`）**，移除 `NSAllowsArbitraryLoads`，仅保留 `NSAllowsLocalNetworking = true`（满足局域网扫码秒传与内网 NAS WebDAV，同时避免因全局 HTTP 放行被拒审）。

5. **BYOK（自带 API Key）AI 助手与 AI 语音审核注意项**
   - VsMReader 的 AI 伴读与 AI 语音默认为**完全关闭且零请求**，不售卖应用内 Token / 订阅。审核备注中可明确说明：核心阅读、格式解析、电子书制作与离线听书完全免费离线可用，AI 接口由用户自行配置第三方 OpenAI 兼容服务端点。

6. **权限用途文案与文档入口**
   - `NSLocalNetworkUsageDescription` 已写明中文用途（局域网扫码互传与本地 NAS WebDAV）。
   - `UIFileSharingEnabled` 与 `LSSupportsOpeningDocumentsInPlace` 已开启，支持用户从 iOS “文件”App 直接将书籍导入 VsMReader。
