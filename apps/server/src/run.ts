import { appName, loadConfig, paths } from "@urakle/config";
import { availableProfiles } from "@urakle/detect";
import { onWatchdogMessage, stopAll } from "@urakle/runner";
import { accessWarnings, DatabaseInUseError, openSqliteStore, type Store } from "@urakle/store";
import { installFolder, webAppFolder } from "./app-folders.ts";
import { defaultPort, serverName, startServer, type RunningServer } from "./index.ts";
import { supportedProfiles } from "./supported-profiles.ts";

export type Companion = { close(): Promise<void> };
export type AfterStart = (serverUrl: string) => Promise<Companion | undefined>;

const shutdownSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const echoedSignalWindowMs = 1000;
const exitGraceMs = 1000;

export async function run(afterStart: AfterStart): Promise<void> {
  const shutdown = new AbortController();
  let crashing = false;
  const stopAgentsAndExit = (error: unknown) => {
    console.error(`${serverName} crashed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    if (crashing) return;
    crashing = true;
    shutdown.abort();
    void stopAll().then(printStopProblems).finally(() => (hasPendingFileAccess() ? endBySignal() : process.exit(1)));
  };
  process.on("uncaughtException", stopAgentsAndExit);
  process.on("unhandledRejection", stopAgentsAndExit);
  onWatchdogMessage((message) => console.error(`${serverName}: ${message}`));
  try {
    await start(afterStart, shutdown);
  } catch (error) {
    console.error(`${serverName}: ${describe(error)}`);
    process.exitCode = 1;
  }
}

async function start(afterStart: AfterStart, shutdown: AbortController): Promise<void> {
  const { appDataFolder, dbPath } = paths();
  const config = loadConfig();
  const store = openStore(dbPath, appDataFolder);
  for (const warning of accessWarnings(dbPath)) console.error(`${serverName}: ${warning}`);
  let server: RunningServer | undefined;
  let companion: Companion | undefined;
  let stopping: Promise<void> | undefined;
  let lastMessageAt = 0;
  const stop = () =>
    (stopping ??= Promise.allSettled([server?.close(), companion?.close()])
      .then(([closed]) => {
        if (closed.status === "fulfilled") printStopProblems(closed.value);
        store.close();
      })
      .finally(endProcessIfStuck));
  for (const signal of shutdownSignals) {
    process.on(signal, () => {
      const now = performance.now();
      if (!shutdown.signal.aborted) {
        lastMessageAt = now;
        console.log(`${serverName}: stopping the agents`);
        shutdown.abort();
        if (server !== undefined) void stop();
        return;
      }
      if (now - lastMessageAt < echoedSignalWindowMs) return;
      lastMessageAt = now;
      console.log(`${serverName}: still stopping the agents`);
    });
  }

  try {
    const { profiles, problems } = supportedProfiles(await availableProfiles(config.profiles, shutdown.signal));
    if (shutdown.signal.aborted) return await stop();
    for (const problem of problems) console.error(`${serverName}: ${problem}`);
    server = await startServer({
      store,
      profiles,
      port: config.port ?? defaultPort,
      webFolder: webAppFolder,
      protectedFolders: [installFolder, appDataFolder],
      defaultWorkingFolder: config.defaultWorkingFolder,
    });
  } catch (error) {
    await stop();
    if (error !== shutdown.signal.reason) throw error;
    return;
  }
  if (shutdown.signal.aborted) return stop();
  console.log(`${serverName} listening on ${server.url}`);

  try {
    companion = await afterStart(server.url);
  } catch (error) {
    await stop();
    throw error;
  }
  if (stopping !== undefined) await companion?.close();
}

function openStore(dbPath: string, appDataFolder: string): Store {
  try {
    return openSqliteStore(dbPath);
  } catch (error) {
    if (!(error instanceof DatabaseInUseError)) throw error;
    throw new Error(
      `${appName} is already running with the data folder ${appDataFolder} (or another program has its database open). Use that ${appName}, or stop it before starting another.`,
    );
  }
}

function printStopProblems(problems: string[] = []): void {
  if (problems.length > 0) process.exitCode = 1;
  for (const problem of problems) console.error(`${serverName}: ${problem}`);
}

function endProcessIfStuck(): void {
  setTimeout(endBySignal, exitGraceMs).unref();
}

function endBySignal(): void {
  process.removeAllListeners("SIGTERM");
  process.kill(process.pid, "SIGTERM");
}

function hasPendingFileAccess(): boolean {
  return process.getActiveResourcesInfo().some((resource) => resource.startsWith("FSReq"));
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
