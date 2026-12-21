import { StringDecoder } from "node:string_decoder";

export type LineSplitter = {
  push(chunk: Buffer): void;
  flush(): void;
};

export type LineHandlers = {
  onLine(line: string): void;
  onSkippedLine(): void;
};

export function createLineSplitter(maxLineLength: number, { onLine, onSkippedLine }: LineHandlers): LineSplitter {
  const decoder = new StringDecoder("utf8");
  let unfinishedLine: string[] = [];
  let unfinishedLength = 0;
  let skippingRestOfLine = false;
  let pendingCarriageReturn = false;

  function clearUnfinishedLine() {
    unfinishedLine = [];
    unfinishedLength = 0;
  }

  function finishLine() {
    pendingCarriageReturn = false;
    if (skippingRestOfLine) {
      skippingRestOfLine = false;
      return;
    }
    const line = unfinishedLine.join("");
    clearUnfinishedLine();
    onLine(line);
  }

  function appendContent(text: string) {
    if (!text || skippingRestOfLine) return;
    unfinishedLine.push(text);
    unfinishedLength += text.length;
    if (unfinishedLength > maxLineLength) {
      skippingRestOfLine = true;
      clearUnfinishedLine();
      onSkippedLine();
    }
  }

  function keepPendingCarriageReturn() {
    if (!pendingCarriageReturn) return;
    pendingCarriageReturn = false;
    appendContent("\r");
  }

  function append(text: string) {
    if (!text) return;
    keepPendingCarriageReturn();
    pendingCarriageReturn = text.endsWith("\r");
    appendContent(pendingCarriageReturn ? text.slice(0, -1) : text);
  }

  function pushText(text: string) {
    let start = 0;
    let newline = text.indexOf("\n");
    while (newline !== -1) {
      append(text.slice(start, newline));
      finishLine();
      start = newline + 1;
      newline = text.indexOf("\n", start);
    }
    append(text.slice(start));
  }

  return {
    push: (chunk) => pushText(decoder.write(chunk)),
    flush() {
      pushText(decoder.end());
      keepPendingCarriageReturn();
      if (unfinishedLine.length > 0) finishLine();
    },
  };
}
