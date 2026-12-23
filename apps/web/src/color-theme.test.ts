import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { colorThemes, defaultTheme, loadTheme, saveTheme, type ThemeStorage } from "./color-theme.ts";

function memoryStorage(): ThemeStorage {
  const items = new Map<string, string>();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
}

test("a chosen color theme is loaded again", () => {
  const storage = memoryStorage();
  assert.equal(loadTheme(storage), defaultTheme);
  for (const { id } of colorThemes) {
    saveTheme(storage, id);
    assert.equal(loadTheme(storage), id);
  }
});

test("an unknown theme and unusable storage give the default theme", () => {
  assert.equal(loadTheme({ getItem: () => "neon", setItem: () => undefined }), defaultTheme);
  const failing: ThemeStorage = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("full"); },
  };
  saveTheme(failing, "olive");
  assert.equal(loadTheme(failing), defaultTheme);
  assert.equal(loadTheme(undefined), defaultTheme);
});

test("every color theme has its colors in the stylesheet", () => {
  const styles = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  for (const { id } of colorThemes) assert.ok(styles.includes(`[data-theme="${id}"] {`), id);
});
