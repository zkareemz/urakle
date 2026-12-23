import { homedir } from "node:os";
import { join } from "node:path";

const plainName = /^[\w-]+$/;

export function codexImageFolder(sessionId: unknown, profileEnv: Record<string, string> = {}): string | undefined {
  if (typeof sessionId !== "string" || !plainName.test(sessionId)) return undefined;
  const { CODEX_HOME: codexHome = process.env["CODEX_HOME"], HOME: home = homedir() } = profileEnv;
  return join(codexHome || join(home, ".codex"), "generated_images", sessionId);
}
