import type { DetectedAgent, Detection, Detector } from "./detector.ts";

export type DetectorRegistry = {
  registerDetector(detector: Detector): void;
  detectAll(cancelled?: AbortSignal): Promise<DetectedAgent[]>;
};

export function createDetectorRegistry(): DetectorRegistry {
  const detectors = new Map<string, Detector>();
  return {
    registerDetector(detector) {
      if (detectors.has(detector.kind)) {
        throw new Error(`A detector for agent kind "${detector.kind}" is already registered`);
      }
      detectors.set(detector.kind, detector);
    },
    detectAll: (cancelled) =>
      Promise.all([...detectors.values()].map((detector) => detectAgent(detector, cancelled))),
  };
}

async function detectAgent(detector: Detector, cancelled?: AbortSignal): Promise<DetectedAgent> {
  const { kind, label } = detector;
  return { kind, label, ...(await detectSafely(detector, cancelled)) };
}

async function detectSafely(detector: Detector, cancelled?: AbortSignal): Promise<Detection & { problem?: string }> {
  try {
    return await detector.detect(cancelled);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { found: false, problem: `Looking for ${detector.label} failed: ${reason}` };
  }
}
