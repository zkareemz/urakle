import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { webSocketPath, type ServerMessage } from "@urakle/protocol";
import { openSqliteStore, type Store } from "@urakle/store";
import { startServer, type RunningServer } from "./index.ts";
import { startWebDevServer, type WebDevServer } from "./web-dev-server.ts";

let folder: string;
let store: Store;
let server: RunningServer;
let webDevServer: WebDevServer;
let webDevUrl: URL;

before(async () => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-web-dev-")));
  store = openSqliteStore(join(folder, "urakle.sqlite"));
  server = await startServer({ store, profiles: [], port: 0, webFolder: folder, imagesFolder: join(folder, "images"), resultsFolder: join(folder, "results"), protectedFolders: [folder], printProblem: () => {} });
  webDevServer = await startWebDevServer(server.url, 0);
  webDevUrl = new URL(webDevServer.url);
});

after(async () => {
  await webDevServer.close();
  await server.close();
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

function upgradeStatus(headers: Record<string, string>): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const outgoing = request({
      host: webDevUrl.hostname,
      port: webDevUrl.port,
      path: webSocketPath,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
        ...headers,
      },
    });
    outgoing.on("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    outgoing.on("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("serves the web app from its sources with React hot reload", async () => {
  const page = await (await fetch(webDevUrl)).text();
  assert.match(page, /\/@react-refresh/);
  assert.match(page, /\/src\/main\.tsx/);
});

test("forwards the page's WebSocket to the server", async () => {
  const socket = new WebSocket(new URL(webSocketPath, webDevUrl.href.replace("http", "ws")));
  const first = new Promise<ServerMessage>((resolve, reject) => {
    socket.addEventListener("message", (event) => resolve(JSON.parse(String(event.data)) as ServerMessage), {
      once: true,
    });
    socket.addEventListener("error", () => reject(new Error("The WebSocket failed")), { once: true });
  });
  socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "hello", version: 4 })), { once: true });
  try {
    assert.equal((await first).type, "init");
  } finally {
    socket.close();
  }
});

test("forwards image uploads and reads to the server", async () => {
  const image = Buffer.from("\x89PNG\r\n\x1a\nrest", "latin1");
  const headers = { Origin: webDevUrl.origin };
  const uploaded = await fetch(new URL("/images", webDevUrl), { method: "POST", body: new Uint8Array(image), headers });
  const { name } = (await uploaded.json()) as { name: string };
  const read = await fetch(new URL(`/images/${name}`, webDevUrl));
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), image);
});

test("accepts the WebSocket only from the dev server's own origin", async () => {
  assert.equal(await upgradeStatus({ Origin: webDevUrl.origin }), 101);
  assert.equal(await upgradeStatus({ Origin: "http://example.com" }), 403);
  assert.equal(await upgradeStatus({ Origin: server.url }), 403);
  const foreignHost = `example.com:${webDevUrl.port}`;
  assert.equal(await upgradeStatus({ Host: foreignHost, Origin: `http://${foreignHost}` }), 403);
});
