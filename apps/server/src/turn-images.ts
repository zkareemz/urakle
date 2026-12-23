import type { AgentImage } from "@urakle/adapters";
import type { Chat } from "@urakle/protocol";
import type { ImageFiles } from "./image-files.ts";
import type { Images, KeptImage } from "./images.ts";
import { imagePath, mentionedImages } from "./mentioned-images.ts";

export type ToolPlace = { callId: string };
export type ReplyPlace = { afterSeq: number };
type TextPlace = ReplyPlace & { messageId?: string };

export type TurnImages = {
  addMentioned(text: string, place: TextPlace): void;
  add(image: AgentImage, place: ReplyPlace): void;
  withdraw(messageIds: string[]): void;
  markShown(names: string[]): void;
  whenSaved(then: () => void): void;
};

export type TurnImagesOptions = {
  images: Images;
  files: ImageFiles;
  chat: Chat;
  shutdown: AbortSignal;
  show(names: string[], place: ToolPlace | ReplyPlace): void;
  saveLimitMs?: number;
};

const defaultSaveLimitMs = 3000;
const clockToleranceMs = 100;
const maxToolImages = 50;

export function createTurnImages({
  images,
  files,
  chat,
  shutdown,
  show,
  saveLimitMs = defaultSaveLimitMs,
}: TurnImagesOptions): TurnImages {
  const mainChatId = chat.parent?.chatId ?? chat.id;
  const changedSince = Date.now() - clockToleranceMs;
  const messageIdsByShownName = new Map<string, string | undefined>();
  const withdrawnIds = new Set<string>();
  let queue = Promise.resolve();
  let unsavedCount = 0;
  let toolImageCount = 0;
  let isClosed = false;
  let close: (() => void) | undefined;

  return {
    addMentioned(text, place) {
      for (const { paths, isEmbedded } of mentionedImages(text, chat.workingFolder)) {
        save(() => files.read(paths, isEmbedded ? undefined : changedSince), place);
      }
    },
    add(image, place) {
      const { callId } = image;
      if (callId === undefined) return save(() => contentsOf(image), place);
      if (++toolImageCount <= maxToolImages) save(() => contentsOf(image), { callId });
    },
    withdraw(messageIds) {
      for (const id of messageIds) withdrawnIds.add(id);
      for (const [name, messageId] of messageIdsByShownName) {
        if (isWithdrawn(messageId)) messageIdsByShownName.delete(name);
      }
    },
    markShown(names) {
      for (const name of names) messageIdsByShownName.set(name, undefined);
    },
    whenSaved(then) {
      let timer: NodeJS.Timeout | undefined;
      const end = () => {
        if (isClosed) return;
        isClosed = true;
        clearTimeout(timer);
        shutdown.removeEventListener("abort", end);
        then();
      };
      if (unsavedCount === 0 || shutdown.aborted) return end();
      close = end;
      timer = setTimeout(end, saveLimitMs);
      shutdown.addEventListener("abort", end);
    },
  };

  function save(read: () => Promise<Buffer[]>, place: ToolPlace | TextPlace) {
    unsavedCount++;
    queue = queue.then(async () => {
      const kept = isClosed ? [] : await keep(read);
      if (isClosed || ("messageId" in place && isWithdrawn(place.messageId))) discard(kept);
      else showKept([...new Set(kept.map(({ name }) => name))], place);
      unsavedCount--;
      if (unsavedCount === 0) close?.();
    });
  }

  async function keep(read: () => Promise<Buffer[]>): Promise<KeptImage[]> {
    const kept: KeptImage[] = [];
    try {
      for (const data of await read()) {
        const image = isClosed ? undefined : await images.keep(mainChatId, data);
        if (image !== undefined) kept.push(image);
      }
    } catch {
      return kept;
    }
    return kept;
  }

  function discard(kept: KeptImage[]) {
    images.remove(kept.filter(({ isNew }) => isNew).map(({ name }) => name));
  }

  function showKept(names: string[], place: ToolPlace | TextPlace) {
    if ("callId" in place) {
      if (names.length > 0) show(names, place);
      return;
    }
    const newNames = names.filter((name) => !messageIdsByShownName.has(name));
    for (const name of newNames) messageIdsByShownName.set(name, place.messageId);
    if (newNames.length > 0) show(newNames, { afterSeq: place.afterSeq });
  }

  function isWithdrawn(messageId: string | undefined): boolean {
    return messageId !== undefined && withdrawnIds.has(messageId);
  }

  async function contentsOf(image: AgentImage): Promise<Buffer[]> {
    if ("base64" in image) return [Buffer.from(image.base64, "base64")];
    if ("folder" in image) return files.readNewIn(image.folder, changedSince);
    const path = imagePath(image.path, chat.workingFolder);
    return path === undefined ? [] : files.read([path]);
  }
}
