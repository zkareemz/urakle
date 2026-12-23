import { useEffect, useId, useState } from "react";
import { Folder, LoaderCircle } from "lucide-react";
import { Button, Input, TextField, ToggleButton, ToggleButtonGroup } from "react-aria-components";
import type { Chat, ModelSelection, NamedAgent, ProfileSummary, ServerMessage } from "@urakle/protocol";
import { AgentPicker, ChoiceSummary, defaultChoice, usableProfiles, type AgentChoice } from "./agent-picker.tsx";
import type { Submission } from "./chat-state.ts";
import { MessageInput } from "./message-input.tsx";
import { modelSelection } from "./model-selection.ts";
import type { OutgoingMessage } from "./outgoing-message.ts";
import { recentFolders } from "./recent-folders.ts";
import { field, NoApprovalNote, panelSpace, Unfold } from "./ui.tsx";

type NewChatFormProps = {
  profiles: ProfileSummary[];
  agents: readonly NamedAgent[];
  chats: readonly Chat[];
  defaultWorkingFolder: string | undefined;
  folderResult?: Extract<ServerMessage, { type: "folder-picked" }>;
  firstMessage: Submission | undefined;
  ready: boolean;
  connected: boolean;
  autoFocus: boolean;
  initialDraft?: OutgoingMessage;
  onDraftChange?(message: OutgoingMessage): void;
  onPick?(requestId: string): boolean;
  onDiscardMessage(): void;
  onCreate(profileId: string, workingFolder: string, selection: ModelSelection, message: OutgoingMessage): boolean;
};

const folderButton = "h-9 max-w-60 truncate rounded-lg px-2.25 text-faint transition-colors data-hovered:text-ink data-selected:text-ink";

export function NewChatForm({
  profiles, agents, chats, defaultWorkingFolder, folderResult, firstMessage, ready, connected, autoFocus,
  initialDraft, onDraftChange, onPick, onDiscardMessage, onCreate,
}: NewChatFormProps) {
  const [chosen, setChosen] = useState<AgentChoice>();
  const [chosenFolder, setChosenFolder] = useState<string>();
  const [picking, setPicking] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerId = useId();

  useEffect(() => {
    if (!connected) setPicking(undefined);
    if (!folderResult || folderResult.requestId !== picking) return;
    setPicking(undefined);
    if (folderResult.unavailable) setUnavailable(true);
    if (folderResult.folder) setChosenFolder(folderResult.folder);
  }, [folderResult, picking, connected]);

  const usable = usableProfiles(profiles);
  const choice = chosen && usable.some(({ id }) => id === chosen.profileId) ? chosen : defaultChoice(profiles);
  const profile = profiles.find(({ id }) => id === choice.profileId);
  const { model, effort } = modelSelection(profile?.models, choice);
  const manual = !onPick || unavailable;
  const folders = recentFolders(chats, manual ? undefined : chosenFolder, defaultWorkingFolder);
  const selectedFolder = chosenFolder ?? defaultWorkingFolder ?? folders[0]?.path ?? "";
  const folder = manual ? selectedFolder.trim() : selectedFolder;
  const creating = firstMessage !== undefined && firstMessage.status !== "not-sent";
  const canCreate = connected && !picking && profile !== undefined && folder !== "";

  if (ready && usable.length === 0) {
    return (
      <div className={`flex flex-1 ${panelSpace}`}>
        <div className="m-auto max-w-md space-y-2 px-6 text-center">
          <h1 className="text-3xl font-medium tracking-[-0.03em]">{profiles.length === 0 ? "No agents available" : "No agent is signed in"}</h1>
          <p className="leading-6 text-muted">
            {profiles.length === 0
              ? "Install a supported agent CLI and restart urakle, or add a custom profile in Settings."
              : "Sign in with the CLI of one of your agents, then reload this page."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex min-w-0 flex-1 flex-col overflow-y-auto pt-[clamp(1.5rem,22dvh,13rem)] pb-6 ${panelSpace}`}>
      <h1 className="px-4 text-center text-[clamp(1.6rem,5vw,2.125rem)] leading-tight font-medium tracking-[-0.03em]">
        What are you working on?
      </h1>
      <div className="mx-auto mt-3 mb-3.5 flex max-w-full flex-wrap items-center justify-center gap-x-1 px-4 text-[15px]">
        {picking
          ? <LoaderCircle size={17} className="mx-1 text-faint motion-safe:animate-spin" />
          : <Folder size={17} strokeWidth={1.75} className="mx-1 text-faint" />}
        <ToggleButtonGroup
          aria-label="Working folder"
          selectionMode="single"
          disallowEmptySelection
          isDisabled={creating || picking !== undefined}
          selectedKeys={folder === "" ? [] : [folder]}
          onSelectionChange={([path]) => path !== undefined && setChosenFolder(String(path))}
          className="flex min-w-0 flex-wrap justify-center gap-x-1"
        >
          {folders.map(({ path, label }) => (
            <ToggleButton key={path} id={path} className={folderButton}><span title={path}>{label}</span></ToggleButton>
          ))}
        </ToggleButtonGroup>
        {!manual && (
          <Button
            className={`${folderButton} ${folders.length === 0 ? "text-ink!" : ""}`}
            isDisabled={creating || !connected || picking !== undefined}
            onPress={() => {
              const requestId = crypto.randomUUID();
              if (onPick(requestId)) setPicking(requestId);
              else setUnavailable(true);
            }}
          >
            {picking ? "Choosing folder…" : folders.length === 0 ? "Choose folder" : "Other folder"}
          </Button>
        )}
      </div>
      {manual && (
        <TextField
          aria-label="Working folder path"
          className="mx-auto mb-3 w-full max-w-md px-4"
          value={selectedFolder}
          onChange={setChosenFolder}
          isDisabled={creating}
        >
          <Input className={`${field} outline-none placeholder:text-faint`} placeholder="Absolute path" spellCheck={false} />
          <p role="status" className="mt-1.5 text-center text-[13px] text-faint">Folder picker unavailable. Enter the absolute path.</p>
        </TextField>
      )}
      <MessageInput
        autoFocus={autoFocus}
        placeholder={agents.length > 0 ? "Describe the task. Use # to bring in another agent." : "Describe the task."}
        hint={ready && folder === "" ? "Choose a folder first" : ""}
        choice={profile && (
          <Button
            aria-label="Agent, model and effort"
            aria-expanded={pickerOpen}
            aria-controls={pickerId}
            isDisabled={creating}
            onPress={() => setPickerOpen(!pickerOpen)}
            className={`mr-1 flex h-9 min-w-0 items-center gap-2.25 rounded-[11px] px-2.5 transition-colors data-hovered:bg-lift/70 ${pickerOpen ? "bg-lift" : ""}`}
          >
            <ChoiceSummary profile={profile} choice={choice} />
          </Button>
        )}
        initialDraft={initialDraft}
        onDraftChange={onDraftChange}
        submission={firstMessage}
        agents={agents}
        profiles={profiles}
        enabled={canCreate}
        onSend={(message) => onCreate(choice.profileId, folder, { model, effort }, message)}
        onDiscardSubmission={onDiscardMessage}
      >
        <Unfold id={pickerId} open={pickerOpen}>
          <AgentPicker profiles={profiles} choice={choice} disabled={creating} onChange={setChosen} />
        </Unfold>
      </MessageInput>
      <div className="mx-auto flex w-full max-w-[49rem] justify-end px-6 sm:px-8.5"><NoApprovalNote /></div>
    </div>
  );
}
