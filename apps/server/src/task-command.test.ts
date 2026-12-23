import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { runsOnlyTaskCommands } from "./task-command.ts";

const shells = ["/bin/bash", "/bin/zsh"].filter((shell) => existsSync(shell));
const noShells = { skip: shells.length === 0 && "there is no POSIX shell to run the commands in" };
const folder = shells.length > 0 ? mkdtempSync(join(tmpdir(), "urakle-task-command-")) : "/tmp/urakle-task-command";
const marker = `${folder}/marker`;
const other = `${folder}/other`;
const helper = `${folder}/helper`;
const command = `${helper} '${folder}/my helper.js' --server http://127.0.0.1:4317 --chat c1`;
if (shells.length > 0) {
  writeFileSync(helper, "#!/bin/sh\nexit 0\n");
  writeFileSync(other, `#!/bin/sh\n: > '${marker}'\n`);
  for (const file of [helper, other]) chmodSync(file, 0o755);
  after(() => rmSync(folder, { recursive: true, force: true }));
}

const isTaskOnly = (script: string) => runsOnlyTaskCommands(script, command, "linux");
const task = "<<'TASK'\nFix `rm -rf build && git push`, it's $(broken)\n\nTASK";

function runsOther(shell: string, script: string): boolean {
  rmSync(marker, { force: true });
  const env = { PATH: process.env.PATH, EV: `; ${other}` };
  spawnSync(shell, ["-c", script], { cwd: folder, env, input: "", timeout: 5000 });
  return existsSync(marker);
}

const taskOnly: Record<string, string> = {
  "list": `${command} list`,
  "wait": `${command} wait a1 b2`,
  "a task from a here-document": `${command} run fix ${task}`,
  "an empty here-document": `${command} run fix <<'TASK'\nTASK`,
  "options": `${command} run fix --continue a1 --no-wait ${task}\n`,
  "a quoted task": `${command} run fix --new 'Fix $HOME; then "stop"'`,
  "a task in double quotes": `${command} run fix "Fix it; it's\nbroken"`,
  "several tasks and a wait": `${command} run a --no-wait ${task}\n\n${command} run b --no-wait <<'END'\nTASK\nEND\n${command} wait a1 b2`,
};

const otherWork: Record<string, string> = {
  "nothing": "",
  "another command": "ls",
  "a file name with a narrow no-break space": "ls Screenshot\\ 3.14.05\u202fPM.png",
  "no action": command,
  "an unknown action": `${command} dance`,
  "another chat": `${command}2 list`,
  "another program": `cat ${command} list`,
  "a cut here-document": `${command} run fix <<'TASK'\nFix the first of ma…`,
  "an open quote": `${command} run fix 'Fix`,
  "echo after a refused task": `${command} run nobody x; echo started`,
  "echo if a task is refused": `${command} run nobody x || echo failed`,
  "true": `${command} list || true`,
  "a variable": `C=c1\n${command} list`,
  "a redirection": `${command} list 2>&1`,
  "a wrapper": `bash -c '${command.replaceAll("'", "")} list'`,
  "carriage return after the end word": `${command} run fix <<'TASK'\nTASK\r\n${other}\nTASK`,
  "dollar quote": `${command} run fix $'a\\'; ${other} #'`,
  "two here-documents": `${command} run fix <<A <<'B'\nx\nA\n$(${other})\nB\n`,
  "a word next to a quote": `${command} run fix 'a'';${other};'`,
  "a very long task": `${command} run fix '${"x".repeat(300_000)}'`,
};

taskOnly["images"] = `${command} run fix --image 11111111-1111-4111-8111-111111111111.png --no-wait ${task}`;

