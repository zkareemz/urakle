import type { Profile } from "@urakle/protocol";
import type { LoginQuery, LoginState } from "./adapter.ts";
import { codexQuery } from "./codex-query.ts";
import { isJsonObject, type JsonObject } from "./json.ts";

export function codexLoginQuery(profile: Profile): LoginQuery {
  const { CODEX_API_KEY: apiKey = process.env["CODEX_API_KEY"] } = profile.env ?? {};
  return codexQuery(
    profile,
    "account/read",
    (result) => ({ login: result && (apiKey ? "signed-in" : readLogin(result)) }),
    () => ({ refreshToken: false }),
  );
}

function readLogin({ account, requiresOpenaiAuth }: JsonObject): LoginState | undefined {
  if (isJsonObject(account) || requiresOpenaiAuth === false) return "signed-in";
  return account === null && requiresOpenaiAuth === true ? "signed-out" : undefined;
}
