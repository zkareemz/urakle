import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import {
  conversation,
  createChat,
  holdSkills,
  installSkill,
  messageBox,
  replyTo,
  saveAgent,
  seeText,
  seeTurnEnd,
  sendMessage,
  startApp,
  startNewChat,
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
  await seeBox(page, "");
  assert.equal((await copiedText(sentMessage(page))).replace(/^You:\s*/, ""), prompt);
}

const sentMessage = (page: Page) =>
  conversation(page).locator("div", { has: page.getByText("You: ", { exact: true }) }).last();

function copiedText(message: Locator): Promise<string> {
  return message.evaluate((element) => {
    const selection = document.getSelection()!;
    const ranges = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange());
    selection.selectAllChildren(element);
    const text = selection.toString();
    selection.removeAllRanges();
    for (const range of ranges) selection.addRange(range);
    return text;
  });
}

const chipsIn = (place: Locator) =>
  place.locator("[data-chip]").evaluateAll((chips) => chips.map((chip) => ({
    label: Array.from(chip.querySelectorAll("[aria-hidden] > span"), ({ textContent }) => textContent).join(" "),
    images: chip.querySelectorAll("img").length,
    tooltip: (chip as HTMLElement).title,
  })));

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

async function pasteImage(page: Page, { side = 40, text = "" } = {}): Promise<void> {
  await messageBox(page).evaluate(async (box, pasted) => {
    const canvas = document.createElement("canvas");
    canvas.width = pasted.side;
    canvas.height = 20;
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([image!], "image.png", { type: "image/png" }));
    if (pasted.text !== "") clipboardData.setData("text/plain", pasted.text);
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, { side, text });
}

const attached = (page: Page) => page.locator("form").getByRole("list", { name: "Images" }).getByRole("img");
const sentImages = (page: Page) => conversation(page).getByRole("list", { name: "Images" }).getByRole("img");
const widthOf = (page: Page, name: string) =>
  attached(page).and(page.getByAltText(name)).evaluate(async (image) => {
    await (image as HTMLImageElement).decode();
    return (image as HTMLImageElement).naturalWidth;
  });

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
  await saveAgent(page, "review", "Finds bugs");
  await page.keyboard.type("ask #r");
  await options(page, "Agents").first().waitFor();
  assert.match(await options(page, "Agents").innerText(), /^#review\s[^]*Stand-in[^]*Finds bugs$/);
  await page.keyboard.press("Tab");
  await chip(page, "review").waitFor();
  await page.keyboard.press("ControlOrMeta+a");
  assert.equal(await copied(page, "cut"), "ask #review ");
  await seeBox(page, "");
});

test("a skill, a file and an agent look the same in the box, in the sent message and after a reload", async (t) => {
  const ownApp = await startApp();
  t.after(() => ownApp.close());
  writeFileSync(join(ownApp.workingFolder, "notes.md"), "");
  installSkill(ownApp, "tidy", "Cleans up the code.");
  const page = await openChat(ownApp);
  await saveAgent(page, "review", "Finds bugs");
  const chips = [
    { label: "tidy", images: 0, tooltip: "Cleans up the code." },
    { label: "notes.md", images: 0, tooltip: "notes.md" },
    { label: "review Default model, default effort", images: 1, tooltip: "Stand-in, Default model, default effort" },
  ];

  await page.keyboard.type("/ti");
  await options(page, "Skills").getByText("/tidy").waitFor();
  await page.keyboard.press("Enter");
  await chip(page, "/tidy").waitFor();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await seeBox(page, "");
  await page.keyboard.type("/ti");
  await page.keyboard.press("Enter");
  await page.keyboard.type("@no");
  await options(page, "Files").getByText("notes.md").waitFor();
  await page.keyboard.press("Enter");
  await page.keyboard.type("with #rev");
  await options(page, "Agents").first().waitFor();
  await page.keyboard.press("Enter");
  assert.deepEqual(await chipsIn(messageBox(page)), chips);

  await page.keyboard.type("now");
  await page.keyboard.press("Enter");
  await seeSentPrompt(page, "/tidy @notes.md with #review now");
  assert.deepEqual(await chipsIn(sentMessage(page)), chips);
  await page.reload();
  await sentMessage(page).locator('[data-chip="/tidy"]').waitFor();
  assert.deepEqual(await chipsIn(sentMessage(page)), chips);
});

