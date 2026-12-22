import { appName } from "@urakle/config";
import { run } from "./run.ts";
import { startWebDevServer } from "./web-dev-server.ts";

await run(async (serverUrl, stopping) => {
  const webDevServer = await startWebDevServer(serverUrl);
  if (!stopping.aborted) console.log(`${appName} web app with hot reload on ${webDevServer.url}`);
  return webDevServer;
});
