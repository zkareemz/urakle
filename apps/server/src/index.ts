import { appName } from "@urakle/config";

export const serverName = `${appName} server`;

export { defaultPort, startServer, webSocketPath, type RunningServer, type ServerOptions } from "./server.ts";
