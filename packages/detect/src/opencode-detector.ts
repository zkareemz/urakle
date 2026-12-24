import { createCliDetector, type DetectOptions } from "./cli-detector.ts";
import type { Detector } from "./detector.ts";

export function createOpenCodeDetector(options?: DetectOptions): Detector {
  return createCliDetector({ kind: "opencode", label: "OpenCode", binaryName: "opencode" }, options);
}
