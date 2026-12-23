import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { createChat, saveAgent, seeTurnEnd, sendMessage, startApp, type AppUnderTest } from "./app-under-test.ts";

type SeenChat = { id: string; isSubChat: boolean };

let app: AppUnderTest;

before(async () => {
  app = await startApp();
});

after(() => app?.close());

async function interceptServer(page: Page) {
  const seen = new Map<string, SeenChat>();
  let sendToPage: ((text: string) => void) | undefined;
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    sendToPage ??= (text) => socket.send(text);
    server.onMessage((text) => {
      const { type, chat } = JSON.parse(String(text));
      if (type === "chat") seen.set(chat.id, { id: chat.id, isSubChat: chat.parent !== undefined });
      socket.send(text);
    });
  });
  await page.reload();
  return {
    chats: () => [...seen.values()],
    fail: (chatId: string, message: string) => sendToPage?.(JSON.stringify({ type: "error", chatId, message })),
  };
}

test("a problem of a chat marks its row until it is dismissed there, also for a sub-chat", async () => {
  const page = await app.openPage();
  const { chats, fail } = await interceptServer(page);
  await createChat(page);
  await createChat(page);
  await saveAgent(page, "tagger", "Tags photos");
  await sendMessage(page, "ask #tagger to look");
  const subChatRow = page.getByRole("list", { name: "Sub-chats" }).getByRole("button");
  await subChatRow.waitFor();
  await seeTurnEnd(page);

  const mark = page.getByRole("img", { name: "Has a message for you" });
  const mainRows = page.getByRole("navigation", { name: "Chats" }).getByRole("button").filter({ hasText: "hello" });
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  const [first, second] = chats().filter(({ isSubChat }) => !isSubChat);
  const subChat = chats().find(({ isSubChat }) => isSubChat);
  assert.ok(first && second && subChat);
  fail(first.id, "Problem of the first chat");
  fail(second.id, "Problem of the second chat");
  fail(subChat.id, "Problem of the sub-chat");

  await subChatRow.and(page.getByRole("button").filter({ has: mark })).waitFor();
  assert.equal(await mainRows.filter({ has: mark }).count(), 2);
  await page.getByText("Problem of the second chat").waitFor();
  assert.equal(await page.getByText("Problem of the first chat").count(), 0);
  await dismiss.click();
  await page.getByText("Problem of the second chat").waitFor({ state: "detached" });

  await subChatRow.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Problem of the sub-chat").waitFor();
  await dialog.getByRole("button", { name: "Dismiss" }).click();
  await dialog.getByText("Problem of the sub-chat").waitFor({ state: "detached" });
  await dialog.getByRole("button", { name: "Close" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await mark.count(), 1);

  await mainRows.filter({ has: mark }).click();
  await page.getByText("Problem of the first chat").waitFor();
  await dismiss.click();
  await mark.waitFor({ state: "detached" });
});
