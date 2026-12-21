import { getAdapter } from "@urakle/adapters";
import type { ProfileList } from "@urakle/detect";

export function supportedProfiles({ profiles, problems }: ProfileList): ProfileList {
  const isSupported = (agent: string) => getAdapter(agent) !== undefined;
  return {
    profiles: profiles.filter(({ agent }) => isSupported(agent)),
    problems: [
      ...problems,
      ...profiles
        .filter(({ agent }) => !isSupported(agent))
        .map(({ id, agent }) => `Profile "${id}" is not offered: urakle does not support the agent "${agent}"`),
    ],
  };
}
