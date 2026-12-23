import { imagesPath, webSocketPath } from "@urakle/protocol";
import { createServer } from "vite";
import { webAppSourceFolder } from "./app-folders.ts";

export type WebDevServer = { url: string; close(): Promise<void> };

const host = "127.0.0.1";

export async function startWebDevServer(serverUrl: string, port?: number): Promise<WebDevServer> {
  const vite = await createServer({
    root: webAppSourceFolder,
    clearScreen: false,
    server: {
      host,
      port,
      proxy: {
        [`^${webSocketPath}$`]: { target: serverUrl, ws: true },
        [`^${imagesPath}(/|$)`]: { target: serverUrl },
      },
    },
  });
  try {
    await vite.listen();
    const url = vite.resolvedUrls?.local[0];
    if (url === undefined) throw new Error("The web dev server has no local address.");
    return { url, close: () => vite.close() };
  } catch (error) {
    await vite.close();
    throw error;
  }
}
