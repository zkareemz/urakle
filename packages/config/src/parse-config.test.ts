import assert from "node:assert/strict";
import { inspect } from "node:util";
import { test } from "node:test";
import { ConfigError } from "./index.ts";
import { parseConfig } from "./parse-config.ts";

const linuxSource = {
  configPath: "/data/urakle/config.json",
  system: { platform: "linux", env: {}, homeFolder: "/home/tester" },
} as const;

const windowsSource = {
  configPath: "D:\\urakle\\config.json",
  system: { platform: "win32", env: {}, homeFolder: "C:\\Users\\tester" },
} as const;

const validProfile = { id: "work", label: "Work", agent: "some-agent" };

function errorFrom(text: string): ConfigError {
  try {
    parseConfig(text, linuxSource);
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    return error;
  }
  assert.fail("expected parseConfig to throw");
}

test("reads every field", () => {
  const config = {
    profiles: [
      { ...validProfile, binaryPath: "/opt/agent", env: { TOKEN: "abc", EMPTY: "" }, extraArgs: ["--flag", ""] },
      { ...validProfile, id: "home" },
    ],
    defaultWorkingFolder: "/work",
    port: 4000,
  };
  assert.deepEqual(parseConfig(JSON.stringify(config), linuxSource), config);
});

test("every field is optional", () => {
  assert.deepEqual(parseConfig("{}", linuxSource), { profiles: [] });
});

test("keeps equals signs in env values and extraArgs", () => {
  const profile = { ...validProfile, env: { OPTIONS: "a=b=c", PADDED: "=" }, extraArgs: ["--key=a=b", "="] };
  assert.deepEqual(parseConfig(JSON.stringify({ profiles: [profile] }), linuxSource).profiles, [profile]);
});

test("expands a leading ~ in env values, binaryPath and defaultWorkingFolder", () => {
  const text = JSON.stringify({
    profiles: [{ ...validProfile, binaryPath: "~/bin/agent", env: { DIR: "~/.agent-work", HOME_DIR: "~" } }],
    defaultWorkingFolder: "~/code",
  });
  const onLinux = parseConfig(text, linuxSource);
  assert.equal(onLinux.profiles[0]?.binaryPath, "/home/tester/bin/agent");
  assert.deepEqual(onLinux.profiles[0]?.env, { DIR: "/home/tester/.agent-work", HOME_DIR: "/home/tester" });
  assert.equal(onLinux.defaultWorkingFolder, "/home/tester/code");

  const onWindows = parseConfig(text, windowsSource);
  assert.equal(onWindows.profiles[0]?.binaryPath, "C:\\Users\\tester\\bin/agent");
  assert.deepEqual(onWindows.profiles[0]?.env, {
    DIR: "C:\\Users\\tester\\.agent-work",
    HOME_DIR: "C:\\Users\\tester",
  });
  assert.equal(onWindows.defaultWorkingFolder, "C:\\Users\\tester\\code");
});

test("expands ~\\ only on Windows", () => {
  const text = JSON.stringify({ profiles: [{ ...validProfile, env: { DIR: "~\\work" } }] });
  assert.equal(parseConfig(text, windowsSource).profiles[0]?.env?.DIR, "C:\\Users\\tester\\work");
  assert.equal(parseConfig(text, linuxSource).profiles[0]?.env?.DIR, "~\\work");
});

test("leaves any other ~ and all extraArgs untouched", () => {
  const profile = { ...validProfile, env: { A: "~other/x", B: "/a/~/b", C: "$HOME/x" }, extraArgs: ["~/x", "~"] };
  assert.deepEqual(parseConfig(JSON.stringify({ profiles: [profile] }), linuxSource).profiles, [profile]);
});

test("changes only the leading ~/ of a value", () => {
  const env = { LIST: "~/a:https://h/x", PARENT: "~/a/../b", SLASHES: "~/a//b/" };
  const text = JSON.stringify({ profiles: [{ ...validProfile, env }] });
  assert.deepEqual(parseConfig(text, linuxSource).profiles[0]?.env, {
    LIST: "/home/tester/a:https://h/x",
    PARENT: "/home/tester/a/../b",
    SLASHES: "/home/tester/a//b/",
  });
  const rootHome = { ...linuxSource, system: { ...linuxSource.system, homeFolder: "/" } };
  assert.equal(parseConfig(text, rootHome).profiles[0]?.env?.PARENT, "/a/../b");
});

