import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { serverHeader } from "./server.ts";

const answerLimitMs = 3000;
const localAddress = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;

export function saveAddress(path: string, url: string): void {
  removeAddress(path);
  writeFileSync(path, url, { mode: 0o600 });
}

export function removeAddress(path: string): void {
  rmSync(path, { force: true });
}

export async function findRunning(path: string): Promise<string | undefined> {
  try {
    const url = readFileSync(path, "utf8");
    if (!localAddress.test(url)) return undefined;
    const { ok, headers } = await fetch(url, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(answerLimitMs),
    });
    return ok && headers.get(serverHeader.name) === serverHeader.value ? url : undefined;
  } catch {
    return undefined;
  }
}
