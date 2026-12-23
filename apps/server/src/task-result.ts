import type { ChatEvent } from "@urakle/protocol";
import type { TurnEndBody } from "./turn.ts";

export type TaskResult = { reason: TurnEndBody["reason"]; text: string };

export type Answer = { headline: string; text: string; cutNotice: string };

const maxResultLength = 20_000;
const cutNotice = "\n\n[The result was cut here because it is too long. The user can read all of it in urakle.]";
const separator = "\n\n";

export function createResultReader() {
  let texts: { text: string; messageId?: string; seq: number }[] = [];
  let madeImages: { images: string[]; afterSeq?: number }[] = [];
  let errors: string[] = [];

  return {
    read(event: ChatEvent) {
      if (event.type === "text") {
        texts.push(event);
        errors = [];
      }
      if (event.type === "text-replaced") {
        const isReplaced = ({ messageId }: { messageId?: string }) =>
          messageId !== undefined && event.messageIds.includes(messageId);
        const replacedSeqs = texts.filter(isReplaced).map(({ seq }) => seq);
        texts = texts.filter((text) => !isReplaced(text));
        madeImages = madeImages.filter(({ afterSeq }) => afterSeq === undefined || !replacedSeqs.includes(afterSeq));
      }
      if (event.type === "images" && event.callId === undefined) madeImages.push(event);
      if (event.type === "error") errors.push(event.message);
    },
    images: (): string[] => [...new Set(madeImages.flatMap(({ images }) => images))],
    result(end: TurnEndBody): TaskResult {
      const failure = end.reason === "failed" ? end.errorText : "";
      const problems = [...errors, failure].filter((text) => text !== "").map((text) => `Error: ${text}`);
      const text = [texts.at(-1)?.text ?? "", ...problems].filter((part) => part !== "").join("\n\n");
      return { reason: end.reason, text: shortened(text) };
    },
  };
}

export function fitAnswers(answers: Answer[], maxBytes: number): { text: string; count: number } {
  const smallest = answers.map(({ headline, cutNotice }) => sizeOf(headline + cutNotice + separator));
  let count = 0;
  let room = maxBytes;
  while (count < answers.length && smallest[count]! <= room) room -= smallest[count++]!;
  const fitting = answers.slice(0, count);
  const sizes = fitting.map(({ text }) => sizeOf(text));
  const limit = fairLimit(sizes, room);
  const parts = fitting.map(({ headline, text, cutNotice }, index) =>
    sizes[index]! <= limit ? headline + text : headline + firstBytes(text, limit) + cutNotice,
  );
  return { text: parts.join(separator), count };
}

function fairLimit(sizes: number[], room: number): number {
  let left = room;
  const ascending = sizes.toSorted((a, b) => a - b);
  for (const [index, size] of ascending.entries()) {
    const share = Math.floor(left / (ascending.length - index));
    if (size > share) return share;
    left -= size;
  }
  return Infinity;
}

function firstBytes(text: string, count: number): string {
  const bytes = Buffer.from(text);
  let end = count;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.toString("utf8", 0, end);
}

export function sizeOf(text: string): number {
  return Buffer.byteLength(text);
}

function shortened(text: string): string {
  if (text.length <= maxResultLength) return text;
  return text.slice(0, maxResultLength).replace(/[\uD800-\uDBFF]$/, "") + cutNotice;
}
