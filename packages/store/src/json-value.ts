import type { JsonValue } from "@urakle/protocol";

export function isJsonValue(value: unknown, ancestors = new Set<object>()): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  if (!Array.isArray(value) && !isPlainObject(value)) return false;
  ancestors.add(value);
  const parts: unknown[] = Array.isArray(value) ? Array.from(value) : Object.values(value);
  const isValid = parts.every((part) => isJsonValue(part, ancestors));
  ancestors.delete(value);
  return isValid;
}

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
