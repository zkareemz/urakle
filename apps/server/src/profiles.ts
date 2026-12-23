import type { CheckedProfile } from "@urakle/detect";
import type { CustomProfile, ListedCustomProfile, Profile } from "@urakle/protocol";

export type CheckedCustomProfile = { entry: CustomProfile } & CheckedProfile;

export type Profiles = {
  list(): Profile[];
  find(profileId: string): Profile | undefined;
  isTaken(profileId: string): boolean;
  listCustom(): ListedCustomProfile[];
  findCustom(profileId: string): CustomProfile | undefined;
  putCustom(checked: CheckedCustomProfile): void;
  removeCustom(profileId: string): void;
};

export function createProfiles(fixed: Profile[], checked: CheckedCustomProfile[] = []): Profiles {
  const fixedIds = new Set(fixed.map(({ id }) => id));
  const custom = new Map<string, CheckedCustomProfile>();
  const putCustom = (one: CheckedCustomProfile) =>
    void custom.set(one.entry.id, fixedIds.has(one.entry.id) ? clashing(one) : one);
  checked.forEach(putCustom);
  const list = () => [...fixed, ...[...custom.values()].flatMap(({ profile }) => profile ?? [])];
  return {
    list,
    find: (profileId) => list().find(({ id }) => id === profileId),
    isTaken: (profileId) => fixedIds.has(profileId) || custom.has(profileId),
    listCustom: () =>
      [...custom.values()].map(({ entry, reason }) => (reason === undefined ? entry : { ...entry, problem: reason })),
    findCustom: (profileId) => custom.get(profileId)?.entry,
    putCustom,
    removeCustom: (profileId) => void custom.delete(profileId),
  };
}

function clashing({ entry }: CheckedCustomProfile): CheckedCustomProfile {
  return { entry, reason: `config.json also has a profile with the id "${entry.id}"` };
}
