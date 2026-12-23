import assert from "node:assert/strict";
import { test } from "node:test";
import { createCheckProblems } from "./check-problems.ts";

const first = { id: "a", label: "First", agent: "claude" };
const second = { ...first, id: "b", label: "Second" };

test("a reason is printed once per profile, whichever check meets it, and always returned in full", () => {
  const printed: string[] = [];
  const problems = createCheckProblems((message) => printed.push(message));
  const exited = { reason: "it ended with exit code 1", detail: "Not signed in" };
  assert.equal(problems.report(first, "models", exited), "it ended with exit code 1: Not signed in");
  assert.equal(problems.report(first, "limits", { ...exited, detail: "at 10:15" }), "it ended with exit code 1: at 10:15");
  assert.equal(problems.report(first, "skills", { reason: "it was slow" }), "it was slow");
  problems.report(second, "limits", exited);
  assert.deepEqual(printed, [
    'could not check the models of "First": it ended with exit code 1: Not signed in',
    'could not check the skills of "First": it was slow',
    'could not check the limits of "Second": it ended with exit code 1: Not signed in',
  ]);
});
