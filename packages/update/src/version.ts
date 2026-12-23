export function isNewer(candidate: string, current: string): boolean {
  const [left, right] = [versionParts(candidate), versionParts(current)];
  if (left === undefined || right === undefined) return false;
  const difference = left.map((part, index) => part - (right[index] ?? 0)).find((value) => value !== 0);
  return difference !== undefined && difference > 0;
}

export function requireVersion(text: string | undefined, source: string): string {
  if (text === undefined || versionParts(text) === undefined) throw new Error(`${source} did not name a version`);
  return text;
}

function versionParts(version: string): number[] | undefined {
  return /^\d+\.\d+\.\d+$/.test(version) ? version.split(".").map(Number) : undefined;
}
