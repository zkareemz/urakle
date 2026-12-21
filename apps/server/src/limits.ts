import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAdapter, type LimitsQuery } from "@urakle/adapters";
import type { AgentLimits, Profile, ServerMessage } from "@urakle/protocol";
import { run } from "@urakle/runner";
import { protectedFolderProblem } from "./working-folder.ts";

const intervalMs = 2 * 60_000;
const minCheckGapMs = 30_000;
const timeoutMs = 15_000;

export function createLimitsMonitor(
  profiles: Profile[],
  broadcast: (message: ServerMessage) => void,
  read: (query: LimitsQuery) => Promise<AgentLimits | undefined>,
) {
  const readings = new Map<string, AgentLimits>();
  const lastCheck = new Map<string, number>();
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;

  function report(profileId: string, limits: AgentLimits) {
    readings.set(profileId, limits);
    broadcast({ type: "limits", profileId, limits });
  }

  async function refresh(profile: Profile) {
    const { id } = profile;
    const before = readings.get(id);
    const latest = Math.max(lastCheck.get(id) ?? -Infinity, before?.reportedAt ?? -Infinity);
    if (!timer || pending.has(id) || Date.now() - latest < minCheckGapMs) return;
    const createQuery = getAdapter(profile.agent)?.createLimitsQuery;
    if (!createQuery) return;
    lastCheck.set(id, Date.now());
    pending.add(id);
    let limits: AgentLimits | undefined;
    try {
      limits = await read(createQuery(profile));
    } catch {
      limits = undefined;
    } finally {
      pending.delete(id);
    }
    if (readings.get(id) !== before) return;
    if (limits?.hourly || limits?.weekly || limits?.groups?.length) {
      report(id, { ...limits, reportedAt: Date.now() });
    } else if (before && !before.refreshFailed) {
      report(id, { ...before, refreshFailed: true });
    }
  }

  function refreshAll() {
    for (const profile of profiles) void refresh(profile);
  }

  return {
    get: (id: string) => readings.get(id),
    update(id: string, update: AgentLimits) {
      report(id, { ...readings.get(id), ...update, reportedAt: Date.now(), refreshFailed: undefined });
    },
    refresh,
    start() {
      if (timer) return;
      timer = setInterval(refreshAll, intervalMs);
      refreshAll();
    },
    pause() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}

export type LimitsMonitor = ReturnType<typeof createLimitsMonitor>;

export async function checkLimits(query: LimitsQuery, protectedFolders: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), "urakle-limits-"));
  try {
    if (protectedFolderProblem(cwd, protectedFolders)) return;
    return await runQuery(query, cwd);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

function runQuery(query: LimitsQuery, cwd: string): Promise<AgentLimits | undefined> {
  return new Promise((resolve) => {
    const { command, args, env, initialInput } = query;
    const handle = run({ command, args, env, cwd, pipeStdin: initialInput !== undefined, maxLineLength: 1024 * 1024 });
    const timer = setTimeout(() => void handle.stop(), timeoutMs);
    let result: AgentLimits | undefined;
    handle.onExit((exit) => {
      clearTimeout(timer);
      resolve(exit.code === 0 && !exit.stoppedByUser ? result : undefined);
    });
    handle.onLine((line) => {
      if (result) return;
      try {
        const response = query.read(line);
        if (!response) return;
        if ("input" in response) return handle.writeInput(response.input + "\n");
        result = response.limits;
        handle.endInput();
      } catch {
        void handle.stop();
      }
    });
    if (initialInput !== undefined) handle.writeInput(initialInput + "\n");
  });
}
