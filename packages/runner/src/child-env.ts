export type Env = Record<string, string | undefined>;

export function childEnv(base: Env, overrides: Env = {}, platform: NodeJS.Platform = process.platform): Env {
  if (platform !== "win32") return { ...base, ...overrides };
  const overridden = new Set(Object.keys(overrides).map((name) => name.toUpperCase()));
  const kept = Object.entries(base).filter(([name]) => !overridden.has(name.toUpperCase()));
  return { ...Object.fromEntries(kept), ...overrides };
}
