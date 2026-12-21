import type { Detector } from "./detector.ts";
import { findOnPath } from "./find-binary.ts";
import { readVersion } from "./read-version.ts";
import { currentSystem, type System } from "./system.ts";

const defaultVersionTimeLimitMs = 5000;

export type CliAgent = Pick<Detector, "kind" | "label"> & { binaryName: string };

export type DetectOptions = { system?: System; versionTimeLimitMs?: number };

export function createCliDetector(
  { kind, label, binaryName }: CliAgent,
  { system = currentSystem(), versionTimeLimitMs = defaultVersionTimeLimitMs }: DetectOptions = {},
): Detector {
  return {
    kind,
    label,
    async detect(cancelled) {
      const binaryPath = await findOnPath(binaryName, system);
      if (binaryPath === undefined) return { found: false };
      const options = { env: system.env, timeLimitMs: versionTimeLimitMs, cancelled };
      const version = await readVersion(binaryPath, options);
      return { found: true, binaryPath, version };
    },
  };
}
