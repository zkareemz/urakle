import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { text } from "node:stream/consumers";
import { appName } from "@urakle/config";
import { findUpdate, updaterFor, type CommandOptions, type Installation, type Tools } from "@urakle/update";

const batchCommands = new Set(["npm"]);

export async function update(installation: Installation, tools: Tools = { fetch, run: runCommand }): Promise<void> {
  try {
    const installVersion = updaterFor(installation);
    const found = await findUpdate(installation, tools.fetch);
    if (found === undefined) return console.log(`${appName} ${installation.version} is the latest version.`);
    console.log(`Updating ${appName} ${found.currentVersion} → ${found.version}`);
    const installed = await installVersion(found.version, tools);
    console.log(`Updated to ${appName} ${installed}. If ${appName} is running, stop it and start it again.`);
  } catch (error) {
    console.error(`${appName}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

export async function runCommand(
  command: string,
  args: string[],
  { workingFolder = homedir(), readsOutput = false }: CommandOptions = {},
): Promise<string> {
  const line = [command, ...args].join(" ");
  const needsShell = process.platform === "win32" && batchCommands.has(command);
  const child = spawn(needsShell ? line : command, needsShell ? [] : args, {
    cwd: workingFolder,
    shell: needsShell,
    stdio: ["inherit", readsOutput ? "pipe" : "inherit", "inherit"],
  });
  const ended = new Promise<void>((resolve, reject) => {
    child.once("error", (error) => reject(new Error(`Could not run ${command}: ${error.message}`)));
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${line} failed${code === null ? "" : ` with code ${code}`}`));
    });
  });
  const [output] = await Promise.all([child.stdout === null ? "" : text(child.stdout), ended]);
  return output;
}
