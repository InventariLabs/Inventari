import { renderHook } from "@testing-library/react";
import i18next, { type BackendModule } from "i18next";
import type { ReactNode } from "react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, describe, expect, it } from "vitest";
import { useDocumentLanguage } from "./useDocumentLanguage";

/** An i18next whose backend delivers every catalog but the ones named. */
async function start(lng: string, missing: string[]) {
  const backend: BackendModule = {
    type: "backend",
    init: () => {},
    read(language, _namespace, callback) {
      if (missing.includes(language)) {
        callback(new Error(`no ${language} chunk`), false);
      } else {
        callback(null, { hello: language });
      }
    },
  };
  const instance = i18next.createInstance();
  await instance
    .use(backend)
    .use(initReactI18next)
    .init({ lng, fallbackLng: "en", ns: ["common"], defaultNS: "common" });
  return instance;
}

async function documentLanguage(lng: string, missing: string[] = []) {
  const instance = await start(lng, missing);
  renderHook(() => useDocumentLanguage(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nextProvider i18n={instance}>{children}</I18nextProvider>
    ),
  });
  return document.documentElement.lang;
}

describe("useDocumentLanguage", () => {
  afterEach(() => {
    document.documentElement.lang = "en";
  });

  it("names the reader's language when its catalog arrived", async () => {
    expect(await documentLanguage("pl")).toBe("pl");
  });

  it("names English when the reader's catalog did not arrive", async () => {
    expect(await documentLanguage("pl", ["pl"])).toBe("en");
  });
});
