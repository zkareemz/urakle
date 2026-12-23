export type Fields = Record<string, unknown>;
export type FieldsCheck = (fields: Fields) => boolean;

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isString(value: unknown): value is string {
  return typeof value === "string";
}

export function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

export function isTrue(value: unknown): value is true {
  return value === true;
}

export function isOptional<Value>(
  value: unknown,
  isPresent: (value: unknown) => value is Value,
): value is Value | undefined;
export function isOptional(value: unknown, isPresent: (value: unknown) => boolean): boolean;
export function isOptional(value: unknown, isPresent: (value: unknown) => boolean): boolean {
  return value === undefined || isPresent(value);
}

export function isListOf<Item>(value: unknown, isItem: (item: unknown) => item is Item): value is Item[];
export function isListOf(value: unknown, isItem: (item: unknown) => boolean): boolean;
export function isListOf(value: unknown, isItem: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(isItem);
}

export function isStringList(value: unknown): value is string[] {
  return isListOf(value, isString);
}

export function isKnownType<Type extends string>(checks: Record<Type, FieldsCheck>, type: unknown): type is Type {
  return isString(type) && Object.hasOwn(checks, type);
}
