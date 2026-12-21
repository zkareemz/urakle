import type { AgentKind } from "@urakle/protocol";

export type BinaryLookup = { found: true; binaryPath: string } | { found: false; binaryPath?: never };

export type Detection =
  | { found: true; binaryPath: string; version: string | undefined }
  | { found: false; binaryPath?: never; version?: never };

export type Detector = {
  kind: AgentKind;
  label: string;
  findBinary(cancelled?: AbortSignal): Promise<BinaryLookup>;
  detect(cancelled?: AbortSignal): Promise<Detection>;
};

type AgentResult<Result> = Pick<Detector, "kind" | "label"> & Result & { problem?: string };

export type LocatedAgent = AgentResult<BinaryLookup>;
export type DetectedAgent = AgentResult<Detection>;
