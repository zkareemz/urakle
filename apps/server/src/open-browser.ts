import { spawn } from "node:child_process";
import { appName } from "@urakle/config";

export type OpenerCommand = { command: string; args: string[] };

export type OpenerProcess = {
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "exit", listener: (code: number | null) => void): unknown;
  unref(): void;
};

export type BrowserOpening = {
  platform?: NodeJS.Platform;
  launch?: (opener: OpenerCommand) => OpenerProcess;
  warn?: (message: string) => void;
};

export function openerCommand(url: string, platform: NodeJS.Platform): OpenerCommand | undefined {
  if (platform === "darwin") return { command: "open", args: [url] };
  if (platform === "linux") return { command: "xdg-open", args: [url] };
  if (platform === "win32") return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
  return undefined;
}

export function openBrowser(
  url: string,
  { platform = process.platform, launch = launchDetached, warn = console.warn }: BrowserOpening = {},
): void {
  let warned = false;
  const openManually = () => {
    if (warned) return;
    warned = true;
    warn(`${appName}: could not open a browser; open ${url} yourself`);
  };
  const opener = openerCommand(url, platform);
  if (opener === undefined) return openManually();
  let child: OpenerProcess;
  try {
    child = launch(opener);
  } catch {
    return openManually();
  }
  child.once("error", openManually);
  child.once("exit", (code) => {
    if (code !== 0) openManually();
  });
  child.unref();
}

function launchDetached({ command, args }: OpenerCommand): OpenerProcess {
  return spawn(command, args, { detached: process.platform !== "win32", stdio: "ignore", windowsHide: true });
}
