import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

export const stepLimitMs = 10_000;
export const unfinishedReply = "Half an answer";
export const promptOf = (prompt: string) => `You: ${prompt}`;
export const replyTo = (prompt: string) => `Answer to: ${prompt}`;

const serverEntry = fileURLToPath(new URL("../../server/dist/main.js", import.meta.url));

const standInAgent = `
import { text as readAll } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
const args = process.argv.slice(2);
if (args.includes("--input-format")) process.exit(0);
const print = (message) => console.log(JSON.stringify(message));
const stream = (text) =>
  print({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
const prompt = await readAll(process.stdin);
print({ type: "system", subtype: "init", session_id: "00000000-0000-4000-8000-000000000001" });
if (prompt === "wait") {
  stream(${JSON.stringify(unfinishedReply)});
  setTimeout(() => {}, 60_000);
} else {
  const parts = ["Answer ", "to: ", prompt];
  for (const text of parts) {
    stream(text);
    await delay(50);
  }
  print({ type: "assistant", message: { content: [{ type: "text", text: parts.join("") }] } });
  print({ type: "result", subtype: "success", is_error: false, result: parts.join("") });
}
`;

export type AppUnderTest = {
  workingFolder: string;
  openPage(): Promise<Page>;
  close(): Promise<void>;
};

export async function startApp(): Promise<AppUnderTest> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-browser-")));
  const appDataFolder = join(folder, "app-data");
  const workingFolder = join(folder, "work");
  const emptyPathFolder = join(folder, "no-agents");
  for (const path of [appDataFolder, workingFolder, emptyPathFolder]) mkdirSync(path, { mode: 0o700 });
  const profile = { id: "stand-in", label: "Stand-in", agent: "claude", binaryPath: installStandInAgent(folder) };
  writeFileSync(
    join(appDataFolder, "config.json"),
    JSON.stringify({ profiles: [profile], defaultWorkingFolder: workingFolder }),
  );
  const server = spawn(process.execPath, [serverEntry, "--no-open"], {
    env: { ...process.env, URAKLE_HOME: appDataFolder, PATH: emptyPathFolder },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let browser: Browser | undefined;
  const contexts: BrowserContext[] = [];
  const close = async () => {
    for (const context of contexts) await context.close();
    await browser?.close();
    await end(server);
    rmSync(folder, { recursive: true, force: true });
  };
  try {
    const url = await addressOf(server);
    browser = await chromium.launch();
    const launched = browser;
    return {
      workingFolder,
      async openPage() {
        const context = await launched.newContext({ viewport: { width: 1280, height: 800 } });
        contexts.push(context);
        const page = await context.newPage();
        page.setDefaultTimeout(stepLimitMs);
        await page.goto(url);
        return page;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

function installStandInAgent(folder: string): string {
  const script = join(folder, "agent.mjs");
  const binary = join(folder, "agent");
  writeFileSync(script, standInAgent);
  writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(binary, 0o755);
  return binary;
}

async function addressOf(server: ChildProcess): Promise<string> {
  let output = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream?.setEncoding("utf8").on("data", (text: string) => (output += text));
  }
  const deadline = performance.now() + stepLimitMs;
  for (;;) {
    const address = /listening on (http:\/\/\S+)/.exec(output)?.[1];
    if (address !== undefined) return address;
    assert.ok(server.exitCode === null && performance.now() < deadline, `urakle did not start: ${output}`);
    await delay(20);
  }
}

async function end(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = new Promise((resolve) => server.once("exit", resolve));
  server.kill();
  await exited;
}

export const messageBox = (page: Page) => page.getByRole("textbox", { name: "Message" });
export const conversation = (page: Page) => page.getByRole("log", { name: "Conversation" });
export const stopButton = (page: Page) => page.getByRole("button", { name: "Stop", exact: true });

export async function startNewChat(page: Page): Promise<void> {
  await page.getByRole("complementary").getByRole("button", { name: "New chat" }).click();
  await page.getByRole("button", { name: "Agent, model and effort" }).waitFor();
}

export async function createChat(page: Page): Promise<void> {
  await startNewChat(page);
  await sendMessage(page, "hello");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);
}

export async function sendMessage(page: Page, prompt: string): Promise<void> {
  await messageBox(page).click();
  await page.keyboard.type(prompt);
  await page.keyboard.press("Enter");
}

export async function seeText(page: Page, text: string): Promise<void> {
  await conversation(page).getByText(text, { exact: true }).waitFor();
}

export async function seeTurnEnd(page: Page): Promise<void> {
  await page.locator("header").getByText("Idle", { exact: true }).waitFor();
}

export function countOf(page: Page, text: string): Promise<number> {
  return conversation(page).getByText(text, { exact: true }).count();
}
