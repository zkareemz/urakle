import { useEffect, useState } from "react";
import { Folder, FolderOpen, LoaderCircle } from "lucide-react";
import { Button, Form, Input, Label, TextField } from "react-aria-components";
import type { ModelSelection, ProfileSummary, ServerMessage } from "@urakle/protocol";
import { AgentFields, type AgentChoice } from "./agent-fields.tsx";
import { modelSelection } from "./model-selection.ts";
import { ActionButton, field, Mark } from "./ui.tsx";

type NewChatFormProps = {
  profiles: ProfileSummary[];
  defaultWorkingFolder: string | undefined;
  folderResult?: Extract<ServerMessage, { type: "folder-picked" }>;
  onPick?(requestId: string): boolean;
  creating: boolean;
  connected: boolean;
  onCancel(): void;
  onCreate(profileId: string, workingFolder: string, selection: ModelSelection): void;
};

export function NewChatForm({
  profiles, defaultWorkingFolder, folderResult, onPick, creating, connected, onCancel, onCreate,
}: NewChatFormProps) {
  const [choice, setChoice] = useState<AgentChoice>({ profileId: profiles[0]?.id ?? "" });
  const [workingFolder, setWorkingFolder] = useState(defaultWorkingFolder ?? "");
  const [picking, setPicking] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!connected) setPicking(undefined);
    if (!folderResult || folderResult.requestId !== picking) return;
    setPicking(undefined);
    if (folderResult.unavailable) setUnavailable(true);
    if (folderResult.folder) setWorkingFolder(folderResult.folder);
  }, [folderResult, picking, connected]);

  const selected = profiles.find(({ id }) => id === choice.profileId);
  const { model, effort } = modelSelection(selected?.models, choice.model, choice.effort);
  const manual = !onPick || unavailable;
  const folder = manual ? workingFolder.trim() : workingFolder;
  const canCreate = selected !== undefined && connected && !creating && !picking && folder !== "";

  return (
    <div className="flex min-w-0 flex-1 overflow-y-auto p-6">
      <Form
        className="m-auto flex w-full min-w-0 max-w-md flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (canCreate) onCreate(choice.profileId, folder, { model: model?.id, effort });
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
            <AgentFields label="Agent" profiles={profiles} choice={choice} disabled={creating} onChange={setChoice} />
            {manual ? (
              <TextField className="flex flex-col gap-2" value={workingFolder} onChange={setWorkingFolder} isDisabled={creating}>
                <Label className="text-sm font-medium">Working folder</Label>
                <div className={field}>
                  <Folder size={17} className="text-muted" />
                  <Input className="min-w-0 flex-1 outline-none" placeholder="Absolute path" spellCheck={false} />
                </div>
                <p role="status" className="text-xs text-muted">Folder picker unavailable. Enter the absolute path.</p>
              </TextField>
            ) : (
              <div className="flex min-w-0 flex-col gap-2">
                <span className="text-sm font-medium">Working folder</span>
                <Button
                  type="button"
                  aria-label={workingFolder ? `Change working folder, currently ${workingFolder}` : "Choose working folder"}
                  className={`${field} data-hovered:bg-soft`}
                  isDisabled={creating || !connected || !!picking}
                  onPress={() => {
                    const requestId = crypto.randomUUID();
                    if (onPick(requestId)) setPicking(requestId);
                    else setUnavailable(true);
                  }}
                >
                  {picking ? <LoaderCircle size={17} className="motion-safe:animate-spin" /> : <FolderOpen size={17} />}
                  <span className="flex-1 truncate text-left" title={workingFolder}>
                    {picking ? "Choosing folder…" : workingFolder || "Choose folder…"}
                  </span>
                  {!picking && workingFolder && <span className="text-xs font-medium text-muted">Change…</span>}
                </Button>
              </div>
            )}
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