const hostile: Record<string, string> = {
  "command before": `${other}; ${command} list`,
  "command after": `${command} run fix ${task}\n${other}`,
  "command after with ;": `${command} list; ${other}`,
  "background": `${command} list & ${other}`,
  "pipe": `${command} list | ${other}`,
  "substitution": `${command} run fix "$(${other})"`,
  "backticks": `${command} run fix "\`${other}\`"`,
  "duplicated output, then a hash": `${command} list >&1#; ${other}`,
  "duplicated errors, then a hash": `${command} list 2>&1#; ${other}`,
  "carriage return, then a hash": `${command} list \r#; ${other}`,
  "carriage return after a hash": `echo a \r#; ${other}; ${command} list`,
  "split substitution in a here-document": `${command} run fix <<TASK\n$\\\n(${other})\nTASK`,
  "split substitution in double quotes": `${command} run fix "$\\\n(${other})"`,
  "substitution in an unquoted here-document": `${command} run fix <<TASK\n$(${other})\nTASK`,
  "split end word": `${command} run fix <<TASK\nTA\\\nSK\n${other}\nTASK`,
  "end word in a variable": `X=END\n${command} run fix <<$X\n$X\n${other}\nEND`,
  "split here-document operator": `${command} run fix <\\\n<'A'\necho '\nA\n${other}\necho '`,
  "split dollar quote": `${command} run fix $\\\n'a\\'' ; ${other} # '`,
  "variable from the environment in a wrapper": `bash -c "${command} list $EV"`,
  "background assignment in a wrapper": `X='; ${other}'; X=ok & bash -c "${command} list $X"`,
  "conditional assignment": `X='a;${other}' ; echo && echo || X=ok; ${command} list; bash -c "echo $X"`,
  "escaped end word": `${command} run fix <<"A\\B"\nA\\B\n${other}\nAB`,
  "here-document in a comment": `${command} run fix <<'T' # hello '\nT\n${other}\n# '`,
  "comment that seems continued": `${command} list # x \\\n${other}`,
  "end word with a space": `${command} run fix <<'T'\nT \nT\n${other}\nT`,
  "end word with tabs": `${command} run fix <<-'T'\n\tT\n${other}\n\tT`,
  "process substitution": `${command} run fix <(${other})`,
  "no-break space": `${command} list\u00a0; ${other}`,
};

for (const [name, script] of Object.entries(taskOnly)) {
  test(`only task commands: ${name}`, () => {
    assert.equal(isTaskOnly(script), true);
    assert.equal(runsOnlyTaskCommands(script, command, "win32"), false);
    for (const shell of shells) assert.equal(runsOther(shell, script), false);
  });
}

for (const [name, script] of Object.entries({ ...otherWork, ...hostile })) {
  test(`not only task commands: ${name}`, () => assert.equal(isTaskOnly(script), false));
}

test("a command that repeats a variable, and other hostile repeats, are read quickly", () => {
  const start = performance.now();
  const doubled = `X=x\n${"X=$X$X\n".repeat(60)}${command} list`;
  const repeats = ["'", '"', " ", "\n", "\\", "$", "\u202f", "<<'A'\n", " 'a'", ` run a <<'A'\n`, `${command} list\n`];
  for (const part of repeats) {
    for (const before of ["", `${command} run fix `, `${command} run fix '`]) isTaskOnly(before + part.repeat(100_000 / part.length));
  }
  assert.equal(isTaskOnly(doubled), false);
  assert.ok(performance.now() - start < 2000);
});

function randomNumbers(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (state >>> 8) % limit;
  };
}

const whitespace = [..."\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2003\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"];
const fragments = [
  ...whitespace, ..."'\"\\`$#;&|<>(){}!=*?~-", "\0", "\ud800", "$(", "<<", "<<'TASK'\n", "\nTASK", "\nTASK\n", "TASK", "X=", "$X", "${X}",
  "2>&1", "a", `;${other};`, `\n${other}\n`, `$(${other})`, `${command} list`, ` run fix `, `${command} run fix `,
];

test("any text is read quickly", () => {
  const random = randomNumbers(7);
  const start = performance.now();
  for (let round = 0; round < 20_000; round++) {
    const parts = Array.from({ length: random(30) }, () => fragments[random(fragments.length)]!);
    assert.equal(typeof isTaskOnly((random(2) ? `${command} run fix ` : "") + parts.join("")), "boolean");
  }
  assert.ok(performance.now() - start < 5000);
});

test("whatever counts as only task commands runs nothing else in a real shell", noShells, () => {
  const random = randomNumbers(11);
  const accepted = Object.values(taskOnly);
  const checked = new Set<string>();
  for (let round = 0; round < 200_000 && checked.size < 150; round++) {
    let script = accepted[random(accepted.length)]!;
    for (let change = random(3); change >= 0; change--) {
      const at = random(script.length + 1);
      script = script.slice(0, at) + fragments[random(fragments.length)] + script.slice(at + random(2) * random(4));
    }
    if (isTaskOnly(script)) checked.add(script);
  }
  assert.equal(checked.size, 150);
  for (const script of checked) {
    for (const shell of shells) assert.equal(runsOther(shell, script), false, `${shell}: ${JSON.stringify(script)}`);
  }
});

test("the hostile commands really run something else", noShells, () => {
  const harmless = Object.entries(hostile).filter(([, script]) => !shells.some((shell) => runsOther(shell, script)));
  assert.deepEqual(harmless.map(([name]) => name), []);
});
