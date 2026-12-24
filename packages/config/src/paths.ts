import { appName } from "./app-name.ts";
import { ConfigError } from "./config-error.ts";
import { currentSystem, pathStyle, requireHomeFolder, type System } from "./system.ts";

export type AppPaths = {
  appDataFolder: string;
  configPath: string;
  dbPath: string;
  imagesFolder: string;
  resultsFolder: string;
  addressPath: string;
};

export function paths(system: System = currentSystem()): AppPaths {
  const appDataFolder = system.env.URAKLE_HOME
    ? absolutePath(system.env.URAKLE_HOME, system)
    : joinPath(system, osDataFolder(system), appName);
  return {
    appDataFolder,
    configPath: joinPath(system, appDataFolder, "config.json"),
    dbPath: joinPath(system, appDataFolder, `${appName}.sqlite`),
    imagesFolder: joinPath(system, appDataFolder, "images"),
    resultsFolder: joinPath(system, appDataFolder, "results"),
    addressPath: joinPath(system, appDataFolder, "server-address"),
  };
}

function osDataFolder(system: System): string {
  switch (system.platform) {
    case "darwin":
      return joinPath(system, homeFolder(system), "Library", "Application Support");
    case "win32":
      return absoluteEnvPath("APPDATA", system) ?? joinPath(system, homeFolder(system), "AppData", "Roaming");
    default:
      return absoluteEnvPath("XDG_DATA_HOME", system) ?? joinPath(system, homeFolder(system), ".local", "share");
  }
}

function absolutePath(value: string, system: System): string {
  const path = pathStyle(system);
  if (system.platform === "win32") return path.resolve(value);
  return path.isAbsolute(value) ? value : joinPath(system, process.cwd(), value);
}

function joinPath(system: System, folder: string, ...names: string[]): string {
  if (system.platform === "win32") return pathStyle(system).join(folder, ...names);
  return names.reduce((joined, name) => (joined.endsWith("/") ? `${joined}${name}` : `${joined}/${name}`), folder);
}

function homeFolder(system: System): string {
  return requireHomeFolder(
    system,
    (problem) => new ConfigError(`Cannot locate the app-data folder: ${problem}. Fix it or set URAKLE_HOME.`),
  );
}

function absoluteEnvPath(name: string, system: System): string | undefined {
  const value = system.env[name];
  return value && pathStyle(system).isAbsolute(value) ? value : undefined;
}
