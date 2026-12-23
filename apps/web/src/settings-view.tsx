import { useEffect, useId, useState, type ReactNode } from "react";
import { LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { Button, Form, Input, Label, TextArea, TextField } from "react-aria-components";
import type { NamedAgent, NamedAgentInput, ProfileSummary } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { agentSetup } from "./agent-menu.ts";
import { AgentPicker, ChoiceSummary, type AgentChoice } from "./agent-picker.tsx";
import type { AgentRequest } from "./chat-state.ts";
import { modelSelection } from "./model-selection.ts";
import { ActionButton, field, NoApprovalNote, Unfold } from "./ui.tsx";

type SettingsViewProps = {
  agents: NamedAgent[];
  profiles: ProfileSummary[];
  request: AgentRequest | undefined;
  connected: boolean;
  onSave(agent: NamedAgentInput): void;
  onDelete(agentId: string): void;
};

type Editing = { agent?: NamedAgent };

export function SettingsView({ agents, profiles, request, connected, onSave, onDelete }: SettingsViewProps) {
  const [editing, setEditing] = useState<Editing>();

  useEffect(() => {
    if (request?.status === "saved") setEditing(undefined);
  }, [request]);

  const form = editing && (
    <AgentForm
      key={editing.agent?.id ?? "new"}
      agent={editing.agent}
      profiles={profiles}
      saving={request?.status === "saving"}
      connected={connected}
      onSave={onSave}
      onCancel={() => setEditing(undefined)}
    />
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
      <section aria-labelledby="agents-heading" className="mx-auto max-w-3xl px-4 pt-3 pb-12 sm:px-6">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <div className="min-w-60 flex-1">
            <h1 id="agents-heading" className="text-[28px] leading-tight font-semibold tracking-[-0.03em]">Named agents</h1>
            <p className="mt-1.5 max-w-[31.5rem] text-[15px] leading-[23px] text-muted">
              Give an agent, model and effort a name. Mention it with # in any chat, and the chat’s agent can hand it tasks.
            </p>
          </div>
          <ActionButton
            variant="secondary"
            className="h-9.5! pl-3!"
            isDisabled={!connected || profiles.length === 0 || editing !== undefined}
            onPress={() => setEditing({})}
          >
            <Plus size={17} strokeWidth={1.75} />Add agent
          </ActionButton>
        </div>
        {agents.length === 0 && !editing && (
          <p className="mt-11 text-[15px] text-faint">
            {profiles.length === 0 ? "Install a supported agent CLI first, then restart urakle." : "No agents yet."}
          </p>
        )}
        <ul className="mt-11 space-y-7">
          {editing && !editing.agent && <li className="enter">{form}</li>}
          {agents.map((agent) => (
            <li key={agent.id}>
              {editing?.agent?.id === agent.id ? form : (
                <AgentRow
                  agent={agent}
                  profile={profiles.find(({ id }) => id === agent.profileId)}
                  disabled={!connected || editing !== undefined}
                  onEdit={() => setEditing({ agent })}
                  onDelete={() => onDelete(agent.id)}
                />
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

type AgentRowProps = {
  agent: NamedAgent;
  profile?: ProfileSummary;
  disabled: boolean;
  onEdit(): void;
  onDelete(): void;
};

function AgentRow({ agent, profile, disabled, onEdit, onDelete }: AgentRowProps) {
  const [confirming, setConfirming] = useState(false);
  const { name, description } = agent;
  const setup = agentSetup(agent, profile ? [profile] : []);
  return (
    <div className="flex items-start gap-4">
      <AgentLogo agent={profile?.agent} size={24} />
      <div className="min-w-0 flex-1 text-sm leading-[21px] text-faint">
        <h2 className="truncate text-[15.5px] leading-6 text-ink">#{name}</h2>
        <p className="wrap-anywhere">{[setup.profile?.label, setup.selection].filter(Boolean).join(", ")}</p>
        {description && <p className="line-clamp-2 wrap-anywhere">{description}</p>}
      </div>
      {confirming ? (
        <div className="enter flex gap-1.5">
          <ActionButton autoFocus variant="quiet" className="h-8!" onPress={() => setConfirming(false)}>Keep</ActionButton>
          <ActionButton variant="danger" className="h-8!" isDisabled={disabled} onPress={onDelete}>Delete</ActionButton>
        </div>
      ) : (
        <div className="-mr-2 flex gap-2">
          <ActionButton variant="icon" aria-label={`Edit ${name}`} isDisabled={disabled} onPress={onEdit}>
            <Pencil size={16} strokeWidth={1.75} />
          </ActionButton>
          <ActionButton
            variant="icon"
            aria-label={`Delete ${name}`}
            isDisabled={disabled}
            className="data-hovered:text-danger"
            onPress={() => setConfirming(true)}
          >
            <Trash2 size={16} strokeWidth={1.75} />
          </ActionButton>
        </div>
      )}
    </div>
  );
}

type AgentFormProps = {
  agent?: NamedAgent;
  profiles: ProfileSummary[];
  saving: boolean;
  connected: boolean;
  onSave(agent: NamedAgentInput): void;
  onCancel(): void;
};

const formRow = "grid gap-x-4 gap-y-1.5 @lg:grid-cols-[7rem_minmax(0,1fr)]";
const formLabel = "text-[14.5px] leading-[22px] text-muted @lg:pt-2.25";
const textField = `${field} text-[14.5px] outline-none placeholder:text-faint`;

function AgentForm({ agent, profiles, saving, connected, onSave, onCancel }: AgentFormProps) {
  const [name, setName] = useState(agent?.name ?? "");
  const [newChoice, setNewChoice] = useState<AgentChoice>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerId = useId();
  const choice = newChoice ?? agent ?? { profileId: profiles[0]?.id ?? "" };
  const [description, setDescription] = useState(agent?.description ?? "");
  const [instructions, setInstructions] = useState(agent?.instructions ?? "");
  const profile = profiles.find(({ id }) => id === choice.profileId);
  const { model, effort } = agent && !newChoice ? agent : modelSelection(profile?.models, choice);
  const canSave = connected && !saving && profile !== undefined && name.trim() !== "";

  return (
    <Form
      className="@container"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        onSave({ id: agent?.id, name: name.trim(), profileId: choice.profileId, model, effort, description, instructions });
      }}
    >
      <div className="flex items-center gap-4">
        <AgentLogo agent={profile?.agent} size={24} />
        <h2 className="truncate text-[15.5px] leading-6">{agent ? `#${agent.name}` : "New agent"}</h2>
      </div>
      <div className="enter mt-3.5 @lg:pl-10">
        <div className="space-y-3">
          <TextField
            className={formRow}
            value={name}
            onChange={(text) => setName(text.replace(/^#/, "").toLowerCase().replace(/\s/g, "-"))}
            isDisabled={saving}
          >
            <Label className={formLabel}>Name</Label>
            <Input autoFocus className={textField} placeholder="claude-review" maxLength={40} spellCheck={false} />
          </TextField>
          <div className={formRow}>
            <span className={formLabel}>Runs on</span>
            <div className="rounded-xl bg-soft">
              <Button
                aria-label="Agent, model and effort"
                aria-expanded={pickerOpen}
                aria-controls={pickerId}
                isDisabled={saving}
                onPress={() => setPickerOpen(!pickerOpen)}
                className="flex min-h-10 w-full items-center gap-2.25 rounded-xl px-3 text-left text-[14.5px]"
              >
                <ChoiceSummary profile={profile} choice={choice} named />
              </Button>
              <Unfold id={pickerId} open={pickerOpen}>
                <div className="px-3 pb-3">
                  <AgentPicker profiles={profiles} choice={choice} disabled={saving} onChange={setNewChoice} />
                </div>
              </Unfold>
            </div>
          </div>
          <TextField className={formRow} value={description} onChange={setDescription} isDisabled={saving}>
            <Label className={formLabel}>Description</Label>
            <div>
              <Input className={textField} placeholder="Reviews changes for bugs" />
              <Note>Optional. Tells the chat’s agent what this agent is good at.</Note>
            </div>
          </TextField>
          <TextField className={formRow} value={instructions} onChange={setInstructions} isDisabled={saving}>
            <Label className={formLabel}>Instructions</Label>
            <div>
              <TextArea
                rows={3}
                className={`${textField} block! py-2.25 leading-[22px]`}
                placeholder="Review only. Never edit files. List findings by severity."
              />
              <Note>Optional. Sent to this agent with the first task of each sub-chat, and again after you change them.</Note>
            </div>
          </TextField>
        </div>
        <div className="mt-4.5 flex flex-wrap items-center justify-end gap-1.5 @lg:pl-32">
          <span className="mr-auto"><NoApprovalNote /></span>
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

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 text-[13px] leading-[19px] text-faint">{children}</p>;
}
