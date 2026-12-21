import { isNonEmptyString } from "./json.ts";

export function isUsableSessionId(value: unknown): value is string {
  return isNonEmptyString(value) && !value.startsWith("-");
}
