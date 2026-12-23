import type { DatabaseSync } from "node:sqlite";
import type { CustomProfile } from "@urakle/protocol";

type ProfileRow = {
  id: string;
  label: string;
  agent: string;
  binary_path: string | null;
  config_folder: string | null;
};

export type CustomProfiles = {
  list(): CustomProfile[];
  save(profile: CustomProfile): void;
  remove(profileId: string): void;
};

export function createCustomProfiles(db: DatabaseSync): CustomProfiles {
  const selectProfiles = db.prepare(
    "SELECT id, label, agent, binary_path, config_folder FROM custom_profiles ORDER BY rowid",
  );
  const upsertProfile = db.prepare(
    `INSERT INTO custom_profiles (id, label, agent, binary_path, config_folder) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET label = excluded.label, agent = excluded.agent,
       binary_path = excluded.binary_path, config_folder = excluded.config_folder`,
  );
  const deleteProfile = db.prepare("DELETE FROM custom_profiles WHERE id = ?");

  return {
    list: () => selectProfiles.all().map((row) => toProfile(row as ProfileRow)),
    save({ id, label, agent, binaryPath, configFolder }) {
      upsertProfile.run(id, label, agent, binaryPath ?? null, configFolder ?? null);
    },
    remove(profileId) {
      deleteProfile.run(profileId);
    },
  };
}

function toProfile(row: ProfileRow): CustomProfile {
  const profile: CustomProfile = { id: row.id, label: row.label, agent: row.agent };
  if (row.binary_path !== null) profile.binaryPath = row.binary_path;
  if (row.config_folder !== null) profile.configFolder = row.config_folder;
  return profile;
}
