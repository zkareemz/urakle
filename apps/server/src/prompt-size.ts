export function promptSizeProblem(prompt: string, maxBytes: number): string | undefined {
  const size = Buffer.byteLength(prompt);
  if (size <= maxBytes) return undefined;
  return (
    `The message is too long to send: ${inEnglish(size)} bytes, including what urakle adds to it. ` +
    `This agent accepts ${inEnglish(maxBytes)}. Shorten it, or put the text in a file and mention that file instead.`
  );
}

function inEnglish(count: number): string {
  return count.toLocaleString("en-US");
}
