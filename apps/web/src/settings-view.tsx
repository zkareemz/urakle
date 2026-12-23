import { useEffect, useId, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { Button, Form, Input, Label, TextArea, TextField } from "react-aria-components";
import type {
  CustomProfileInput,
  ListedCustomProfile,
  NamedAgent,
  NamedAgentInput,
  ProfileSummary,
  SupportedAgent,
} from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { agentSetup } from "./agent-menu.ts";
import { AgentPicker, ChoiceSummary, defaultChoice, type AgentChoice } from "./agent-picker.tsx";
import type { SettingsRequest } from "./chat-state.ts";
import { CustomProfileForm, CustomProfileRow } from "./custom-profiles.tsx";
import { modelSelection } from "./model-selection.ts";
import { formLabel, formRow, Note, RowActions, SettingsSection, textField } from "./settings-parts.tsx";
import { ActionButton, NoApprovalNote, panelSpace, Unfold } from "./ui.tsx";

type SettingsViewProps = {
  agents: NamedAgent[];
  profiles: ProfileSummary[];
  customProfiles: ListedCustomProfile[];
  supportedAgents: SupportedAgent[];
  request: SettingsRequest | undefined;
  connected: boolean;
  onSave(agent: NamedAgentInput): void;
  onDelete(agentId: string): void;
  onSaveProfile(profile: CustomProfileInput): void;
  onDeleteProfile(profileId: string): void;
};

type Editing =
  | { section: "agents"; agent?: NamedAgent }
  | { section: "profiles"; profile?: ListedCustomProfile };

export function SettingsView({
  agents, profiles, customProfiles, supportedAgents, request, connected, onSave, onDelete, onSaveProfile, onDeleteProfile,
}: SettingsViewProps) {
  const [opened, setEditing] = useState<Editing>();
  const editedId = opened && (opened.section === "agents" ? opened.agent : opened.profile)?.id;
  const listed: { id: string }[] = opened?.section === "agents" ? agents : customProfiles;
  const isDeleted = editedId !== undefined && !listed.some(({ id }) => id === editedId);
  const editing = isDeleted ? undefined : opened;
  const editedAgent = editing?.section === "agents" ? editing : undefined;
  const editedProfile = editing?.section === "profiles" ? editing : undefined;
  const disabled = !connected || editing !== undefined;
  const formState = { saving: request?.status === "saving", connected, onCancel: () => setEditing(undefined) };

  useEffect(() => {
    if (request?.status === "saved") setEditing(undefined);
  }, [request]);

  const agentForm = editedAgent && (
    <AgentForm {...formState} key={editedAgent.agent?.id ?? "new"} agent={editedAgent.agent} profiles={profiles} onSave={onSave} />
  );
  const profileForm = editedProfile && (
    <CustomProfileForm
      {...formState}
      key={editedProfile.profile?.id ?? "new"}
      profile={editedProfile.profile}
      supportedAgents={supportedAgents}
      onSave={onSaveProfile}
    />
  );

  return (
    <div className={`min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges] ${panelSpace}`}>
      <SettingsSection
        id="agents-heading"
        title="Named agents"
        description="Give an agent, model and effort a name. Mention it with # in any chat, and the chat’s agent can hand it tasks."
        addLabel="Add agent"
        canAdd={!disabled && profiles.length > 0}
        onAdd={() => setEditing({ section: "agents" })}
      >
        {agents.length === 0 && !editedAgent && (
          <p className="mt-11 text-[15px] text-faint">
            {profiles.length === 0
              ? "Install a supported agent CLI and restart urakle, or add a custom profile below."
              : "No agents yet."}
          </p>
        )}
        <ul className="mt-11 space-y-7">
          {editedAgent && !editedAgent.agent && <li className="enter">{agentForm}</li>}
          {agents.map((agent) => (
            <li key={agent.id}>
              {editedAgent?.agent?.id === agent.id ? agentForm : (
                <AgentRow
                  agent={agent}
                  profile={profiles.find(({ id }) => id === agent.profileId)}
                  disabled={disabled}
                  onEdit={() => setEditing({ section: "agents", agent })}
                  onDelete={() => onDelete(agent.id)}
                />
              )}
            </li>
          ))}
        </ul>
      </SettingsSection>
      <SettingsSection
        id="profiles-heading"
        title="Custom profiles"
        description="Installed agents are found automatically. Add your own for another account or another program of an agent."
        addLabel="Add profile"
        canAdd={!disabled && supportedAgents.length > 0}
        onAdd={() => setEditing({ section: "profiles" })}
      >
        {customProfiles.length === 0 && !editedProfile && <p className="mt-11 text-[15px] text-faint">No custom profiles yet.</p>}
        <ul className="mt-11 space-y-7">
          {editedProfile && !editedProfile.profile && <li className="enter">{profileForm}</li>}
          {customProfiles.map((profile) => (
            <li key={profile.id}>
              {editedProfile?.profile?.id === profile.id ? profileForm : (
                <CustomProfileRow
                  profile={profile}
                  supportedAgents={supportedAgents}
                  disabled={disabled}
                  onEdit={() => setEditing({ section: "profiles", profile })}
                  onDelete={() => onDeleteProfile(profile.id)}
                />
              )}
            </li>
          ))}
        </ul>
      </SettingsSection>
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
      <RowActions name={name} disabled={disabled} onEdit={onEdit} onDelete={onDelete} />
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

function AgentForm({ agent, profiles, saving, connected, onSave, onCancel }: AgentFormProps) {
  const [name, setName] = useState(agent?.name ?? "");
  const [newChoice, setNewChoice] = useState<AgentChoice>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerId = useId();
  const choice = newChoice ?? agent ?? defaultChoice(profiles);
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
