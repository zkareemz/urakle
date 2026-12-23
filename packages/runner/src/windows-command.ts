import { readFileSync, statSync } from "node:fs";
import { win32 } from "node:path";

export type SpawnTarget =
  | { command: string; args: string[]; problem?: never }
  | { problem: string; command?: never; args?: never };

export type LauncherFiles = {
  read(path: string): string | undefined;
  isFile(path: string): boolean;
};

type LaunchedFile = { path: string; nodeOptions: string[] | undefined };

const diskFiles: LauncherFiles = { read: readTextFile, isFile };

const launcherFolder = String.raw`(?:%~dp0|%dp0%)`;
const ignoreJsExtension = String.raw`set PATHEXT=%PATHEXT:;\.JS;=;%`;
const leaveBatchMode = String.raw`endLocal & goto #_undefined_# 2>NUL \|\| title %COMSPEC% & (?:${ignoreJsExtension} & )?`;
const node = String.raw`(?:node|"%_prog%"|"[^"]*\\node\.exe")`;
const nodeOptions = String.raw`(?<options>(?:-[\w-]+(?:=[\w./:-]+)?\s+)*)`;

const startLine = new RegExp(
  String.raw`^@?(?:${leaveBatchMode})?(?:${node}\s+${nodeOptions})?"${launcherFolder}\\(?<path>[^"%]+)"\s+%\*$`,
  "i",
);

const generatedLines = [
  "echo off",
  "setlocal",
  "endlocal",
  "goto start",
  ":start",
  ":find_dp0",
  "call :find_dp0",
  "set dp0=%~dp0",
  String.raw`exit /b(?: %errorlevel%)?`,
  String.raw`if exist "${launcherFolder}\\node\.exe" \(`,
  String.raw`set "_prog=(?:${launcherFolder}\\node\.exe|node)"`,
  ignoreJsExtension,
  String.raw`if not defined NODE_PATH \(`,
  'set "NODE_PATH=[^"]*"',
  String.raw`\) else \(`,
  String.raw`\)`,
];
const generatedLine = new RegExp(`^@?(?:${generatedLines.join("|")})$`, "i");

export function resolveSpawnTarget(
  command: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  files: LauncherFiles = diskFiles,
): SpawnTarget {
  if (platform !== "win32" || !/\.(?:cmd|bat)$/i.test(command)) return { command, args };
  const content = files.read(command);
  if (content === undefined) return { problem: `Command not found: ${command}` };
  const launched = readLauncher(content);
  if (launched === undefined) return { problem: unknownBatchFile(command) };
  const path = win32.resolve(win32.dirname(command), launched.path);
  if (!files.isFile(path)) return { problem: unknownBatchFile(command) };
  if (launched.nodeOptions === undefined) return { command: path, args };
  return { command: process.execPath, args: [...launched.nodeOptions, path, ...args] };
}

function readLauncher(content: string): LaunchedFile | undefined {
  const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const [first, ...others] = lines.filter((line) => !generatedLine.test(line)).map(readStartLine);
  if (first === undefined || others.some((other) => !isSameStart(first, other))) return undefined;
  const isProgram = /\.exe$/i.test(first.path);
  const isScript = !/\.(?:exe|cmd|bat)$/i.test(first.path);
  return (first.nodeOptions === undefined ? isProgram : isScript) ? first : undefined;
}

function readStartLine(line: string): LaunchedFile | undefined {
  const { path, options } = startLine.exec(line)?.groups ?? {};
  return path === undefined ? undefined : { path, nodeOptions: options?.split(/\s+/).filter(Boolean) };
}

function isSameStart(first: LaunchedFile, other: LaunchedFile | undefined): boolean {
  return JSON.stringify(first) === JSON.stringify(other);
}

function unknownBatchFile(command: string): string {
  return (
    `Did not start ${command}: urakle cannot tell which program this batch file runs, and a prompt passed through it ` +
    'could be cut or run as commands. Set "binaryPath" of a profile in config.json to the .exe file of the agent.'
  );
}

function readTextFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
