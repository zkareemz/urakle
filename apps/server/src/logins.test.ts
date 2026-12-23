import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoginState } from "@urakle/adapters";
import type { Profile, ServerMessage } from "@urakle/protocol";
import { createLoginMonitor } from "./logins.ts";
import { createProfiles } from "./profiles.ts";

const profileOf = (id: string): Profile => ({ id, label: id, agent: "claude" });
const settled = () => new Promise((resolve) => setImmediate(resolve));

function monitorOf(ids: string[], answers: Record<string, LoginState | undefined | Error>) {
  const profiles = createProfiles(ids.map(profileOf));
  const published: ServerMessage[] = [];
  const checked: string[] = [];
  const signedIn: string[] = [];
  const monitor = createLoginMonitor({
    profiles,
    publish: (message) => published.push(message),
    async read(_query, { id }) {
      checked.push(id);
      const answer = answers[id];
      if (answer instanceof Error) throw answer;
      return answer;
    },
    onSignedIn: ({ id }) => signedIn.push(id),
  });
  return { profiles, monitor, published, checked, signedIn };
}

test("only a profile that says it is signed out counts as signed out", async (t) => {
  const { monitor, published } = monitorOf(["in", "out", "unknown", "broken"], {
    in: "signed-in", out: "signed-out", unknown: undefined, broken: new Error("offline"),
  });
  t.after(() => monitor.pause());
  monitor.start();
  await settled();
  assert.deepEqual(["in", "out", "unknown", "broken"].filter(monitor.isSignedOut), ["out"]);
  assert.deepEqual(published, [{ type: "login", profileId: "out", signedOut: true }]);
});

test("a signed-out profile is checked again until it is signed in, and a failed check changes nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100_000 });
  const answers: Record<string, LoginState | Error> = { in: "signed-in", out: "signed-out" };
  const { monitor, published, checked, signedIn } = monitorOf(["in", "out"], answers);
  t.after(() => monitor.pause());
  monitor.start();
  await settled();
  monitor.start();
  await settled();
  assert.deepEqual(checked, ["in", "out", "out"]);
  answers.out = new Error("offline");
  t.mock.timers.tick(120_000);
  await settled();
  assert.equal(monitor.isSignedOut("out"), true);
  answers.out = "signed-in";
  t.mock.timers.tick(120_000);
  await settled();
  assert.equal(monitor.isSignedOut("out"), false);
  assert.deepEqual(published, [{ type: "login", profileId: "out", signedOut: true }, { type: "login", profileId: "out" }]);
  assert.deepEqual(signedIn, ["out"]);
  t.mock.timers.tick(120_000);
  await settled();
  assert.deepEqual(checked, ["in", "out", "out", "out", "out"]);
});

test("a profile with extra arguments is not checked, because they can change how it signs in", async () => {
  const { monitor, checked } = monitorOf([], { local: "signed-out" });
  await monitor.check({ ...profileOf("local"), extraArgs: ["--oss"] });
  assert.deepEqual([checked, monitor.isSignedOut("local")], [[], false]);
});

test("an answer for a profile that changed meanwhile is ignored", async () => {
  const { profiles, monitor, published } = monitorOf([], { mine: "signed-out" });
  const entry = profileOf("mine");
  const before = profileOf("mine");
  profiles.putCustom({ entry, profile: before });
  const check = monitor.check(before);
  profiles.putCustom({ entry, profile: profileOf("mine") });
  await check;
  assert.deepEqual([published, monitor.isSignedOut("mine")], [[], false]);
});
