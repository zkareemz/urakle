import { appName } from "./app-name.ts";
import { ConfigError } from "./config-error.ts";
import { currentSystem, pathStyle, requireHomeFolder, type System } from "./system.ts";

export type AppPaths = {
  appDataFolder: string;
  configPath: string;
  dbPath: string;
};

export function paths(system: System = currentSystem()): AppPaths {
  const path = pathStyle(system);
  const appDataFolder = system.env.URAKLE_HOME
    ? path.resolve(system.env.URAKLE_HOME)
    : path.join(osDataFolder(system), appName);
  return {
    appDataFolder,
    configPath: path.join(appDataFolder, "config.json"),
    dbPath: path.join(appDataFolder, `${appName}.sqlite`),
  };
}

function osDataFolder(system: System): string {
  const path = pathStyle(system);
  switch (system.platform) {
    case "darwin":
      return path.join(homeFolder(system), "Library", "Application Support");
    case "win32":
      return absoluteEnvPath("APPDATA", system) ?? path.join(homeFolder(system), "AppData", "Roaming");
    default:
      return absoluteEnvPath("XDG_DATA_HOME", system) ?? path.join(homeFolder(system), ".local", "share");
  }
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
