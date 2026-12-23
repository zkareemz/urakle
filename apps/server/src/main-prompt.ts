import type { AgentAdapter } from "@urakle/adapters";
import type { Chat, PromptOrigin, QueuedMessage } from "@urakle/protocol";
import type { Store } from "@urakle/store";
import { agentNote, imageNote, mentionsAgent, type AgentHelper } from "./agent-note.ts";
import type { Profiles } from "./profiles.ts";
import { promptSizeProblem } from "./prompt-size.ts";
import { RequestError } from "./request-error.ts";
import type { SkillDiscovery } from "./skills.ts";
import { sizeOf } from "./task-result.ts";
import type { Tasks } from "./tasks.ts";
import { textHash } from "./text-hash.ts";

export type NewMessage = Pick<QueuedMessage, "requestId" | "prompt" | "images">;

export type MainPrompt = {
  prompt: string;
  sentPrompt: string;
  images?: string[];
  requestId?: string;
  origin?: PromptOrigin;
  markReceived(): void;
};

export type MainPromptOptions = {
  store: Store;
  profiles: Pick<Profiles, "find">;
  skills?: SkillDiscovery;
  helper?: AgentHelper;
  tasks: Pick<Tasks, "uncollected">;
  adapterOf(chat: Chat): AgentAdapter | undefined;
  reportProblem(chatId: string, error: unknown): void;
};

export type MainPrompts = {
  forMessage(chat: Chat, message: NewMessage): MainPrompt;
  forResults(chat: Chat): MainPrompt | undefined;
  requireSendable(chat: Chat, message: NewMessage): void;
};

type Notes = { agents?: string; images?: string };

const maxBytesWithResults = 120_000;

export function createMainPrompts({
  store,
  profiles,
  skills,
  helper,
  tasks,
  adapterOf,
  reportProblem,
}: MainPromptOptions): MainPrompts {
  return {
    forMessage(chat, message) {
      const { prompt, images, requestId } = message;
      const kind = promptKind(chat, prompt);
      const notes = notesForMessage(chat, message);
      const withoutResults = joined([prompt, notes.agents, notes.images]);
      requireSendable(chat.id, withoutResults, adapterOf(chat));
      const room = maxBytesWithResults - sizeOf(attachedResults("")) - sizeOf(withoutResults);
      const results = kind === "text" ? tasks.uncollected(chat.id, "message", room) : undefined;
      const attachment = results && attachedResults(results.text);
      return {
        prompt,
        sentPrompt: joined([prompt, attachment, notes.agents, notes.images]),
        images,
        requestId,
        markReceived() {
          results?.collect();
          if (kind === "text") rememberNote(chat.id, notes.agents);
        },
      };
    },
    forResults(chat) {
      const note = noteFor(chat, "");
      const room = maxBytesWithResults - sizeOf(continuation("")) - sizeOf(note ?? "");
      const results = tasks.uncollected(chat.id, "automatic-turn", room);
      if (results === undefined) return undefined;
      const prompt = continuation(results.text);
      return {
        prompt,
        sentPrompt: joined([prompt, note]),
        origin: "task-results",
        markReceived() {
          results.collect();
          rememberNote(chat.id, note);
        },
      };
    },
    requireSendable(chat, message) {
      const notes = notesForMessage(chat, message);
      requireSendable(chat.id, joined([message.prompt, notes.agents, notes.images]), adapterOf(chat));
    },
  };

  function notesForMessage(chat: Chat, { prompt, images = [] }: NewMessage): Notes {
    const agents = helper === undefined ? [] : store.listAgents();
    const needsNotes = promptKind(chat, prompt) !== "command" || mentionsAgent(prompt, agents);
    if (!needsNotes || agents.length === 0) return {};
    return { agents: noteFor(chat, prompt), images: images.length > 0 ? imageNote(images) : undefined };
  }

  function noteFor(chat: Chat, prompt: string): string | undefined {
    const agents = helper === undefined ? [] : store.listAgents();
    if (helper === undefined || agents.length === 0) return undefined;
    const note = agentNote(agents, helper.command(chat.id));
    const isKnown = chat.sessionId !== undefined && store.getNoteHash(chat.id) === textHash(note);
    return isKnown && !mentionsAgent(prompt, agents) ? undefined : note;
  }

  function rememberNote(chatId: string, note: string | undefined) {
    if (note === undefined) return;
    try {
      store.setNoteHash(chatId, textHash(note));
    } catch (error) {
      reportProblem(chatId, error);
    }
  }

  function promptKind(chat: Chat, prompt: string): "text" | "command" | "unknown-command" {
    const command = adapterOf(chat)?.leadingCommand?.(prompt);
    const profile = profiles.find(chat.profileId);
    if (command === undefined || profile === undefined) return "text";
    const known = skills?.cached(profile, chat.workingFolder);
    if (known === undefined) return "unknown-command";
    return known.some(({ invocation }) => invocation.trim() === command) ? "text" : "command";
  }
}

export function requireSendable(chatId: string, text: string, adapter: AgentAdapter | undefined): void {
  const problem = adapter && promptSizeProblem(text, adapter.maxPromptBytes);
  if (problem !== undefined) throw new RequestError(problem, chatId);
}

function joined(parts: (string | undefined)[]): string {
  return parts.filter((part) => part !== undefined).join("\n\n");
}

function attachedResults(text: string): string {
  return `<urakle-task-results>\n${text}\n</urakle-task-results>`;
}

function continuation(results: string): string {
  return (
    `The agents you gave tasks to have finished after your last reply. These are their results:\n\n${results}\n\n` +
    "Continue with what you were asked to do."
  );
}
