import { attempt } from "./attempt.ts";
import type { Submission } from "./chat-state.ts";
import type { OutgoingMessage } from "./outgoing-message.ts";

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const draftPrefix = "urakle:draft:";
const draftImagesPrefix = "urakle:draft-images:";
export const newChatDraft = "new-chat";
const submissionsKey = "urakle:submissions";

export function loadDraft(storage: DraftStorage | undefined, chatId: string): OutgoingMessage | undefined {
  const prompt = attempt(() => storage?.getItem(draftPrefix + chatId) ?? undefined);
  const images = attempt(() => imageNames(JSON.parse(storage?.getItem(draftImagesPrefix + chatId) ?? "null")));
  if (prompt === undefined && images === undefined) return undefined;
  return { prompt: prompt ?? "", ...(images && { images }) };
}

export function saveDraft(storage: DraftStorage | undefined, chatId: string, { prompt, images }: OutgoingMessage): void {
  saveItem(storage, draftPrefix + chatId, prompt === "" ? undefined : prompt);
  saveItem(storage, draftImagesPrefix + chatId, images && JSON.stringify(images));
}

export function removeOtherDrafts(storage: DraftStorage | undefined, chatIds: ReadonlySet<string>): void {
  attempt(() => {
    const keys = Array.from({ length: storage?.length ?? 0 }, (_, index) => storage?.key(index) ?? "");
    for (const key of keys) {
      const prefix = [draftPrefix, draftImagesPrefix].find((start) => key.startsWith(start));
      if (prefix === undefined) continue;
      const chatId = key.slice(prefix.length);
      if (chatId !== newChatDraft && !chatIds.has(chatId)) storage?.removeItem(key);
    }
  });
}

export function loadSubmissions(storage: DraftStorage | undefined): Record<string, Submission> {
  const saved = attempt(() => JSON.parse(storage?.getItem(submissionsKey) ?? "{}") as unknown);
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
  return Object.fromEntries(
    Object.entries(saved).flatMap(([chatId, value]) => {
      const submission = restoredSubmission(value);
      return submission ? [[chatId, submission]] : [];
    }),
  );
}

export function saveSubmissions(storage: DraftStorage | undefined, submissions: Record<string, Submission>): void {
  saveItem(storage, submissionsKey, Object.keys(submissions).length === 0 ? undefined : JSON.stringify(submissions));
}

export function sessionDrafts(): DraftStorage | undefined {
  return attempt(() => window.sessionStorage);
}

function restoredSubmission(value: unknown): Submission | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { requestId, prompt, images: savedImages, status } = value as Record<string, unknown>;
  if (typeof requestId !== "string" || typeof prompt !== "string") return undefined;
  const images = imageNames(savedImages);
  return { requestId, prompt, ...(images && { images }), status: status === "not-sent" ? "not-sent" : "unconfirmed" };
}

function imageNames(value: unknown): string[] | undefined {
  const isUsable = Array.isArray(value) && value.length > 0 && value.every((name) => typeof name === "string");
  return isUsable ? value : undefined;
}

function saveItem(storage: DraftStorage | undefined, key: string, value: string | undefined): void {
  attempt(() => {
    if (value === undefined) storage?.removeItem(key);
    else storage?.setItem(key, value);
  });
}
