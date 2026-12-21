import { createCliDetector, type DetectOptions } from "./cli-detector.ts";
import type { Detector } from "./detector.ts";

export function createClaudeDetector(options?: DetectOptions): Detector {
  return createCliDetector({ kind: "claude", label: "Claude Code", binaryName: "claude" }, options);
}
