import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { JsonValue, Profile } from "@urakle/protocol";
import type { ProfileQuery } from "./adapter.ts";
import { isJsonObject, isNonEmptyString, parseJsonObject } from "./json.ts";

const userName = "opencode";
const pluginCheckGapMs = 25;
const longestPluginWaitMs = 5_000;

export function openCodeQuery<Result extends object>(
  profile: Profile,
  path: "/api/model" | "/api/skill",
  parse: (entries: JsonValue[] | undefined) => Result,
): ProfileQuery<Result> {
  const password = randomBytes(32).toString("base64url");
  const authorization = `Basic ${Buffer.from(`${userName}:${password}`).toString("base64")}`;

  async function readList(serverUrl: string, listPath: string): Promise<JsonValue[] | undefined> {
    const response = await fetch(new URL(listPath, serverUrl), { headers: { authorization } });
    if (!response.ok) throw new Error(`OpenCode answered ${listPath} with HTTP ${response.status}`);
    const answer: unknown = await response.json();
    return isJsonObject(answer) && Array.isArray(answer.data) ? answer.data : undefined;
  }

  async function waitForPlugins(serverUrl: string) {
    const waitUntil = Date.now() + longestPluginWaitMs;
    while (!(await readList(serverUrl, "/api/plugin"))?.length && Date.now() < waitUntil) await delay(pluginCheckGapMs);
  }

  async function readAnswer(serverUrl: string): Promise<Result> {
    await waitForPlugins(serverUrl);
    return parse(await readList(serverUrl, path));
  }

  return {
    command: profile.binaryPath ?? "opencode",
    args: ["serve", "--stdio", "--port", "0"],
    env: { ...profile.env, OPENCODE_PASSWORD: password },
    initialInput: "",
    read(line) {
      const serverUrl = parseJsonObject(line)?.url;
      return isNonEmptyString(serverUrl) ? readAnswer(serverUrl) : undefined;
    },
  };
}
