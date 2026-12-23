import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  countOf,
  messageBox,
  replyTo,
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
});

after(() => app?.close());

test("the half-written reply stays after Stop, once, also after a reload", async () => {
  const page = await app.openPage();
  await startNewChat(page);
  await sendMessage(page, "wait");
  await seeText(page, unfinishedReply);
  await stopButton(page).click();
  await seeText(page, "Stopped.");
  await seeTurnEnd(page);
  assert.equal(await countOf(page, unfinishedReply), 1);
  await page.reload();
  await seeText(page, "Stopped.");
  assert.equal(await countOf(page, unfinishedReply), 1);
});

test("a chat that was created while the connection was lost is used when the message is sent again", async () => {
  const page = await app.openPage();
  let cut = false;
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      server.send(message);
      if (cut || JSON.parse(String(message)).type !== "create-chat") return;
      cut = true;
      void socket.close();
    });
  });
  await page.reload();
  const rows = page.getByRole("navigation", { name: "Chats" }).getByRole("button");
  await startNewChat(page);
  const earlier = await rows.count();
  await sendMessage(page, "hello");
  await page.getByText(/The connection was lost before your message reached the agent/).waitFor();
  await rows.nth(earlier).waitFor();
  await messageBox(page).press("Enter");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);
  assert.equal(await rows.count(), earlier + 1);
});
