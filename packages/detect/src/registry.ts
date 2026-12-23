import type { AgentKind } from "@urakle/protocol";
import type { DetectableAgent, Detector, LocatedAgent } from "./detector.ts";
import { withinTimeLimit, type LookupLimits } from "./time-limit.ts";

export type DetectorRegistry = {
  registerDetector(detector: Detector): void;
  listAgents(): DetectableAgent[];
  findBinaries(isNeeded: (kind: AgentKind) => boolean, cancelled?: AbortSignal): Promise<LocatedAgent[]>;
};

export function createDetectorRegistry(timeLimitMs?: number): DetectorRegistry {
  const detectors = new Map<string, Detector>();
  return {
    registerDetector(detector) {
      if (detectors.has(detector.kind)) {
        throw new Error(`A detector for agent kind "${detector.kind}" is already registered`);
      }
      detectors.set(detector.kind, detector);
    },
    listAgents: () => [...detectors.values()].map(({ kind, label }) => ({ kind, label })),
    findBinaries: (isNeeded, cancelled) =>
      Promise.all(
        [...detectors.values()]
          .filter(({ kind }) => isNeeded(kind))
          .map((detector) => locate(detector, { timeLimitMs, cancelled })),
      ),
  };
}

async function locate(detector: Detector, limits: LookupLimits): Promise<LocatedAgent> {
  const { kind, label } = detector;
  try {
    return { kind, label, ...(await withinTimeLimit((cancelled) => detector.findBinary(cancelled), limits)) };
  } catch (error) {
    limits.cancelled?.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    return { kind, label, found: false, problem: `Looking for ${label} failed: ${reason}` };
  }
}
