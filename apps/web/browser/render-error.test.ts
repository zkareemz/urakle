import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page, Route } from "playwright-core";
import {
  startNewChat,
  replyTo,
  seeText,
  seeTurnEnd,
  sendMessage,
  startApp,
  stopButton,
  unfinishedReply,
  type AppUnderTest,
} from "./app-under-test.ts";

const markdownFile = /\/assets\/agent-markdown-[^/]*\.js$/;
const markdownThatThrows = (originalUrl: string) => `
import { AgentMarkdown as Original } from "${originalUrl}";
export * from "${originalUrl}";
export function AgentMarkdown(props) {
  if (props.text.includes("throw")) throw new Error("test render error");
  return Original(props);
}
`;

let app: AppUnderTest;

before(async () => {
  app = await startApp();
});

after(() => app?.close());

async function openPageWithMarkdown(answer: (route: Route) => Promise<void>): Promise<Page> {
  const page = await app.openPage();
  await page.route(markdownFile, answer);
  await page.reload();
  await startNewChat(page);
  return page;
}

async function seeTextUnlessBlank(page: Page, text: string): Promise<void> {
  const blank = page.locator("#root:empty").waitFor({ state: "attached" }).then(() => assert.fail("the page went blank"));
  blank.catch(() => undefined);
  await Promise.race([seeText(page, text), blank]);
}

test("without the Markdown file, replies are plain text and Stop works", async () => {
  const page = await openPageWithMarkdown((route) => route.abort());
  await sendMessage(page, "hello");
  await seeTextUnlessBlank(page, replyTo("hello"));
  await seeTurnEnd(page);
  await sendMessage(page, "wait");
  await seeTextUnlessBlank(page, unfinishedReply);
  await stopButton(page).click();
  await seeTextUnlessBlank(page, "Stopped.");
});

test("a message that cannot be rendered affects only itself", async () => {
  const page = await openPageWithMarkdown((route) =>
    route.fulfill({ contentType: "text/javascript", body: markdownThatThrows(`${route.request().url()}?original`) }),
  );
  await sendMessage(page, "hello");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);
  await sendMessage(page, "throw");
  await seeTextUnlessBlank(page, replyTo("throw"));
  await seeTurnEnd(page);
  await seeText(page, replyTo("hello"));
  await sendMessage(page, "go on");
  await seeText(page, replyTo("go on"));
});

test("an error outside a message offers a way back to the chats", async () => {
  const page = await app.openPage();
  await startNewChat(page);
  await sendMessage(page, "hello");
  await seeTurnEnd(page);
  await page.addInitScript(() => {
    window.ResizeObserver = class {
      constructor() {
        throw new Error("test render error");
      }
    } as unknown as typeof ResizeObserver;
  });
  await page.reload();
  await page.getByRole("heading", { name: "This page stopped working" }).waitFor();
  await page.getByRole("button", { name: "Reload" }).click();
  await page.getByRole("heading", { name: "This page stopped working" }).waitFor();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("heading", { name: "What are you working on?" }).waitFor();
});
