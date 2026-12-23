import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type MentionedImage = { paths: string[]; isEmbedded: boolean };

type Mention = MentionedImage & { at: number };

const maxMentions = 10;
const maxMentionLength = 4096;
const imageFile = /\.(?:png|jpe?g|gif|webp|svg)$/i;
const anyImageFile = /\.(?:png|jpe?g|gif|webp|svg)/i;
const embeddedImage = /!\[[^\][\n]{0,2000}\]\(((?:[^()\n]|\([^()\n]{0,500}\)){1,2000})\)/g;
const link = /\[[^\][\n]{0,2000}\]\(((?:[^()\n]|\([^()\n]{0,500}\)){1,2000})\)/g;
const quoted = /`([^`\n]{1,2000})`|"([^"\n]{1,2000})"|[“„«]([^“”„«»\n]{1,2000})[”“»]/g;
const word = /[^\s`"'<>()[\]{}|,;*“”„‘’«»…。，、；：！？（）「」『』【】]+/g;
const endOfSentence = ".:!?";
const emphasis = "_";
const webAddress = /^[a-z][a-z\d+.-]+:/i;
const fileAddress = /^file:/i;
const networkPath = /^[\\/]{2}/;
const drivePath = /^[a-z]:[\\/]/i;

export function mentionedImages(
  text: string,
  workingFolder: string,
  platform: NodeJS.Platform = process.platform,
): MentionedImage[] {
  if (!anyImageFile.test(text)) return [];
  const mentions = new Map<string, Mention>();
  let rest = text;
  take(embeddedImage, linkTargets, { isEmbedded: true });
  take(link, linkTargets);
  take(quoted, (content) => [content.trim(), content.trim().split(/\s/).at(-1) ?? ""], { keepsOtherText: true });
  take(word, (content) => {
    const name = withoutEnd(content, endOfSentence);
    return [name, withoutStart(withoutEnd(name, emphasis), emphasis)];
  });
  return [...mentions.values()]
    .sort((first, second) => first.at - second.at)
    .slice(0, maxMentions)
    .map(({ paths, isEmbedded }) => ({ paths, isEmbedded }));

  function take(
    pattern: RegExp,
    targetsIn: (content: string) => string[],
    { isEmbedded = false, keepsOtherText = false } = {},
  ) {
    const found: { start: number; end: number }[] = [];
    for (const match of rest.matchAll(pattern)) {
      const content = match.slice(1).find((part) => part !== undefined) ?? match[0];
      const targets = content.length > maxMentionLength ? [] : targetsIn(content);
      const paths = targets.flatMap((target) => imagePath(target, workingFolder, platform) ?? []);
      const [first] = paths;
      if (first !== undefined || !keepsOtherText) found.push({ start: match.index, end: match.index + match[0].length });
      if (first === undefined) continue;
      const earlier = mentions.get(first) ?? { paths: [...new Set(paths)], isEmbedded, at: match.index };
      mentions.set(first, { ...earlier, at: Math.min(earlier.at, match.index) });
    }
    rest = blanked(rest, found);
  }
}

function blanked(text: string, parts: { start: number; end: number }[]): string {
  let end = 0;
  const pieces = parts.flatMap((part) => {
    const before = text.slice(end, part.start);
    end = part.end;
    return [before, " ".repeat(part.end - part.start)];
  });
  return [...pieces, text.slice(end)].join("");
}

function linkTargets(content: string): string[] {
  const target = withoutTitle(content.trim());
  const plain = target.startsWith("<") && target.endsWith(">") ? target.slice(1, -1) : target;
  return [plain, decoded(plain)];
}

function withoutTitle(content: string): string {
  const quote = content.at(-1);
  if (quote !== '"' && quote !== "'") return content;
  const start = content.lastIndexOf(quote, content.length - 2);
  const target = content.slice(0, Math.max(start, 0));
  return target.trimEnd() === target ? content : target.trimEnd();
}

function withoutEnd(text: string, characters: string): string {
  let end = text.length;
  while (end > 0 && characters.includes(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

function withoutStart(text: string, characters: string): string {
  let start = 0;
  while (start < text.length && characters.includes(text.charAt(start))) start++;
  return text.slice(start);
}

export function imagePath(
  target: string,
  workingFolder: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (!imageFile.test(target) || target.includes("\0")) return undefined;
  const path = fileAddress.test(target) ? pathOfFileAddress(target) : target;
  if (path === undefined || networkPath.test(path)) return undefined;
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  if (platform === "win32" && drivePath.test(path)) return path;
  if (webAddress.test(path) || (platform === "win32" && /^[\\/]|:/.test(path))) return undefined;
  return isAbsolute(path) ? path : resolve(workingFolder, path);
}

function pathOfFileAddress(address: string): string | undefined {
  try {
    return fileURLToPath(address);
  } catch {
    return undefined;
  }
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
