import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { join } from "node:path";
import { imagesPath, maxImageBytes, maxImagesPerMessage } from "@urakle/protocol";
import { RequestError } from "./request-error.ts";

export type SavedImage = { name: string; path: string; mediaType: string };

export type KeptImage = { name: string; isNew: boolean };

export type Images = {
  save(data: Buffer): Promise<string>;
  keep(mainChatId: string, data: Buffer): Promise<KeptImage | undefined>;
  find(name: string): SavedImage | undefined;
  remove(names: string[]): void;
  removeUnused(usedNames: string[]): void;
};

type ImageFormat = { mediaType: string; signature: Pick<RegExp, "test">; isOnlyShown?: true };

export const maxAgentImageBytes = 20 * 1024 * 1024;

const formats: Record<string, ImageFormat> = {
  png: { mediaType: "image/png", signature: /^\x89PNG\r\n\x1a\n/ },
  jpg: { mediaType: "image/jpeg", signature: /^\xff\xd8\xff/ },
  gif: { mediaType: "image/gif", signature: /^GIF8[79]a/ },
  webp: { mediaType: "image/webp", signature: /^RIFF[^]{4}WEBP/ },
  svg: { mediaType: "image/svg+xml", signature: { test: startsAsSvg }, isOnlyShown: true },
};
const signatureBytes = 64 * 1024;
const byteOrderMark = "\xef\xbb\xbf";
const svgStart = /\s*<svg[\s>/]/iy;
const svgPreamble = [
  { start: /\s*<\?/y, end: /\?>/g },
  { start: /\s*<!--/y, end: /-->/g },
  { start: /\s*<!DOCTYPE[^>[]*\[/iy, end: /\]\s*>/g },
  { start: /\s*<!DOCTYPE/iy, end: />/g },
];
const imageName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.([a-z]+)$/;
const privateFolderMode = 0o700;
const privateFileMode = 0o600;
const unsentLifetimeMs = 24 * 60 * 60 * 1000;
const tooLargeMessage = `The image is larger than ${maxImageBytes / 1024 / 1024} MB.`;
const responseHeaders = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

export function createImages(folder: string): Images {
  return {
    async save(data) {
      if (data.length > maxImageBytes) throw new Error(tooLargeMessage);
      const extension = extensionOf(data);
      if (extension === undefined || formats[extension]?.isOnlyShown) {
        throw new Error("This is not a PNG, JPEG, GIF or WebP image.");
      }
      const name = `${randomUUID()}.${extension}`;
      await write(name, data);
      return name;
    },
    async keep(mainChatId, data) {
      const extension = data.length > maxAgentImageBytes ? undefined : extensionOf(data);
      if (extension === undefined) return undefined;
      const name = `${contentId(mainChatId, data)}.${extension}`;
      const existing = await stat(join(folder, name)).catch(() => undefined);
      if (existing?.size !== data.length) await write(name, data);
      return { name, isNew: existing === undefined };
    },
    find(name) {
      const format = formatOf(name);
      const path = join(folder, name);
      return format && isFile(path) ? { name, path, mediaType: format.mediaType } : undefined;
    },
    remove(names) {
      for (const name of names) if (formatOf(name)) tryToRemove(join(folder, name));
    },
    removeUnused(usedNames) {
      if (!existsSync(folder)) return;
      const used = new Set(usedNames);
      const oldest = Date.now() - unsentLifetimeMs;
      for (const name of readdirSync(folder)) {
        const path = join(folder, name);
        if (!used.has(name) && formatOf(name) && isOlderThan(path, oldest)) tryToRemove(path);
      }
    },
  };

  async function write(name: string, data: Buffer) {
    await mkdir(folder, { recursive: true, mode: privateFolderMode });
    await writeFile(join(folder, name), data, { mode: privateFileMode });
  }
}

function contentId(mainChatId: string, data: Buffer): string {
  const hash = createHash("sha256").update(`${mainChatId}\n`).update(data).digest("hex");
  return hash.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");
}

export function requireImages(images: Images, chatId: string, names: string[] = []): SavedImage[] {
  if (names.length > maxImagesPerMessage) {
    throw new RequestError(`A message can have at most ${maxImagesPerMessage} images.`, chatId);
  }
  return names.map((name) => {
    const image = images.find(name);
    if (image === undefined) {
      throw new RequestError("An image of this message is no longer available. Remove it and paste it again.", chatId);
    }
    return image;
  });
}

export function isImageRequest(path: string | undefined): boolean {
  return path === imagesPath || path?.startsWith(`${imagesPath}/`) === true;
}

export function serveImages(images: Images): RequestListener {
  return (request, response) => {
    void respond(images, request, response).catch((error: unknown) => {
      if (response.headersSent) return response.destroy();
      sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
    });
  };
}

async function respond(images: Images, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const { pathname } = new URL(request.url ?? "/", "http://localhost");
  if (pathname === imagesPath) {
    if (request.method !== "POST") return sendJson(response, 405, { error: "Use POST." });
    return sendJson(response, 201, { name: await images.save(await readBody(request)) });
  }
  if (request.method !== "GET" && request.method !== "HEAD") return sendJson(response, 405, { error: "Use GET." });
  const image = images.find(pathname.slice(imagesPath.length + 1));
  if (image === undefined) return sendJson(response, 404, { error: "Not found." });
  const data = await readFile(image.path);
  response.writeHead(200, { ...responseHeaders, "Content-Type": image.mediaType, "Content-Length": data.length });
  response.end(request.method === "HEAD" ? undefined : data);
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= maxImageBytes) chunks.push(chunk);
  }
  if (size > maxImageBytes) throw new Error(tooLargeMessage);
  return Buffer.concat(chunks);
}

function sendJson(response: ServerResponse, status: number, body: { name: string } | { error: string }): void {
  response.writeHead(status, { ...responseHeaders, "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function extensionOf(data: Buffer): string | undefined {
  const start = data.toString("latin1", 0, signatureBytes);
  return Object.keys(formats).find((extension) => formats[extension]?.signature.test(start));
}

function startsAsSvg(text: string): boolean {
  let at = text.startsWith(byteOrderMark) ? byteOrderMark.length : 0;
  while (!movesPast(svgStart)) {
    const part = svgPreamble.find(({ start }) => movesPast(start));
    if (part === undefined || !movesPast(part.end)) return false;
  }
  return true;

  function movesPast(pattern: RegExp): boolean {
    pattern.lastIndex = at;
    const isMatch = pattern.test(text);
    if (isMatch) at = pattern.lastIndex;
    return isMatch;
  }
}

function formatOf(name: string): ImageFormat | undefined {
  const extension = imageName.exec(name)?.[1];
  return extension !== undefined && Object.hasOwn(formats, extension) ? formats[extension] : undefined;
}

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

function isOlderThan(path: string, time: number): boolean {
  const stats = statSync(path, { throwIfNoEntry: false });
  return stats !== undefined && stats.mtimeMs < time;
}

function tryToRemove(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    return;
  }
}
