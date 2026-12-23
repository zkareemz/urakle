import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentImage } from "@urakle/adapters";
import type { Chat } from "@urakle/protocol";
import { createImageFiles, type ImageFiles } from "./image-files.ts";
import { createImages, maxAgentImageBytes, type Images } from "./images.ts";
import { createTurnImages, type ReplyPlace, type ToolPlace, type TurnImages } from "./turn-images.ts";

const png = (content: string) => Buffer.from(`\x89PNG\r\n\x1a\n${content}`, "latin1");
const longAgo = 60 * 60 * 1000;

let root: string;
let workingFolder: string;
let images: Images;
let files: ImageFiles;
let chat: Chat;
let shown: ({ names: string[] } & (ToolPlace | ReplyPlace))[];
let shutdown: AbortController;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "urakle-turn-images-")));
  workingFolder = join(root, "work");
  mkdirSync(join(root, "app"), { recursive: true });
  mkdirSync(workingFolder);
  images = createImages(join(root, "app", "images"));
  files = createImageFiles([join(root, "app")]);
  chat = { id: "main", profileId: "agent", workingFolder, title: "", status: "running", createdAt: 0, updatedAt: 0 } as Chat;
  shown = [];
  shutdown = new AbortController();
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

type TurnOptions = { files?: ImageFiles; images?: Images; chat?: Chat; saveLimitMs?: number };

function startTurn(options: TurnOptions = {}, startsInMs = -5000): TurnImages {
  const { now } = Date;
  Date.now = () => now() + startsInMs;
  try {
    return createTurnImages({
      images,
      files,
      chat,
      shutdown: shutdown.signal,
      show: (names, place) => void shown.push({ names, ...place }),
      ...options,
    });
  } finally {
    Date.now = now;
  }
}

const startLaterTurn = () => startTurn({}, longAgo);

const saved = (turn: TurnImages) => new Promise<void>((resolve) => turn.whenSaved(resolve));

async function shownFor(turn: TurnImages, ...parts: (string | AgentImage)[]): Promise<typeof shown> {
  shown = [];
  for (const [index, part] of parts.entries()) {
    const place = { afterSeq: index + 1 };
    if (typeof part === "string") turn.addMentioned(part, place);
    else turn.add(part, place);
  }
  await saved(turn);
  return shown;
}

function save(name: string, content = name): string {
  const path = join(workingFolder, name);
  writeFileSync(path, png(content));
  return path;
}

test("a file that is only named is shown if it was made during the turn, and an embedded one always", async () => {
  save("chart.png");
  assert.equal((await shownFor(startTurn(), "Saved as `chart.png`")).length, 1);
  assert.equal((await shownFor(startLaterTurn(), "It is still in `chart.png` and [here](chart.png)")).length, 0);
  assert.equal((await shownFor(startLaterTurn(), "![chart](chart.png)")).length, 1);
});

test("a file made just before the turn, as when a queued message follows at once, is not new", async () => {
  save("chart.png");
  assert.deepEqual(await shownFor(startTurn({}, 500), "I left chart.png as it is"), []);
});

test("the same image is shown once in a turn, also when it was copied or already came from a named agent", async () => {
  save("chart.png", "same");
  save("copy.png", "same");
  const turn = startTurn();
  assert.equal((await shownFor(turn, "chart.png", "copy.png and ![chart](chart.png)")).length, 1);
  const [name] = shown[0]!.names;
  const next = startTurn();
  next.markShown([name!]);
  assert.deepEqual(await shownFor(next, "#designer made chart.png"), []);
});

test("images are shown in the order they were named, and stay when their file changes or disappears", async () => {
  const [first, second] = [save("first.png"), save("second.png")];
  await shownFor(startTurn(), "second.png", "first.png");
  unlinkSync(first);
  writeFileSync(second, png("changed"));
  assert.deepEqual(
    shown.map(({ names }) => names.map((name) => images.find(name)?.name === name)),
    [[true], [true]],
  );
  assert.notEqual(shown[0]?.names[0], shown[1]?.names[0]);
});

test("images of tools go with their tool, also unchanged ones, and do not hide the same image in the reply", async () => {
  const path = save("photo.png");
  const base64 = png("photo.png").toString("base64");
  const found = await shownFor(startLaterTurn(), { type: "image", callId: "a", path }, { type: "image", callId: "b", base64 }, "![photo](photo.png)");
  const [name] = found[0]!.names;
  assert.deepEqual(found, [{ names: [name], callId: "a" }, { names: [name], callId: "b" }, { names: [name], afterSeq: 3 }]);
});

test("a turn shows at most 50 images of tools", async () => {
  const image: AgentImage = { type: "image", callId: "a", base64: png("shot").toString("base64") };
  assert.equal((await shownFor(startTurn(), ...Array<AgentImage>(60).fill(image))).length, 50);
});

test("only the new images of a folder are shown, each once", async () => {
  const folder = join(workingFolder, "generated");
  mkdirSync(folder);
  const image: AgentImage = { type: "image", folder };
  writeFileSync(join(folder, "one.png"), png("one"));
  writeFileSync(join(folder, "notes.txt"), "notes");
  assert.equal((await shownFor(startLaterTurn(), image)).length, 0);
  assert.deepEqual((await shownFor(startTurn(), image, image)).map(({ names }) => names.length), [1]);
  assert.deepEqual(await shownFor(startTurn(), { type: "image", folder: join(folder, "missing") }), []);
});

