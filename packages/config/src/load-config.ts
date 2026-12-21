import { readFileSync } from "node:fs";
import type { Profile } from "@urakle/protocol";
import { ConfigError } from "./config-error.ts";
import { parseConfig, type Config } from "./parse-config.ts";
import { paths } from "./paths.ts";
import { currentSystem, type System } from "./system.ts";

export function loadConfig(system: System = currentSystem()): Config {
  const { configPath } = paths(system);
  const text = readIfPresent(configPath);
  return text === undefined ? { profiles: [] } : parseConfig(text, { configPath, system });
}

export function userProfiles(system: System = currentSystem()): Profile[] {
  return loadConfig(system).profiles;
}

function readIfPresent(configPath: string): string | undefined {
  try {
    return readFileSync(configPath, "utf8");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "ENOENT") return undefined;
    throw new ConfigError(`Could not read config ${configPath}: ${code ?? "unknown error"}`, { cause: error });
  }
}
