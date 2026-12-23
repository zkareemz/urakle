import { getAdapter, type LoginQuery, type LoginState } from "@urakle/adapters";
import type { Profile, ServerMessage } from "@urakle/protocol";
import type { Profiles } from "./profiles.ts";

const intervalMs = 2 * 60_000;
const minCheckGapMs = 30_000;

export type LoginMonitor = {
  isSignedOut(profileId: string): boolean;
  check(profile: Profile): Promise<void>;
  forget(profileId: string): void;
  start(): void;
  pause(): void;
};

export type LoginMonitorOptions = {
  profiles: Pick<Profiles, "list" | "find">;
  publish(message: ServerMessage): void;
  read(query: LoginQuery, profile: Profile): Promise<LoginState | undefined>;
  onSignedIn(profile: Profile): void;
};

export function createLoginMonitor({ profiles, publish, read, onSignedIn }: LoginMonitorOptions): LoginMonitor {
  const signedOut = new Set<string>();
  const signedInAt = new WeakMap<Profile, number>();
  const pending = new WeakSet<Profile>();
  let timer: NodeJS.Timeout | undefined;

  async function check(profile: Profile) {
    const { id } = profile;
    if (pending.has(profile) || Date.now() - (signedInAt.get(profile) ?? -Infinity) < minCheckGapMs) return;
    const createQuery = getAdapter(profile.agent)?.createLoginQuery;
    const isLoginKnowable = !profile.extraArgs?.length;
    if (!createQuery || !isLoginKnowable) return;
    pending.add(profile);
    let login: LoginState | undefined;
    try {
      login = await read(createQuery(profile), profile);
    } catch {
      login = undefined;
    } finally {
      pending.delete(profile);
    }
    if (login === undefined || profiles.find(id) !== profile) return;
    if (login === "signed-in") signedInAt.set(profile, Date.now());
    const wasSignedOut = signedOut.has(id);
    if (login === "signed-out" && !wasSignedOut) {
      signedOut.add(id);
      publish({ type: "login", profileId: id, signedOut: true });
    }
    if (login === "signed-in" && wasSignedOut) {
      signedOut.delete(id);
      publish({ type: "login", profileId: id });
      onSignedIn(profile);
    }
  }

  return {
    isSignedOut: (profileId) => signedOut.has(profileId),
    check,
    forget: (profileId) => void signedOut.delete(profileId),
    start() {
      for (const profile of profiles.list()) void check(profile);
      timer ??= setInterval(() => {
        for (const profile of profiles.list()) if (signedOut.has(profile.id)) void check(profile);
      }, intervalMs);
    },
    pause() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}