test("files that are missing, too large, not images or urakle's own are skipped without a word", async () => {
  mkdirSync(join(workingFolder, "folder.png"));
  writeFileSync(join(workingFolder, "text.png"), "just text");
  truncateSync(save("large.png"), maxAgentImageBytes + 1);
  writeFileSync(join(root, "app", "own.png"), png("own"));
  const own = join(root, "app", "own.png");
  const texts = ["missing.png", "folder.png", "text.png", "large.png", own].map((path) => `![image](${path})`);
  if (process.platform !== "win32") {
    symlinkSync(own, join(workingFolder, "link.png"));
    execFileSync("mkfifo", [join(workingFolder, "pipe.png")]);
    texts.push("![image](link.png)", "![image](pipe.png)");
  }
  const turn = startTurn();
  assert.deepEqual(await shownFor(turn, ...texts, { type: "image", callId: "a", path: own }), []);
});

test("a turn without images ends at once, and a file that is slow to read holds it only for a while", async () => {
  let ended = 0;
  startTurn().whenSaved(() => ended++);
  assert.equal(ended, 1);
  let deliver = (_contents: Buffer[]) => {};
  const slowFiles: ImageFiles = { ...files, read: () => new Promise((resolve) => (deliver = resolve)) };
  const turn = startTurn({ files: slowFiles, saveLimitMs: 20 });
  turn.addMentioned("chart.png", { afterSeq: 1 });
  turn.whenSaved(() => ended++);
  assert.equal(ended, 1);
  await sleep(60);
  assert.equal(ended, 2);
  deliver([png("late")]);
  await sleep(20);
  assert.deepEqual([ended, shown], [2, []]);
});

test("a turn does not wait for images while urakle is stopping", () => {
  let ended = 0;
  const slowFiles: ImageFiles = { ...files, read: () => new Promise(() => {}) };
  for (const stopsFirst of [false, true]) {
    shutdown = new AbortController();
    const turn = startTurn({ files: slowFiles });
    turn.addMentioned("chart.png", { afterSeq: 1 });
    if (stopsFirst) shutdown.abort();
    turn.whenSaved(() => ended++);
    if (!stopsFirst) assert.equal(ended, 0);
    shutdown.abort();
    assert.equal(ended, stopsFirst ? 2 : 1);
  }
});

test("equal images are shared between a chat and its sub-chats, and not with other chats", async () => {
  save("logo.png");
  const parent = { chatId: "main", agentName: "designer" };
  const names = [];
  for (const each of [chat, { ...chat, id: "sub", parent }, { ...chat, id: "other" }]) {
    names.push((await shownFor(startTurn({ chat: each }), "logo.png"))[0]?.names[0]);
  }
  assert.equal(names[0], names[1]);
  assert.notEqual(names[0], names[2]);
});

test("a path that an adapter reports is checked like one in a reply, before anything reads it", async () => {
  const read: string[][] = [];
  const recording: ImageFiles = { ...files, read: async (paths) => (read.push(paths), []) };
  const paths = ["\\\\server\\share\\photo.png", "//server/share/photo.png", "https://example.com/photo.png", "notes.txt", "photo.png"];
  await shownFor(startTurn({ files: recording }), ...paths.map((path): AgentImage => ({ type: "image", callId: "a", path })));
  assert.deepEqual(read, [[join(workingFolder, "photo.png")]]);
});

async function until(isTrue: () => boolean, problem: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!isTrue()) {
    assert.ok(Date.now() < deadline, problem);
    await sleep(1);
  }
}

const keptFiles = () => readdirSync(join(root, "app", "images"));

test("images of a text that the agent took back can be shown again with the text that replaces it", async () => {
  save("draft.png");
  save("logo.png");
  const turn = startTurn();
  turn.addMentioned("draft.png and logo.png", { afterSeq: 1, messageId: "old" });
  await until(() => shown.length === 2, "The images were not shown.");
  turn.withdraw(["old"]);
  turn.addMentioned("logo.png", { afterSeq: 3, messageId: "new" });
  await saved(turn);
  assert.deepEqual(shown.map((image) => "afterSeq" in image && image.afterSeq), [1, 1, 3]);
  assert.deepEqual(shown[2]?.names, shown[1]?.names);
});

test("images of a text that was taken back before they were saved are not shown or kept", async () => {
  save("draft.png");
  const turn = startTurn();
  turn.addMentioned("draft.png", { afterSeq: 1, messageId: "old" });
  turn.withdraw(["old"]);
  await saved(turn);
  assert.deepEqual([shown, keptFiles()], [[], []]);
});

test("a copy that is finished after the turn ended is removed, unless the chat already had it", async () => {
  save("early.png");
  await shownFor(startTurn(), "early.png");
  const before = keptFiles();
  save("late.png");
  shown = [];
  for (const name of ["early.png", "late.png"]) {
    let finishCopy: (() => void) | undefined;
    const slowImages: Images = {
      ...images,
      async keep(chatId, data) {
        const kept = await images.keep(chatId, data);
        await new Promise<void>((resolve) => (finishCopy = resolve));
        return kept;
      },
    };
    const turn = startTurn({ images: slowImages, saveLimitMs: 1 });
    turn.addMentioned(name, { afterSeq: 1 });
    await until(() => finishCopy !== undefined, "The copy was not started.");
    await saved(turn);
    finishCopy?.();
    await sleep(1);
    assert.deepEqual([shown, keptFiles()], [[], before], name);
  }
});
