/**
 * 第 3 批单元测试：移动端外壳断点判断、触摸手势识别、本地书架 Vault 辅助函数、
 * 跨平台书籍进度键、零依赖内联 QR SVG 生成器与 WebDAV 预设校验。
 * 运行方式：node --test scripts/test-batch3.ts
 */

import test from "node:test";
import assert from "node:assert/strict";

import { shouldUseMobileShell } from "../src/lib/mobile/store.ts";
import {
  computePinchFontSize,
  detectChapterSwipe,
  detectEdgeTap,
  touchDistance,
} from "../src/lib/mobile/gestures.ts";
import {
  deriveImportFileName,
  encodeBytesToBase64,
  isPathInLibrary,
} from "../src/lib/mobile/libraryVault.ts";
import { portableBookKey } from "../src/lib/formats/bookStore.ts";
import { encodeQrMatrix, renderQrSvg } from "../src/lib/mobile/qrSvg.ts";
import {
  WEBDAV_PRESETS,
  isValidWebDavUrl,
  normalizeWebDavBaseInput,
} from "../src/lib/mobile/webdavSync.ts";

test("shouldUseMobileShell switches cleanly on device, narrow width, or forced preview", () => {
  assert.equal(shouldUseMobileShell(false, 1200, false), false);
  assert.equal(shouldUseMobileShell(false, 640, false), false);
  assert.equal(shouldUseMobileShell(false, 639, false), true);
  assert.equal(shouldUseMobileShell(true, 1200, false), true);
  assert.equal(shouldUseMobileShell(false, 1200, true), true);
});

