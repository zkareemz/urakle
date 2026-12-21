import { useEffect, useState } from "react";
import { Check, ChevronDown, Folder, FolderOpen, LoaderCircle } from "lucide-react";
import { Button, Form, Input, Label, ListBox, ListBoxItem, Popover, Select, SelectValue, TextField } from "react-aria-components";
import type { ModelSelection, ProfileSummary, ServerMessage } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { effortLabel, modelSelection } from "./model-selection.ts";
import { ActionButton, Mark } from "./ui.tsx";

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

const field = "flex h-11 w-full items-center gap-2.5 rounded-xl border border-outline bg-surface px-3 text-sm shadow-xs focus-within:border-accent";

export function NewChatForm({
  profiles, defaultWorkingFolder, folderResult, onPick, creating, connected, onCancel, onCreate,
}: NewChatFormProps) {
  const [profileId, setProfileId] = useState(profiles[0]?.id ?? "");
  const [modelId, setModelId] = useState<string>();
  const [effortId, setEffortId] = useState<string>();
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

  const selected = profiles.find((profile) => profile.id === profileId);
  const { model, levels, effort } = modelSelection(selected?.models, modelId, effortId);
  const manual = !onPick || unavailable;
  const folder = manual ? workingFolder.trim() : workingFolder;
  const canCreate = selected !== undefined && connected && !creating && !picking && folder !== "";

  return (
    <div className="flex min-w-0 flex-1 overflow-y-auto p-6">
      <Form
        className="m-auto flex w-full min-w-0 max-w-md flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (canCreate) onCreate(profileId, folder, { model: model?.id, effort });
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
            <ChoiceField
              label="Agent"
              options={profiles}
              value={selected?.id}
              disabled={creating}
              onChange={(id) => {
                setProfileId(id);
                setModelId(undefined);
                setEffortId(undefined);
              }}
            />
            <div className="@container">
              <div className="grid gap-5 @min-[25rem]:grid-cols-[minmax(0,1fr)_9rem] @min-[25rem]:gap-3">
                <ChoiceField
                  label="Model"
                  options={selected?.models ?? []}
                  value={model?.id}
                  disabled={creating}
                  placeholder="Profile default"
                  allowDefault={!selected?.models?.some((option) => option.isDefault)}
                  onChange={(id) => {
                    setModelId(id);
                    setEffortId(undefined);
                  }}
                />
                <ChoiceField
                  label="Effort"
                  options={levels.map((id) => ({ id, label: effortLabel(id) }))}
                  value={effort}
                  disabled={creating}
                  placeholder="Default"
                  allowDefault={!model?.defaultEffort}
                  onChange={setEffortId}
                />
              </div>
            </div>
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

type Choice = { id: string; label: string; agent?: string; resolvedModel?: string };

function ChoiceField({ label, options, value, disabled, placeholder, allowDefault, onChange }: {
  label: string;
  options: Choice[];
  value?: string;
  disabled: boolean;
  placeholder?: string;
  allowDefault?: boolean;
  onChange(id: string): void;
}) {
  const choices = allowDefault && placeholder ? [{ id: "", label: placeholder }, ...options] : options;
  const selected = options.find((option) => option.id === value);
  return (
    <Select
      className="flex min-w-0 flex-col gap-2"
      value={value ?? (allowDefault ? "" : null)}
      placeholder={placeholder}
      onChange={(id) => onChange(String(id))}
      isDisabled={disabled || !options.length}
    >
      <Label className="text-sm font-medium">{label}</Label>
      <Button className={`${field} data-disabled:bg-panel data-disabled:text-muted`}>
        {selected?.agent && <AgentLogo agent={selected.agent} />}
        <SelectValue className="flex-1 truncate text-left">
          {({ selectedText }) => (
            <span title={selected?.resolvedModel ?? selected?.label}>{selectedText || placeholder}</span>
          )}
        </SelectValue>
        <ChevronDown size={16} />
      </Button>
      <Popover className="w-(--trigger-width) overflow-auto rounded-xl border border-line bg-surface p-1 shadow-lg">
        <ListBox className="outline-none">
          {choices.map(({ id, label, agent, resolvedModel }) => (
            <ListBoxItem
              key={id}
              id={id}
              textValue={label}
              className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm outline-none data-focused:bg-soft"
            >
              {({ isSelected }) => (
                <>
                  {agent && <AgentLogo agent={agent} />}
                  <span className="flex-1 wrap-anywhere">
                    {label}
                    {resolvedModel && <span className="block text-xs text-muted">{resolvedModel}</span>}
                  </span>
                  {isSelected && <Check size={16} />}
                </>
              )}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
}
