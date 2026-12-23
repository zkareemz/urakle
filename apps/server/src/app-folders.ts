import { fileURLToPath } from "node:url";

export const installFolder = fileURLToPath(new URL("../../../", import.meta.url));
export const agentHelperPath = fileURLToPath(new URL("../bin/urakle-agent.js", import.meta.url));
export const webAppFolder = fileURLToPath(new URL("../../web/dist/", import.meta.url));
export const webAppSourceFolder = fileURLToPath(new URL("../../web/", import.meta.url));
