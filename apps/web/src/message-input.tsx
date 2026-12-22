import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button, TextArea, TextField } from "react-aria-components";
import type { AgentKind, AgentSkill } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import type { ChatSkills, Submission } from "./chat-state.ts";
import { insertSkill, matchingSkills, skillToken } from "./skill-menu.ts";

type MessageInputProps = {
  agent?: AgentKind;
  profile: string;
  running: boolean;
  connected: boolean;
  initialDraft?: string;
  selection: string;
  submission: Submission | undefined;
  skills?: ChatSkills;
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
  selection,
  submission,
  skills,
  onSend,
  onDiscardSubmission,
  onStop,
}: MessageInputProps) {
  const [draft, setDraft] = useState(initialDraft ?? "");
  const [cursor, setCursor] = useState(initialDraft?.length ?? 0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedToken, setDismissedToken] = useState<string>();
  const textArea = useRef<HTMLTextAreaElement>(null);
  const pendingCursor = useRef<number>(undefined);
  const menuId = useId();
  const prompt = submission?.prompt ?? draft;
  const awaitingServer = submission !== undefined && submission.status !== "not-sent";
  const canSend = connected && !running && !awaitingServer && prompt.trim() !== "";
  const token = skills && !awaitingServer ? skillToken(prompt, cursor) : undefined;
  const tokenText = token && prompt.slice(0, token.end);
  const menuOpen = token !== undefined && tokenText !== dismissedToken;
  const matches = menuOpen && skills ? matchingSkills(skills.list, token.query) : [];
  const active = Math.min(activeIndex, matches.length - 1);

  useLayoutEffect(() => {
    const element = textArea.current;
    if (element && pendingCursor.current !== undefined) {
      element.focus();
      element.setSelectionRange(pendingCursor.current, pendingCursor.current);
      setCursor(pendingCursor.current);
      pendingCursor.current = undefined;
    }
  }, [prompt]);

  useLayoutEffect(() => {
    if (menuOpen) document.getElementById(`${menuId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [menuOpen, active, menuId]);

  const submit = () => {
    if (canSend && onSend(prompt)) setDraft("");
  };

  const edit = (text: string) => {
    if (submission !== undefined) onDiscardSubmission();
    setDraft(text);
    setActiveIndex(0);
    if (!text.startsWith("/")) setDismissedToken(undefined);
    setCursor(textArea.current?.selectionStart ?? text.length);
  };

  const pick = (skill: AgentSkill) => {
    if (!token) return;
    const inserted = insertSkill(prompt, token, skill);
    pendingCursor.current = inserted.cursor;
    edit(inserted.text);
  };

  const onMenuKey = (event: KeyboardEvent<HTMLFormElement>) => {
    const choosing = matches.length > 0 && !event.shiftKey && !event.nativeEvent.isComposing;
    if (event.key === "Escape") setDismissedToken(tokenText);
    else if (choosing && event.key === "ArrowDown") setActiveIndex((active + 1) % matches.length);
    else if (choosing && event.key === "ArrowUp") setActiveIndex((active - 1 + matches.length) % matches.length);
    else if (choosing && (event.key === "Enter" || event.key === "Tab")) pick(matches[active]!);
    else return false;
    event.preventDefault();
    return true;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    if (menuOpen && onMenuKey(event)) return;
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form
      className="mx-auto w-full max-w-3xl px-4 pt-3 pb-5 sm:px-6 sm:pb-7"
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="relative rounded-[22px] border border-outline bg-surface p-3 shadow-composer focus-within:border-muted">
        {menuOpen && (
          <SkillMenu
            id={menuId}
            skills={matches}
            active={active}
            unavailable={skills?.unavailable}
            onHover={setActiveIndex}
            onPick={pick}
          />
        )}
        <TextField aria-label="Message" value={prompt} onChange={edit} isReadOnly={awaitingServer}>
          <TextArea
            ref={textArea}
            onSelect={({ currentTarget }) => setCursor(currentTarget.selectionStart)}
            aria-autocomplete="list"
            aria-controls={menuOpen ? menuId : undefined}
            aria-expanded={menuOpen}
            aria-activedescendant={menuOpen && matches.length > 0 ? `${menuId}-${active}` : undefined}
            className="block min-h-8 max-h-[28dvh] w-full resize-none field-sizing-content px-1.5 py-1 text-base leading-6 outline-none placeholder:text-muted sm:min-h-14 sm:text-[15px]"
            rows={1}
            placeholder={running ? "Write a follow-up…" : "Message the agent…"}
          />
        </TextField>
        <div className="@container mt-2 flex items-center gap-2 pl-1.5">
          <AgentLogo agent={agent} size={18} />
          <div className="mr-auto flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-muted sm:text-[13px]" title={profile}>
            <span className="sr-only">{profile}</span>
            <span className="wrap-anywhere">{selection}</span>
          </div>
          {running ? (
            <Button
              className="flex h-9 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-surface data-disabled:opacity-40"
              isDisabled={!connected}
              onPress={onStop}
            >
              <Square size={12} fill="currentColor" />Stop
            </Button>
          ) : (
            <>
              <span className="mr-1 hidden shrink-0 text-xs text-muted @lg:block">Shift + Enter for a new line</span>
              <Button
                type="submit"
                aria-label="Send message"
                className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-surface transition data-hovered:brightness-90 data-disabled:opacity-50"
                isDisabled={!canSend}
              >
                <ArrowUp size={21} strokeWidth={2.25} />
              </Button>
            </>
          )}
        </div>
      </div>
    </form>
  );
}

type SkillMenuProps = {
  id: string;
  skills: AgentSkill[];
  active: number;
  unavailable?: true;
  onHover(index: number): void;
  onPick(skill: AgentSkill): void;
};

function SkillMenu({ id, skills, active, unavailable, onHover, onPick }: SkillMenuProps) {
  if (skills.length === 0) {
    return (
      <p role="status" className="absolute inset-x-0 bottom-full mb-2 rounded-2xl border border-outline bg-surface px-4 py-3 text-sm text-muted shadow-lg">
        {unavailable ? "Skills could not be listed for this agent." : "No skills found."}
      </p>
    );
  }
  return (
    <ul
      id={id}
      role="listbox"
      aria-label="Skills"
      className="absolute inset-x-0 bottom-full mb-2 max-h-72 overflow-y-auto rounded-2xl border border-outline bg-surface p-1 shadow-lg"
    >
      {skills.map((skill, index) => (
        <li
          key={skill.name}
          id={`${id}-${index}`}
          role="option"
          aria-selected={index === active}
          className="cursor-pointer rounded-xl px-3 py-2 aria-selected:bg-soft"
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={() => index !== active && onHover(index)}
          onClick={() => onPick(skill)}
        >
          <div className="truncate text-sm font-medium">{skill.invocation.trim()}</div>
          {skill.description && <div className="truncate text-xs text-muted">{skill.description}</div>}
        </li>
      ))}
    </ul>
  );
}
