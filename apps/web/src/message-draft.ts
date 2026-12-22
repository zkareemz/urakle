export const chipMark = "\uFFFC";

export type Draft = { text: string; files: string[] };

export const emptyDraft: Draft = { text: "", files: [] };

const quotedMention = /(^|\s)@"([^"\n]+)"/g;

export function mentionOf(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

export function promptOf(draft: Draft): string {
  let next = 0;
  return draft.text.replaceAll(chipMark, () => mentionOf(draft.files[next++] ?? ""));
}

export function draftFromPrompt(prompt: string): Draft {
  const files: string[] = [];
  const text = withoutChipMarks(prompt).replace(quotedMention, (_, before: string, path: string) => {
    files.push(path);
    return before + chipMark;
  });
  return { text, files };
}

export function withoutChipMarks(text: string): string {
  return text.replaceAll(chipMark, "");
}

export function replaceRange(draft: Draft, start: number, end: number, text: string, files: string[] = []): Draft {
  const chipsBefore = chipsIn(draft.text.slice(0, start));
  const chipsRemoved = chipsIn(draft.text.slice(start, end));
  return {
    text: draft.text.slice(0, start) + text + draft.text.slice(end),
    files: [...draft.files.slice(0, chipsBefore), ...files, ...draft.files.slice(chipsBefore + chipsRemoved)],
  };
}

export function sliceDraft(draft: Draft, start: number, end: number): Draft {
  const chipsBefore = chipsIn(draft.text.slice(0, start));
  const text = draft.text.slice(start, end);
  return { text, files: draft.files.slice(chipsBefore, chipsBefore + chipsIn(text)) };
}

export function sameDraft(a: Draft, b: Draft): boolean {
  return a.text === b.text && a.files.length === b.files.length && a.files.every((path, index) => path === b.files[index]);
}

function chipsIn(text: string): number {
  return text.split(chipMark).length - 1;
}
