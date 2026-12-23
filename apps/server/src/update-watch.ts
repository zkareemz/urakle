import { execFile } from "node:child_process";
import { extname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { AvailableUpdate } from "@urakle/protocol";

const checkEntry = fileURLToPath(new URL(`./update-check${extname(import.meta.url)}`, import.meta.url));
const checkIntervalMs = 24 * 60 * 60 * 1000;
const checkLimitMs = 30_000;

export type UpdateCheck = (stopping: AbortSignal) => Promise<AvailableUpdate | undefined>;

export function watchForUpdates(
  stopping: AbortSignal,
  onUpdate: (update: AvailableUpdate) => void,
  { intervalMs = checkIntervalMs, check = checkInOwnProcess }: { intervalMs?: number; check?: UpdateCheck } = {},
): void {
  let announced: string | undefined;
  const lookOnce = async () => {
    const update = await check(stopping).catch(() => undefined);
    if (update === undefined || update.version === announced || stopping.aborted) return;
    announced = update.version;
    onUpdate(update);
  };
  const repeat = async () => {
    while (!stopping.aborted) {
      await lookOnce();
      await delay(intervalMs, undefined, { ref: false, signal: stopping }).catch(() => undefined);
    }
  };
  void repeat();
}

export async function checkInOwnProcess(stopping: AbortSignal, entry = checkEntry): Promise<AvailableUpdate | undefined> {
  const { stdout } = await promisify(execFile)(process.execPath, [...process.execArgv, entry], {
    signal: stopping,
    timeout: checkLimitMs,
    windowsHide: true,
  });
  return stdout === "" ? undefined : (JSON.parse(stdout) as AvailableUpdate);
}
