import { getAdapter, type LimitsQuery } from "@urakle/adapters";
import type { AgentLimits, Profile, ServerMessage } from "@urakle/protocol";

const intervalMs = 2 * 60_000;
const minCheckGapMs = 30_000;

export function createLimitsMonitor(
  profiles: Profile[],
  broadcast: (message: ServerMessage) => void,
  read: (query: LimitsQuery, profile: Profile) => Promise<AgentLimits | undefined>,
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
      limits = await read(createQuery(profile), profile);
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
