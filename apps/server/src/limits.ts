import { getAdapter, type LimitsQuery } from "@urakle/adapters";
import type { AgentLimits, Profile, ServerMessage } from "@urakle/protocol";
import type { Profiles } from "./profiles.ts";

const intervalMs = 2 * 60_000;
const minCheckGapMs = 30_000;

export function createLimitsMonitor(
  profiles: Pick<Profiles, "list" | "find">,
  broadcast: (message: ServerMessage) => void,
  read: (query: LimitsQuery, profile: Profile) => Promise<AgentLimits | undefined>,
) {
  const readings = new Map<string, AgentLimits>();
  const lastCheck = new Map<string, number>();
  const running = new Map<string, symbol>();
  let timer: NodeJS.Timeout | undefined;

  function report(profileId: string, limits: AgentLimits) {
    readings.set(profileId, limits);
    broadcast({ type: "limits", profileId, limits });
  }

  async function refresh(profile: Profile) {
    const { id } = profile;
    const before = readings.get(id);
    const latest = Math.max(lastCheck.get(id) ?? -Infinity, before?.reportedAt ?? -Infinity);
    if (!timer || running.has(id) || Date.now() - latest < minCheckGapMs) return;
    const createQuery = getAdapter(profile.agent)?.createLimitsQuery;
    if (!createQuery) return;
    lastCheck.set(id, Date.now());
    const check = Symbol(id);
    running.set(id, check);
    let limits: AgentLimits | undefined;
    try {
      limits = await read(createQuery(profile), profile);
    } catch {
      limits = undefined;
    }
    if (running.get(id) !== check) return;
    running.delete(id);
    if (readings.get(id) !== before) return;
    if (limits?.hourly || limits?.weekly || limits?.groups?.length) {
      report(id, { ...limits, reportedAt: Date.now() });
    } else if (before && !before.refreshFailed) {
      report(id, { ...before, refreshFailed: true });
    }
  }

  function refreshAll() {
    for (const profile of profiles.list()) void refresh(profile);
  }

  return {
    get: (id: string) => readings.get(id),
    update(profile: Profile, update: AgentLimits) {
      const { id } = profile;
      if (profiles.find(id) !== profile) return;
      report(id, { ...readings.get(id), ...update, reportedAt: Date.now(), refreshFailed: undefined });
    },
    refresh,
    forget(id: string) {
      readings.delete(id);
      lastCheck.delete(id);
      running.delete(id);
    },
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
