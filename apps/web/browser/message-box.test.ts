import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import {
  conversation,
  createChat,
  messageBox,
  replyTo,
  seeText,
  seeTurnEnd,
  sendMessage,
  startApp,
  stopButton,
  unfinishedReply,
  type AppUnderTest,
} from "./app-under-test.ts";

let app: AppUnderTest;

before(async () => {
  app = await startApp();
  mkdirSync(join(app.workingFolder, "docs"));
  writeFileSync(join(app.workingFolder, "docs", "my plan.md"), "");
  writeFileSync(join(app.workingFolder, "notes.md"), "");
});

after(() => app?.close());

async function openChat(usedApp = app): Promise<Page> {
  const page = await usedApp.openPage();
  await createChat(page);
  await messageBox(page).click();
  return page;
}

const options = (page: Page, menu: string) => page.getByRole("listbox", { name: menu }).getByRole("option");
const activeOption = (page: Page, menu: string) => page.getByRole("listbox", { name: menu }).locator('[aria-selected="true"]');
const chip = (page: Page, value: string) => messageBox(page).locator(`[data-chip="${value}"]`);
const queued = (page: Page) => page.getByRole("region", { name: "Queued messages" });

async function seeBox(page: Page, text: string): Promise<void> {
  await page.waitForFunction(
    ([box, expected]) => (box as HTMLElement | null)?.innerText.replace(/\n$/, "") === expected,
    [await messageBox(page).elementHandle(), text] as const,
  );
}

async function seeSentPrompt(page: Page, prompt: string): Promise<void> {
  const shown = conversation(page).locator("div", { has: page.getByText("You: ", { exact: true }) }).last();
  await seeBox(page, "");
  assert.equal(await shown.textContent(), `You: ${prompt}`);
}

function copied(page: Page, action: "copy" | "cut"): Promise<string> {
  return messageBox(page).evaluate((box, type) => {
    const clipboardData = new DataTransfer();
    box.dispatchEvent(new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }));
    return clipboardData.getData("text/plain");
  }, action);
}

async function paste(page: Page, text: string): Promise<void> {
  await messageBox(page).evaluate((box, pasted) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", pasted);
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, text);
}

test("Shift+Enter and pasted line breaks stay in the message, and Enter sends it and empties the box", async () => {
  const page = await openChat();
  await page.keyboard.type("one");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("two");
  await paste(page, " and\r\nthree\rfour");
  await seeBox(page, "one\ntwo and\nthree\nfour");
  await page.keyboard.press("Enter");
  await seeBox(page, "");
  await seeSentPrompt(page, "one\ntwo and\nthree\nfour");
});

test("an empty message is not sent", async () => {
  const page = await openChat();
  await page.keyboard.type("  ");
  assert.ok(await page.getByRole("button", { name: "Send message" }).isDisabled());
  await page.keyboard.press("Enter");
  await seeBox(page, "  ");
  assert.equal(await conversation(page).getByText("You: ").count(), 1);
});

test("a file is picked through its folder, is one chip, and is sent as a path", async () => {
  const page = await openChat();
  await page.keyboard.type("read @");
  await options(page, "Files").first().waitFor();
  assert.deepEqual(await options(page, "Files").allInnerTexts(), ["docs/", "notes.md"]);
  await page.keyboard.press("Enter");
  await options(page, "Files").getByText("my plan.md").waitFor();
  await page.keyboard.press("Enter");
  await chip(page, "docs/my plan.md").waitFor();
  assert.equal(await options(page, "Files").count(), 0);

  await page.keyboard.type("and @no");
  await options(page, "Files").getByText("notes.md").click();
  await chip(page, "notes.md").waitFor();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await chip(page, "notes.md").waitFor({ state: "detached" });

  await page.keyboard.press("ControlOrMeta+a");
  assert.equal(await copied(page, "copy"), 'read @"docs/my plan.md" and ');
  await page.keyboard.press("End");
  await page.keyboard.type("stop");
  await page.keyboard.press("Enter");
  await seeSentPrompt(page, 'read @"docs/my plan.md" and stop');
});

test("the arrow keys move through a menu and around its ends, and Escape closes it", async () => {
  const page = await openChat();
  await page.keyboard.type("@");
  await options(page, "Files").first().waitFor();
  const active = () => activeOption(page, "Files").innerText();
  assert.equal(await active(), "docs/");
  await page.keyboard.press("ArrowDown");
  assert.equal(await active(), "notes.md");
  await page.keyboard.press("ArrowDown");
  assert.equal(await active(), "docs/");
  await page.keyboard.press("ArrowUp");
  assert.equal(await active(), "notes.md");
  assert.equal(await messageBox(page).getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  assert.equal(await options(page, "Files").count(), 0);
  assert.equal(await messageBox(page).getAttribute("aria-expanded"), "false");
  await seeBox(page, "@");
});

test("a named agent is picked from its menu, with its setup, and cut as its name", async (t) => {
  const ownApp = await startApp();
  t.after(() => ownApp.close());
  const page = await openChat(ownApp);
  await page.evaluate(() => {
    const socket = new WebSocket(new URL("/ws", location.href.replace("http", "ws")));
    const agent = { name: "review", profileId: "stand-in", description: "Finds bugs" };
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "save-agent", requestId: "one", agent })));
  });
  await page.keyboard.type("ask #r");
  await options(page, "Agents").first().waitFor();
  assert.match(await options(page, "Agents").innerText(), /^#review\s[^]*Stand-in[^]*Finds bugs$/);
  await page.keyboard.press("Tab");
  await chip(page, "review").waitFor();
  await page.keyboard.press("ControlOrMeta+a");
  assert.equal(await copied(page, "cut"), "ask #review ");
  await seeBox(page, "");
});

test("a menu without entries says why, and the message can still be sent", async () => {
  const page = await openChat();
  await page.keyboard.type("/");
  await page.getByText("Skills could not be listed for this agent.").waitFor();
  await page.keyboard.type("go");
  await page.keyboard.press("Enter");
  await seeSentPrompt(page, "/go");
});

test("Up and Down step through earlier messages of the chat", async () => {
  const page = await openChat();
  for (const prompt of ["first", "second"]) {
    await sendMessage(page, prompt);
    await seeText(page, replyTo(prompt));
    await seeTurnEnd(page);
  }
  for (const [key, text] of [["ArrowUp", "second"], ["ArrowUp", "first"], ["ArrowDown", "second"], ["ArrowDown", ""]] as const) {
    await page.keyboard.press(key);
    await seeBox(page, text);
  }
});

test("a message sent during a turn waits above the box, is held by Stop, and can be sent then", async () => {
  const page = await openChat();
  await sendMessage(page, "wait");
  await seeText(page, unfinishedReply);
  await page.getByRole("button", { name: "Queue message" }).waitFor();
  await sendMessage(page, "next");
  await queued(page).getByText("Queued", { exact: true }).waitFor();
  await seeBox(page, "");
  await stopButton(page).click();
  await queued(page).getByText("On hold", { exact: true }).waitFor();
  await queued(page).getByRole("button", { name: "Send now" }).click();
  await seeText(page, replyTo("next"));
  await queued(page).waitFor({ state: "detached" });
});

test("text that was not sent is still in the box after a reload", async () => {
  const page = await openChat();
  await page.keyboard.type("half a thought @");
  await options(page, "Files").getByText("notes.md").click();
  await chip(page, "notes.md").waitFor();
  await page.reload();
  await messageBox(page).waitFor();
  await seeBox(page, "half a thought @notes.md ");
});
