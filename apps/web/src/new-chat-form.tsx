import { useState } from "react";
import { Check, ChevronDown, Folder, LoaderCircle } from "lucide-react";
import { Button, Form, Input, Label, ListBox, ListBoxItem, Popover, Select, SelectValue, TextField } from "react-aria-components";
import type { ProfileSummary } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { ActionButton, Mark } from "./ui.tsx";

type NewChatFormProps = {
  profiles: ProfileSummary[];
  defaultWorkingFolder: string | undefined;
  creating: boolean;
  connected: boolean;
  onCancel(): void;
  onCreate(profileId: string, workingFolder: string): void;
};

const field = "flex h-11 w-full items-center gap-2.5 rounded-xl border border-outline bg-surface px-3 text-sm shadow-xs focus-within:border-accent";

export function NewChatForm({ profiles, defaultWorkingFolder, creating, connected, onCancel, onCreate }: NewChatFormProps) {
  const [profileId, setProfileId] = useState(profiles[0]?.id ?? "");
  const [workingFolder, setWorkingFolder] = useState(defaultWorkingFolder ?? "");
  const selected = profiles.find((profile) => profile.id === profileId);
  const canCreate = selected !== undefined && connected && !creating && workingFolder.trim() !== "";

  return (
    <div className="flex flex-1 overflow-y-auto p-6">
      <Form
        className="m-auto flex w-full max-w-md flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (canCreate) onCreate(profileId, workingFolder.trim());
        }}
      >
        <Mark size={36} />
        {profiles.length === 0 ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">No agents available</h1>
            <p className="text-sm leading-6 text-muted">
              Install a supported agent CLI or add a profile to config.json, then restart the server.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">Start a new chat</h1>
            <Select
              className="flex flex-col gap-2"
              value={selected?.id ?? null}
              onChange={(id) => setProfileId(String(id))}
              isDisabled={creating}
            >
              <Label className="text-sm font-medium">Agent</Label>
              <Button className={field}>
                <AgentLogo agent={selected?.agent} />
                <SelectValue className="flex-1 truncate text-left">{({ selectedText }) => selectedText}</SelectValue>
                <ChevronDown size={16} />
              </Button>
              <Popover className="w-(--trigger-width) overflow-auto rounded-xl border border-line bg-surface p-1 shadow-lg">
                <ListBox className="outline-none">
                  {profiles.map(({ id, label, agent }) => (
                    <ListBoxItem
                      key={id}
                      id={id}
                      textValue={label}
                      className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm outline-none data-focused:bg-soft"
                    >
                      {({ isSelected }) => (
                        <>
                          <AgentLogo agent={agent} />
                          <span className="flex-1 wrap-anywhere">{label}</span>
                          {isSelected && <Check size={16} />}
                        </>
                      )}
                    </ListBoxItem>
                  ))}
                </ListBox>
              </Popover>
            </Select>
            <TextField className="flex flex-col gap-2" value={workingFolder} onChange={setWorkingFolder} isDisabled={creating}>
              <Label className="text-sm font-medium">Working folder</Label>
              <div className={field}>
                <Folder size={17} className="text-muted" />
                <Input className="min-w-0 flex-1 outline-none" placeholder="Absolute path" spellCheck={false} />
              </div>
            </TextField>
            <p className="text-xs leading-5 text-muted">The agent can run commands and edit files without asking for approval.</p>
          </>
        )}
        <div className="flex justify-end gap-2">
          <ActionButton variant="secondary" onPress={onCancel} isDisabled={creating}>Cancel</ActionButton>
          {profiles.length > 0 && (
            <ActionButton type="submit" isDisabled={!canCreate}>
              {creating && <LoaderCircle size={16} className="motion-safe:animate-spin" />}
              {creating ? "Creating…" : "Create chat"}
            </ActionButton>
          )}
        </div>
      </Form>
    </div>
  );
}
