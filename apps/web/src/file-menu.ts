import type { FolderEntry } from "@urakle/protocol";
import { chipMark, replaceRange, type Draft } from "./message-draft.ts";
import { matchByName } from "./name-match.ts";

export type FileToken = { start: number; end: number; folder: string; filter: string; quoted?: true };

const boundary = new RegExp(`[\\s${chipMark}]`);
const quotedBoundary = new RegExp(`["\\n${chipMark}]`);

export function fileToken(text: string, cursor: number): FileToken | undefined {
  return quotedFileToken(text, cursor) ?? plainFileToken(text, cursor);
}

function plainFileToken(text: string, cursor: number): FileToken | undefined {
  let start = cursor;
  while (start > 0 && !boundary.test(text[start - 1]!)) start--;
  if (text[start] !== "@" || cursor <= start) return undefined;
  let end = cursor;
  while (end < text.length && !boundary.test(text[end]!)) end++;
  return { start, end, ...splitQuery(text.slice(start + 1, end)) };
}

function quotedFileToken(text: string, cursor: number): FileToken | undefined {
  let open = cursor - 1;
  while (open > 0 && !quotedBoundary.test(text[open]!)) open--;
  const start = open - 1;
  const atBoundary = start === 0 || boundary.test(text[start - 1] ?? "");
  if (text[open] !== '"' || text[start] !== "@" || !atBoundary || cursor <= open) return undefined;
  let close = cursor;
  while (close < text.length && !quotedBoundary.test(text[close]!)) close++;
  const end = text[close] === '"' ? close + 1 : cursor;
  return { start, end, ...splitQuery(text.slice(open + 1, Math.min(close, end))), quoted: true };
}

function splitQuery(query: string) {
  const folderEnd = query.lastIndexOf("/") + 1;
  return { folder: query.slice(0, folderEnd), filter: query.slice(folderEnd) };
}

export function matchingEntries(entries: FolderEntry[], filter: string): FolderEntry[] {
  const visible = filter.startsWith(".") ? entries : entries.filter(({ name }) => !name.startsWith("."));
  return matchByName(visible, filter);
}

export function insertEntry(draft: Draft, token: FileToken, entry: FolderEntry): { draft: Draft; cursor: number } {
  const path = `${token.folder}${entry.name}`;
  if (entry.kind === "folder") {
    const text = token.quoted || /\s/.test(path) ? `@"${path}/` : `@${path}/`;
    return { draft: replaceRange(draft, token.start, token.end, text), cursor: token.start + text.length };
  }
  const text = draft.text.startsWith(" ", token.end) ? chipMark : `${chipMark} `;
  return { draft: replaceRange(draft, token.start, token.end, text, [{ kind: "file", value: path }]), cursor: token.start + 2 };
}
