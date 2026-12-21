import type { AgentKind } from "@urakle/protocol";
import type { DetectedAgent, Detector, LocatedAgent } from "./detector.ts";
import { withinTimeLimit, type LookupLimits } from "./time-limit.ts";

export type DetectorRegistry = {
  registerDetector(detector: Detector): void;
  detectAll(cancelled?: AbortSignal): Promise<DetectedAgent[]>;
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
    detectAll: (cancelled) =>
      Promise.all(
        [...detectors.values()].map((detector) =>
          withDetector(detector, (signal) => detector.detect(signal), { timeLimitMs, cancelled }),
        ),
      ),
    findBinaries: (isNeeded, cancelled) =>
      Promise.all(
        [...detectors.values()]
          .filter(({ kind }) => isNeeded(kind))
          .map((detector) =>
            withDetector(detector, (signal) => detector.findBinary(signal), { timeLimitMs, cancelled }),
          ),
      ),
  };
}

async function withDetector<Result>(
  { kind, label }: Detector,
  look: (cancelled: AbortSignal) => Promise<Result>,
  limits: LookupLimits,
) {
  try {
    return { kind, label, ...(await withinTimeLimit(look, limits)) };
  } catch (error) {
    limits.cancelled?.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    return { kind, label, found: false as const, problem: `Looking for ${label} failed: ${reason}` };
  }
}
