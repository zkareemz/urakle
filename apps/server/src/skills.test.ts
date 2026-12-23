import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { SkillsQuery } from "@urakle/adapters";
import type { AgentSkill, Profile, ServerMessage } from "@urakle/protocol";
import { openSqliteStore, type Store } from "@urakle/store";
import { createChatService } from "./chat-service.ts";
import { createImages } from "./images.ts";
import { createLimitsMonitor } from "./limits.ts";
import { createProfiles } from "./profiles.ts";
import { runProfileQuery } from "./profile-query.ts";
import { createSkillDiscovery, type SkillDiscovery } from "./skills.ts";

const skill = (name: string): AgentSkill => ({ name, invocation: `/${name} ` });
const profile: Profile = { id: "agent", label: "Agent", agent: "claude", binaryPath: "agent" };

let folder: string;
let store: Store;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-skills-")));
  store = openSqliteStore(join(folder, "urakle.sqlite"));
});

afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

test("discovery shares a running query per profile and folder, keeps the last result and forgets failures", async () => {
  const calls: { folder: string; query: SkillsQuery }[] = [];
  let answers: (AgentSkill[] | undefined | Error)[] = [[skill("first")], new Error("broken"), undefined, [skill("second")]];
  const discovery = createSkillDiscovery(async (query, workingFolder) => {
    calls.push({ folder: workingFolder, query });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  });
  assert.equal(discovery.cached(profile, "/a"), undefined);
  const first = discovery.refresh(profile, "/a");
  assert.equal(discovery.refresh(profile, "/a"), first);
  assert.deepEqual(await first, [skill("first")]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.folder, "/a");
  assert.equal(calls[0]?.query.runsIn, "working-folder");
  assert.equal(await discovery.refresh(profile, "/a"), undefined);
  assert.deepEqual(discovery.cached(profile, "/a"), [skill("first")]);
  assert.equal(await discovery.refresh(profile, "/b"), undefined);
  assert.equal(discovery.cached(profile, "/b"), undefined);
  assert.deepEqual(await discovery.refresh({ ...profile, id: "other" }, "/a"), [skill("second")]);
  assert.deepEqual(discovery.cached(profile, "/a"), [skill("first")]);
  answers = [];
  assert.equal(await discovery.refresh({ ...profile, agent: "unknown" }, "/a"), undefined);
  assert.equal(calls.length, 4);
});

function serviceWith(skills: SkillDiscovery | undefined, protectedFolders: string[] = []) {
  const broadcasts: ServerMessage[] = [];
  const broadcast = (message: ServerMessage) => void broadcasts.push(message);
  const service = createChatService({
    store, skills, protectedFolders, broadcast, profiles: createProfiles([profile]),
    limits: createLimitsMonitor(createProfiles([]), broadcast, async () => undefined),
    images: createImages(join(folder, "images")),
  });
  const replies: ServerMessage[] = [];
  const client = { reply: (message: ServerMessage) => void replies.push(message), drained: async () => true };
  return { service, client, replies, broadcasts };
}

function stubDiscovery(answers: (AgentSkill[] | undefined)[]) {
  const results = new Map<string, AgentSkill[]>();
  const discovery: SkillDiscovery = {
    cached: (_, workingFolder) => results.get(workingFolder),
    async refresh(_, workingFolder) {
      const answer = answers.shift();
      if (answer) results.set(workingFolder, answer);
      return answer;
    },
  };
  return discovery;
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

test("list-skills answers only the asking page: the cached list first, then a changed one", async () => {
  const chatId = store.createChat({ profileId: "agent", workingFolder: folder }).id;
  const { service, client, replies, broadcasts } = serviceWith(stubDiscovery([[skill("a")], [skill("a")], [skill("a"), skill("b")]]));
  service.handle({ type: "list-skills", chatId }, client);
  await settled();
  assert.deepEqual(replies, [{ type: "skills", chatId, skills: [skill("a")] }]);
  service.handle({ type: "list-skills", chatId }, client);
  await settled();
  assert.equal(replies.length, 2);
  service.handle({ type: "list-skills", chatId }, client);
  await settled();
  assert.deepEqual(replies.slice(2), [
    { type: "skills", chatId, skills: [skill("a")] },
    { type: "skills", chatId, skills: [skill("a"), skill("b")] },
  ]);
  assert.deepEqual(broadcasts, []);
});

test("list-skills reports unavailable skills only when nothing is cached, and unknown chats as errors", async () => {
  const chatId = store.createChat({ profileId: "agent", workingFolder: folder }).id;
  const { service, client, replies } = serviceWith(stubDiscovery([undefined, [skill("a")], undefined]));
  service.handle({ type: "list-skills", chatId }, client);
  await settled();
  service.handle({ type: "list-skills", chatId }, client);
  await settled();
  service.handle({ type: "list-skills", chatId }, client);
  await settled();
  service.handle({ type: "list-skills", chatId: "missing" }, client);
  assert.deepEqual(replies, [
    { type: "skills", chatId, skills: [], unavailable: true },
    { type: "skills", chatId, skills: [skill("a")] },
    { type: "skills", chatId, skills: [skill("a")] },
    { type: "error", message: 'Unknown chat "missing".', chatId: "missing" },
  ]);
  const withoutDiscovery = serviceWith(undefined);
  withoutDiscovery.service.handle({ type: "list-skills", chatId }, withoutDiscovery.client);
  assert.deepEqual(withoutDiscovery.replies, [{ type: "skills", chatId, skills: [], unavailable: true }]);
});

function cwdQuery(): SkillsQuery {
  return {
    command: process.execPath,
    args: ["-e", "console.log(process.cwd())"],
    env: {},
    runsIn: "working-folder",
    read: (line) => ({ skills: [skill(line)] }),
  };
}

test("a query runs in the given working folder, never in a protected one", async () => {
  const workingFolder = folder;
  assert.deepEqual(await runProfileQuery(cwdQuery(), { protectedFolders: [], workingFolder }), { result: { skills: [skill(workingFolder)] } });
  const refused = await runProfileQuery(cwdQuery(), { protectedFolders: [join(folder, "..")], workingFolder });
  assert.match(refused?.problem?.reason ?? "", /^The working folder cannot be/);
  const temporary = await runProfileQuery(cwdQuery(), { protectedFolders: [] });
  assert.ok(temporary?.result?.skills?.[0]);
  assert.notEqual(temporary.result.skills[0].name, workingFolder);
});
