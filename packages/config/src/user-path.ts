import { ConfigError } from "./config-error.ts";
import { currentSystem, pathStyle, requireHomeFolder, type System } from "./system.ts";

export function withHomeFolder(value: string, system: System, createError: (problem: string) => Error): string {
  const path = pathStyle(system);
  const hasHomePrefix = value.startsWith("~/") || value.startsWith(`~${path.sep}`);
  if (value !== "~" && !hasHomePrefix) return value;
  const homeFolder = requireHomeFolder(system, createError);
  return hasHomePrefix ? path.join(homeFolder, path.sep) + value.slice(2) : homeFolder;
}

export function resolveUserPath(text: string, system: System = currentSystem()): string | undefined {
  const path = pathStyle(system);
  const full = withHomeFolder(
    text.trim(),
    system,
    (problem) => new ConfigError(`The path starts with ~, but ${problem}. Write the full path.`),
  );
  return path.isAbsolute(full) ? path.resolve(full) : undefined;
}