test("~ without a usable home folder names the field, not its value", () => {
  const text = JSON.stringify({ profiles: [{ ...validProfile, env: { DIR: "~/secret-value" } }] });
  for (const homeFolder of [undefined, "", "home/tester"]) {
    const source = { ...linuxSource, system: { ...linuxSource.system, homeFolder } };
    assert.throws(() => parseConfig(text, source), {
      name: "ConfigError",
      message:
        "Invalid config in /data/urakle/config.json: profiles[0].env.DIR starts with ~, but the home folder (HOME) is missing or not an absolute path. Fix it or write the full path",
    });
    assert.deepEqual(parseConfig('{"defaultWorkingFolder":"/work"}', source).defaultWorkingFolder, "/work");
  }
});

test("ignores one leading byte order mark", () => {
  assert.deepEqual(parseConfig('\uFEFF{"port":4000}', linuxSource), { profiles: [], port: 4000 });
  assert.match(errorFrom('\uFEFF\uFEFF{"port":4000}').message, /the file is not valid JSON/);
});

test("keeps emoji, escaped surrogate pairs and the replacement character", () => {
  const text = String.raw`{"profiles":[{"id":"😀 \ud83d\ude00 \ufffd �","label":"Work","agent":"some-agent",
    "env":{"KEY_\ud83d\ude00_�":"\ud83d\ude00�"},"extraArgs":["😀�"]}]}`;
  assert.deepEqual(parseConfig(text, linuxSource).profiles, [
    { ...validProfile, id: "😀 😀 \ufffd \ufffd", env: { "KEY_😀_\ufffd": "😀\ufffd" }, extraArgs: ["😀\ufffd"] },
  ]);
});

test("accepts Windows absolute paths on Windows", () => {
  const text = JSON.stringify({ defaultWorkingFolder: "D:\\code" });
  assert.equal(parseConfig(text, windowsSource).defaultWorkingFolder, "D:\\code");
});

