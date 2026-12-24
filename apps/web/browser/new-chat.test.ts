import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { createChat, installSkill, messageBox, replyTo, seeText, startApp, startNewChat, type AppUnderTest } from "./app-under-test.ts";

let app: AppUnderTest;

before(async () => {
  app = await startApp();
});

after(() => app?.close());

const savedDrafts = (page: Page) =>
  page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("urakle:draft")).map(([, value]) => value));

async function answerAsIfDialogIsOpenElsewhere(page: Page, usualFolder: string): Promise<void> {
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((text) => {
      const message = JSON.parse(String(text));
      const isInit = message.type === "init";
      socket.send(isInit ? JSON.stringify({ ...message, folderPicker: true, defaultWorkingFolder: usualFolder }) : text);
    });
    socket.onMessage((text) => {
      const { type, requestId } = JSON.parse(String(text));
      if (type === "pick-folder") socket.send(JSON.stringify({ type: "folder-picked", requestId, busy: true }));
      else server.send(text);
    });
  });
  await page.reload();
}

test("New chat says that a folder dialog is open elsewhere until a folder is chosen", async () => {
  const page = await app.openPage();
  await createChat(page);
  await answerAsIfDialogIsOpenElsewhere(page, join(app.workingFolder, "usual"));
  await startNewChat(page);
  const note = page.getByText(/A folder dialog is already open, maybe in another tab/);
  await page.getByRole("button", { name: "Other folder" }).click();
  await note.waitFor();
  assert.equal(await page.getByRole("textbox", { name: "Working folder path" }).count(), 0);
  await page.getByRole("radio", { name: "work", exact: true }).click();
  await note.waitFor({ state: "detached" });
});

test("text that was not sent is removed with its chat, and other drafts stay", async () => {
  const page = await app.openPage();
  await createChat(page);
  await messageBox(page).click();
  await page.keyboard.type("Draft of the chat");
  await startNewChat(page);
  await messageBox(page).click();
  await page.keyboard.type("Draft of a new chat");
  await page.getByRole("navigation", { name: "Chats" }).getByRole("button").filter({ hasText: "hello" }).first().click();
  await messageBox(page).getByText("Draft of the chat").waitFor();
  assert.deepEqual((await savedDrafts(page)).sort(), ["Draft of a new chat", "Draft of the chat"]);
  await page.getByRole("button", { name: "Delete chat" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete chat" }).click();
  await page.waitForFunction(() => !Object.values(sessionStorage).includes("Draft of the chat"));
  assert.deepEqual(await savedDrafts(page), ["Draft of a new chat"]);
});

const options = (page: Page, menu: string) => page.getByRole("listbox", { name: menu }).getByRole("option");

test("the first message can mention a skill and a file of the chosen folder", async (t) => {
  const ownApp = await startApp();
  t.after(() => ownApp.close());
  const otherFolder = join(ownApp.workingFolder, "other");
  mkdirSync(otherFolder);
  installSkill(ownApp, "tidy", "Cleans up the code.");
  installSkill({ workingFolder: otherFolder }, "polish", "Improves the text.");
  writeFileSync(join(ownApp.workingFolder, "notes.md"), "");
  writeFileSync(join(otherFolder, "letter.md"), "");
  const page = await ownApp.openPage();
  await startNewChat(page);
  await page.evaluate((workingFolder) => {
    const socket = new WebSocket(new URL("/ws", location.href.replace("http", "ws")));
    const message = { type: "create-chat", requestId: "one", profileId: "stand-in", workingFolder };
    socket.addEventListener("open", () => socket.send(JSON.stringify(message)));
  }, otherFolder);
  const choose = (name: string) => page.getByRole("radio", { name, exact: true }).press("Space");

  await messageBox(page).click();
  await page.keyboard.type("/");
  await options(page, "Skills").getByText("/tidy").waitFor();
  await choose("other");
  await options(page, "Skills").getByText("/polish").waitFor();
  assert.equal(await options(page, "Skills").count(), 1);
  await messageBox(page).click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("@");
  await options(page, "Files").getByText("letter.md").waitFor();
  await choose("work");
  await options(page, "Files").getByText("notes.md").waitFor();
  await choose("other");
  await options(page, "Files").getByText("letter.md").waitFor();
  await messageBox(page).click();
  await page.keyboard.type("let");
  await page.keyboard.press("Enter");
  await page.keyboard.type("now");
  await page.keyboard.press("Enter");
  await seeText(page, replyTo("/polish @letter.md now"));
});

test("a long list in New chat fits above the message box, also in a low window", async () => {
  for (let index = 0; index < 12; index++) writeFileSync(join(app.workingFolder, `file${index}.md`), "");
  const page = await app.openPage();
  await startNewChat(page);
  for (const height of [800, 600, 400]) {
    await page.setViewportSize({ width: 1280, height });
    await messageBox(page).click();
    await page.keyboard.type("@");
    await options(page, "Files").first().waitFor();
    const header = await page.locator("header").boundingBox();
    const list = await page.getByRole("listbox", { name: "Files" }).boundingBox();
    assert.ok(header && list && list.y >= header.y + header.height, `cut off at a height of ${height}`);
    assert.ok(list.height > 100, `too small at a height of ${height}`);
    await page.keyboard.press("Backspace");
  }
});

test("skills are not listed for the folders that a typed path passes through", async (t) => {
  const ownApp = await startApp();
  t.after(() => ownApp.close());
  const innerFolder = join(ownApp.workingFolder, "inner");
  mkdirSync(innerFolder);
  installSkill({ workingFolder: innerFolder }, "polish", "Improves the text.");
  const page = await ownApp.openPage();
  const listedFolders: string[] = [];
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((text) => {
      const { folderPicker, ...message } = JSON.parse(String(text));
      socket.send(folderPicker ? JSON.stringify(message) : text);
    });
    socket.onMessage((text) => {
      const { type, workingFolder } = JSON.parse(String(text));
      if (type === "list-new-chat-skills") listedFolders.push(workingFolder);
      server.send(text);
    });
  });
  await page.reload();
  await startNewChat(page);
  await messageBox(page).click();
  await page.keyboard.type("/");
  await page.getByText("Skills could not be listed for this agent.").waitFor();
  await page.getByRole("textbox", { name: "Working folder path" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("/inner");
  await messageBox(page).click();
  await options(page, "Skills").getByText("/polish").waitFor();
  assert.deepEqual(listedFolders, [ownApp.workingFolder, innerFolder]);
});
