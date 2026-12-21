import { isNonEmptyString, type JsonObject } from "./json.ts";

export function claudeRetryMessage(retry: JsonObject): string {
  const reason = retryReason(retry);
  const failure = `Claude Code's request failed${reason === "" ? "" : ` (${reason})`}.`;
  return Number.isInteger(retry.attempt) ? `${failure} Retry ${retry.attempt}.` : `${failure} Retrying.`;
}

function retryReason({ error, error_status: httpStatus }: JsonObject): string {
  const category = isNonEmptyString(error) && error !== "unknown" ? [error.replaceAll("_", " ")] : [];
  const status = Number.isInteger(httpStatus) ? [`HTTP ${httpStatus}`] : [];
  const reasons = [...category, ...status];
  return reasons.length === 0 && httpStatus === null ? "no response" : reasons.join(", ");
}
