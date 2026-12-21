import type { Detector } from "./detector.ts";
import { findOnPath, isExecutableFile } from "./find-binary.ts";
import { readVersion } from "./read-version.ts";
import { currentSystem, type System } from "./system.ts";

const defaultVersionTimeLimitMs = 5000;

export type CliAgent = Pick<Detector, "kind" | "label"> & { binaryName: string };

export type DetectOptions = { system?: System; versionTimeLimitMs?: number };

export function createCliDetector(
  { kind, label, binaryName }: CliAgent,
  { system = currentSystem(), versionTimeLimitMs = defaultVersionTimeLimitMs }: DetectOptions = {},
): Detector {
  const findBinary: Detector["findBinary"] = async (cancelled) => {
    const binaryPath = await findOnPath(binaryName, system, isExecutableFile, cancelled);
    return binaryPath === undefined ? { found: false } : { found: true, binaryPath };
  };
  return {
    kind,
    label,
    findBinary,
    async detect(cancelled) {
      const lookup = await findBinary(cancelled);
      if (!lookup.found) return lookup;
      const options = { env: system.env, timeLimitMs: versionTimeLimitMs, cancelled };
      const version = await readVersion(lookup.binaryPath, options);
      return { ...lookup, version };
    },
  };
}
