import type { AgentSkill, NamedAgent } from "@urakle/protocol";
import { chipMark, withoutChipMarks, type Chip, type Draft } from "./message-draft.ts";

const mention = /(?<=^|\s)@"([^"\n]+)"|(?<=^|\s)@([^\s"]+)|(?<![\w#])#([a-z][a-z0-9_-]*)/g;
const closingPunctuation = ".,;:!?)]}'’”";
const fileExtension = /\.[a-z]/i;

export function mentionsIn(
  prompt: string,
  skills: readonly AgentSkill[] = [],
  agents: readonly NamedAgent[] = [],
): Draft {
  const plainPrompt = withoutChipMarks(prompt);
  const [firstWord = ""] = /^\S*/.exec(plainPrompt) ?? [];
  const isSkill = skills.some(({ invocation }) => invocation.trimEnd() === firstWord);
  const chips: Chip[] = isSkill ? [{ kind: "skill", value: firstWord }] : [];
  const addChip = (chip: Chip) => {
    chips.push(chip);
    return chipMark;
  };
  const text = (isSkill ? plainPrompt.slice(firstWord.length) : plainPrompt).replace(
    mention,
    (found: string, quotedPath?: string, plainPath?: string, agentName?: string) => {
      if (quotedPath !== undefined) return addChip({ kind: "file", value: quotedPath });
      if (plainPath !== undefined) {
        const path = withoutClosingPunctuation(plainPath);
        return namesFile(path) ? addChip({ kind: "file", value: path }) + plainPath.slice(path.length) : found;
      }
      return agents.some(({ name }) => name === agentName) ? addChip({ kind: "agent", value: agentName! }) : found;
    },
  );
  return { text: (isSkill ? chipMark : "") + text, chips };
}

function withoutClosingPunctuation(path: string): string {
  let end = path.length;
  while (end > 0 && closingPunctuation.includes(path[end - 1]!)) end--;
  return path.slice(0, end);
}

function namesFile(path: string): boolean {
  return fileExtension.test(path.slice(path.lastIndexOf("/") + 1));
}
