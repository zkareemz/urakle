import type { ProtocolVersion } from "./types.ts";

export const protocolVersion: ProtocolVersion = 4;
export const webSocketPath = "/ws";
export const imagesPath = "/images";
export const maxImageBytes = 3.75 * 1024 * 1024;
export const maxImagesPerMessage = 5;
