import { stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { getAdapter } from "@urakle/adapters";
import { resolveUserPath } from "@urakle/config";
import { checkProfile, detectableAgents } from "@urakle/detect";
import type { CustomProfile, CustomProfileInput, Profile } from "@urakle/protocol";
import type { Store } from "@urakle/store";
import type { CheckedCustomProfile, Profiles } from "./profiles.ts";
import { RequestError } from "./request-error.ts";
import { supportedAgents } from "./supported-profiles.ts";

export type CustomProfileOptions = {
  store: Store;
  profiles: Profiles;
  onChange(profileId: string): void;
};

export type CustomProfileEditor = {
  save(input: CustomProfileInput): Promise<void>;
  remove(profileId: string): void;
};

const maxLabelLength = 40;
const folderCheckLimitMs = 15_000;

export function checkCustomProfiles(entries: CustomProfile[], cancelled?: AbortSignal): Promise<CheckedCustomProfile[]> {
  return Promise.all(entries.map((entry) => checkCustomProfile(entry, cancelled)));
}

export function createCustomProfileEditor({ store, profiles, onChange }: CustomProfileOptions): CustomProfileEditor {
  return {
    async save(input) {
      const { id } = input;
      if (id !== undefined) requireUnchangedAgent(id, input.agent);
      const details = await readDetails(input);
      const checked = await checkCustomProfile({ id: id ?? "", ...details });
      if (checked.reason !== undefined) throw new RequestError(`"${details.label}" was not saved: ${checked.reason}.`);
      if (id !== undefined) requireCustom(id);
      requireUnusedLabel(details, id);
      const entry = { id: id ?? unusedId(details), ...details };
      store.saveCustomProfile(entry);
      profiles.putCustom({ entry, profile: { ...checked.profile, id: entry.id } });
      onChange(entry.id);
    },
    remove(profileId) {
      requireCustom(profileId);
      store.deleteCustomProfile(profileId);
      profiles.removeCustom(profileId);
      onChange(profileId);
    },
  };

  function requireCustom(profileId: string): CustomProfile {
    const entry = profiles.findCustom(profileId);
    if (entry === undefined) throw new RequestError("This custom profile no longer exists.");
    return entry;
  }

  function requireUnchangedAgent(profileId: string, agent: string) {
    if (requireCustom(profileId).agent !== agent) {
      throw new RequestError("The agent of a custom profile cannot be changed. Add a new one instead.");
    }
  }

  function requireUnusedLabel({ label, agent }: Omit<CustomProfile, "id">, ownId?: string) {
    const isSame = (other: CustomProfile) =>
      other.id !== ownId && other.agent === agent && other.label.toLowerCase() === label.toLowerCase();
    if (profiles.listCustom().some(isSame)) {
      throw new RequestError(`A custom profile named "${label}" already exists for this agent.`);
    }
  }

  function unusedId({ label, agent }: Omit<CustomProfile, "id">): string {
    const name = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const isPrefixed = name === agent || name.startsWith(`${agent}-`);
    const base = isPrefixed || name === "" ? name || agent : `${agent}-${name}`;
    const isReserved = (id: string) => profiles.isTaken(id) || detectableAgents().some(({ kind }) => kind === id);
    let id = base;
    for (let count = 2; isReserved(id); count++) id = `${base}-${count}`;
    return id;
  }
}

async function checkCustomProfile(entry: CustomProfile, cancelled?: AbortSignal): Promise<CheckedCustomProfile> {
  if (getAdapter(entry.agent) === undefined) {
    return { entry, reason: `urakle does not support the agent "${entry.agent}"` };
  }
  return { entry, ...(await checkProfile(toProfile(entry), cancelled)) };
}

function toProfile({ id, label, agent, binaryPath, configFolder }: CustomProfile): Profile {
  const variable = getAdapter(agent)?.configFolderVariable;
  const profile: Profile = { id, label, agent };
  if (binaryPath !== undefined) profile.binaryPath = binaryPath;
  if (variable !== undefined && configFolder !== undefined) profile.env = { [variable]: configFolder };
  return profile;
}

async function readDetails(input: CustomProfileInput): Promise<Omit<CustomProfile, "id">> {
  const label = input.label.trim();
  if (label === "" || label.length > maxLabelLength) {
    throw new RequestError(`Choose a name with 1 to ${maxLabelLength} characters.`);
  }
  const agent = supportedAgents().find(({ kind }) => kind === input.agent);
  if (agent === undefined) throw new RequestError(`urakle does not support the agent "${input.agent}".`);
  const details: Omit<CustomProfile, "id"> = { label, agent: agent.kind };
  const binaryPath = readPath(input.binaryPath, "program path");
  const configFolder = readPath(input.configFolder, "config folder");
  if (binaryPath !== undefined) details.binaryPath = binaryPath;
  if (configFolder === undefined) return details;
  if (!agent.takesConfigFolder) throw new RequestError(`${agent.label} cannot use another config folder.`);
  if (!(await isFolder(configFolder))) throw new RequestError(`The config folder was not found: ${configFolder}`);
  return { ...details, configFolder };
}

function readPath(text: string | undefined, name: string): string | undefined {
  if (text === undefined || text.trim() === "") return undefined;
  const path = resolveUserPath(text);
  if (path === undefined) throw new RequestError(`The ${name} must be an absolute path or start with ~/.`);
  return path;
}

async function isFolder(path: string): Promise<boolean> {
  const waitLimit = new AbortController();
  const gaveUp = delay(folderCheckLimitMs, false, { signal: waitLimit.signal }).catch(() => false);
  const found = stat(path).then((entry) => entry.isDirectory(), () => false);
  try {
    return await Promise.race([found, gaveUp]);
  } finally {
    waitLimit.abort();
  }
}