const invalidConfigs: [config: unknown, problem: string][] = [
  [[], "the file must contain a JSON object"],
  [null, "the file must contain a JSON object"],
  [{ prot: 1 }, "prot is not a known field (expected one of: profiles, defaultWorkingFolder, port)"],
  [{ port: "4000" }, "port must be a whole number from 1 to 65535"],
  [{ port: 0 }, "port must be a whole number from 1 to 65535"],
  [{ port: 65536 }, "port must be a whole number from 1 to 65535"],
  [{ port: 80.5 }, "port must be a whole number from 1 to 65535"],
  [{ port: null }, "port must be a whole number from 1 to 65535"],
  [{ defaultWorkingFolder: 1 }, "defaultWorkingFolder must be a string"],
  [{ defaultWorkingFolder: "" }, "defaultWorkingFolder must not be empty"],
  [{ defaultWorkingFolder: "code" }, "defaultWorkingFolder must be an absolute path or start with ~/"],
  [{ profiles: {} }, "profiles must be an array"],
  [{ profiles: ["work"] }, "profiles[0] must be an object"],
  [{ profiles: [validProfile, { ...validProfile, id: undefined }] }, "profiles[1].id is required"],
  [{ profiles: [{ ...validProfile, label: " " }] }, "profiles[0].label must not be empty"],
  [{ profiles: [{ ...validProfile, agent: 7 }] }, "profiles[0].agent must be a string"],
  [
    { profiles: [{ ...validProfile, binaryPath: "agent" }] },
    "profiles[0].binaryPath must be an absolute path or start with ~/",
  ],
  [
    { profiles: [{ ...validProfile, args: [] }] },
    "profiles[0].args is not a known field (expected one of: id, label, agent, binaryPath, env, extraArgs)",
  ],
  [{ profiles: [{ ...validProfile, env: ["A=b"] }] }, "profiles[0].env must be an object"],
  [{ profiles: [{ ...validProfile, env: { A: "b", LIMIT: 5 } }] }, "profiles[0].env.LIMIT must be a string"],
  [{ profiles: [{ ...validProfile, env: { "": "value" } }] }, "the empty name in profiles[0].env must not be empty"],
  [
    { profiles: [validProfile, { ...validProfile, id: "home", env: { A: "b", "DIR=second": "value" } }] },
    'the name "DIR=…" in profiles[1].env must not contain "="',
  ],
  [
    { profiles: [{ ...validProfile, env: { "DIR=second": 5 } }] },
    'the name "DIR=…" in profiles[0].env must not contain "="',
  ],
  [
    { profiles: [{ ...validProfile, env: { "=DIR": "value" } }] },
    'the name of profiles[0].env[0] must not contain "="',
  ],
  [
    { profiles: [{ ...validProfile, env: { "D\0IR=x": "value" } }] },
    'the name of profiles[0].env[0] must not contain "="',
  ],
  [
    { profiles: [{ ...validProfile, env: { 1: "a", "DIR=second": "value" } }] },
    'the name "DIR=…" in profiles[0].env must not contain "="',
  ],
  [{ "\0": 1 }, "the file has a field that is not known (expected one of: profiles, defaultWorkingFolder, port)"],
  [
    { profiles: [{ ...validProfile, "=x": "x" }] },
    "profiles[0] has a field that is not known (expected one of: id, label, agent, binaryPath, env, extraArgs)",
  ],
  [
    { profiles: [{ ...validProfile, "KEY=secret-value": "x" }] },
    "profiles[0].KEY=… is not a known field (expected one of: id, label, agent, binaryPath, env, extraArgs)",
  ],
  [
    { profiles: [{ ...validProfile, env: { "DIR\0": "value" } }] },
    "the name of profiles[0].env[0] must not contain NUL characters",
  ],
  [{ profiles: [{ ...validProfile, env: { DIR: "a\0b" } }] }, "profiles[0].env.DIR must not contain NUL characters"],
  [
    { profiles: [{ ...validProfile, extraArgs: ["--flag", "a\0b"] }] },
    "profiles[0].extraArgs[1] must not contain NUL characters",
  ],
  [
    { profiles: [{ ...validProfile, binaryPath: "/opt/agent\0" }] },
    "profiles[0].binaryPath must not contain NUL characters",
  ],
  [{ defaultWorkingFolder: "~/code\0" }, "defaultWorkingFolder must not contain NUL characters"],
  [
    { profiles: [{ ...validProfile, id: "work\ud800" }] },
    "profiles[0].id must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { profiles: [{ ...validProfile, id: "\udc00work" }] },
    "profiles[0].id must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { profiles: [{ ...validProfile, id: "\ude00\ud83d" }] },
    "profiles[0].id must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { profiles: [{ ...validProfile, label: "\ud800" }] },
    "profiles[0].label must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { profiles: [{ ...validProfile, agent: "\ud800" }] },
    "profiles[0].agent must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { profiles: [{ ...validProfile, binaryPath: "/opt/\ud800" }] },
    "profiles[0].binaryPath must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { profiles: [{ ...validProfile, env: { DIR: "~/\ud800" } }] },
    "profiles[0].env.DIR must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { profiles: [{ ...validProfile, env: { A: "b", "DIR\ud800": "value" } }] },
    "the name of profiles[0].env[1] must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { profiles: [{ ...validProfile, extraArgs: ["--flag", "\ud800"] }] },
    "profiles[0].extraArgs[1] must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [
    { defaultWorkingFolder: "/\ud800" },
    "defaultWorkingFolder must not contain incomplete Unicode characters (unpaired surrogates)",
  ],
  [{ profiles: [{ ...validProfile, extraArgs: "--flag" }] }, "profiles[0].extraArgs must be an array"],
  [{ profiles: [{ ...validProfile, extraArgs: ["--n", 5] }] }, "profiles[0].extraArgs[1] must be a string"],
  [
    { profiles: [validProfile, { ...validProfile, id: "home" }, validProfile] },
    "profiles[2].id must be unique, but profiles[0].id is the same",
  ],
  [
    { profiles: [{ ...validProfile, id: "home" }, validProfile, validProfile, validProfile] },
    "profiles[2].id must be unique, but profiles[1].id is the same",
  ],
  [{ profiles: [validProfile, validProfile, { ...validProfile, label: "" }] }, "profiles[2].label must not be empty"],
];

