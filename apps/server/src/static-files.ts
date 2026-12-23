import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, join, relative, sep } from "node:path";

const indexFile = "index.html";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const securityHeaders = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
};

export function serveStaticFiles(webFolder: string) {
  return (request: IncomingMessage, response: ServerResponse): void => {
    serveFile(webFolder, request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else sendText(response, 500, "Could not read the file");
    });
  };
}

async function serveFile(webFolder: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return sendText(response, 405, "Method not allowed", { Allow: "GET, HEAD" });
  }
  const requestPath = decodedPath(request.url);
  if (requestPath === undefined) return sendText(response, 400, "Bad request");
  const filePath = await findFile(webFolder, requestPath);
  if (filePath === undefined) {
    return sendText(response, 404, isPage(requestPath) ? "The web app is not built yet. Run: pnpm build" : "Not found");
  }
  const body = await readFile(filePath);
  response.writeHead(200, {
    "Content-Type": contentTypes[extname(filePath).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": body.length,
    ...securityHeaders,
  });
  response.end(request.method === "HEAD" ? undefined : body);
}

async function findFile(webFolder: string, requestPath: string): Promise<string | undefined> {
  const requested = join(webFolder, requestPath.endsWith("/") ? requestPath + indexFile : requestPath);
  if (!isInside(requested, webFolder)) return undefined;
  if (await isFile(requested)) return requested;
  if (!isPage(requestPath)) return undefined;
  const index = join(webFolder, indexFile);
  return (await isFile(index)) ? index : undefined;
}

function decodedPath(url: string | undefined): string | undefined {
  try {
    const path = decodeURIComponent(new URL(url ?? "/", "http://localhost").pathname);
    return path.includes("\0") ? undefined : path;
  } catch {
    return undefined;
  }
}

function isPage(requestPath: string): boolean {
  return extname(requestPath) === "";
}

function isInside(path: string, folder: string): boolean {
  const fromFolder = relative(folder, path);
  return fromFolder !== ".." && !fromFolder.startsWith(`..${sep}`) && !isAbsolute(fromFolder);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function sendText(response: ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
  response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...securityHeaders, ...headers });
  response.end(text);
}