test("the skill menu says that it is loading until the agent has answered, and the message can be sent meanwhile", async (t) => {
  const ownApp = await startApp();
  t.after(() => ownApp.close());
  installSkill(ownApp, "tidy", "Cleans up the code.");
  const release = holdSkills(ownApp);
  const page = await openChat(ownApp);
  const loading = page.getByText("Loading…", { exact: true });
  await page.keyboard.type("/ti");
  await loading.waitFor();
  await page.keyboard.press("Enter");
  await seeSentPrompt(page, "/ti");
  await page.keyboard.type("/ti");
  await loading.waitFor();
  release();
  await options(page, "Skills").getByText("/tidy").waitFor();
  assert.equal(await loading.count(), 0);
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

test("a pasted image is shown, can be removed, and is sent with the message and kept in the chat", async () => {
  const page = await openChat();
  await pasteImage(page);
  await attached(page).first().waitFor();
  assert.ok(await page.getByRole("button", { name: "Send message" }).isDisabled());
  await pasteImage(page, { side: 5000 });
  await attached(page).nth(1).waitFor();
  assert.deepEqual([await widthOf(page, "Image 1"), await widthOf(page, "Image 2")], [40, 2000]);
  await page.getByRole("button", { name: "Remove image 2" }).click();
  await attached(page).nth(1).waitFor({ state: "detached" });
  await page.keyboard.type("look");
  await page.reload();
  await attached(page).first().waitFor();
  await seeBox(page, "look");
  await messageBox(page).click();
  await page.keyboard.press("Enter");
  await seeText(page, replyTo("look with images: 1"));
  await seeSentPrompt(page, "look");
  assert.equal(await attached(page).count(), 0);
  await page.reload();
  await sentImages(page).first().waitFor();
  assert.equal(await sentImages(page).count(), 1);
});

test("an image pasted into a new chat goes with its first message", async () => {
  const page = await app.openPage();
  await startNewChat(page);
  await messageBox(page).click();
  await pasteImage(page);
  await attached(page).first().waitFor();
  await page.keyboard.type("look");
  await page.keyboard.press("Enter");
  await seeText(page, replyTo("look with images: 1"));
  assert.equal(await sentImages(page).count(), 1);
});

test("a message sent during a turn keeps its image while it waits", async () => {
  const page = await openChat();
  await sendMessage(page, "wait");
  await seeText(page, unfinishedReply);
  await pasteImage(page);
  await attached(page).first().waitFor();
  await sendMessage(page, "next");
  await queued(page).getByRole("img", { name: "1 image" }).waitFor();
  await stopButton(page).click();
  await queued(page).getByRole("button", { name: "Send now" }).click();
  await seeText(page, replyTo("next with images: 1"));
});

test("text is pasted instead of an image of it, and more than five images are refused", async () => {
  const page = await openChat();
  await pasteImage(page, { text: "a table" });
  await seeBox(page, "a table");
  assert.equal(await attached(page).count(), 0);
  for (let count = 1; count <= 5; count++) {
    await pasteImage(page);
    await attached(page).nth(count - 1).waitFor();
  }
  await pasteImage(page);
  await page.getByText("A message can have at most 5 images.").waitFor();
  assert.equal(await attached(page).count(), 5);
});

test("an image is handed to a named agent, which shows in the chat and in the sub-chat", async (t) => {
  const ownApp = await startApp();
  t.after(() => ownApp.close());
  const page = await openChat(ownApp);
  await saveAgent(page, "tagger", "Tags photos");
  await page.keyboard.type("ask #tag");
  await options(page, "Agents").first().click();
  await chip(page, "tagger").waitFor();
  await pasteImage(page);
  await attached(page).first().waitFor();
  await page.keyboard.type("to classify this photo");
  await page.keyboard.press("Enter");
  await seeText(page, "Give tags with images: 1");
  const task = conversation(page).getByRole("button", { name: /^tagger/ });
  await task.getByRole("img", { name: "1 image" }).waitFor();
  await task.click();
  const subChat = page.getByRole("dialog");
  await subChat.getByText("Main agent").waitFor();
  await subChat.getByRole("img", { name: "Image 1" }).waitFor();
});
