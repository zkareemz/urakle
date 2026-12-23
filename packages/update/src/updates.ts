import { resolve } from "node:path";
import type { AvailableUpdate } from "@urakle/protocol";
import { homebrewMethod } from "./homebrew-method.ts";
import type { Installation, InstallMethod, Tools } from "./install-method.ts";
import { npmMethod, npxMethod } from "./npm-method.ts";
import { sourceMethod } from "./source-method.ts";
import { standaloneMethod } from "./standalone-method.ts";
import { isNewer } from "./version.ts";

export const installMethods: InstallMethod[] = [sourceMethod, npxMethod, homebrewMethod, npmMethod, standaloneMethod];

export function findInstallMethod(folder: string): InstallMethod | undefined {
  return installMethods.find((method) => method.recognizes(resolve(folder)));
}

export async function findUpdate(
  installation: Installation,
  get: typeof fetch = fetch,
): Promise<AvailableUpdate | undefined> {
  const method = findInstallMethod(installation.folder);
  const version = await method?.latestVersion?.(installation, get);
  if (method === undefined || version === undefined || !isNewer(version, installation.version)) return undefined;
  return { version, currentVersion: installation.version, command: method.updateCommand };
}

export function looksForUpdates(folder: string): boolean {
  return findInstallMethod(folder)?.latestVersion !== undefined;
}

export function updaterFor(installation: Installation): (version: string, tools: Tools) => Promise<string> {
  const folder = resolve(installation.folder);
  const method = findInstallMethod(folder);
  if (method === undefined) {
    throw new Error(`Cannot tell how the copy in ${folder} was installed. Install the new version the same way.`);
  }
  const { update, description, updateCommand } = method;
  if (update === undefined) throw new Error(`This copy ${description}. To update it, run: ${updateCommand}`);
  return (version, tools) => update({ ...installation, folder }, version, tools);
}
