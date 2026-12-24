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
export const drawingReply = "Saved as drawing.svg";
export const logosReply = "Saved logo.svg, wide.svg and icon.svg";
export const scriptMark = "drawing-script-ran";
const skillsFile = "skills.json";
const skillsHold = "skills-hold";
const modelsFile = "models.json";

const serverEntry = fileURLToPath(new URL("../../server/dist/main.js", import.meta.url));

const drawing =
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="teal"/>' +
  `<script>document.documentElement.setAttribute("class", "${scriptMark}")</script></svg>`;
const svgWith = (attributes: string, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="100%" height="100%" fill="${color}"/></svg>`;
const logos = {
  "logo.svg": svgWith('viewBox="0 0 200 100"', "teal"),
  "wide.svg": svgWith('width="100%" viewBox="0 0 200 100"', "navy"),
  "icon.svg": svgWith('width="24" height="24"', "crimson"),
};
const screenshot =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAMElEQVR4nGP4T2PAMGrBqAU0skDE5g55aNSCUQtGLRi1YNSCUQtGlgVUBKMWjAALAFBYZM9675K9AAAAAElFTkSuQmCC";

const standInAgent = `
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { text as readAll } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
const args = process.argv.slice(2);
if (args.includes("--no-session-persistence")) {
  const listing = args.includes("--safe-mode") ? join(import.meta.dirname, "${modelsFile}") : "${skillsFile}";
  while (listing === "${skillsFile}" && existsSync("${skillsHold}")) await delay(20);
  if (existsSync(listing)) console.log(readFileSync(listing, "utf8"));
  process.exit(0);
}
if (args[0] === "auth") {
  console.log(JSON.stringify({ loggedIn: !process.env.CLAUDE_CONFIG_DIR?.endsWith("signed-out") }));
  process.exit(0);
}
const print = (message) => console.log(JSON.stringify(message));
const stream = (text) =>
  print({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
const input = await readAll(process.stdin);
const content = args.includes("--input-format") ? JSON.parse(input).message.content : [{ type: "text", text: input }];
const [prompt] = content.at(-1).text.split("\\n\\n<urakle-");
const taskCommand = /^(.+) run <name> <<'TASK'$/m.exec(content.at(-1).text)?.[1];
const firstImage = /in order: ([^,\\s]+)/.exec(content.at(-1).text)?.[1];
const helpers = { "ask #tagger": ["tagger", "Give tags"], "ask #painter": ["painter", "Please draw"] };
const [helper, task] = helpers[prompt.split(" ", 2).join(" ")] ?? [];
const say = (text) => print({ type: "assistant", message: { content: [{ type: "text", text }] } });
const useTool = (id, name, input, content) => {
  print({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
  print({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: content(), is_error: false }] } });
};
const imageNote = content.length > 1 ? " with images: " + (content.length - 1) : "";
print({ type: "system", subtype: "init", session_id: "00000000-0000-4000-8000-000000000001" });
if (prompt === "wait") {
  stream(${JSON.stringify(unfinishedReply)});
  setTimeout(() => {}, 60_000);
} else if (helper && taskCommand) {
  const command = taskCommand + " run " + helper + (firstImage ? " --image " + firstImage : "") + " '" + task + "'";
  let output;
  useTool("task", "Bash", { command }, () => (output = execSync(command, { encoding: "utf8" })));
  say(output.trim().split("\\n").at(-1));
  print({ type: "result", subtype: "success", is_error: false, result: "" });
} else if (prompt.endsWith("draw")) {
  writeFileSync("drawing.svg", ${JSON.stringify(drawing)});
  say(${JSON.stringify(drawingReply)});
  print({ type: "result", subtype: "success", is_error: false, result: "" });
} else if (prompt === "make logos") {
  for (const [name, content] of Object.entries(${JSON.stringify(logos)})) writeFileSync(name, content);
  say(${JSON.stringify(logosReply)});
  useTool("check", "Check", {}, () => "Fine");
  say("Anything else?");
  print({ type: "result", subtype: "success", is_error: false, result: "" });
} else if (prompt === "take a screenshot") {
  const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "${screenshot}" } };
  useTool("shot", "Screenshot", {}, () => [{ type: "text", text: "Taken" }, image]);
  say("Here it is.");
  print({ type: "result", subtype: "success", is_error: false, result: "" });
} else {
  const parts = ["Answer ", "to: ", prompt + imageNote];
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
  agentPath: string;
  openPage(): Promise<Page>;
  close(): Promise<void>;
};

type StandInModel = { value: string; displayName: string; supportedEffortLevels: string[] };

export async function startApp({ models }: { models?: StandInModel[] } = {}): Promise<AppUnderTest> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-browser-")));
  const appDataFolder = join(folder, "app-data");
  const workingFolder = join(folder, "work");
  const emptyPathFolder = join(folder, "no-agents");
  for (const path of [appDataFolder, workingFolder, emptyPathFolder]) mkdirSync(path, { mode: 0o700 });
  const agentPath = installStandInAgent(folder);
  if (models) writeFileSync(join(folder, modelsFile), controlResponse("models", { models }));
  const profile = { id: "stand-in", label: "Stand-in", agent: "claude", binaryPath: agentPath };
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
      agentPath,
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

export function holdSkills({ workingFolder }: AppUnderTest): () => void {
  const hold = join(workingFolder, skillsHold);
  writeFileSync(hold, "");
  return () => rmSync(hold, { force: true });
}

export function installSkill({ workingFolder }: Pick<AppUnderTest, "workingFolder">, name: string, description: string): void {
  const commands = [{ name, description: `${description} (user)`, descriptionEnding: " (user)" }];
  writeFileSync(join(workingFolder, skillsFile), controlResponse("skills", { commands }));
}

function controlResponse(requestId: string, response: object): string {
  return JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
}

export async function saveAgent(page: Page, name: string, description: string): Promise<void> {
  await page.evaluate((agent) => {
    const socket = new WebSocket(new URL("/ws", location.href.replace("http", "ws")));
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "save-agent", requestId: "one", agent })));
  }, { name, profileId: "stand-in", description });
}

export function countOf(page: Page, text: string): Promise<number> {
  return conversation(page).getByText(text, { exact: true }).count();
}
