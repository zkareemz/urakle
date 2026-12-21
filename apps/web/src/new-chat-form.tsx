import { useState, type FormEvent } from "react";
import type { ProfileSummary } from "@urakle/protocol";

export type NewChatFormProps = {
  profiles: ProfileSummary[];
  defaultWorkingFolder: string | undefined;
  creating: boolean;
  onCreate(profileId: string, workingFolder: string): void;
};

export function NewChatForm({ profiles, defaultWorkingFolder, creating, onCreate }: NewChatFormProps) {
  const [profileId, setProfileId] = useState(profiles[0]?.id ?? "");
  const [workingFolder, setWorkingFolder] = useState(defaultWorkingFolder ?? "");

  if (profiles.length === 0) {
    return (
      <p className="hint">
        No agents available. Install a supported agent CLI, or add a profile to config.json, then restart the server.
      </p>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (profileId === "" || workingFolder.trim() === "") return;
    onCreate(profileId, workingFolder.trim());
  };

  return (
    <form className="new-chat-form" onSubmit={submit}>
      <label>
        Agent
        <select value={profileId} onChange={(event) => setProfileId(event.target.value)}>
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Working folder
        <input
          type="text"
          value={workingFolder}
          placeholder="Absolute path"
          spellCheck={false}
          onChange={(event) => setWorkingFolder(event.target.value)}
        />
      </label>
      <button type="submit" disabled={creating || workingFolder.trim() === ""}>
        Create chat
      </button>
    </form>
  );
}
