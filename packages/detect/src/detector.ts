import type { AgentKind } from "@urakle/protocol";

export type BinaryLookup = { found: true; binaryPath: string } | { found: false; binaryPath?: never };

export type Detector = {
  kind: AgentKind;
  label: string;
  findBinary(cancelled?: AbortSignal): Promise<BinaryLookup>;
};

export type LocatedAgent = Pick<Detector, "kind" | "label"> & BinaryLookup & { problem?: string };
