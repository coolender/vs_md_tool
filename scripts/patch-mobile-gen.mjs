#!/usr/bin/env node
/**
 * 跨平台移动端工程幂等补丁脚本（零外部依赖，兼容 Node 20/24）。
 * 用法：
 *   node scripts/patch-mobile-gen.mjs              # 默认：同时放行局域网与 HTTP NAS（适合侧载 / 内测）
 *   node scripts/patch-mobile-gen.mjs --app-store  # App Store 严审模式：ATS 仅开启 NSAllowsLocalNetworking
 *
 * 自动扫描并幂等修补已存在的：
 *   - src-tauri/gen/android/app/src/main/AndroidManifest.xml
 *   - src-tauri/gen/apple/<App>_iOS/Info.plist
 *   - src-tauri/gen/apple/<App>_iOS/PrivacyInfo.xcprivacy
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LOCAL_NETWORK_DESC =
  "VsMReader 使用局域网与同一 Wi-Fi 下的设备扫码互传书籍及连接本地 NAS WebDAV。";

/** 幂等为 AndroidManifest.xml 的 <application> 注入 android:usesCleartextTraffic="true" */
export function patchAndroidManifestXml(xml) {
  if (!xml || !xml.includes("<application")) {
    return xml;
  }
  const appTagMatch = xml.match(/<application\b[^>]*>/);
  if (!appTagMatch) return xml;
  const tag = appTagMatch[0];
  if (/android:usesCleartextTraffic\s*=/.test(tag)) {
    const updatedTag = tag.replace(
      /android:usesCleartextTraffic\s*=\s*"[^"]*"/,
      'android:usesCleartextTraffic="true"',
    );
    return xml.replace(tag, updatedTag);
  }
  const updatedTag = tag.replace(
    /^<application\b/,
    '<application android:usesCleartextTraffic="true"',
  );
  return xml.replace(tag, updatedTag);
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function ensurePlistKeyValue(xml, key, valueXml) {
  const keyRe = new RegExp(
    `([ \\t]*)<key>${escapeRegExp(key)}<\\/key>\\s*(?:<dict>[\\s\\S]*?<\\/dict>|<array>[\\s\\S]*?<\\/array>|<string>[\\s\\S]*?<\\/string>|<true\\s*\\/>|<false\\s*\\/>|<integer>[^<]*<\\/integer>|<real>[^<]*<\\/real>)`,
  );
  const replacement = `  <key>${key}</key>\n  ${valueXml}`;
  if (keyRe.test(xml)) {
    return xml.replace(keyRe, replacement);
  }
  const closeIdx = xml.lastIndexOf("</dict>");
  if (closeIdx < 0) return xml;
  return `${xml.slice(0, closeIdx)}${replacement}\n${xml.slice(closeIdx)}`;
}

function ensureUiBackgroundModesAudio(xml) {
  const re = /(<key>UIBackgroundModes<\/key>\s*<array>)([\s\S]*?)(<\/array>)/;
  const m = xml.match(re);
  if (!m) {
    return ensurePlistKeyValue(
      xml,
      "UIBackgroundModes",
      "<array>\n    <string>audio</string>\n  </array>",
    );
  }
  if (/<string>\s*audio\s*<\/string>/.test(m[2])) {
    return xml;
  }
  const trimmedInner = m[2].replace(/\s+$/, "");
  const nextInner = `${trimmedInner}\n    <string>audio</string>\n  `;
  return xml.replace(re, `$1${nextInner}$3`);
}

/**
 * 幂等修补 iOS Info.plist：
 * - UIBackgroundModes 包含 audio（锁屏后台 TTS 必需）
 * - NSLocalNetworkUsageDescription（局域网扫码传书 / 本地 NAS）
 * - ITSAppUsesNonExemptEncryption = false（免除 TestFlight 每次手填出口合规问卷）
 * - UIFileSharingEnabled / LSSupportsOpeningDocumentsInPlace = true（支持“文件”App 直传）
 * - NSAppTransportSecurity：默认允许局部网络 + HTTP 任意负载；appStoreStrict 仅允许 NSAllowsLocalNetworking
 */
export function patchIosInfoPlistXml(xml, opts = {}) {
  if (!xml || !xml.includes("</dict>")) {
    return xml;
  }
  const appStoreStrict = Boolean(opts.appStoreStrict);
  let out = xml;
  out = ensureUiBackgroundModesAudio(out);
  out = ensurePlistKeyValue(
    out,
    "NSLocalNetworkUsageDescription",
    `<string>${LOCAL_NETWORK_DESC}</string>`,
  );
  out = ensurePlistKeyValue(out, "ITSAppUsesNonExemptEncryption", "<false/>");
  out = ensurePlistKeyValue(out, "UIFileSharingEnabled", "<true/>");
  out = ensurePlistKeyValue(out, "LSSupportsOpeningDocumentsInPlace", "<true/>");

  const atsXml = appStoreStrict
    ? "<dict>\n    <key>NSAllowsLocalNetworking</key>\n    <true/>\n  </dict>"
    : "<dict>\n    <key>NSAllowsLocalNetworking</key>\n    <true/>\n    <key>NSAllowsArbitraryLoads</key>\n    <true/>\n  </dict>";
  out = ensurePlistKeyValue(out, "NSAppTransportSecurity", atsXml);
  return out;
}

