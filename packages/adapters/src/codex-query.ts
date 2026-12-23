import type { JsonValue, Profile } from "@urakle/protocol";
import type { ProfileQuery } from "./adapter.ts";
import { isJsonObject, parseJsonObject, type JsonObject } from "./json.ts";

export function codexQuery<Result extends object>(
  profile: Profile,
  method: "account/read" | "model/list" | "account/rateLimits/read" | "skills/list",
  parse: (result: JsonObject | undefined) => Result | { cursor: string },
  params: (cursor?: string) => JsonValue | undefined = () => undefined,
): ProfileQuery<Result> {
  const clientInfo = { name: "urakle", version: "0.0.0" };
  let id = 1;

  function request(cursor?: string) {
    return JSON.stringify({ method, id: ++id, params: params(cursor) });
  }

  return {
    command: profile.binaryPath ?? "codex",
    args: ["app-server", "--listen", "stdio://"],
    env: { ...profile.env },
    initialInput: JSON.stringify({ method: "initialize", id, params: { clientInfo } }),
    read(line) {
      const message = parseJsonObject(line);
      if (message?.id !== id) return;
      const result = isJsonObject(message.result) ? message.result : undefined;
      if (id === 1 && result) {
        return { input: JSON.stringify({ method: "initialized" }) + "\n" + request() };
      }
      const response = parse(result);
      if ("cursor" in response) return { input: request(response.cursor) };
      return response;
    },
  };
}
