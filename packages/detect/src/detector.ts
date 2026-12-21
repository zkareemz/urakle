import type { AgentKind } from "@urakle/protocol";

export type Detection =
  | { found: true; binaryPath: string; version: string | undefined }
  | { found: false; binaryPath?: never; version?: never };

export type Detector = {
  kind: AgentKind;
  label: string;
  detect(cancelled?: AbortSignal): Promise<Detection>;
};

export type DetectedAgent = Pick<Detector, "kind" | "label"> & Detection & { problem?: string };
