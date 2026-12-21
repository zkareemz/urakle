import assert from "node:assert/strict";
import { test } from "node:test";
import { maskSecrets } from "./mask-secrets.ts";

test("masks the values of variables whose names suggest a secret, everywhere they appear", () => {
  const env = { SOME_API_KEY: "value-one", db_password: " value-two\n", AUTH_TOKEN: "value-three", MY_SECRET: "value-four" };
  assert.equal(
    maskSecrets("value-one, value-two, value-three, value-four, value-one", env),
    "[hidden], [hidden], [hidden], [hidden], [hidden]",
  );
});

test("masks a secret completely when another one is its beginning", () => {
  assert.equal(maskSecrets("abcdefgh-longer", { A_KEY: "abcdefgh", B_KEY: "abcdefgh-longer" }), "[hidden]");
});

test("leaves other variables, short values and missing values alone", () => {
  const env = { CONFIG_DIR: "/some/folder", MAX_TOKENS: "32000", EMPTY_KEY: "", MISSING_KEY: undefined };
  const text = "No access to /some/folder after 32000 tokens";
  assert.equal(maskSecrets(text, env), text);
});

const filler = "0123456789abcdefghijABCDEFGHIJ";
for (const token of [
  `sk-${filler}`,
  `ghp_${filler}`,
  `github_pat_${filler}`,
  `xoxb-${filler}`,
  `AIza${filler}`,
  `eyJ${filler}.${filler}.${filler}`,
]) {
  test(`masks a token that starts with ${token.slice(0, 4)}`, () => {
    assert.equal(maskSecrets(`refused "${token}".`, {}), `refused "[hidden]".`);
  });
}

test("masks a bearer token but not ordinary words after Bearer", () => {
  assert.equal(maskSecrets(`Authorization: Bearer ${filler}`, {}), "Authorization: Bearer [hidden]");
  assert.equal(maskSecrets("Bearer authentication failed", {}), "Bearer authentication failed");
});

test("leaves ordinary error text alone", () => {
  const text = "error: unknown option '--task-something-very-long-here' in /home/user/risk-assessment-of-something.ts:12";
  assert.equal(maskSecrets(text, {}), text);
});
