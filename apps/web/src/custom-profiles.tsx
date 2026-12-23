import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import { Form, Input, Label, TextField, ToggleButton, ToggleButtonGroup } from "react-aria-components";
import type { CustomProfileInput, ListedCustomProfile, SupportedAgent } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { formLabel, formRow, Note, RowActions, textField } from "./settings-parts.tsx";
import { ActionButton } from "./ui.tsx";

type CustomProfileRowProps = {
  profile: ListedCustomProfile;
  supportedAgents: SupportedAgent[];
  disabled: boolean;
  onEdit(): void;
  onDelete(): void;
};

export function CustomProfileRow({ profile, supportedAgents, disabled, onEdit, onDelete }: CustomProfileRowProps) {
  const { label, agent, binaryPath, configFolder, problem } = profile;
  const agentLabel = supportedAgents.find(({ kind }) => kind === agent)?.label ?? agent;
  return (
    <div className="flex items-start gap-4">
      <AgentLogo agent={agent} size={24} />
      <div className="min-w-0 flex-1 text-sm leading-[21px] text-faint">
        <h2 className="truncate text-[15.5px] leading-6 text-ink">{label}</h2>
        <p>{agentLabel}</p>
        {binaryPath !== undefined && <p className="wrap-anywhere">Program: {binaryPath}</p>}
        {configFolder !== undefined && <p className="wrap-anywhere">Config folder: {configFolder}</p>}
        {problem !== undefined && <p className="wrap-anywhere text-danger">Not available: {problem}</p>}
      </div>
      <RowActions name={label} disabled={disabled} onEdit={onEdit} onDelete={onDelete} />
    </div>
  );
}

type CustomProfileFormProps = {
  profile?: ListedCustomProfile;
  supportedAgents: SupportedAgent[];
  saving: boolean;
  connected: boolean;
  onSave(profile: CustomProfileInput): void;
  onCancel(): void;
};

const agentButton =
  "flex h-10 items-center gap-2.25 rounded-xl px-3 text-[14.5px] text-muted transition-colors data-hovered:text-ink data-selected:bg-soft data-selected:text-ink data-disabled:opacity-45";

export function CustomProfileForm({ profile, supportedAgents, saving, connected, onSave, onCancel }: CustomProfileFormProps) {
  const [label, setLabel] = useState(profile?.label ?? "");
  const [kind, setKind] = useState(profile?.agent ?? supportedAgents[0]?.kind ?? "");
  const [binaryPath, setBinaryPath] = useState(profile?.binaryPath ?? "");
  const [configFolder, setConfigFolder] = useState(profile?.configFolder ?? "");
  const agent = supportedAgents.find((supported) => supported.kind === kind);
  const canSave = connected && !saving && agent !== undefined && label.trim() !== "";

  return (
    <Form
      className="@container"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        onSave({
          id: profile?.id,
          label: label.trim(),
          agent: kind,
          binaryPath: binaryPath.trim() || undefined,
          configFolder: (agent.takesConfigFolder && configFolder.trim()) || undefined,
        });
      }}
    >
      <div className="flex items-center gap-4">
        <AgentLogo agent={kind} size={24} />
        <h2 className="truncate text-[15.5px] leading-6">{profile?.label ?? "New custom profile"}</h2>
      </div>
      <div className="enter mt-3.5 @lg:pl-10">
        <div className="space-y-3">
          <TextField className={formRow} value={label} onChange={setLabel} isDisabled={saving}>
            <Label className={formLabel}>Name</Label>
            <Input autoFocus className={textField} placeholder="Work account" maxLength={40} spellCheck={false} />
          </TextField>
          <div className={formRow}>
            <span className={formLabel}>Agent</span>
            <ToggleButtonGroup
              aria-label="Agent"
              selectionMode="single"
              disallowEmptySelection
              isDisabled={saving || profile !== undefined}
              selectedKeys={[kind]}
              onSelectionChange={([key]) => key !== undefined && setKind(String(key))}
              className="flex flex-wrap gap-1"
            >
              {supportedAgents.map((supported) => (
                <ToggleButton key={supported.kind} id={supported.kind} className={agentButton}>
                  <AgentLogo agent={supported.kind} size={18} />{supported.label}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </div>
          <TextField className={formRow} value={binaryPath} onChange={setBinaryPath} isDisabled={saving}>
            <Label className={formLabel}>Program path</Label>
            <div>
              <Input className={textField} placeholder="/path/to/program" spellCheck={false} />
              <Note>Optional. Leave it empty to use the detected program.</Note>
            </div>
          </TextField>
          {agent?.takesConfigFolder && (
            <TextField className={formRow} value={configFolder} onChange={setConfigFolder} isDisabled={saving}>
              <Label className={formLabel}>Config folder</Label>
              <div>
                <Input className={textField} placeholder="~/path/to/folder" spellCheck={false} />
                <Note>Optional. The folder with the login and settings of another account.</Note>
              </div>
            </TextField>
          )}
        </div>
        <div className="mt-4.5 flex flex-wrap items-center justify-end gap-1.5 @lg:pl-32">
          <ActionButton variant="quiet" isDisabled={saving} onPress={onCancel}>Cancel</ActionButton>
          <ActionButton type="submit" className="px-5!" isDisabled={!canSave}>
            {saving && <LoaderCircle size={16} className="motion-safe:animate-spin" />}
            Save
          </ActionButton>
        </div>
      </div>
    </Form>
  );
}