for (const [config, problem] of invalidConfigs) {
  const text = JSON.stringify(config);
  test(`rejects ${text}`, () => {
    assert.equal(errorFrom(text).message, `Invalid config in /data/urakle/config.json: ${problem}`);
  });
}

test("a large list of unique ids loads quickly, and a repeat of its first id is reported with both positions", () => {
  const profiles = Array.from({ length: 100_000 }, (_, index) => ({ ...validProfile, id: `work-${index}` }));
  const startedAt = performance.now();
  assert.deepEqual(parseConfig(JSON.stringify({ profiles }), linuxSource).profiles, profiles);
  assert.ok(performance.now() - startedAt < 5_000, "checking ids must not compare each id with all earlier ones");
  assert.equal(
    errorFrom(JSON.stringify({ profiles: [...profiles, profiles[0]] })).message,
    "Invalid config in /data/urakle/config.json: profiles[100000].id must be unique, but profiles[0].id is the same",
  );
});

test("rejects malformed JSON with its location when known", () => {
  assert.equal(
    errorFrom('{\n  "port": 4000,\n}').message,
    "Invalid config in /data/urakle/config.json: the file is not valid JSON (line 3 column 1)",
  );
  assert.match(errorFrom("").message, /the file is not valid JSON/);
});

test("errors never reveal env values", () => {
  const malformed = '{"profiles":[{"env":{"KEY":"secret-value" "B":secret-value}}]}';
  const unquoted = '{"KEY":secret-value}';
  const wrongType = JSON.stringify({
    profiles: [{ ...validProfile, env: { KEY: ["secret-value"], OTHER: "secret-value" } }],
  });
  for (const text of [malformed, unquoted, wrongType]) {
    assert.doesNotMatch(inspect(errorFrom(text)), /secret/);
  }
});

test("errors about env names, NULs, unpaired surrogates and paths never reveal their contents", () => {
  const invalidProfiles = [
    { "KEY=secret-value": "x" },
    { "secret-name\0=secret-value": "x" },
    { env: { "secret-name\0=secret-value": "x" } },
    { env: { "KEY=secret-name": "secret-value" } },
    { env: { "KEY=secret-name": ["secret-value"] } },
    { env: { "secret-name\0": "secret-value" } },
    { env: { "": "secret-value" } },
    { env: { KEY: "secret-value\0" } },
    { extraArgs: ["--token=secret-value\0"] },
    { binaryPath: "/secret-value\0" },
    { env: { "secret-name\ud800": "secret-value" } },
    { env: { KEY: "secret-value\ud800" } },
    { extraArgs: ["--token=secret-value\ud800"] },
    { binaryPath: "/secret-value\ud800" },
  ];
  const configs = [
    ...invalidProfiles.map((fields) => ({ profiles: [{ ...validProfile, ...fields }] })),
    { defaultWorkingFolder: "/secret-value\0" },
    { defaultWorkingFolder: "/secret-value\ud800" },
  ];
  for (const config of configs) {
    assert.doesNotMatch(inspect(errorFrom(JSON.stringify(config))), /secret/);
  }
});

test("on Windows, env names that differ only in case are rejected; elsewhere they are separate variables", () => {
  const text = JSON.stringify({ profiles: [{ ...validProfile, env: { A: "1", Path: "first", PATH: "second" } }] });
  assert.deepEqual(parseConfig(text, linuxSource).profiles[0]?.env, { A: "1", Path: "first", PATH: "second" });
  assert.throws(() => parseConfig(text, windowsSource), {
    message:
      "Invalid config in D:\\urakle\\config.json: profiles[0].env.Path and profiles[0].env.PATH differ only in case, but Windows treats them as one variable",
  });
});
