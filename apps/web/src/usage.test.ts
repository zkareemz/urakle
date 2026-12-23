import assert from "node:assert/strict";
import { test } from "node:test";
import { shortTermPercent, usageSentences } from "./usage.ts";

test("usage is summed up in one sentence", () => {
  const limits = { hourly: { hours: 5, usedPercent: 31.6 }, weekly: { usedPercent: 61 } };
  assert.equal(shortTermPercent(limits, 0), 32);
  assert.deepEqual(usageSentences(limits, 0), ["32% of the 5-hour limit used, 61% of the week"]);
  assert.deepEqual(usageSentences({ weekly: { usedPercent: 5 } }, 0), ["5% of the weekly limit used"]);
});

test("model groups have a sentence each and the fullest one counts for the profile", () => {
  const limits = {
    groups: [
      { name: "Gemini", hourly: { hours: 1, usedPercent: 18 } },
      { name: "Others", hourly: { hours: 0.5, usedPercent: 40 }, weekly: { usedPercent: 12 } },
    ],
  };
  assert.equal(shortTermPercent(limits, 0), 40);
  assert.deepEqual(usageSentences(limits, 0), [
    "Gemini: 18% of the hourly limit used",
    "Others: 40% of the 30-minute limit used, 12% of the week",
  ]);
});

test("readings that are missing or past their reset are left out", () => {
  const expired = { hourly: { hours: 5, usedPercent: 90, resetsAt: 10 } };
  assert.equal(shortTermPercent(expired, 10), undefined);
  assert.equal(shortTermPercent(expired, 9), 90);
  assert.equal(shortTermPercent(undefined, 0), undefined);
  assert.deepEqual(usageSentences(expired, 10), []);
});
