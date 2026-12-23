import { basename } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { appName, loadConfig, paths } from "@urakle/config";
import { availableProfiles, type ProfileList } from "@urakle/detect";
import type { CustomProfile, Profile } from "@urakle/protocol";
import { onWatchdogMessage, stopAll } from "@urakle/runner";
import { accessWarnings, DatabaseDamagedError, DatabaseInUseError, openSqliteStore, type Store } from "@urakle/store";
import { looksForUpdates } from "@urakle/update";
import { installFolder, webAppFolder } from "./app-folders.ts";
import { checkCustomProfiles } from "./custom-profiles.ts";
import { defaultPort, serverName, startServer, type RunningServer } from "./index.ts";
import { installation } from "./installation.ts";
import type { CheckedCustomProfile } from "./profiles.ts";
import { startupMessages } from "./startup-messages.ts";
import { supportedProfiles } from "./supported-profiles.ts";
import { watchForUpdates } from "./update-watch.ts";

export type Companion = { close(): Promise<void> };
export type AfterStart = (serverUrl: string, stopping: AbortSignal) => Promise<Companion | undefined>;

const shutdownSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const echoedSignalWindowMs = 1000;
const exitGraceMs = 1000;
const companionStartLimitMs = 15_000;
const slowLookupNoticeMs = 3000;

export async function run(afterStart: AfterStart): Promise<void> {
  const shutdown = new AbortController();
  let crashing = false;
  const stopAgentsAndExit = (error: unknown) => {
    console.error(`${serverName} crashed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    if (crashing) return;
    crashing = true;
    shutdown.abort();
    void stopAll().then(printStopProblems).finally(exitAfterCrash);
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
  const { appDataFolder, dbPath, imagesFolder } = paths();
  const config = loadConfig();
  const store = openStore(dbPath, appDataFolder);
  const messages = startupMessages();
  messages.openToOthers(accessWarnings(dbPath));
  let server: RunningServer | undefined;
  let companionStart: Promise<Companion | undefined> | undefined;
  let stopping: Promise<void> | undefined;
  let lastMessageAt = 0;
  const stop = () => {
    messages.stopped();
    return (stopping ??= Promise.allSettled([server?.close(), closeCompanion(companionStart)])
      .then(([closed]) => {
        if (closed.status === "fulfilled") printStopProblems(closed.value);
        store.close();
      })
      .finally(endProcessIfStuck));
  };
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
    const found = await lookUpProfiles(config.profiles, store.listCustomProfiles(), shutdown.signal);
    const { profiles, problems } = supportedProfiles(found);
    if (shutdown.signal.aborted) return await stop();
    for (const problem of problems) messages.problem(problem);
    server = await startServer({
      store,
      profiles,
      customProfiles: found.customProfiles,
      port: config.port ?? defaultPort,
      webFolder: webAppFolder,
      imagesFolder,
      protectedFolders: [installFolder, appDataFolder],
      defaultWorkingFolder: config.defaultWorkingFolder,
      printProblem: (message) => console.error(`${serverName}: ${message}`),
    });
  } catch (error) {
    await stop();
    if (error !== shutdown.signal.reason) throw error;
    return;
  }
  if (shutdown.signal.aborted) return stop();
  const { url, announceUpdate } = server;
  messages.started(installation.version, url);
  if (!process.env.URAKLE_NO_UPDATE_CHECK && looksForUpdates(installation.folder)) {
    watchForUpdates(shutdown.signal, (update) => {
      messages.updateAvailable(update);
      announceUpdate(update);
    });
  }

  companionStart = afterStart(url, shutdown.signal);
  try {
    await companionStart;
  } catch (error) {
    await stop();
    throw error;
  }
}

type FoundProfiles = ProfileList & { customProfiles: CheckedCustomProfile[] };

async function lookUpProfiles(
  userProfiles: Profile[],
  entries: CustomProfile[],
  cancelled: AbortSignal,
): Promise<FoundProfiles> {
  const notice = setTimeout(() => {
    console.log(`${serverName}: still looking for the agents' programs; a drive may be slow or not responding`);
  }, slowLookupNoticeMs);
  try {
    const [list, customProfiles] = await Promise.all([
      availableProfiles(userProfiles, cancelled),
      checkCustomProfiles(entries, cancelled),
    ]);
    return { ...list, customProfiles };
  } finally {
    clearTimeout(notice);
  }
}

async function closeCompanion(companionStart: Promise<Companion | undefined> | undefined): Promise<void> {
  const waitLimit = new AbortController();
  const gaveUp = delay(companionStartLimitMs, undefined, { signal: waitLimit.signal }).catch(() => undefined);
  try {
    const companion = await Promise.race([companionStart?.catch(() => undefined), gaveUp]);
    await companion?.close();
  } finally {
    waitLimit.abort();
  }
}

function openStore(dbPath: string, appDataFolder: string): Store {
  try {
    return openSqliteStore(dbPath);
  } catch (error) {
    if (error instanceof DatabaseDamagedError) throw new Error(recoverySteps(dbPath, error.copyPath));
    if (!(error instanceof DatabaseInUseError)) throw error;
    throw new Error(
      `${appName} is already running with the data folder ${appDataFolder} (or another program has its database open). Use that ${appName}, or stop it before starting another.`,
    );
  }
}

function recoverySteps(dbPath: string, copyPath: string | undefined): string {
  const name = basename(dbPath);
  const journal = `${name}-journal`;
  const steps = [
    `The database ${dbPath}, which holds the chat history, is damaged and cannot be opened. Nothing was changed.`,
    `To start with an empty chat history, move ${name} (and ${journal}, if it is there) to another folder, then start ${appName} again.`,
  ];
  if (copyPath !== undefined) {
    steps.push(
      `To go back to the copy from before the last upgrade, move the same files away, rename ${basename(copyPath)} to ${name}, then start ${appName} again. Newer chats are not in it.`,
    );
  }
  return steps.join("\n");
}

function printStopProblems(problems: string[] = []): void {
  if (problems.length > 0) process.exitCode = 1;
  for (const problem of problems) console.error(`${serverName}: ${problem}`);
}

let endingAfterCrash = false;

async function exitAfterCrash(): Promise<void> {
  endingAfterCrash = true;
  const deadline = performance.now() + exitGraceMs;
  while (hasPendingFileAccess() && performance.now() < deadline) await delay(20);
  if (!hasPendingFileAccess()) process.exit(1);
  console.error(`${serverName}: a file access is still stuck after the crash, so ${appName} ends with SIGKILL`);
  process.kill(process.pid, "SIGKILL");
}

function endProcessIfStuck(): void {
  setTimeout(endBySignal, exitGraceMs).unref();
}

function endBySignal(): void {
  if (endingAfterCrash) return;
  process.removeAllListeners("SIGTERM");
  process.kill(process.pid, "SIGTERM");
}

function hasPendingFileAccess(): boolean {
  return process.getActiveResourcesInfo().some((resource) => resource.startsWith("FSReq"));
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
