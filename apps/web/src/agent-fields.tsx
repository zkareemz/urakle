import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button, Label, ListBox, ListBoxItem, Popover, Select, SelectValue } from "react-aria-components";
import type { ModelSelection, ProfileSummary } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { modelSelection } from "./model-selection.ts";
import { field } from "./ui.tsx";

export type AgentChoice = ModelSelection & { profileId: string };

type AgentFieldsProps = {
  label: string;
  profiles: ProfileSummary[];
  choice: AgentChoice;
  disabled: boolean;
  onChange(choice: AgentChoice): void;
};

export function AgentFields({ label, profiles, choice, disabled, onChange }: AgentFieldsProps) {
  const { profileId } = choice;
  const profile = profiles.find(({ id }) => id === profileId);
  const selection = modelSelection(profile?.models, choice);
  return (
    <>
      <ChoiceField
        label={label}
        options={profiles}
        value={profile?.id}
        disabled={disabled}
        placeholder="Choose an agent"
        onChange={(id) => onChange({ profileId: id })}
      />
      <div className="@container">
        <div className="grid gap-5 @min-[25rem]:grid-cols-[minmax(0,1fr)_9rem] @min-[25rem]:gap-3">
          <ChoiceField
            label="Model"
            options={selection.modelOptions}
            value={selection.model}
            disabled={disabled}
            placeholder="Profile default"
            allowDefault={!selection.hasDefaultModel}
            onChange={(id) => onChange({ profileId, model: id || undefined })}
          />
          <ChoiceField
            label="Effort"
            options={selection.effortOptions}
            value={selection.effort}
            disabled={disabled}
            placeholder="Default"
            allowDefault={!selection.hasDefaultEffort}
            onChange={(id) => onChange({ profileId, model: selection.model, effort: id || undefined })}
          />
        </div>
      </div>
      {profile?.checkingModels && <ModelsNote>Checking which models this agent offers…</ModelsNote>}
      {profile?.modelsProblem !== undefined && (
        <ModelsNote>Could not check this agent’s models: {profile.modelsProblem}</ModelsNote>
      )}
    </>
  );
}

function ModelsNote({ children }: { children: ReactNode }) {
  return <p role="status" className="text-xs leading-5 text-muted wrap-anywhere">{children}</p>;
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
