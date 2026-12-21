import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { appName } from "@urakle/config";

const usage = `Usage: ${appName} [--no-open] [--version] [--help]`;
const manifestUrl = new URL("../../../package.json", import.meta.url);

type CliAction = { kind: "help" } | { kind: "version" } | { kind: "run"; open: boolean };

const action = readAction();
if (action?.kind === "help") {
  console.log(usage);
} else if (action?.kind === "version") {
  console.log(readPackageVersion());
} else if (action?.kind === "run") {
  const [{ openBrowser }, { run }] = await Promise.all([import("./open-browser.ts"), import("./run.ts")]);
  await run(async (serverUrl) => {
    if (action.open) openBrowser(serverUrl);
    return undefined;
  });
}

function readAction(): CliAction | undefined {
  try {
    const { values } = parseArgs({
      options: {
        open: { type: "boolean", default: true },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
      allowNegative: true,
    });
    if (values.help) return { kind: "help" };
    if (values.version) return { kind: "version" };
    return { kind: "run", open: values.open };
  } catch (error) {
    console.error(`${appName}: ${error instanceof Error ? error.message : String(error)}\n${usage}`);
    process.exitCode = 2;
    return undefined;
  }
}

function readPackageVersion(): string {
  const manifest = JSON.parse(readFileSync(manifestUrl, "utf8")) as { version?: unknown };
  return typeof manifest.version === "string" ? manifest.version : "0.0.0";
}
