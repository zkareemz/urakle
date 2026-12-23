import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { ArrowUp, Bot, File, Folder, Square } from "lucide-react";
import { Button } from "react-aria-components";
import type { AgentKind, NamedAgent, ProfileSummary } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { agentSetup, agentToken, insertAgent, type AgentSetup, type AgentToken } from "./agent-menu.ts";
import type { ChatFolders, ChatSkills, Submission } from "./chat-state.ts";
import { readDraft, renderDraft, selectOffset, selectedRange } from "./editor-dom.ts";
import { fileToken, insertEntry, matchingEntries, type FileToken } from "./file-menu.ts";
import {
  chipMark,
  draftFromPrompt,
  emptyDraft,
  promptOf,
  replaceRange,
  sameDraft,
  sliceDraft,
  withoutChipMarks,
  type Draft,
} from "./message-draft.ts";
import { recallPrompt } from "./prompt-history.ts";
import { matchByName } from "./name-match.ts";
import { insertSkill, matchingSkills, skillToken, type SkillToken } from "./skill-menu.ts";

type ActiveToken = ({ kind: "skill" } & SkillToken) | ({ kind: "file" } & FileToken) | ({ kind: "agent" } & AgentToken);

type MenuItem = { key: string; label: string; description?: string; icon?: "file" | "folder"; setup?: AgentSetup };

type Insertion = { draft: Draft; cursor: number };

type Menu = {
  label: string;
  items: MenuItem[];
  empty: string;
  note?: string;
  insert(index: number): Insertion;
};

type MessageInputProps = {
  agent?: AgentKind;
  profile: string;
  running: boolean;
  connected: boolean;
  initialDraft?: string;
  onDraftChange?(prompt: string): void;
  previousPrompts?: readonly string[];
  selection: string;
  submission: Submission | undefined;
  skills?: ChatSkills;
  files?: ChatFolders;
  agents?: readonly NamedAgent[];
  profiles?: readonly ProfileSummary[];
  onListFiles?(folder: string): void;
  onSend(prompt: string): boolean;
  onDiscardSubmission(): void;
  onStop(): void;
};

