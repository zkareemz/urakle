import { getAdapter } from "@urakle/adapters";
import { detectableAgents, type ProfileList } from "@urakle/detect";
import type { SupportedAgent } from "@urakle/protocol";

export function supportedAgents(): SupportedAgent[] {
  return detectableAgents().flatMap(({ kind, label }): SupportedAgent[] => {
    const adapter = getAdapter(kind);
    if (adapter === undefined) return [];
    return [adapter.configFolderVariable === undefined ? { kind, label } : { kind, label, takesConfigFolder: true }];
  });
}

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
