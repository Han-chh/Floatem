import { afterEach, describe, expect, it } from "vitest";
import { detectSystemLanguage, getSystemLanguageInfo } from "../../src/lib/nativeBridge";

describe("detectSystemLanguage", () => {
  it.each(["zh", "zh-CN", "zh-Hans-CN", "zh_Hant_TW"])("classifies %s as Chinese", (language) => {
    expect(detectSystemLanguage([language])).toBe("zh-CN");
  });

  it.each(["en-US", "fr-FR", "ja-JP", ""])("classifies %s as non-Chinese", (language) => {
    expect(detectSystemLanguage([language])).toBe("en");
  });
});

describe("system language information", () => {
  const originalBridge = window.floatemHost;
  afterEach(() => { window.floatemHost = originalBridge; });

  it("keeps the real locale separate from the supported app recommendation", async () => {
    window.floatemHost = {
      getSystemLanguageInfo: async () => ({ locale: "fr-FR", recommendedLanguage: "en" }),
    } as unknown as NonNullable<typeof window.floatemHost>;
    expect(await getSystemLanguageInfo()).toEqual({ locale: "fr-FR", recommendedLanguage: "en" });
  });

  it("does not invent a detected locale when an older host reports only a recommendation", async () => {
    window.floatemHost = {
      loadAllData: async () => ({ notes: [], todos: [], settings: {} }),
      getSystemLanguage: async () => "en",
    } as unknown as NonNullable<typeof window.floatemHost>;
    expect(await getSystemLanguageInfo()).toEqual({ locale: null, recommendedLanguage: "en" });
  });
});
