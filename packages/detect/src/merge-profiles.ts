import type { Profile } from "@urakle/protocol";
import type { DetectedAgent } from "./detector.ts";
import { isExecutableFile } from "./find-binary.ts";

export type ProfileList = { profiles: Profile[]; problems: string[] };

type CheckedProfile = { profile: Profile; problem?: never } | { problem: string; profile?: never };

export async function mergeProfiles(agents: DetectedAgent[], userProfiles: Profile[]): Promise<ProfileList> {
  const userIds = new Set(userProfiles.map(({ id }) => id));
  const checked = await Promise.all(userProfiles.map((profile) => withBinary(profile, agents)));
  const availableUserProfiles = checked.flatMap(({ profile }) => profile ?? []);
  return {
    profiles: [...defaultProfiles(agents).filter(({ id }) => !userIds.has(id)), ...availableUserProfiles],
    problems: [...agents, ...checked].flatMap(({ problem }) => problem ?? []),
  };
}

function defaultProfiles(agents: DetectedAgent[]): Profile[] {
  return agents.flatMap(({ kind, label, found, binaryPath }) =>
    found ? [{ id: kind, label, agent: kind, binaryPath }] : [],
  );
}

async function withBinary(profile: Profile, agents: DetectedAgent[]): Promise<CheckedProfile> {
  if (profile.binaryPath !== undefined) {
    if (await isExecutableFile(profile.binaryPath)) return { profile };
    return notOffered(profile, `its program is missing or is not an executable file: ${profile.binaryPath}`);
  }
  const agent = agents.find(({ kind }) => kind === profile.agent);
  if (agent === undefined) return notOffered(profile, `urakle cannot look for the agent "${profile.agent}"`);
  if (!agent.found) return notOffered(profile, `${agent.label} was not found on PATH`);
  return { profile: { ...profile, binaryPath: agent.binaryPath } };
}

function notOffered({ id }: Profile, reason: string): CheckedProfile {
  return { problem: `Profile "${id}" is not offered: ${reason}` };
}
