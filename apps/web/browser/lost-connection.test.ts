import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import {
  countOf,
  startNewChat,
  messageBox,
  promptOf,
  replyTo,
  seeText,
  seeTurnEnd,
  sendMessage,
  startApp,
  type AppUnderTest,
} from "./app-under-test.ts";

const notSentNotice = /The connection was lost before your message reached the agent/;

let app: AppUnderTest;

before(async () => {
  app = await startApp();
});

after(() => app?.close());

async function cutConnectionOn(page: Page, type: "create-chat" | "send", reachesServer: boolean): Promise<void> {
  let cut = false;
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const cutsNow = !cut && JSON.parse(String(message)).type === type;
      if (!cutsNow || reachesServer) server.send(message);
      if (!cutsNow) return;
      cut = true;
      void socket.close();
    });
  });
  await page.reload();
}

test("a message that reached the server before the connection was lost is shown once", async () => {
  const page = await app.openPage();
  await cutConnectionOn(page, "send", true);
  await startNewChat(page);
  await sendMessage(page, "hello");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);
  assert.equal(await countOf(page, promptOf("hello")), 1);
  assert.equal(await countOf(page, replyTo("hello")), 1);
  assert.equal(await messageBox(page).innerText(), "");
  assert.equal(await page.getByText(notSentNotice).count(), 0);
});

test("a message that never reached the server is reported as not sent, stays in the box and can be sent again", async () => {
  const page = await app.openPage();
  await cutConnectionOn(page, "send", false);
  await startNewChat(page);
  await sendMessage(page, "hello");
  await page.getByText(notSentNotice).waitFor();
  assert.equal(await messageBox(page).innerText(), "hello");
  assert.equal(await countOf(page, promptOf("hello")), 0);

  await messageBox(page).press("Enter");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);
  assert.equal(await countOf(page, promptOf("hello")), 1);
  assert.equal(await messageBox(page).innerText(), "");
  assert.equal(await page.getByText(notSentNotice).count(), 0);
});

test("a first message whose chat could not be created stays in New chat and can be sent again", async () => {
  const page = await app.openPage();
  await cutConnectionOn(page, "create-chat", false);
  await startNewChat(page);
  await sendMessage(page, "hello");
  await page.getByText(notSentNotice).waitFor();
  assert.equal(await messageBox(page).innerText(), "hello");
  await page.reload();
  await startNewChat(page);
  assert.equal(await messageBox(page).innerText(), "hello");

  await messageBox(page).press("Enter");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);
  assert.equal(await countOf(page, promptOf("hello")), 1);
  assert.equal(await messageBox(page).innerText(), "");
  await startNewChat(page);
  assert.equal(await messageBox(page).innerText(), "");
});