export function MessageInput({
  agent,
  profile,
  running,
  connected,
  initialDraft,
  onDraftChange,
  previousPrompts = [],
  selection,
  submission,
  skills,
  files,
  agents = [],
  profiles = [],
  onListFiles,
  onSend,
  onDiscardSubmission,
  onStop,
}: MessageInputProps) {
  const [draft, setDraft] = useState(() => draftFromPrompt(initialDraft ?? ""));
  const [sentDraft, setSentDraft] = useState<Draft>();
  const [cursor, setCursor] = useState(draft.text.length);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedToken, setDismissedToken] = useState<string>();
  const [recalled, setRecalled] = useState<number>();
  const editor = useRef<HTMLDivElement>(null);
  const fileIcon = useRef<HTMLSpanElement>(null);
  const agentIcon = useRef<HTMLSpanElement>(null);
  const pendingCursor = useRef<number>(undefined);
  const menuId = useId();
  const submittedPrompt = submission?.prompt;
  const shown = useMemo(() => {
    if (submittedPrompt === undefined) return draft;
    return sentDraft && promptOf(sentDraft) === submittedPrompt ? sentDraft : draftFromPrompt(submittedPrompt);
  }, [draft, sentDraft, submittedPrompt]);
  const prompt = promptOf(shown);
  const awaitingServer = submission !== undefined && submission.status !== "not-sent";
  const canSend = connected && !awaitingServer && prompt.trim() !== "";
  const placeholder = running ? "Write a follow-up…" : "Message the agent…";
  const activeToken = (text: string, at: number): ActiveToken | undefined => {
    if (awaitingServer) return undefined;
    const skill = skills && skillToken(text, at);
    if (skill) return { kind: "skill", ...skill };
    const agent = agentToken(text, at, agents);
    if (agent) return { kind: "agent", ...agent };
    const file = onListFiles && fileToken(text, at);
    return file ? { kind: "file", ...file } : undefined;
  };
  const token = activeToken(shown.text, cursor);
  const tokenKey = token && keyOf(token, shown.text);
  const menuOpen = token !== undefined && tokenKey !== dismissedToken;
  const menu = menuOpen ? buildMenu(token, shown, { skills, files, agents, profiles }) : undefined;
  const matches = menu?.items ?? [];
  const active = Math.min(activeIndex, matches.length - 1);
  const fileFolder = menuOpen && token.kind === "file" ? token.folder : undefined;
  const hasFolderListing = fileFolder !== undefined && files?.[fileFolder] !== undefined;
  const requestedFolder = useRef<string>(undefined);

  const moveCursor = (text: string, at: number) => {
    setCursor(at);
    if (!activeToken(text, at)) setDismissedToken(undefined);
  };

  const latest = useRef({ onListFiles, onDraftChange, moveCursor });
  useLayoutEffect(() => {
    latest.current = { onListFiles, onDraftChange, moveCursor };
  });

  useEffect(() => {
    latest.current.onDraftChange?.(promptOf(draft));
  }, [draft]);

  useEffect(() => {
    if (fileFolder === undefined) {
      requestedFolder.current = undefined;
      return;
    }
    if (requestedFolder.current === fileFolder && hasFolderListing) return;
    requestedFolder.current = fileFolder;
    latest.current.onListFiles?.(fileFolder);
  }, [fileFolder, hasFolderListing]);

  useLayoutEffect(() => {
    const element = editor.current;
    if (!element) return;
    if (!sameDraft(readDraft(element), shown)) {
      renderDraft(element, shown, {
        file: fileIcon.current?.firstChild ?? null,
        agent: agentIcon.current?.firstChild ?? null,
      });
    }
    if (pendingCursor.current !== undefined) {
      element.focus();
      selectOffset(element, pendingCursor.current);
      setCursor(pendingCursor.current);
      pendingCursor.current = undefined;
    }
  }, [shown]);

  useEffect(() => {
    const update = () => {
      const element = editor.current;
      if (!element || document.activeElement !== element) return;
      const range = selectedRange(element);
      if (range) latest.current.moveCursor(readDraft(element).text, range.end);
    };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, []);

  useLayoutEffect(() => {
    if (menuOpen) document.getElementById(`${menuId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [menuOpen, active, menuId]);

  const submit = () => {
    if (!canSend || !onSend(prompt)) return;
    setSentDraft(shown);
    setDraft(emptyDraft);
    setRecalled(undefined);
  };

  const edit = (next: Draft, at: number) => {
    if (submission !== undefined) onDiscardSubmission();
    setDraft(next);
    setRecalled(undefined);
    setActiveIndex(0);
    moveCursor(next.text, at);
  };

  const apply = ({ draft: next, cursor: at }: Insertion) => {
    pendingCursor.current = at;
    edit(next, at);
  };

  const replaceSelection = (text: string) => {
    const element = editor.current;
    if (!element || awaitingServer) return;
    const range = selectedRange(element) ?? { start: shown.text.length, end: shown.text.length };
    apply({ draft: replaceRange(shown, range.start, range.end, text), cursor: range.start + text.length });
  };

  const recall = (step: -1 | 1) => {
    const range = editor.current && selectedRange(editor.current);
    if (!range || awaitingServer || (shown.text !== "" && recalled === undefined)) return false;
    const pastEdge = step === -1 ? shown.text.slice(0, range.start) : shown.text.slice(range.end);
    if (pastEdge.includes("\n")) return false;
    const next = recallPrompt(previousPrompts, recalled, step);
    if (!next) return false;
    const recalledDraft = draftFromPrompt(next.prompt);
    const at = recalledDraft.text.length;
    apply({ draft: recalledDraft, cursor: at });
    setRecalled(next.index < previousPrompts.length ? next.index : undefined);
    const recalledToken = activeToken(recalledDraft.text, at);
    if (recalledToken) setDismissedToken(keyOf(recalledToken, recalledDraft.text));
    return true;
  };

  const pick = (index: number) => {
    if (menu) apply(menu.insert(index));
  };

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const choosing = matches.length > 0 && !event.shiftKey && !event.nativeEvent.isComposing;
    if (event.key === "Escape") setDismissedToken(tokenKey);
    else if (choosing && event.key === "ArrowDown") setActiveIndex((active + 1) % matches.length);
    else if (choosing && event.key === "ArrowUp") setActiveIndex((active - 1 + matches.length) % matches.length);
    else if (choosing && (event.key === "Enter" || event.key === "Tab")) pick(active);
    else return false;
    event.preventDefault();
    return true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (menuOpen && onMenuKey(event)) return;
    if (event.nativeEvent.isComposing) return;
    const modified = event.shiftKey || event.altKey || event.metaKey || event.ctrlKey;
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : undefined;
    if (step && !modified && recall(step)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) replaceSelection("\n");
      else submit();
      return;
    }
    const deletes = event.key === "Backspace" || event.key === "Delete";
    if (!deletes || event.altKey || event.metaKey || event.ctrlKey || awaitingServer) return;
    const range = editor.current && selectedRange(editor.current);
    if (!range || range.start !== range.end) return;
    const at = event.key === "Backspace" ? range.start - 1 : range.start;
    if (shown.text[at] !== chipMark) return;
    event.preventDefault();
    apply({ draft: replaceRange(shown, at, at + 1, ""), cursor: at });
  };

  const onCopy = (event: ClipboardEvent<HTMLDivElement>, cut: boolean) => {
    const range = editor.current && selectedRange(editor.current);
    if (!range || range.start === range.end) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", promptOf(sliceDraft(shown, range.start, range.end)));
    if (cut && !awaitingServer) apply({ draft: replaceRange(shown, range.start, range.end, ""), cursor: range.start });
  };

  return (
    <form
      className="relative mx-auto w-full max-w-3xl px-4 pt-2 pb-5 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-10 before:bg-linear-to-t before:from-surface before:to-transparent sm:px-6 sm:pb-7"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="relative rounded-[22px] border border-outline bg-surface p-3 shadow-composer focus-within:border-muted">
        {menu && (
          <SuggestionMenu id={menuId} menu={menu} active={active} onHover={setActiveIndex} onPick={pick} />
        )}
        <div className="relative">
          {shown.text === "" && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-1.5 top-1 truncate text-base leading-6 text-muted sm:text-[15px]"
            >
              {placeholder}
            </span>
          )}
          <div
            ref={editor}
            role="textbox"
            tabIndex={0}
            aria-label="Message"
            aria-multiline="true"
            aria-placeholder={placeholder}
            aria-readonly={awaitingServer || undefined}
            aria-autocomplete="list"
            aria-controls={menuOpen ? menuId : undefined}
            aria-expanded={menuOpen}
            aria-activedescendant={menuOpen && matches.length > 0 ? `${menuId}-${active}` : undefined}
            contentEditable={awaitingServer ? false : "plaintext-only"}
            onInput={({ currentTarget }) => {
              const next = readDraft(currentTarget);
              edit(next, selectedRange(currentTarget)?.end ?? next.text.length);
            }}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              event.preventDefault();
              replaceSelection(withoutChipMarks(event.clipboardData.getData("text/plain")).replace(/\r\n?/g, "\n"));
            }}
            onCopy={(event) => onCopy(event, false)}
            onCut={(event) => onCopy(event, true)}
            onDrop={(event) => event.preventDefault()}
            className="block min-h-8 max-h-[28dvh] w-full overflow-y-auto whitespace-pre-wrap wrap-break-word px-1.5 py-1 text-base leading-6 outline-none sm:min-h-14 sm:text-[15px]"
          />
          <span ref={fileIcon} hidden>
            <File size={14} className="shrink-0 text-muted" />
          </span>
          <span ref={agentIcon} hidden>
            <Bot size={14} className="shrink-0 text-muted" />
          </span>
        </div>
        <div className="@container mt-2 flex items-center gap-2 pl-1.5">
          <AgentLogo agent={agent} size={18} />
          <div className="mr-auto flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-muted sm:text-[13px]" title={profile}>
            <span className="sr-only">{profile}</span>
            <span className="wrap-anywhere">{selection}</span>
          </div>
          <span className="mr-1 hidden shrink-0 text-xs text-muted @lg:block">
            {running ? "Sent when this turn ends" : "Shift + Enter for a new line"}
          </span>
          {running && (
            <Button
              className="flex h-9 shrink-0 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-surface data-disabled:opacity-40"
              isDisabled={!connected}
              onPress={onStop}
            >
              <Square size={12} fill="currentColor" />Stop
            </Button>
          )}
          <Button
            type="submit"
            aria-label={running ? "Queue message" : "Send message"}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-surface transition data-hovered:brightness-90 data-disabled:opacity-50"
            isDisabled={!canSend}
          >
            <ArrowUp size={21} strokeWidth={2.25} />
          </Button>
        </div>
      </div>
    </form>
  );
}

function keyOf(token: ActiveToken, text: string): string {
  return `${token.kind}:${"start" in token ? token.start : 0}:${text.slice(0, token.end)}`;
}

function buildMenu(
  token: ActiveToken,
  draft: Draft,
  { skills, files, agents = [], profiles = [] }: Pick<MessageInputProps, "skills" | "files" | "agents" | "profiles">,
): Menu {
  if (token.kind === "agent") {
    const found = matchByName(agents, token.query);
    return {
      label: "Agents",
      items: found.map((agent) => ({
        key: agent.id,
        label: `#${agent.name}`,
        description: agent.description,
        setup: agentSetup(agent, profiles),
      })),
      empty: "No agents found.",
      insert: (index) => insertAgent(draft, token, found[index]!),
    };
  }
  if (token.kind === "skill") {
    const found = matchingSkills(skills?.list ?? [], token.query);
    return {
      label: "Skills",
      items: found.map(({ name, invocation, description }) => ({ key: name, label: invocation.trim(), description })),
      empty: skills?.unavailable ? "Skills could not be listed for this agent." : "No skills found.",
      insert: (index) => {
        const inserted = insertSkill(draft.text, token, found[index]!);
        return { draft: { ...draft, text: inserted.text }, cursor: inserted.cursor };
      },
    };
  }
  const listing = files?.[token.folder];
  const found = matchingEntries(listing?.entries ?? [], token.filter);
  return {
    label: "Files",
    items: found.map(({ name, kind }) => ({ key: name, label: kind === "folder" ? `${name}/` : name, icon: kind })),
    empty: listing === undefined ? "Loading…" : (listing.unavailable ?? "No files found."),
    note: listing?.truncated && "Only the first part of this folder is listed. Type to narrow it down.",
    insert: (index) => insertEntry(draft, token, found[index]!),
  };
}

