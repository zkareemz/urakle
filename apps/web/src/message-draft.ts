export const chipMark = "\uFFFC";

export type Chip = { kind: "file" | "agent" | "skill"; value: string };

export type Draft = { text: string; chips: Chip[] };

export const emptyDraft: Draft = { text: "", chips: [] };

const quotedMention = /(^|\s)@"([^"\n]+)"/g;

export function mentionOf({ kind, value }: Chip): string {
  if (kind === "skill") return value;
  if (kind === "agent") return `#${value}`;
  return /\s/.test(value) ? `@"${value}"` : `@${value}`;
}

export function promptOf(draft: Draft): string {
  let next = 0;
  return draft.text.replaceAll(chipMark, () => {
    const chip = draft.chips[next++];
    return chip ? mentionOf(chip) : "";
  });
}

export function draftFromPrompt(prompt: string): Draft {
  const chips: Chip[] = [];
  const text = withoutChipMarks(prompt).replace(quotedMention, (_, before: string, path: string) => {
    chips.push({ kind: "file", value: path });
    return before + chipMark;
  });
  return { text, chips };
}

export function withoutChipMarks(text: string): string {
  return text.replaceAll(chipMark, "");
}

export function replaceRange(draft: Draft, start: number, end: number, text: string, chips: Chip[] = []): Draft {
  const chipsBefore = chipsIn(draft.text.slice(0, start));
  const chipsRemoved = chipsIn(draft.text.slice(start, end));
  return {
    text: draft.text.slice(0, start) + text + draft.text.slice(end),
    chips: [...draft.chips.slice(0, chipsBefore), ...chips, ...draft.chips.slice(chipsBefore + chipsRemoved)],
  };
}

export function sliceDraft(draft: Draft, start: number, end: number): Draft {
  const chipsBefore = chipsIn(draft.text.slice(0, start));
  const text = draft.text.slice(start, end);
  return { text, chips: draft.chips.slice(chipsBefore, chipsBefore + chipsIn(text)) };
}

export function sameDraft(a: Draft, b: Draft): boolean {
  return a.text === b.text && a.chips.length === b.chips.length &&
    a.chips.every(({ kind, value }, index) => kind === b.chips[index]?.kind && value === b.chips[index]?.value);
}

function chipsIn(text: string): number {
  return text.split(chipMark).length - 1;
}
