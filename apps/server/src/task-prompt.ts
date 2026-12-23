import type { NamedAgent } from "@urakle/protocol";
import { textHash } from "./text-hash.ts";

export type TaskPrompt = { text: string; briefing: string };

const replyAdvice =
  "Another agent gave you this task. It receives only your last message, so put everything it needs to know in there. " +
  "If you made image files, name their full paths. " +
  "If you cannot go on without an answer, ask your question as your last message. The answer comes as your next task.";

export function taskPrompt(
  agent: NamedAgent | undefined,
  task: string,
  lastBriefing: string | undefined,
  startsWithCommand: boolean,
): TaskPrompt {
  const instructions = agent?.instructions;
  const current = textHash(instructions ?? "");
  const isKnown = lastBriefing !== undefined && (agent === undefined || lastBriefing === current);
  if (isKnown) return { text: task, briefing: lastBriefing };
  const parts = lastBriefing === undefined ? [instructions, replyAdvice, task] : [changeNotice(instructions), task];
  const given = parts.filter((part) => part !== undefined);
  return { text: (startsWithCommand ? given.reverse() : given).join("\n\n"), briefing: current };
}

function changeNotice(instructions: string | undefined): string {
  if (instructions === undefined) return "The user removed your earlier instructions. They no longer apply.";
  return `The user changed your instructions. These replace the earlier ones:\n${instructions}`;
}
