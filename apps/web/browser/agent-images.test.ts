import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import {
  conversation,
  createChat,
  drawingReply,
  logosReply,
  saveAgent,
  scriptMark,
  seeText,
  seeTurnEnd,
  sendMessage,
  startApp,
  type AppUnderTest,
} from "./app-under-test.ts";

let app: AppUnderTest;

before(async () => {
  app = await startApp();
});

after(() => app?.close());

async function openChat(): Promise<Page> {
  const page = await app.openPage();
  await createChat(page);
  return page;
}

const agentImages = (place: Locator) => place.getByRole("list", { name: "Images from the agent" }).getByRole("img");

async function seeLoaded(image: Locator): Promise<void> {
  await image.waitFor();
  await image.evaluate((element) => (element as HTMLImageElement).decode());
}

test("an image file the reply names is shown below it, stays after a reload and opens without running its scripts", async () => {
  const page = await openChat();
  await sendMessage(page, "draw");
  await seeText(page, drawingReply);
  await seeLoaded(agentImages(conversation(page)));
  await seeTurnEnd(page);
  await page.reload();
  await seeLoaded(agentImages(conversation(page)));
  assert.equal(await agentImages(conversation(page)).count(), 1);
  const [text, image] = [conversation(page).getByText(drawingReply, { exact: true }), agentImages(conversation(page))];
  assert.ok((await text.boundingBox())!.y < (await image.boundingBox())!.y);

  const opened = page.context().waitForEvent("page");
  await image.click();
  const tab = await opened;
  await tab.waitForLoadState();
  assert.match(tab.url(), /\/images\/[0-9a-f-]{36}\.svg$/);
  const content = await tab.locator("svg").evaluate((svg) => [svg.querySelectorAll("script").length, svg.getAttribute("class")]);
  assert.deepEqual(content, [1, null], `${scriptMark} must not be set`);
});

test("drawings without a size of their own can be seen, others keep theirs, and images of one text are together below it", async () => {
  const page = await openChat();
  await sendMessage(page, "make logos");
  await seeText(page, "Anything else?");
  await seeTurnEnd(page);
  const log = conversation(page);
  assert.equal(await log.getByRole("list", { name: "Images from the agent" }).count(), 1);
  const tops = [(await log.getByText(logosReply, { exact: true }).boundingBox())!.y];
  for (const [index, size] of [[320, 160], [320, 160], [24, 24]].entries()) {
    const image = log.getByRole("img", { name: `Agent image ${index + 1}`, exact: true });
    await seeLoaded(image);
    await page.waitForFunction((element) => element!.clientWidth > 0, await image.elementHandle());
    const { width, height, y } = (await image.boundingBox())!;
    assert.deepEqual([width, height], size);
    tops.push(y);
  }
  tops.push((await log.locator("details", { hasText: "Check" }).boundingBox())!.y);
  assert.ok(tops.slice(1).every((top) => top > tops[0]!) && tops.slice(0, -1).every((top) => top < tops.at(-1)!));
});

test("the chat stays at its end while images load, unless the user scrolled up", async () => {
  const page = await openChat();
  const log = conversation(page);
  const seeDistanceToEnd = async (least: number, most: number) =>
    page.waitForFunction(
      ([element, least, most]) => {
        const { scrollHeight, clientHeight, scrollTop } = element as HTMLElement;
        const distance = scrollHeight - clientHeight - scrollTop;
        return scrollHeight > clientHeight && distance >= least && distance <= most;
      },
      [await log.elementHandle(), least, most] as const,
    );
  for (let count = 1; count <= 4; count++) {
    await sendMessage(page, "draw");
    await seeLoaded(agentImages(log).nth(count - 1));
    await seeTurnEnd(page);
  }
  await seeDistanceToEnd(0, 2);
  await log.hover();
  await page.mouse.wheel(0, -200);
  await seeDistanceToEnd(150, 250);
  await page.setViewportSize({ width: 1280, height: 780 });
  await seeDistanceToEnd(150, 300);
});

test("an image a tool returned is counted on its line and shown in its details", async () => {
  const page = await openChat();
  await sendMessage(page, "take a screenshot");
  await seeText(page, "Here it is.");
  const tool = conversation(page).locator("details", { hasText: "Screenshot" });
  await tool.getByRole("img", { name: "1 image" }).waitFor();
  assert.equal(await agentImages(conversation(page)).count(), 0);
  await tool.locator("summary").click();
  await seeLoaded(agentImages(tool));
});

test("an image a named agent made is shown in its sub-chat and once in the chat, below its line", async () => {
  const page = await openChat();
  await saveAgent(page, "painter", "Draws");
  await sendMessage(page, "ask #painter for a drawing");
  await seeText(page, drawingReply);
  await seeTurnEnd(page);
  await seeLoaded(agentImages(conversation(page)));
  assert.equal(await agentImages(conversation(page)).count(), 1);
  await conversation(page).getByRole("button", { name: /^painter/ }).click();
  const subChat = page.getByRole("dialog");
  await subChat.getByText("Main agent").waitFor();
  await seeLoaded(agentImages(subChat));
});
