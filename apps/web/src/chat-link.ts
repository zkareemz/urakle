export function chatIdFromHash(hash: string): string | undefined {
  const id = safeDecode(hash.replace(/^#/, ""));
  return id === undefined || id === "" ? undefined : id;
}

export function hashForChat(chatId: string | undefined): string {
  return chatId === undefined ? "" : `#${encodeURIComponent(chatId)}`;
}

function safeDecode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}
