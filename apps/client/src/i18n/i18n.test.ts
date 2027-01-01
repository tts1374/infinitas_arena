import assert from "node:assert/strict";
import test from "node:test";
import { en } from "./en";
import { ja } from "./ja";
import { ko } from "./ko";
import { i18n, translate } from "./index";
import { normalizeLocalePreference, resolveLocale } from "./locale";

function placeholders(value: string) {
  return [...value.matchAll(/\{\{([a-zA-Z][\w]*)\}\}/g)].map(([, name]) => name).sort();
}

test("ja, en and ko have the same translation keys and named placeholders", () => {
  const keys = Object.keys(ja).sort() as (keyof typeof ja)[];
  for (const [locale, resource] of Object.entries({ ja, en, ko })) {
    assert.deepEqual(Object.keys(resource).sort(), keys, locale);
    for (const key of keys) {
      const value = resource[key];
      const named = placeholders(value);
      assert.ok(value.trim(), `${locale}: ${key} is empty`);
      assert.equal(value.match(/\{\{/g)?.length ?? 0, named.length, `${locale}: ${key} has an invalid placeholder`);
      assert.deepEqual(named, placeholders(ja[key]), `${locale}: ${key}`);
      if (locale !== "ja") {
        assert.doesNotMatch(value, /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, `${locale}: ${key}`);
      }
      if (locale === "ko") {
        assert.doesNotMatch(value, /\}\}(?:으로|로|은|는|이|가|을|를)/u, `ko: ${key} has a particle after a placeholder`);
      }
    }
  }
});

test("auto uses the preferred browser language, with English for other languages", () => {
  assert.equal(resolveLocale("auto", "ja-JP"), "ja");
  assert.equal(resolveLocale("auto", "ko-KR"), "ko");
  assert.equal(resolveLocale("auto", "KO"), "ko");
  assert.equal(resolveLocale("auto", "fr-FR"), "en");
  assert.equal(resolveLocale(undefined, "ja"), "ja");
  assert.equal(resolveLocale(), "en");
  assert.equal(resolveLocale("ko", "ja"), "ko");
  assert.equal(normalizeLocalePreference(undefined), "auto");
  assert.equal(normalizeLocalePreference("fr"), "auto");
});

test("switching languages changes messages and keeps interpolated user text literal", async () => {
  const room = "<試合> & 한국어";
  for (const locale of ["ja", "en", "ko"] as const) {
    await i18n.changeLanguage(locale);
    const text = translate("lobby.passcodeForRoom", { room });
    assert.ok(text.includes(room));
    assert.ok(!text.includes("{{room}}"));
  }
  await i18n.changeLanguage("ja");
});
