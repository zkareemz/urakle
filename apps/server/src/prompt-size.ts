type SizeLimit = { max: number; unit: "bytes" | "characters"; sizeOf(text: string): number };

const byteLimit = (max: number): SizeLimit => ({ max, unit: "bytes", sizeOf: (text) => Buffer.byteLength(text) });

const oneArgumentOnLinux = byteLimit(128_000);
const allArgumentsOnMac = byteLimit(900_000);
const commandLineOnWindows: SizeLimit = { max: 30_000, unit: "characters", sizeOf: quotedLength };

export function promptSizeProblem(prompt: string, platform: NodeJS.Platform = process.platform): string | undefined {
  const { max, unit, sizeOf } = limitOn(platform);
  const size = sizeOf(prompt);
  if (size <= max) return undefined;
  return (
    `The message is too long to send: ${inEnglish(size)} ${unit}, including what urakle adds to it. ` +
    `This system allows ${inEnglish(max)}. Shorten it, or put the text in a file and mention that file instead.`
  );
}

function limitOn(platform: NodeJS.Platform): SizeLimit {
  if (platform === "win32") return commandLineOnWindows;
  return platform === "darwin" ? allArgumentsOnMac : oneArgumentOnLinux;
}

function quotedLength(text: string): number {
  let length = text.length;
  for (const { 0: run, index } of text.matchAll(/\\+"?|"/g)) {
    const isEscaped = run.endsWith('"') || index + run.length === text.length;
    if (isEscaped) length += run.length;
  }
  return length;
}

function inEnglish(count: number): string {
  return count.toLocaleString("en-US");
}
