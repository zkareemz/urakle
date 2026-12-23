import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  conversation,
  countOf,
  createChat,
  promptOf,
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
});

after(() => app?.close());

test("a chat is created, streams, stops, goes on and looks the same after a reload", async () => {
  const page = await app.openPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));

  await createChat(page);
  await sendMessage(page, "hello");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);

  await sendMessage(page, "wait");
  await seeText(page, unfinishedReply);
  await stopButton(page).click();
  await seeText(page, "Stopped.");
  await seeTurnEnd(page);

  await sendMessage(page, "go on");
  await seeText(page, replyTo("go on"));
  await seeTurnEnd(page);

  const transcript = await conversation(page).innerText();
  await page.reload();
  await seeText(page, replyTo("go on"));
  assert.equal(await conversation(page).innerText(), transcript);
  for (const text of [promptOf("hello"), replyTo("hello"), promptOf("wait"), "Stopped.", promptOf("go on"), replyTo("go on")]) {
    assert.equal(await countOf(page, text), 1, `"${text}" is not shown exactly once`);
  }
  assert.deepEqual(problems, []);
});