/** 生成 Apple 强制要求的 PrivacyInfo.xcprivacy（覆盖 Required Reason API：C617.1 与 CA92.1） */
export function buildIosPrivacyManifestXml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>NSPrivacyTracking</key>
  <false/>
  <key>NSPrivacyTrackingDomains</key>
  <array/>
  <key>NSPrivacyCollectedDataTypes</key>
  <array/>
  <key>NSPrivacyAccessedAPITypes</key>
  <array>
    <dict>
      <key>NSPrivacyAccessedAPIType</key>
      <string>NSPrivacyAccessedAPICategoryFileTimestamp</string>
      <key>NSPrivacyAccessedAPITypeReasons</key>
      <array>
        <string>C617.1</string>
      </array>
    </dict>
    <dict>
      <key>NSPrivacyAccessedAPIType</key>
      <string>NSPrivacyAccessedAPICategoryUserDefaults</string>
      <key>NSPrivacyAccessedAPITypeReasons</key>
      <array>
        <string>CA92.1</string>
      </array>
    </dict>
  </array>
</dict>
</plist>
`;
}

function findIosAppDirs(appleGenDir) {
  if (!fs.existsSync(appleGenDir)) return [];
  const entries = fs.readdirSync(appleGenDir, { withFileTypes: true });
  return entries
    .filter((d) => d.isDirectory() && d.name.endsWith("_iOS"))
    .map((d) => path.join(appleGenDir, d.name));
}

export function applyMobilePatches(repoRoot, opts = {}) {
  const appStoreStrict = Boolean(opts.appStoreStrict);
  const touched = [];

  const manifestPath = path.join(
    repoRoot,
    "src-tauri",
    "gen",
    "android",
    "app",
    "src",
    "main",
    "AndroidManifest.xml",
  );
  if (fs.existsSync(manifestPath)) {
    const raw = fs.readFileSync(manifestPath, "utf8");
    const next = patchAndroidManifestXml(raw);
    if (next !== raw) {
      fs.writeFileSync(manifestPath, next, "utf8");
      touched.push(manifestPath);
      console.log(`[mobile:patch] patched AndroidManifest: ${manifestPath}`);
    } else {
      console.log(`[mobile:patch] AndroidManifest already up-to-date: ${manifestPath}`);
    }
  } else {
    console.log(`[mobile:patch] skip Android (not initialized): ${manifestPath}`);
  }

  const appleGenDir = path.join(repoRoot, "src-tauri", "gen", "apple");
  const iosDirs = findIosAppDirs(appleGenDir);
  if (iosDirs.length === 0) {
    console.log(`[mobile:patch] skip iOS (not initialized): ${appleGenDir}`);
  } else {
    const privacyXml = buildIosPrivacyManifestXml();
    for (const dir of iosDirs) {
      const plistPath = path.join(dir, "Info.plist");
      if (fs.existsSync(plistPath)) {
        const raw = fs.readFileSync(plistPath, "utf8");
        const next = patchIosInfoPlistXml(raw, { appStoreStrict });
        if (next !== raw) {
          fs.writeFileSync(plistPath, next, "utf8");
          touched.push(plistPath);
          console.log(
            `[mobile:patch] patched Info.plist (${appStoreStrict ? "app-store" : "sideload"}): ${plistPath}`,
          );
        } else {
          console.log(`[mobile:patch] Info.plist already up-to-date: ${plistPath}`);
        }
      }

      const privacyPath = path.join(dir, "PrivacyInfo.xcprivacy");
      const prevPrivacy = fs.existsSync(privacyPath) ? fs.readFileSync(privacyPath, "utf8") : "";
      if (prevPrivacy !== privacyXml) {
        fs.writeFileSync(privacyPath, privacyXml, "utf8");
        touched.push(privacyPath);
        console.log(`[mobile:patch] wrote PrivacyInfo.xcprivacy: ${privacyPath}`);
      } else {
        console.log(`[mobile:patch] PrivacyInfo.xcprivacy already up-to-date: ${privacyPath}`);
      }
    }
  }

  return touched;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const args = new Set(process.argv.slice(2));
  const appStoreStrict = args.has("--app-store");
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  applyMobilePatches(repoRoot, { appStoreStrict });
}
