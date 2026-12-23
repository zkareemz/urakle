import { appName } from "@urakle/config";
import type { AvailableUpdate } from "@urakle/protocol";
import type { AccessWarning } from "@urakle/store";
import { serverName } from "./index.ts";

export type StartupMessages = {
  openToOthers(warnings: AccessWarning[]): void;
  problem(message: string): void;
  started(version: string, url: string): void;
  stopped(): void;
  updateAvailable(update: AvailableUpdate): void;
};

export type Terminal = { isTTY?: boolean; getColorDepth?(env?: object): number };

export type Printer = Pick<Console, "log" | "error">;

type Color = readonly [red: number, green: number, blue: number];

const logo = [
  " ⣠⣴⣾⣿⣿⣷⣦⣄ ",
  "⣰⣿⢟⢝⢝⠿⠿⠿⣿⣆",
  "⣿⣗⢕⢕⢕   ⣹⣿",
  "⠹⣿⣷⣕⣵⣵⣶⣶⣿⠏",
  " ⠙⠻⢿⣿⣿⡿⠟⠋ ",
];
const logoStart: Color = [169, 200, 245];
const logoEnd: Color = [44, 92, 197];
const accent: Color = [96, 146, 232];
const running: Color = [92, 190, 130];
const warning: Color = [224, 160, 60];
const paletteLevels = [0, 95, 135, 175, 215, 255];
const paletteDepth = 8;
const fullColorDepth = 24;

export function startupMessages(
  terminal: Terminal = process.stdout,
  printer: Printer = console,
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): StartupMessages {
  const colorDepth = terminal.isTTY ? (terminal.getColorDepth?.(env) ?? 1) : 1;
  const showsDots = platform !== "win32" || env.WT_SESSION !== undefined || env.TERM_PROGRAM !== undefined;
  return colorDepth >= paletteDepth && showsDots ? styledMessages(printer, colorDepth) : plainMessages(printer);
}

function plainMessages(printer: Printer): StartupMessages {
  return {
    openToOthers(warnings) {
      for (const { message } of warnings) printer.error(`${serverName}: ${message}`);
    },
    problem: (message) => printer.error(`${serverName}: ${message}`),
    started: (_, url) => printer.log(`${serverName} listening on ${url}`),
    stopped() {},
    updateAvailable: ({ version, currentVersion, command }) =>
      printer.log(`${serverName}: ${appName} ${version} is available; this is ${currentVersion}. To update, run: ${command}`),
  };
}

function styledMessages(printer: Printer, colorDepth: number): StartupMessages {
  const paint = (color: Color, text: string) => `\x1b[${colorCode(color, colorDepth)}m${text}\x1b[39m`;
  const warnings: string[] = [];
  const takeWarnings = () => warnings.splice(0).map((text) => `  ${paint(warning, "▲")} ${text}\n`);
  return {
    openToOthers(found) {
      if (found.length === 0) return;
      const paths = found.map(({ quotedPath }) => quotedPath).join(" ");
      warnings.push(
        `${bold("Other users of this computer may be able to read your chat history.")} To make it private, run:\n    chmod go-rwx ${paths}`,
      );
    },
    problem: (message) => void warnings.push(message),
    started(version, url) {
      const details = [
        `${bold(appName)} ${dim(version)}`,
        dim("your coding agents, one browser tab"),
        "",
        `${paint(running, "●")} ${bold(url)}`,
        dim("Ctrl+C to stop"),
      ];
      const banner = logo.map((line, row) => `  ${paintLogoLine(line, row, paint)}    ${details[row]}`);
      printer.log(["", ...banner, "", ...takeWarnings()].join("\n"));
    },
    stopped() {
      if (warnings.length > 0) printer.log(["", ...takeWarnings()].join("\n"));
    },
    updateAvailable: ({ version, currentVersion, command }) =>
      printer.log(
        `  ${paint(accent, "↑")} ${bold("Update available")}  ${currentVersion} → ${paint(accent, version)}   run ${paint(accent, command)}\n`,
      ),
  };
}

function paintLogoLine(line: string, row: number, paint: (color: Color, text: string) => string): string {
  return [...line]
    .map((dots, column) => {
      const position = (column / (line.length - 1) + row / (logo.length - 1)) / 2;
      return dots === " " ? dots : paint(blend(logoStart, logoEnd, position), dots);
    })
    .join("");
}

function blend(from: Color, to: Color, position: number): Color {
  const channel = (index: 0 | 1 | 2) => Math.round(from[index] + (to[index] - from[index]) * position);
  return [channel(0), channel(1), channel(2)];
}

function colorCode([red, green, blue]: Color, colorDepth: number): string {
  if (colorDepth >= fullColorDepth) return `38;2;${red};${green};${blue}`;
  const level = (value: number) => {
    const distances = paletteLevels.map((shown) => Math.abs(shown - value));
    return distances.indexOf(Math.min(...distances));
  };
  return `38;5;${16 + 36 * level(red) + 6 * level(green) + level(blue)}`;
}

function bold(text: string): string {
  return `\x1b[1m${text}\x1b[22m`;
}

function dim(text: string): string {
  return `\x1b[2m${text}\x1b[22m`;
}
