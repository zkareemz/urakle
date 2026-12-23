import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { createChat, messageBox, startApp, startNewChat, type AppUnderTest } from "./app-under-test.ts";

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