test("gestures: pinch font size, chapter swipe, and edge tap guard against accidental inputs", () => {
  assert.equal(touchDistance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.equal(computePinchFontSize(16, 10, 40, 10, 36), null);
  assert.equal(computePinchFontSize(16, 100, 150, 10, 36), 24);
  assert.equal(computePinchFontSize(16, 100, 400, 10, 36), 36);
  assert.equal(computePinchFontSize(16, 100, 20, 10, 36), 10);

  // 水平左滑下一章，右滑上一章
  assert.equal(
    detectChapterSwipe({
      startX: 280,
      startY: 300,
      endX: 160,
      endY: 310,
      durationMs: 220,
      wasMultiTouch: false,
      insideScrollableBlock: false,
    }),
    "next",
  );
  assert.equal(
    detectChapterSwipe({
      startX: 120,
      startY: 300,
      endX: 240,
      endY: 295,
      durationMs: 220,
      wasMultiTouch: false,
      insideScrollableBlock: false,
    }),
    "prev",
  );
  // 纵向滚动、多指捏合或横向代码块内起手必须忽略
  assert.equal(
    detectChapterSwipe({
      startX: 200,
      startY: 100,
      endX: 120,
      endY: 250,
      durationMs: 200,
      wasMultiTouch: false,
      insideScrollableBlock: false,
    }),
    null,
  );
  assert.equal(
    detectChapterSwipe({
      startX: 280,
      startY: 300,
      endX: 160,
      endY: 300,
      durationMs: 200,
      wasMultiTouch: false,
      insideScrollableBlock: true,
    }),
    null,
  );

  // 左右 16% 边缘轻点翻章，中间 68% 或交互元素忽略
  assert.equal(
    detectEdgeTap({
      clientX: 40,
      clientY: 200,
      startX: 42,
      startY: 200,
      durationMs: 120,
      rectLeft: 0,
      rectWidth: 400,
      wasMultiTouch: false,
      hasSelection: false,
      isInteractiveTarget: false,
    }),
    "prev",
  );
  assert.equal(
    detectEdgeTap({
      clientX: 370,
      clientY: 200,
      startX: 369,
      startY: 201,
      durationMs: 120,
      rectLeft: 0,
      rectWidth: 400,
      wasMultiTouch: false,
      hasSelection: false,
      isInteractiveTarget: false,
    }),
    "next",
  );
  assert.equal(
    detectEdgeTap({
      clientX: 200,
      clientY: 200,
      startX: 200,
      startY: 200,
      durationMs: 120,
      rectLeft: 0,
      rectWidth: 400,
      wasMultiTouch: false,
      hasSelection: false,
      isInteractiveTarget: false,
    }),
    null,
  );
  assert.equal(
    detectEdgeTap({
      clientX: 30,
      clientY: 200,
      startX: 30,
      startY: 200,
      durationMs: 120,
      rectLeft: 0,
      rectWidth: 400,
      wasMultiTouch: false,
      hasSelection: false,
      isInteractiveTarget: true,
    }),
    null,
  );
});

test("libraryVault & portableBookKey handle SAF URIs, Windows paths, and base64 encoding", () => {
  assert.equal(
    isPathInLibrary("C:\\Users\\a\\AppData\\VsMReader\\library\\book.epub", "C:/Users/a/AppData/VsMReader/library"),
    true,
  );
  assert.equal(
    isPathInLibrary("C:\\Users\\a\\AppData\\VsMReader\\library_other\\book.epub", "C:/Users/a/AppData/VsMReader/library"),
    false,
  );
  assert.equal(
    isPathInLibrary("content://com.android.externalstorage.documents/document/primary%3ADownload%2Fdemo.epub", "/data/user/0/app/library"),
    false,
  );

  assert.equal(
    deriveImportFileName({
      path: "content://com.android.externalstorage.documents/document/primary%3ADownload%2F%E4%B8%89%E4%BD%93.epub",
      name: "primary:Download/三体.epub",
      formatKind: "ebook",
    }),
    "三体.epub",
  );
  assert.equal(
    deriveImportFileName({ path: null, name: "未命名笔记", formatKind: "markdown" }),
    "未命名笔记.md",
  );

  assert.equal(encodeBytesToBase64(new Uint8Array([])), "");
  assert.equal(encodeBytesToBase64(new TextEncoder().encode("foobar")), "Zm9vYmFy");
  assert.equal(encodeBytesToBase64(new TextEncoder().encode("fo")), "Zm8=");

  assert.equal(
    portableBookKey("C:\\Books\\三体.epub"),
    portableBookKey("content://providers/primary%3ADownload%2F%E4%B8%89%E4%BD%93.epub"),
  );
});

test("qrSvg generates valid ISO QR matrix and inline SVG for LAN Drop URLs", () => {
  const url = "http://192.168.1.25:54321/d/0123456789abcdef01234567";
  const matrix = encodeQrMatrix(url, "M");
  const n = matrix.length;
  assert.ok(n >= 29 && n <= 57);
  assert.equal(matrix[0].length, n);
  // 左上角、右上角、左下角 7x7 定位图案四个外角必为深色模块
  assert.equal(matrix[0][0], true);
  assert.equal(matrix[0][6], true);
  assert.equal(matrix[6][0], true);
  assert.equal(matrix[0][n - 1], true);
  assert.equal(matrix[n - 1][0], true);
  // 第 6 行时序图案交替
  assert.equal(matrix[6][8], true);
  assert.equal(matrix[6][9], false);

  const svg = renderQrSvg(url, { pixelSize: 200 });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /<path d="M/);
  assert.match(svg, /<\/svg>$/);
});

test("webdavSync presets and URL validation", () => {
  assert.ok(WEBDAV_PRESETS.some((p) => p.id === "jianguoyun"));
  assert.ok(WEBDAV_PRESETS.some((p) => p.id === "nextcloud"));
  assert.equal(isValidWebDavUrl("https://dav.jianguoyun.com/dav/"), true);
  assert.equal(isValidWebDavUrl("http://192.168.1.10:5005"), true);
  assert.equal(isValidWebDavUrl("ftp://invalid"), false);
  assert.equal(normalizeWebDavBaseInput("https://dav.jianguoyun.com/dav"), "https://dav.jianguoyun.com/dav/");
});
