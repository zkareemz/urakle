import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat } from "@urakle/protocol";
import { folderName, recentFolders } from "./recent-folders.ts";

const chatIn = (workingFolder: string, parent?: Chat["parent"]): Chat => ({
  id: workingFolder, title: "", profileId: "p", workingFolder, status: "idle", ...(parent && { parent }),
});

test("a folder is named after its last part on every system", () => {
  assert.equal(folderName("/work/atlas/"), "atlas");
  assert.equal(folderName("C:\\work\\atlas"), "atlas");
  assert.equal(folderName("/"), "/");
});

test("the usual folder comes first, then those of the latest chats, each once and at most four", () => {
  const chats = ["/a", "/b", "/a", "/c", "/d", "/e"].map((path) => chatIn(path));
  assert.deepEqual(recentFolders(chats, "/usual", "/usual").map(({ label }) => label), ["usual", "a", "b", "c"]);
});

test("a chosen folder that is not recent is added without growing the list", () => {
  const chats = ["/a", "/b", "/c", "/d"].map((path) => chatIn(path));
  assert.deepEqual(recentFolders(chats, "/new", undefined).map(({ path }) => path), ["/new", "/a", "/b", "/c"]);
});

test("folders with the same name show the folder they are in", () => {
  const chats = [chatIn("/one/app"), chatIn("/two/app"), chatIn("/docs")];
  assert.deepEqual(recentFolders(chats, undefined, undefined).map(({ label }) => label), ["one/app", "two/app", "docs"]);
});

test("sub-chats do not count", () => {
  assert.deepEqual(recentFolders([chatIn("/a", { chatId: "main", agentName: "x" })], undefined, undefined), []);
});
