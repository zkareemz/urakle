import type { Profile } from "@urakle/protocol";
import { createAgyDetector } from "./agy-detector.ts";
import { createClaudeDetector } from "./claude-detector.ts";
import { createCodexDetector } from "./codex-detector.ts";
import { mergeProfiles, needsBinaryFromPath, type ProfileList } from "./merge-profiles.ts";
import { createDetectorRegistry } from "./registry.ts";

const registry = createDetectorRegistry();
export const { registerDetector, detectAll } = registry;

registerDetector(createClaudeDetector());
registerDetector(createCodexDetector());
registerDetector(createAgyDetector());

export async function availableProfiles(userProfiles: Profile[], cancelled?: AbortSignal): Promise<ProfileList> {
  const agents = await registry.findBinaries((kind) => needsBinaryFromPath(kind, userProfiles), cancelled);
  return mergeProfiles(agents, userProfiles, { cancelled });
}
