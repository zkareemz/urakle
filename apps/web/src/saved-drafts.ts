import type { Submission } from "./chat-state.ts";

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const draftPrefix = "urakle:draft:";
export const newChatDraft = "new-chat";
const submissionsKey = "urakle:submissions";

export function loadDraft(storage: DraftStorage | undefined, chatId: string): string | undefined {
  return attempt(() => storage?.getItem(draftPrefix + chatId) ?? undefined);
}

export function saveDraft(storage: DraftStorage | undefined, chatId: string, prompt: string): void {
  attempt(() => {
    if (prompt === "") storage?.removeItem(draftPrefix + chatId);
    else storage?.setItem(draftPrefix + chatId, prompt);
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
  attempt(() => {
    if (Object.keys(submissions).length === 0) storage?.removeItem(submissionsKey);
    else storage?.setItem(submissionsKey, JSON.stringify(submissions));
  });
}

export function sessionDrafts(): DraftStorage | undefined {
  return attempt(() => window.sessionStorage);
}

function restoredSubmission(value: unknown): Submission | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { requestId, prompt, status } = value as Record<string, unknown>;
  if (typeof requestId !== "string" || typeof prompt !== "string") return undefined;
  return { requestId, prompt, status: status === "not-sent" ? "not-sent" : "unconfirmed" };
}

function attempt<Result>(action: () => Result): Result | undefined {
  try {
    return action();
  } catch {
    return undefined;
  }
}
