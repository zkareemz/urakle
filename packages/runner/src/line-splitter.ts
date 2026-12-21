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

  function takeUnfinishedLine(): string {
    const line = unfinishedLine.join("");
    unfinishedLine = [];
    unfinishedLength = 0;
    return line;
  }

  function finishLine() {
    if (skippingRestOfLine) {
      skippingRestOfLine = false;
      return;
    }
    const line = takeUnfinishedLine();
    onLine(line.endsWith("\r") ? line.slice(0, -1) : line);
  }

  function append(text: string) {
    if (!text || skippingRestOfLine) return;
    unfinishedLine.push(text);
    unfinishedLength += text.length;
    if (unfinishedLength > maxLineLength) {
      skippingRestOfLine = true;
      takeUnfinishedLine();
      onSkippedLine();
    }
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
      if (unfinishedLine.length > 0) finishLine();
    },
  };
}
