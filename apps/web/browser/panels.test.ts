import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import {
  createChat,
  messageBox,
  saveAgent,
  seeTurnEnd,
  sendMessage,
  startApp,
  startNewChat,
  type AppUnderTest,
} from "./app-under-test.ts";

let app: AppUnderTest;

before(async () => {
  app = await startApp();
});

after(() => app?.close());

async function placeOf(page: Page): Promise<number[]> {
  await page.evaluate(() => Promise.all(document.getAnimations().map(({ finished }) => finished.catch(() => undefined))));
  const box = await messageBox(page).boundingBox();
  assert.ok(box);
  return [box.x, box.width].map(Math.round);
}

test("the middle is centered and stays in place when the side panels are hidden and in New chat", async () => {
  const page = await app.openPage();
  await createChat(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const width of [1280, 1600]) {
    await page.setViewportSize({ width, height: 800 });
    const place = await placeOf(page);
    const [left, boxWidth] = place as [number, number];
    assert.ok(Math.abs(left - (width - left - boxWidth)) <= 1, `not centered at ${width}: ${place}`);
    for (const [press, wait] of [
      ["Hide sidebar", "Show sidebar"], ["Hide agent limits", "Show agent limits"],
      ["Show sidebar", "Hide sidebar"], ["Show agent limits", "Hide agent limits"],
    ] as const) {
      await button(press).click();
      await button(wait).waitFor();
      assert.deepEqual(await placeOf(page), place, `after ${press} at ${width}`);
    }
  }
  const place = await placeOf(page);
  await startNewChat(page);
  assert.deepEqual(await placeOf(page), place);
});

test("a sub-chat is listed under its main chat with its agent's logo and name", async () => {
  const page = await app.openPage();
  await createChat(page);
  await saveAgent(page, "tagger", "Tags photos");
  await sendMessage(page, "ask #tagger to look");
  const subChat = page.getByRole("list", { name: "Sub-chats" }).getByRole("button");
  await subChat.waitFor();
  await seeTurnEnd(page);
  assert.equal(await subChat.innerText(), "tagger");
  assert.equal(await subChat.getByRole("img", { name: "Stand-in" }).locator("img").count(), 1);
  await subChat.click();
  await page.getByRole("dialog", { name: "tagger", exact: true }).getByText("Main agent").waitFor();
});