type SuggestionMenuProps = {
  id: string;
  menu: Menu;
  active: number;
  onHover(index: number): void;
  onPick(index: number): void;
};

function SuggestionMenu({ id, menu, active, onHover, onPick }: SuggestionMenuProps) {
  if (menu.items.length === 0) {
    return (
      <p role="status" className="absolute inset-x-0 bottom-full z-20 mb-2 rounded-2xl border border-outline bg-surface px-4 py-3 text-sm text-muted shadow-lg">
        {menu.empty}
      </p>
    );
  }
  return (
    <div className="absolute inset-x-0 bottom-full z-20 mb-2 flex max-h-72 flex-col rounded-2xl border border-outline bg-surface p-1 shadow-lg">
      <ul id={id} role="listbox" aria-label={menu.label} className="min-h-0 overflow-y-auto">
        {menu.items.map((item, index) => (
          <li
            key={item.key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === active}
            className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 aria-selected:bg-soft"
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => index !== active && onHover(index)}
            onClick={() => onPick(index)}
          >
            {item.icon === "folder" && <Folder size={15} className="shrink-0 text-muted" aria-hidden />}
            {item.icon === "file" && <File size={15} className="shrink-0 text-muted" aria-hidden />}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5 text-sm">
                <span className={`truncate font-medium ${item.setup ? "max-w-3/4 shrink-0" : ""}`}>{item.label}</span>
                {item.setup && <Setup {...item.setup} />}
              </div>
              {item.description && <div className="truncate text-xs text-muted">{item.description}</div>}
            </div>
          </li>
        ))}
      </ul>
      {menu.note && <p className="px-3 pt-1 pb-1.5 text-xs text-muted">{menu.note}</p>}
    </div>
  );
}

function Setup({ profile, selection }: AgentSetup) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
      {profile && <AgentLogo agent={profile.agent} size={15} />}
      {profile && <span className="sr-only">{profile.label}</span>}
      <span className="truncate" title={selection}>{selection}</span>
    </span>
  );
}
