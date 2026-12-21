import type { AgentKind, Profile } from "@urakle/protocol";
import type { LocatedAgent } from "./detector.ts";
import { isExecutableFile } from "./find-binary.ts";
import { withinTimeLimit, type LookupLimits } from "./time-limit.ts";

export type ProfileList = { profiles: Profile[]; problems: string[] };

export type BinaryCheckOptions = LookupLimits & { checkExecutable?: (path: string) => Promise<boolean> };

type CheckedProfile = { profile: Profile; problem?: never } | { problem: string; profile?: never };

export function needsBinaryFromPath(kind: AgentKind, userProfiles: Profile[]): boolean {
  const defaultIsReplaced = userProfiles.some(({ id }) => id === kind);
  return !defaultIsReplaced || userProfiles.some(({ agent, binaryPath }) => agent === kind && binaryPath === undefined);
}

export async function mergeProfiles(
  agents: LocatedAgent[],
  userProfiles: Profile[],
  options: BinaryCheckOptions = {},
): Promise<ProfileList> {
  const userIds = new Set(userProfiles.map(({ id }) => id));
  const checked = await Promise.all(userProfiles.map((profile) => withBinary(profile, agents, options)));
  const availableUserProfiles = checked.flatMap(({ profile }) => profile ?? []);
  return {
    profiles: [...defaultProfiles(agents).filter(({ id }) => !userIds.has(id)), ...availableUserProfiles],
    problems: [...agents, ...checked].flatMap(({ problem }) => problem ?? []),
  };
}

function defaultProfiles(agents: LocatedAgent[]): Profile[] {
  return agents.flatMap(({ kind, label, found, binaryPath }) =>
    found ? [{ id: kind, label, agent: kind, binaryPath }] : [],
  );
}

async function withBinary(
  profile: Profile,
  agents: LocatedAgent[],
  options: BinaryCheckOptions,
): Promise<CheckedProfile> {
  if (profile.binaryPath !== undefined) return withOwnBinary(profile, profile.binaryPath, options);
  const agent = agents.find(({ kind }) => kind === profile.agent);
  if (agent === undefined) return notOffered(profile, `urakle cannot look for the agent "${profile.agent}"`);
  if (agent.problem !== undefined) return notOffered(profile, `looking for ${agent.label} failed`);
  if (!agent.found) return notOffered(profile, `${agent.label} was not found on PATH`);
  return { profile: { ...profile, binaryPath: agent.binaryPath } };
}

async function withOwnBinary(
  profile: Profile,
  binaryPath: string,
  { checkExecutable = isExecutableFile, ...limits }: BinaryCheckOptions,
): Promise<CheckedProfile> {
  try {
    if (await withinTimeLimit(() => checkExecutable(binaryPath), limits)) return { profile };
    return notOffered(profile, `its program is missing or is not an executable file: ${binaryPath}`);
  } catch (error) {
    limits.cancelled?.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    return notOffered(profile, `checking its program ${binaryPath} failed: ${reason}`);
  }
}

function notOffered({ id }: Profile, reason: string): CheckedProfile {
  return { problem: `Profile "${id}" is not offered: ${reason}` };
}
