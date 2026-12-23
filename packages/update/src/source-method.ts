import { existsSync } from "node:fs";
import { join } from "node:path";
import type { InstallMethod } from "./install-method.ts";

export const sourceMethod: InstallMethod = {
  description: "runs from its source code",
  updateCommand: "git pull && pnpm install",
  recognizes: (folder) => existsSync(join(folder, "pnpm-workspace.yaml")),
};
