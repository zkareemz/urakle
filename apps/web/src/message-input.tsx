import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ArrowUp, Square } from "lucide-react";
import { maxImagesPerMessage } from "@urakle/protocol";
import { agentToken } from "./agent-menu.ts";
import type { Submission } from "./chat-state.ts";
import { readDraft, renderDraft, selectOffset, selectedRange, showsChips } from "./editor-dom.ts";
import { fileToken } from "./file-menu.ts";
import { ImageStrip } from "./image-strip.tsx";
import { MentionChip } from "./mention-chip.tsx";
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
import { attachedImages, outgoingMessage, type OutgoingMessage } from "./outgoing-message.ts";
import { pastedImages, uploadImage } from "./pasted-image.ts";
import { recallPrompt } from "./prompt-history.ts";
import { skillToken } from "./skill-menu.ts";
import { buildMenu, keyOf, SuggestionMenu, type ActiveToken, type Insertion, type MenuSources } from "./suggestion-menu.tsx";
import { ActionButton } from "./ui.tsx";

export type InputDraft = { initial?: OutgoingMessage; onChange?(message: OutgoingMessage): void };

type MessageInputProps = {
  choice: ReactNode;
  placeholder?: string;
  hint?: string;
  running?: boolean;
  enabled: boolean;
  autoFocus?: boolean;
  draft?: InputDraft;
  previousPrompts?: readonly string[];
  submission: Submission | undefined;
  sources: MenuSources & { place?: string; onListSkills?(): void; onListFiles?(folder: string): void };
  onSend(message: OutgoingMessage): boolean;
  onDiscardSubmission(): void;
  onStop?(): void;
};

