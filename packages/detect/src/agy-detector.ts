import { createCliDetector, type DetectOptions } from "./cli-detector.ts";
import type { Detector } from "./detector.ts";

export function createAgyDetector(options?: DetectOptions): Detector {
  return createCliDetector({ kind: "agy", label: "agy", binaryName: "agy" }, options);
}
