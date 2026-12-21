import { parseArgs } from "node:util";
import { appName } from "@urakle/config";
import { openBrowser } from "./open-browser.ts";
import { run } from "./run.ts";

const usage = `Usage: ${appName} [--no-open]`;

const options = readOptions();
if (options !== undefined) {
  await run(async (serverUrl) => {
    if (options.open) openBrowser(serverUrl);
    return undefined;
  });
}

function readOptions(): { open: boolean } | undefined {
  try {
    const { values } = parseArgs({ options: { open: { type: "boolean", default: true } }, allowNegative: true });
    return { open: values.open };
  } catch (error) {
    console.error(`${appName}: ${error instanceof Error ? error.message : String(error)}\n${usage}`);
    process.exitCode = 2;
    return undefined;
  }
}
