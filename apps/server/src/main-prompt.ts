import type { AgentAdapter } from "@urakle/adapters";
import type { Chat, Profile, PromptOrigin } from "@urakle/protocol";
import type { Store } from "@urakle/store";
import { agentNote, mentionsAgent, type AgentHelper } from "./agent-note.ts";
import { promptSizeProblem } from "./prompt-size.ts";
import { RequestError } from "./request-error.ts";
import type { SkillDiscovery } from "./skills.ts";
import { sizeOf } from "./task-result.ts";
import type { Tasks } from "./tasks.ts";
import { textHash } from "./text-hash.ts";

export type MainPrompt = {
  prompt: string;
  sentPrompt: string;
  requestId?: string;
  origin?: PromptOrigin;
  markReceived(): void;
};

export type MainPromptOptions = {
  store: Store;
  profiles: Profile[];
  skills?: SkillDiscovery;
  helper?: AgentHelper;
  tasks: Pick<Tasks, "uncollected">;
  adapterOf(chat: Chat): AgentAdapter | undefined;
  reportProblem(chatId: string, error: unknown): void;
};

export type MainPrompts = {
  forMessage(chat: Chat, prompt: string, requestId: string): MainPrompt;
  forResults(chat: Chat): MainPrompt | undefined;
  requireSendable(chat: Chat, prompt: string): void;
};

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
    forMessage(chat, prompt, requestId) {
      const kind = promptKind(chat, prompt);
      const note = noteForMessage(chat, prompt);
      requireSendable(chat.id, joined([prompt, note]), adapterOf(chat));
      const room = maxBytesWithResults - sizeOf(attachedResults("")) - sizeOf(prompt + (note ?? ""));
      const results = kind === "text" ? tasks.uncollected(chat.id, "message", room) : undefined;
      const attachment = results && attachedResults(results.text);
      return {
        prompt,
        sentPrompt: joined([prompt, attachment, note]),
        requestId,
        markReceived() {
          results?.collect();
          if (kind === "text") rememberNote(chat.id, note);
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
    requireSendable: (chat, prompt) =>
      requireSendable(chat.id, joined([prompt, noteForMessage(chat, prompt)]), adapterOf(chat)),
  };

  function noteForMessage(chat: Chat, prompt: string): string | undefined {
    const needsNote = promptKind(chat, prompt) !== "command" || mentionsAgent(prompt, store.listAgents());
    return needsNote ? noteFor(chat, prompt) : undefined;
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
    const profile = profiles.find(({ id }) => id === chat.profileId);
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
