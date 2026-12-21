import type { Profile } from "@urakle/protocol";
import { ConfigError } from "./config-error.ts";
import { pathStyle, requireHomeFolder, type System } from "./system.ts";

export type Config = {
  profiles: Profile[];
  defaultWorkingFolder?: string;
  port?: number;
};

type Source = { configPath: string; system: System };
type Fields = Record<string, unknown>;

export function parseConfig(text: string, source: Source): Config {
  const root = parseJson(text, source);
  if (!isObject(root)) throw invalid(source, "the file must contain a JSON object");
  rejectUnknownFields(root, ["profiles", "defaultWorkingFolder", "port"], "", source);

  const config: Config = { profiles: readProfiles(root.profiles, source) };
  if (root.defaultWorkingFolder !== undefined) {
    config.defaultWorkingFolder = readAbsolutePath(root.defaultWorkingFolder, "defaultWorkingFolder", source);
  }
  if (root.port !== undefined) config.port = readPort(root.port, source);
  return config;
}

function parseJson(text: string, source: Source): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw invalid(source, `the file is not valid JSON${jsonErrorLocation(error)}`);
  }
}

function jsonErrorLocation(error: unknown): string {
  const location = error instanceof Error && /\((line \d+ column \d+)\)$/.exec(error.message);
  return location ? ` (${location[1]})` : "";
}

function readProfiles(value: unknown, source: Source): Profile[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalid(source, "profiles must be an array");
  const profiles = value.map((entry, index) => readProfile(entry, `profiles[${index}]`, source));
  profiles.forEach(({ id }, index) => {
    const firstIndex = profiles.findIndex((profile) => profile.id === id);
    if (firstIndex !== index) {
      throw invalid(source, `profiles[${index}].id must be unique, but profiles[${firstIndex}].id is the same`);
    }
  });
  return profiles;
}

function readProfile(value: unknown, field: string, source: Source): Profile {
  if (!isObject(value)) throw invalid(source, `${field} must be an object`);
  rejectUnknownFields(value, ["id", "label", "agent", "binaryPath", "env", "extraArgs"], `${field}.`, source);

  const profile: Profile = {
    id: readText(value.id, `${field}.id`, source),
    label: readText(value.label, `${field}.label`, source),
    agent: readText(value.agent, `${field}.agent`, source),
  };
  if (value.binaryPath !== undefined) {
    profile.binaryPath = readAbsolutePath(value.binaryPath, `${field}.binaryPath`, source);
  }
  if (value.env !== undefined) profile.env = readEnv(value.env, `${field}.env`, source);
  if (value.extraArgs !== undefined) {
    profile.extraArgs = readExtraArgs(value.extraArgs, `${field}.extraArgs`, source);
  }
  return profile;
}

function readEnv(value: unknown, field: string, source: Source): Record<string, string> {
  if (!isObject(value)) throw invalid(source, `${field} must be an object`);
  return Object.fromEntries(
    Object.entries(value).map(([name, entry]) => [
      name,
      expandHome(readString(entry, `${field}.${name}`, source), `${field}.${name}`, source),
    ]),
  );
}

function readExtraArgs(value: unknown, field: string, source: Source): string[] {
  if (!Array.isArray(value)) throw invalid(source, `${field} must be an array`);
  return value.map((entry, index) => readString(entry, `${field}[${index}]`, source));
}

function readAbsolutePath(value: unknown, field: string, source: Source): string {
  const path = expandHome(readText(value, field, source), field, source);
  if (!pathStyle(source.system).isAbsolute(path)) {
    throw invalid(source, `${field} must be an absolute path or start with ~/`);
  }
  return path;
}

function expandHome(value: string, field: string, source: Source): string {
  const path = pathStyle(source.system);
  const hasHomePrefix = value.startsWith("~/") || value.startsWith(`~${path.sep}`);
  if (value !== "~" && !hasHomePrefix) return value;
  const homeFolder = requireHomeFolder(source.system, (problem) =>
    invalid(source, `${field} starts with ~, but ${problem}. Fix it or write the full path`),
  );
  return hasHomePrefix ? path.join(homeFolder, path.sep) + value.slice(2) : homeFolder;
}

function readPort(value: unknown, source: Source): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 65535) {
    throw invalid(source, "port must be a whole number from 1 to 65535");
  }
  return value;
}

function readText(value: unknown, field: string, source: Source): string {
  if (value === undefined) throw invalid(source, `${field} is required`);
  const text = readString(value, field, source);
  if (text.trim() === "") throw invalid(source, `${field} must not be empty`);
  return text;
}

function readString(value: unknown, field: string, source: Source): string {
  if (typeof value !== "string") throw invalid(source, `${field} must be a string`);
  return value;
}

function rejectUnknownFields(value: Fields, known: string[], prefix: string, source: Source): void {
  const unknown = Object.keys(value).find((name) => !known.includes(name));
  if (unknown !== undefined) {
    throw invalid(source, `${prefix}${unknown} is not a known field (expected one of: ${known.join(", ")})`);
  }
}

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(source: Source, problem: string): ConfigError {
  return new ConfigError(`Invalid config in ${source.configPath}: ${problem}`);
}
