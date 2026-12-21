import { createCliDetector, type DetectOptions } from "./cli-detector.ts";
import type { Detector } from "./detector.ts";

export function createCodexDetector(options?: DetectOptions): Detector {
  return createCliDetector({ kind: "codex", label: "Codex", binaryName: "codex" }, options);
}
