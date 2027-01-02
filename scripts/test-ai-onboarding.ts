/**
 * 海外友好型极简 AI 接入单元测试：系统语言自动判定、API Key 前缀识别、
 * 中英与移动端预设排序、快捷推荐栏与本地离线预设检查。
 * 运行方式：node --test scripts/test-ai-onboarding.ts
 */

import test from "node:test";
import assert from "node:assert/strict";

import { detectDefaultLocale } from "../src/lib/stores/settings.ts";
import {
  PROVIDER_PRESETS,
  detectProviderFromApiKey,
  getOrderedPresets,
  getPresetDisplayName,
  getQuickStartPresets,
} from "../src/lib/ai/presets.ts";

test("detectDefaultLocale chooses zh for Chinese locales and en for global locales", () => {
  assert.equal(detectDefaultLocale("zh-CN"), "zh");
  assert.equal(detectDefaultLocale("zh-TW"), "zh");
  assert.equal(detectDefaultLocale("zh"), "zh");
  assert.equal(detectDefaultLocale(""), "zh");
  assert.equal(detectDefaultLocale(undefined), "zh");
  assert.equal(detectDefaultLocale("en-US"), "en");
  assert.equal(detectDefaultLocale("ja-JP"), "en");
  assert.equal(detectDefaultLocale("ko-KR"), "en");
  assert.equal(detectDefaultLocale("de-DE"), "en");
  assert.equal(detectDefaultLocale("fr-FR"), "en");
});

test("detectProviderFromApiKey identifies major global provider prefixes accurately", () => {
  assert.equal(detectProviderFromApiKey("AIzaSyD1234567890abcdefghijklmnop")?.id, "gemini");
  assert.equal(detectProviderFromApiKey("  sk-ant-api03-abcdef123456  ")?.id, "anthropic");
  assert.equal(detectProviderFromApiKey("sk-or-v1-abcdef1234567890")?.id, "openrouter");
  assert.equal(detectProviderFromApiKey("gsk_abcdef1234567890")?.id, "groq");
  assert.equal(detectProviderFromApiKey("xai-abcdef1234567890")?.id, "xai");
  assert.equal(detectProviderFromApiKey("sk-proj-abcdef1234567890")?.id, "openai");
  assert.equal(detectProviderFromApiKey("sk-generic-ambiguous-key"), null);
  assert.equal(detectProviderFromApiKey(""), null);
});

test("preset ordering adapts cleanly to locale and hides CC Switch on mobile", () => {
  const enDesktop = getOrderedPresets("en", false);
  const enMobile = getOrderedPresets("en", true);
  const zhDesktop = getOrderedPresets("zh", false);

  assert.equal(enDesktop[0].id, "gemini");
  assert.equal(enDesktop[1].id, "openrouter");
  assert.equal(zhDesktop[0].id, "deepseek");
  assert.ok(enDesktop.some((p) => p.id === "cc-switch-claude"));
  assert.ok(!enMobile.some((p) => p.region === "cc"));

  const quickEnMobile = getQuickStartPresets("en", true);
  assert.equal(quickEnMobile.length, 5);
  assert.deepEqual(
    quickEnMobile.map((p) => p.id),
    ["gemini", "openrouter", "openai", "anthropic", "groq"],
  );

  const quickZhDesktop = getQuickStartPresets("zh", false);
  assert.equal(quickZhDesktop[0].id, "deepseek");
  assert.equal(quickZhDesktop[quickZhDesktop.length - 1].id, "ollama");

  const lm = PROVIDER_PRESETS.find((p) => p.id === "lmstudio")!;
  assert.equal(lm.needsApiKey, false);
  assert.equal(getPresetDisplayName(lm, "en"), "LM Studio (Local)");
  assert.equal(getPresetDisplayName(lm, "zh"), "LM Studio (本地离线)");
});
