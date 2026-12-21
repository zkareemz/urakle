import { isUtf8 } from "node:buffer";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Profile } from "@urakle/protocol";
import { ConfigError } from "./config-error.ts";
import { parseConfig, type Config } from "./parse-config.ts";
import { paths } from "./paths.ts";
import { currentSystem, type System } from "./system.ts";

export function loadConfig(system: System = currentSystem()): Config {
  const { configPath } = paths(system);
  const bytes = readIfPresent(configPath);
  return bytes === undefined ? { profiles: [] } : parseConfig(decodeUtf8(bytes, configPath), { configPath, system });
}

export function userProfiles(system: System = currentSystem()): Profile[] {
  return loadConfig(system).profiles;
}

function readIfPresent(configPath: string): Buffer | undefined {
  try {
    return readFileSync(configPath);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code !== "ENOENT") {
      throw new ConfigError(`Could not read config ${configPath}: ${code ?? "unknown error"}`, { cause: error });
    }
    const brokenLink = findBrokenLink(configPath);
    if (brokenLink === undefined) return undefined;
    throw new ConfigError(
      `Could not read config ${configPath}: the target of the link ${brokenLink} is missing. Restore the target or fix the link.`,
      { cause: error },
    );
  }
}

function decodeUtf8(bytes: Buffer, configPath: string): string {
  if (!isUtf8(bytes)) {
    throw new ConfigError(`Invalid config in ${configPath}: the file is not valid UTF-8. Save it as UTF-8 and try again.`);
  }
  return bytes.toString("utf8");
}

function findBrokenLink(path: string): string | undefined {
  if (existsSync(path)) return undefined;
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return path;
  const parent = dirname(path);
  return parent === path ? undefined : findBrokenLink(parent);
}
