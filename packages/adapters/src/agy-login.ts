import type { Profile } from "@urakle/protocol";
import type { LoginQuery } from "./adapter.ts";

export function agyLoginQuery(profile: Profile): LoginQuery {
  return {
    command: profile.binaryPath ?? "agy",
    args: ["login", "--status"],
    env: { ...profile.env },
    read: () => undefined,
    finish: () => ({ login: "signed-in" }),
    readFailure: (errorOutput) => (/\bnot signed in\b/i.test(errorOutput) ? { login: "signed-out" } : undefined),
  };
}
