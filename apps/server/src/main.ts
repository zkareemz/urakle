import { parseArgs } from "node:util";
import { appName } from "@urakle/config";
import { installation } from "./installation.ts";

const usage = `Usage: ${appName} [--no-open] [--version] [--help]\n       ${appName} update`;

type CliAction = { kind: "help" } | { kind: "version" } | { kind: "update" } | { kind: "run"; open: boolean };

const action = readAction();
if (action?.kind === "help") {
  console.log(usage);
} else if (action?.kind === "version") {
  console.log(installation.version);
} else if (action?.kind === "update") {
  const { update } = await import("./update-command.ts");
  await update(installation);
} else if (action?.kind === "run") {
  const [{ openBrowser }, { run }] = await Promise.all([import("./open-browser.ts"), import("./run.ts")]);
  const open = (serverUrl: string) => {
    if (action.open) openBrowser(serverUrl);
  };
  await run(
    async (serverUrl) => {
      open(serverUrl);
      return undefined;
    },
    { openRunning: open },
  );
}

function readAction(): CliAction | undefined {
  try {
    const { values, positionals } = parseArgs({
      options: {
        open: { type: "boolean", default: true },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
      allowNegative: true,
      allowPositionals: true,
    });
    const [command, ...others] = positionals;
    if (command !== undefined && (command !== "update" || others.length > 0)) {
      throw new Error(`Unknown command: ${positionals.join(" ")}`);
    }
    if (values.help) return { kind: "help" };
    if (values.version) return { kind: "version" };
    return command === "update" ? { kind: "update" } : { kind: "run", open: values.open };
  } catch (error) {
    console.error(`${appName}: ${error instanceof Error ? error.message : String(error)}\n${usage}`);
    process.exitCode = 2;
    return undefined;
  }
}
