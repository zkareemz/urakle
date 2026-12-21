export type OutputTail = {
  push(chunk: Buffer): void;
  text(): string;
};

export function createOutputTail(maxBytes: number): OutputTail {
  let tail: Buffer = Buffer.alloc(0);
  let truncated = false;

  return {
    push(chunk) {
      const combined = Buffer.concat([tail, chunk]);
      truncated ||= combined.length > maxBytes;
      tail = combined.subarray(Math.max(0, combined.length - maxBytes));
    },
    text: () => (truncated ? withoutPartialFirstCharacter(tail) : tail).toString("utf8"),
  };
}

function withoutPartialFirstCharacter(bytes: Buffer): Buffer {
  let start = 0;
  while (start < 3 && isUtf8ContinuationByte(bytes[start])) start++;
  return bytes.subarray(start);
}

function isUtf8ContinuationByte(byte: number | undefined): boolean {
  return byte !== undefined && (byte & 0b1100_0000) === 0b1000_0000;
}
