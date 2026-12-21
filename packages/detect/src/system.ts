export type System = {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
};

export function currentSystem(): System {
  return { platform: process.platform, env: process.env };
}
