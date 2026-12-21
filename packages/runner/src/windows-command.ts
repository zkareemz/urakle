import { readFileSync, statSync } from "node:fs";
import { win32 } from "node:path";

export type SpawnTarget = {
  command: string;
  args: string[];
  windowsVerbatimArguments: boolean;
};

const nodeShimPattern = /"%_prog%"\s+"%dp0%\\([^"\r\n]+)"\s+%\*/i;

export function resolveSpawnTarget(
  command: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
): SpawnTarget {
  if (platform !== "win32" || !/\.(?:cmd|bat)$/i.test(command)) {
    return { command, args, windowsVerbatimArguments: false };
  }
  const nodeScript = readNodeShimTarget(command);
  if (nodeScript !== undefined) {
    return { command: process.execPath, args: [nodeScript, ...args], windowsVerbatimArguments: false };
  }
  const shell = readComSpec(env);
  const commandLine = `"${[quoteCmdArg(command), ...args.map(quoteCmdArg)].join(" ")}"`;
  return {
    command: shell,
    args: ["/d", "/s", "/c", commandLine],
    windowsVerbatimArguments: true,
  };
}

export function quoteCmdArg(arg: string): string {
  const escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  return `"${escaped}"`.replace(/[()\][%!^"`<>&|]/g, "^$&");
}

function readNodeShimTarget(commandPath: string): string | undefined {
  try {
    const content = readFileSync(commandPath, "utf8");
    const scriptRelative = nodeShimPattern.exec(content)?.[1];
    if (!scriptRelative) return undefined;
    const candidate = win32.resolve(win32.dirname(commandPath), scriptRelative);
    return statSync(candidate).isFile() ? candidate : undefined;
  } catch {
    return undefined;
  }
}

function readComSpec(env: Record<string, string | undefined>): string {
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === "COMSPEC" && value) return value;
  }
  return "cmd.exe";
}
