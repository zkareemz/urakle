import type { Profile } from "@urakle/protocol";
import { createAgyDetector } from "./agy-detector.ts";
import { createClaudeDetector } from "./claude-detector.ts";
import { createCodexDetector } from "./codex-detector.ts";
import { mergeProfiles, type ProfileList } from "./merge-profiles.ts";
import { createDetectorRegistry } from "./registry.ts";

export const { registerDetector, detectAll } = createDetectorRegistry();

registerDetector(createClaudeDetector());
registerDetector(createCodexDetector());
registerDetector(createAgyDetector());

export async function availableProfiles(userProfiles: Profile[], cancelled?: AbortSignal): Promise<ProfileList> {
  return mergeProfiles(await detectAll(cancelled), userProfiles);
}
