import { useEffect, useState } from "react";
import { Bot, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { Form, Input, Label, TextArea, TextField } from "react-aria-components";
import type { NamedAgent, NamedAgentInput, ProfileSummary } from "@urakle/protocol";
import { AgentFields, type AgentChoice } from "./agent-fields.tsx";
import { AgentLogo } from "./agent-logo.tsx";
import { agentSetup } from "./agent-menu.ts";
import type { AgentRequest } from "./chat-state.ts";
import { modelSelection, selectionLabel } from "./model-selection.ts";
import { ActionButton, field } from "./ui.tsx";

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

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <section aria-labelledby="agents-heading" className="mx-auto flex max-w-2xl flex-col gap-5 px-5 py-8">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h2 id="agents-heading" className="text-xl font-semibold tracking-tight">Agents</h2>
            <p className="mt-1 text-sm leading-6 text-muted">
              Give an agent, model and effort a name. Mention it with # in any chat, and the chat’s agent can hand it tasks.
            </p>
          </div>
          {!editing && (
            <ActionButton isDisabled={!connected || profiles.length === 0} onPress={() => setEditing({})}>
              <Plus size={16} />Add agent
            </ActionButton>
          )}
        </div>
        {editing && (
          <AgentForm
            key={editing.agent?.id ?? "new"}
            agent={editing.agent}
            profiles={profiles}
            saving={request?.status === "saving"}
            connected={connected}
            onSave={onSave}
            onCancel={() => setEditing(undefined)}
          />
        )}
        {agents.length === 0 && !editing && (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-outline px-6 py-10 text-center text-sm text-muted">
            <Bot size={26} strokeWidth={1.5} />
            {profiles.length === 0 ? "Install a supported agent CLI first, then restart urakle." : "No agents yet."}
          </div>
        )}
        {agents.length > 0 && (
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {agents.map((agent) => (
              <AgentRow
                key={agent.id}
                agent={agent}
                profile={profiles.find(({ id }) => id === agent.profileId)}
                disabled={!connected || editing !== undefined}
                onEdit={() => setEditing({ agent })}
                onDelete={() => onDelete(agent.id)}
              />
            ))}
          </ul>
        )}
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
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <AgentLogo agent={profile?.agent} size={24} />
      <div className="min-w-0 flex-1 text-xs text-muted">
        <p className="truncate text-sm font-semibold text-ink">#{name}</p>
        <p className="wrap-anywhere">
          {[setup.profile?.label, setup.selection].filter(Boolean).join(" · ")}
        </p>
        {description && <p className="line-clamp-2 wrap-anywhere">{description}</p>}
      </div>
      {confirming ? (
        <>
          <ActionButton autoFocus variant="secondary" className="h-8" onPress={() => setConfirming(false)}>Keep</ActionButton>
          <ActionButton variant="danger" className="h-8" isDisabled={disabled} onPress={onDelete}>Delete</ActionButton>
        </>
      ) : (
        <>
          <ActionButton variant="icon" aria-label={`Edit ${name}`} isDisabled={disabled} onPress={onEdit}>
            <Pencil size={16} />
          </ActionButton>
          <ActionButton
            variant="icon"
            aria-label={`Delete ${name}`}
            isDisabled={disabled}
            className="data-hovered:text-danger"
            onPress={() => setConfirming(true)}
          >
            <Trash2 size={16} />
          </ActionButton>
        </>
      )}
    </li>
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

function AgentForm({ agent, profiles, saving, connected, onSave, onCancel }: AgentFormProps) {
  const [name, setName] = useState(agent?.name ?? "");
  const [choice, setChoice] = useState<AgentChoice>({
    profileId: agent?.profileId ?? profiles[0]?.id ?? "",
    model: agent?.model,
    effort: agent?.effort,
  });
  const [description, setDescription] = useState(agent?.description ?? "");
  const [instructions, setInstructions] = useState(agent?.instructions ?? "");
  const profile = profiles.find(({ id }) => id === choice.profileId);
  const { model, effort } = modelSelection(profile?.models, choice.model, choice.effort);
  const canSave = connected && !saving && profile !== undefined && name.trim() !== "";
  const area = `${field} h-auto py-2.5 leading-6 outline-none placeholder:text-muted`;

  return (
    <Form
      className="flex flex-col gap-5 rounded-2xl border border-line bg-panel p-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        onSave({ id: agent?.id, name: name.trim(), profileId: choice.profileId, model: model?.id, effort, description, instructions });
      }}
    >
      <h3 className="font-semibold">{agent ? `Edit #${agent.name}` : "New agent"}</h3>
      <TextField
        className="flex flex-col gap-2"
        value={name}
        onChange={(text) => setName(text.replace(/^#/, "").toLowerCase().replace(/\s/g, "-"))}
        isDisabled={saving}
      >
        <Label className="text-sm font-medium">Name</Label>
        <div className={field}>
          <span className="text-muted">#</span>
          <Input autoFocus className="min-w-0 flex-1 outline-none" placeholder="claude-review" maxLength={40} spellCheck={false} />
        </div>
      </TextField>
      <AgentFields label="Runs on" profiles={profiles} choice={choice} disabled={saving} onChange={setChoice} />
      <TextField className="flex flex-col gap-2" value={description} onChange={setDescription} isDisabled={saving}>
        <Label className="text-sm font-medium">Description <Optional /></Label>
        <Input className={`${field} outline-none placeholder:text-muted`} placeholder="Reviews changes for bugs" />
        <p className="text-xs text-muted">Tells the chat’s agent what this agent is good at.</p>
      </TextField>
      <TextField className="flex flex-col gap-2" value={instructions} onChange={setInstructions} isDisabled={saving}>
        <Label className="text-sm font-medium">Instructions <Optional /></Label>
        <TextArea rows={4} className={area} placeholder="Review only. Never edit files. List findings by severity." />
        <p className="text-xs text-muted">Sent to this agent with the first task of each sub-chat, and again after you change them.</p>
      </TextField>
      <p className="text-xs leading-5 text-muted">The agent can run commands and edit files without asking for approval.</p>
      <div className="flex justify-end gap-2">
        <ActionButton variant="secondary" isDisabled={saving} onPress={onCancel}>Cancel</ActionButton>
        <ActionButton type="submit" isDisabled={!canSave}>
          {saving && <LoaderCircle size={16} className="motion-safe:animate-spin" />}
          Save
        </ActionButton>
      </div>
    </Form>
  );
}

function Optional() {
  return <span className="font-normal text-muted">(optional)</span>;
}
