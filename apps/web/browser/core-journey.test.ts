import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  conversation,
  countOf,
  startNewChat,
  messageBox,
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

  await startNewChat(page);
  await sendMessage(page, "hello");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);

  await page.keyboard.type("wait");
  await page.keyboard.press("Enter");
  await seeText(page, unfinishedReply);
  await stopButton(page).click();
  await seeText(page, "Stopped.");
  await seeTurnEnd(page);

  await sendMessage(page, "go on");
  await seeText(page, replyTo("go on"));
  await seeTurnEnd(page);

  const transcript = await conversation(page).innerText();
  const title = page.getByRole("heading", { name: "hello", exact: true });
  await title.waitFor();
  await page.reload();
  await title.waitFor();
  await seeText(page, replyTo("go on"));
  assert.equal(await conversation(page).innerText(), transcript);
  for (const text of [promptOf("hello"), replyTo("hello"), promptOf("wait"), "Stopped.", promptOf("go on"), replyTo("go on")]) {
    assert.equal(await countOf(page, text), 1, `"${text}" is not shown exactly once`);
  }
  assert.deepEqual(problems, []);
});

test("a message that is too long is refused with the reason, stays in the box and can be shortened", async () => {
  const page = await app.openPage();
  await startNewChat(page);
  await messageBox(page).click();
  await page.keyboard.insertText("x".repeat(1_000_000));
  await page.keyboard.press("Enter");
  await page.getByRole("alert").getByText(/The message is too long to send: 1,000,000 bytes/).waitFor();
  assert.equal((await messageBox(page).innerText()).length, 1_000_000);
  assert.equal(await conversation(page).getByText("You: ").count(), 0);

  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("short");
  await page.keyboard.press("Enter");
  await seeText(page, replyTo("short"));
});
