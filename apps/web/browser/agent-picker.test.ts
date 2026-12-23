import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { messageBox, startApp, startNewChat, type AppUnderTest } from "./app-under-test.ts";

let app: AppUnderTest;

before(async () => {
  app = await startApp({
    models: [
      { value: "large", displayName: "Large", supportedEffortLevels: ["low", "medium", "high"] },
      { value: "fixed", displayName: "Fixed", supportedEffortLevels: [] },
    ],
  });
});

after(() => app?.close());

const pickerButton = (page: Page) => page.getByRole("button", { name: "Agent, model and effort" });
const picker = (page: Page) => page.getByRole("dialog", { name: "Agent, model and effort" });
const option = (page: Page, name: string) => picker(page).getByRole("radio", { name, exact: true });

async function openPicker(page: Page) {
  await pickerButton(page).click();
  await option(page, "Large, High").waitFor();
}

const seeClosed = (page: Page) => picker(page).waitFor({ state: "detached" });

async function choosesInOverlay(page: Page) {
  await openPicker(page);
  await option(page, "Large, default effort").click();
  assert.equal(await option(page, "Large, default effort").isChecked(), true);
  await option(page, "Large, High").click();
  await seeClosed(page);
  assert.match(await pickerButton(page).innerText(), /Large\s+High/);

  await openPicker(page);
  await option(page, "Fixed, default effort").click();
  await seeClosed(page);
  assert.match(await pickerButton(page).innerText(), /Fixed/);
}

test("the picker in New chat lies over the page and closes once the effort is chosen", async () => {
  const page = await app.openPage();
  await startNewChat(page);
  const before = await messageBox(page).boundingBox();
  await openPicker(page);
  assert.deepEqual(await page.locator('[role="textbox"]').boundingBox(), before);
  await page.keyboard.press("Escape");
  await seeClosed(page);
  await choosesInOverlay(page);
});

test("the picker of a named agent closes once the effort is chosen", async () => {
  const page = await app.openPage();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Add agent" }).click();
  await choosesInOverlay(page);
});

test("arrow keys move through the efforts and Enter closes the picker", async () => {
  const page = await app.openPage();
  await startNewChat(page);
  await openPicker(page);
  await option(page, "Large, default effort").click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  assert.equal(await option(page, "Large, Medium").isChecked(), true);
  await page.keyboard.press("Enter");
  await seeClosed(page);
  assert.match(await pickerButton(page).innerText(), /Large\s+Medium/);
});
