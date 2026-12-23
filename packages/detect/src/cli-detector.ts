import type { Detector } from "./detector.ts";
import { findOnPath, isExecutableFile } from "./find-binary.ts";
import { currentSystem, type System } from "./system.ts";

export type CliAgent = Pick<Detector, "kind" | "label"> & { binaryName: string };

export type DetectOptions = { system?: System };

export function createCliDetector(
  { kind, label, binaryName }: CliAgent,
  { system = currentSystem() }: DetectOptions = {},
): Detector {
  return {
    kind,
    label,
    async findBinary(cancelled) {
      const binaryPath = await findOnPath(binaryName, system, isExecutableFile, cancelled);
      return binaryPath === undefined ? { found: false } : { found: true, binaryPath };
    },
  };
}
