import { appName } from "@urakle/config";
import { run } from "./run.ts";
import { startWebDevServer } from "./web-dev-server.ts";

await run(async (serverUrl) => {
  const webDevServer = await startWebDevServer(serverUrl);
  console.log(`${appName} web app with hot reload on ${webDevServer.url}`);
  return webDevServer;
});
