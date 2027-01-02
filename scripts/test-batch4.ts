/**
 * 第 4 批单元测试：原生锁屏 TTS 跨章队列规划/索引反解/语速校准，
 * 以及 AndroidManifest / iOS Info.plist / PrivacyInfo.xcprivacy 幂等补丁逻辑。
 * 运行方式：node --test scripts/test-batch4.ts
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  NATIVE_PREFETCH_MAX_SEGMENTS,
  appendChapterToNativePlan,
  createNativeQueuePlan,
  formatLockScreenSubtitle,
  mapUserRateToIosPreview,
  resolveNativeQueuePosition,
  truncateNativePlanToChapter,
} from "../src/lib/persona/nativeTtsClient.ts";
import {
  buildIosPrivacyManifestXml,
  patchAndroidManifestXml,
  patchIosInfoPlistXml,
} from "./patch-mobile-gen.mjs";

test("nativeTtsClient: multi-chapter queue plan appends, resolves local progress, and truncates cleanly", () => {
  const base = createNativeQueuePlan({
    docPath: "/library/santi.epub",
    docTitle: "三体",
    chapterIndex: 0,
    chapterTitle: "第一章 科学边界",
    texts: [" ", "甲", "乙", "丙"],
    domBlocks: [1, 2, 3],
  });
  assert.equal(base.totalSegments, 3);
  assert.equal(base.spans.length, 1);

  const appended = appendChapterToNativePlan(base, {
    chapterIndex: 1,
    chapterTitle: "第二章 台球",
    texts: ["丁", "戊"],
  });
  assert.deepEqual(appended.addedTexts, ["丁", "戊"]);
  assert.equal(appended.plan.totalSegments, 5);

  // 重复追加同一章应幂等跳过
  const dup = appendChapterToNativePlan(appended.plan, {
    chapterIndex: 1,
    chapterTitle: "第二章 台球",
    texts: ["丁", "戊"],
  });
  assert.deepEqual(dup.addedTexts, []);
  assert.equal(dup.plan.totalSegments, 5);

  // 反解第 0 章第 2 句（globalIndex=1）
  const posCh0 = resolveNativeQueuePosition(appended.plan, 1, 0);
  assert.deepEqual(posCh0, {
    chapterIndex: 0,
    chapterTitle: "第一章 科学边界",
    localIndex: 1,
    chapterTotal: 3,
    domBlockIndex: 2,
    text: "乙",
    chapterChanged: false,
  });

  // 跨入第 1 章（globalIndex=4），应提示 chapterChanged=true 且局部进度为 1/2
  const posCh1 = resolveNativeQueuePosition(appended.plan, 4, 0);
  assert.deepEqual(posCh1, {
    chapterIndex: 1,
    chapterTitle: "第二章 台球",
    localIndex: 1,
    chapterTotal: 2,
    domBlockIndex: -1,
    text: "戊",
    chapterChanged: true,
  });

  // 越界索引应夹紧至末句
  const posClamped = resolveNativeQueuePosition(appended.plan, 999, 1);
  assert.equal(posClamped?.chapterIndex, 1);
  assert.equal(posClamped?.localIndex, 1);

  // 关闭连播时截断回当前章
  const trunc = truncateNativePlanToChapter(appended.plan, 0);
  assert.equal(trunc.truncated, true);
  assert.equal(trunc.maxLength, 3);
  assert.equal(trunc.plan.totalSegments, 3);
  assert.equal(trunc.plan.spans.length, 1);
});

test("nativeTtsClient: enforces prefetch segment cap, iOS rate mapping, and subtitle formatting", () => {
  const base = createNativeQueuePlan({
    docPath: "/library/big.txt",
    docTitle: "大书",
    chapterIndex: 0,
    chapterTitle: "第 1 章",
    texts: Array.from({ length: NATIVE_PREFETCH_MAX_SEGMENTS - 1 }, (_, i) => `s${i}`),
  });
  const tooBig = appendChapterToNativePlan(base, {
    chapterIndex: 1,
    chapterTitle: "第 2 章",
    texts: ["a", "b"],
  });
  assert.deepEqual(tooBig.addedTexts, []);

  assert.equal(mapUserRateToIosPreview(1.0), 0.5);
  assert.equal(mapUserRateToIosPreview(0.6), 0.3);
  assert.ok(mapUserRateToIosPreview(2.0) > 0.7 && mapUserRateToIosPreview(2.0) <= 1.0);
  assert.equal(mapUserRateToIosPreview(Number.NaN), 0.5);

  assert.equal(formatLockScreenSubtitle("第二章", "三体"), "三体 · 第二章");
  assert.equal(formatLockScreenSubtitle("三体", "三体"), "三体");
  assert.equal(formatLockScreenSubtitle("", ""), "离线后台朗读");
});

test("patch-mobile-gen: AndroidManifest patching is idempotent and enforces true", () => {
  const raw = `<manifest><application android:label="VsMReader"><activity android:name=".MainActivity"/></application></manifest>`;
  const once = patchAndroidManifestXml(raw);
  assert.match(once, /<application android:usesCleartextTraffic="true" android:label="VsMReader">/);
  const twice = patchAndroidManifestXml(once);
  assert.equal(twice, once);

  const falseCase = `<manifest><application android:usesCleartextTraffic="false" android:label="VsMReader"></application></manifest>`;
  assert.match(patchAndroidManifestXml(falseCase), /android:usesCleartextTraffic="true"/);
});

test("patch-mobile-gen: iOS Info.plist merges audio background mode, ATS modes, and PrivacyInfo", () => {
  const rawPlist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>VsMReader</string>
  <key>UIBackgroundModes</key>
  <array>
    <string>fetch</string>
  </array>
</dict>
</plist>
`;
  const sideload = patchIosInfoPlistXml(rawPlist);
  assert.match(sideload, /<string>fetch<\/string>/);
  assert.match(sideload, /<string>audio<\/string>/);
  assert.match(sideload, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  assert.match(sideload, /<key>UIFileSharingEnabled<\/key>\s*<true\/>/);
  assert.match(sideload, /<key>LSSupportsOpeningDocumentsInPlace<\/key>\s*<true\/>/);
  assert.match(sideload, /<key>NSLocalNetworkUsageDescription<\/key>/);
  assert.match(sideload, /<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/);
  assert.match(sideload, /<key>NSAllowsArbitraryLoads<\/key>\s*<true\/>/);
  assert.equal(patchIosInfoPlistXml(sideload), sideload);

  const appStore = patchIosInfoPlistXml(sideload, { appStoreStrict: true });
  assert.match(appStore, /<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/);
  assert.ok(!appStore.includes("NSAllowsArbitraryLoads"));
  assert.equal(patchIosInfoPlistXml(appStore, { appStoreStrict: true }), appStore);

  const privacy = buildIosPrivacyManifestXml();
  assert.match(privacy, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  assert.match(privacy, /<string>C617\.1<\/string>/);
  assert.match(privacy, /<string>CA92\.1<\/string>/);
});
