import type { Profile } from "@urakle/protocol";
import { createAgyDetector } from "./agy-detector.ts";
import { createClaudeDetector } from "./claude-detector.ts";
import { createCodexDetector } from "./codex-detector.ts";
import { mergeProfiles, needsBinaryFromPath, withBinary, type CheckedProfile, type ProfileList } from "./merge-profiles.ts";
import { createOpenCodeDetector } from "./opencode-detector.ts";
import { createDetectorRegistry } from "./registry.ts";

const registry = createDetectorRegistry();
export const { registerDetector, listAgents: detectableAgents } = registry;

registerDetector(createClaudeDetector());
registerDetector(createCodexDetector());
registerDetector(createAgyDetector());
registerDetector(createOpenCodeDetector());

export async function availableProfiles(userProfiles: Profile[], cancelled?: AbortSignal): Promise<ProfileList> {
  const agents = await registry.findBinaries((kind) => needsBinaryFromPath(kind, userProfiles), cancelled);
  return mergeProfiles(agents, userProfiles, { cancelled });
}

export async function checkProfile(profile: Profile, cancelled?: AbortSignal): Promise<CheckedProfile> {
  const isNeeded = (kind: string) => profile.binaryPath === undefined && kind === profile.agent;
  return withBinary(profile, await registry.findBinaries(isNeeded, cancelled), { cancelled });
}
