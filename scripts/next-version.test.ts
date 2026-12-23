import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseNextVersion, type ReleaseHistory } from "./next-version.ts";

const newCommit: ReleaseHistory = {
  manifestVersion: "0.5.0",
  releasedTags: ["v0.4.0", "v0.5.0"],
  tagsOnCommit: [],
  tagsContainingCommit: [],
};

test("raises the patch of the latest release when package.json was not changed", () => {
  assert.equal(chooseNextVersion(newCommit), "0.5.1");
  assert.equal(chooseNextVersion({ ...newCommit, releasedTags: ["v0.5.0", "v0.5.10", "v0.5.9"] }), "0.5.11");
});

test("uses the version in package.json when it is higher than the latest release", () => {
  assert.equal(chooseNextVersion({ ...newCommit, manifestVersion: "0.6.0" }), "0.6.0");
  assert.equal(chooseNextVersion({ ...newCommit, manifestVersion: "1.0.0" }), "1.0.0");
});

test("raises the patch again after a version from package.json was released", () => {
  const history = { ...newCommit, manifestVersion: "0.6.0", releasedTags: ["v0.5.7", "v0.6.0"] };
  assert.equal(chooseNextVersion(history), "0.6.1");
});

test("uses the version in package.json for the first release", () => {
  assert.equal(chooseNextVersion({ ...newCommit, releasedTags: [] }), "0.5.0");
});

test("keeps the version when a released commit is run again", () => {
  const history = { ...newCommit, tagsOnCommit: ["v0.5.0"], tagsContainingCommit: ["v0.5.0"] };
  assert.equal(chooseNextVersion(history), "0.5.0");
});

test("refuses a commit that a later release already contains", () => {
  assert.throws(() => chooseNextVersion({ ...newCommit, tagsContainingCommit: ["v0.5.0"] }), /already part of v0\.5\.0/);
});

test("ignores tags that are not release versions", () => {
  assert.equal(chooseNextVersion({ ...newCommit, releasedTags: ["v0.5.0", "v9", "v1.0.0-beta.1", "nightly"] }), "0.5.1");
});

test("refuses a version in package.json that is not a plain release version", () => {
  assert.throws(() => chooseNextVersion({ ...newCommit, manifestVersion: "0.6.0-beta.1" }), /must look like 1\.2\.3/);
});
