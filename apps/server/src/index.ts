import { appName } from "@urakle/config";

export const serverName = `${appName} server`;

export { defaultPort, startServer, type RunningServer, type ServerOptions } from "./server.ts";