export function MessageInput({
  choice,
  placeholder = "Write a follow-up",
  hint,
  running = false,
  enabled,
  autoFocus = false,
  draft: { initial: initialDraft, onChange: onDraftChange } = {},
  previousPrompts = [],
  submission,
  sources: { skills, files, agents = [], profiles = [], place, onListSkills, onListFiles },
  onSend,
  onDiscardSubmission,
  onStop,
}: MessageInputProps) {
  const [draft, setDraft] = useState(() => draftFromPrompt(initialDraft?.prompt ?? ""));
  const [images, setImages] = useState(() => attachedImages(initialDraft?.images));
  const [imageProblem, setImageProblem] = useState<string>();
  const [sentDraft, setSentDraft] = useState<Draft>();
  const [cursor, setCursor] = useState(draft.text.length);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedToken, setDismissedToken] = useState<string>();
  const [recalled, setRecalled] = useState<number>();
  const editor = useRef<HTMLDivElement>(null);
  const chipTemplates = useRef<HTMLDivElement>(null);
  const pendingCursor = useRef<number | undefined>(autoFocus ? draft.text.length : undefined);
  const menuId = useId();
  const submittedPrompt = submission?.prompt;
  const shown = useMemo(() => {
    if (submittedPrompt === undefined) return draft;
    return sentDraft && promptOf(sentDraft) === submittedPrompt ? sentDraft : draftFromPrompt(submittedPrompt);
  }, [draft, sentDraft, submittedPrompt]);
  const prompt = promptOf(shown);
  const shownImages = submission === undefined ? images : attachedImages(submission.images);
  const awaitingServer = submission !== undefined && submission.status !== "not-sent";
  const isAddingImages = shownImages.some(({ name }) => name === undefined);
  const hasText = prompt.trim() !== "";
  const canSend = enabled && !awaitingServer && !isAddingImages && hasText;
  const usualHint = hint ?? (running ? "Sent when this turn ends" : "Shift + Enter for a new line");
  const shownHint = shownImages.length > 0 && !hasText && !hint ? "Add a message to send" : usualHint;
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
  const requestedListing = useRef<string>(undefined);
  const skillMenuOpen = menuOpen && token.kind === "skill";
  const hasSkills = skills !== undefined && !skills.loading;
  const requestedSkills = useRef<string>(undefined);

  const moveCursor = (text: string, at: number) => {
    setCursor(at);
    if (!activeToken(text, at)) setDismissedToken(undefined);
  };

  const latest = useRef({ onListSkills, onListFiles, onDraftChange, moveCursor });
  useLayoutEffect(() => {
    latest.current = { onListSkills, onListFiles, onDraftChange, moveCursor };
  });

  useEffect(() => {
    latest.current.onDraftChange?.(outgoingMessage(promptOf(draft), images));
  }, [draft, images]);

  useEffect(() => {
    if (fileFolder === undefined) {
      requestedListing.current = undefined;
      return;
    }
    const wanted = `${place}\n${fileFolder}`;
    if (!enabled || (requestedListing.current === wanted && hasFolderListing)) return;
    requestedListing.current = wanted;
    latest.current.onListFiles?.(fileFolder);
  }, [enabled, place, fileFolder, hasFolderListing]);

  useEffect(() => {
    if (!enabled || !skillMenuOpen || (requestedSkills.current === place && hasSkills)) return;
    requestedSkills.current = place;
    latest.current.onListSkills?.();
  }, [enabled, place, skillMenuOpen, hasSkills]);

  useLayoutEffect(() => {
    const element = editor.current;
    if (!element) return;
    const chips = Array.from(chipTemplates.current?.children ?? []);
    if (!sameDraft(readDraft(element), shown)) renderDraft(element, shown, chips);
    else if (!showsChips(element, chips)) {
      const range = document.activeElement === element ? selectedRange(element) : undefined;
      renderDraft(element, shown, chips);
      if (range) selectOffset(element, range.end);
    }
    if (pendingCursor.current !== undefined) {
      element.focus();
      selectOffset(element, pendingCursor.current);
      setCursor(pendingCursor.current);
      pendingCursor.current = undefined;
    }
  }, [shown, skills, agents, profiles]);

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
    if (!canSend || !onSend(outgoingMessage(prompt, shownImages))) return;
    setSentDraft(shown);
    setDraft(emptyDraft);
    setImages([]);
    setImageProblem(undefined);
    setRecalled(undefined);
  };

  const takeBackSubmission = () => {
    if (submission === undefined) return;
    onDiscardSubmission();
    setDraft(shown);
    setImages(shownImages);
  };

  const attachImages = (files: File[]) => {
    if (awaitingServer) return;
    const room = maxImagesPerMessage - shownImages.length;
    takeBackSubmission();
    setImageProblem(files.length > room ? `A message can have at most ${maxImagesPerMessage} images.` : undefined);
    for (const file of files.slice(0, room)) {
      const key = crypto.randomUUID();
      setImages((current) => [...current, { key }]);
      uploadImage(file).then(
        (name) => setImages((current) => current.map((image) => (image.key === key ? { key, name } : image))),
        (error: unknown) => {
          setImages((current) => current.filter((image) => image.key !== key));
          setImageProblem(error instanceof Error ? error.message : String(error));
        },
      );
    }
  };

  const removeImage = (key: string) => {
    takeBackSubmission();
    setImages((current) => current.filter((image) => image.key !== key));
    setImageProblem(undefined);
    editor.current?.focus();
  };

  const edit = (next: Draft, at: number) => {
    takeBackSubmission();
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
      className="relative mx-auto w-full max-w-[49rem] px-2 pt-2 pb-3 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-10 before:bg-linear-to-t before:from-surface before:to-transparent sm:px-4 sm:pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="relative z-20 rounded-[22px] bg-soft p-3 [view-transition-name:message-box]">
        {menu && (
          <SuggestionMenu id={menuId} menu={menu} active={active} onHover={setActiveIndex} onPick={pick} />
        )}
        <ImageStrip images={shownImages} className="px-1.5 pt-1 pb-2" onRemove={awaitingServer ? undefined : removeImage} />
        {imageProblem && <p role="alert" className="px-1.5 pb-1.5 text-[13px] text-danger">{imageProblem}</p>}
        <div className="relative">
          {shown.text === "" && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-1.5 top-1 truncate text-base leading-6 text-faint sm:text-[15px]"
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
              const pasted = pastedImages(event.clipboardData);
              if (pasted.length > 0) return attachImages(pasted);
              replaceSelection(withoutChipMarks(event.clipboardData.getData("text/plain")).replace(/\r\n?/g, "\n"));
            }}
            onCopy={(event) => onCopy(event, false)}
            onCut={(event) => onCopy(event, true)}
            onDrop={(event) => event.preventDefault()}
            className="block min-h-8 max-h-[28dvh] w-full overflow-y-auto whitespace-pre-wrap wrap-break-word px-1.5 py-1 text-base leading-6 outline-none sm:min-h-14 sm:text-[15px] [&_[data-chip]]:select-none"
          />
          <div ref={chipTemplates} hidden>
            {shown.chips.map((chip, index) => (
              <MentionChip key={index} chip={chip} skills={skills?.list} agents={agents} profiles={profiles} />
            ))}
          </div>
        </div>
        <div className="@container mt-2 flex items-center gap-2 pl-1.5">
          <span className="hidden shrink-0 text-[13px] text-faint @lg:block">
            {shownHint}
          </span>
          <div className="ml-auto flex min-w-0 items-center text-sm">{choice}</div>
          {running && (
            <ActionButton variant="round" aria-label="Stop" isDisabled={!enabled} onPress={onStop}>
              <Square size={12} fill="currentColor" />
            </ActionButton>
          )}
          <ActionButton
            variant="send"
            type="submit"
            aria-label={running ? "Queue message" : "Send message"}
            isDisabled={!canSend}
          >
            <ArrowUp size={20} strokeWidth={2.25} />
          </ActionButton>
        </div>
      </div>
    </form>
  );
}
