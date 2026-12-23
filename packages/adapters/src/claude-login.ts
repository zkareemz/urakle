import type { Profile } from "@urakle/protocol";
import type { LoginQuery } from "./adapter.ts";
import { parseJsonObject } from "./json.ts";

export function claudeLoginQuery(profile: Profile): LoginQuery {
  const lines: string[] = [];
  const readStatus = () => {
    const loggedIn = parseJsonObject(lines.join("\n"))?.loggedIn;
    if (typeof loggedIn !== "boolean") return undefined;
    return { login: loggedIn ? "signed-in" : "signed-out" } as const;
  };
  return {
    command: profile.binaryPath ?? "claude",
    args: ["auth", "status", "--json"],
    env: { ...profile.env },
    read(line) {
      lines.push(line);
      return undefined;
    },
    finish: readStatus,
    readFailure: readStatus,
  };
}
