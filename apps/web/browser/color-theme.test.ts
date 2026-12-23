import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { startApp, type AppUnderTest } from "./app-under-test.ts";

let app: AppUnderTest;

before(async () => {
  app = await startApp();
});

after(() => app?.close());

const themes = (page: Page) => page.getByRole("radiogroup", { name: "Color theme" });
const backgroundOf = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
const openSettings = (page: Page) => page.getByRole("button", { name: "Settings" }).click();

test("each color theme changes the colors, and the chosen one stays after a reload", async () => {
  const page = await app.openPage();
  await page.emulateMedia({ colorScheme: "dark" });
  await openSettings(page);
  assert.equal(await themes(page).getByRole("radio", { name: "Slate" }).isChecked(), true);
  const backgrounds = new Set([await backgroundOf(page)]);
  for (const name of ["Stone", "Mist", "Olive"]) {
    await themes(page).getByText(name).click();
    backgrounds.add(await backgroundOf(page));
  }
  assert.equal(backgrounds.size, 4);
  const olive = await backgroundOf(page);
  await page.reload();
  await openSettings(page);
  assert.equal(await themes(page).getByRole("radio", { name: "Olive" }).isChecked(), true);
  assert.equal(await backgroundOf(page), olive);
});
