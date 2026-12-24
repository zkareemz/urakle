import type { ChatEvent } from "@urakle/protocol";
import type { TurnEndBody } from "./turn.ts";

export type TaskResult = { reason: TurnEndBody["reason"]; text: string; error: string };

export type Answer = { headline: string; text: string; cutNotice: string };

export type Measure = (text: string) => number;

export const answerSeparator = "\n\n";

const maxErrorLength = 1000;
const errorGap = " … ";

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
      return { reason: end.reason, text: texts.at(-1)?.text ?? "", error: shortenedError(problems.join("\n")) };
    },
  };
}

export function fitAnswers(answers: Answer[], maxBytes: number, measure: Measure = sizeOf): string[] {
  const smallest = answers.map(({ headline, cutNotice }) => measure(headline + cutNotice + answerSeparator));
  let count = 0;
  let room = maxBytes;
  while (count < answers.length && smallest[count]! <= room) room -= smallest[count++]!;
  const fitting = answers.slice(0, count);
  const sizes = fitting.map(({ text }) => measure(text));
  const limit = fairLimit(sizes, room);
  return fitting.map(({ headline, text, cutNotice }, index) =>
    sizes[index]! <= limit ? headline + text : headline + longestStart(text, limit, measure) + cutNotice,
  );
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

function longestStart(text: string, limit: number, measure: Measure): string {
  let fitting = 0;
  let tooLong = Math.min(text.length, limit) + 1;
  while (tooLong - fitting > 1) {
    const middle = Math.floor((fitting + tooLong) / 2);
    if (measure(text.slice(0, middle)) <= limit) fitting = middle;
    else tooLong = middle;
  }
  return withoutHalfCharacter(text.slice(0, fitting));
}

export function sizeOf(text: string): number {
  return Buffer.byteLength(text);
}

export function sizeInTerminal(text: string): number {
  return sizeOf(text) + (text.match(/\n/g)?.length ?? 0);
}

function shortenedError(error: string): string {
  if (error.length <= maxErrorLength) return error;
  const half = Math.floor((maxErrorLength - errorGap.length) / 2);
  return withoutHalfCharacter(error.slice(0, half)) + errorGap + error.slice(-half).replace(/^[\uDC00-\uDFFF]/, "");
}

function withoutHalfCharacter(text: string): string {
  return text.replace(/[\uD800-\uDBFF]$/, "");
}
