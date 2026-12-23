import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { mentionedImages } from "./mentioned-images.ts";

const onlyPosix = { skip: process.platform === "win32" && "These paths are read as on macOS and Linux." };

const found = (text: string) => mentionedImages(text, "/work", "linux").map(({ paths }) => paths[0]);

test("image files are found in every way a reply names them", onlyPosix, () => {
  const texts = {
    "Saved as chart.png.": "/work/chart.png",
    "Saved as `out/chart.png`": "/work/out/chart.png",
    "See **chart.PNG**, it is new": "/work/chart.PNG",
    "Is it (./a/../chart.jpeg)?": "/work/chart.jpeg",
    'The file is "my chart.webp"': "/work/my chart.webp",
    "The file is `my chart.gif`": "/work/my chart.gif",
    "[chart](/tmp/chart.svg)": "/tmp/chart.svg",
    "[chart](</tmp/my chart.svg>)": "/tmp/my chart.svg",
    "[chart](/tmp/my chart.svg)": "/tmp/my chart.svg",
    '![chart](chart.png "The chart")': "/work/chart.png",
    "![chart](/tmp/chart(1).png)": "/tmp/chart(1).png",
    "[sample.png](file:///tmp/sample.png) shows a circle": "/tmp/sample.png",
    "It is in ~/Pictures/chart.png now": join(homedir(), "Pictures/chart.png"),
    '<img src="chart.png">': "/work/chart.png",
    "[chart](chart.png 'The chart')": "/work/chart.png",
    "Saved “chart.png”": "/work/chart.png",
    "Saved “my chart.png”, done": "/work/my chart.png",
    "Saved «chart.png»": "/work/chart.png",
    "Saved ‘chart.png’": "/work/chart.png",
    "已保存为 chart.png。": "/work/chart.png",
    "Saved chart.png…": "/work/chart.png",
    "Saved chart.png...": "/work/chart.png",
    "Saved _chart.png_.": "/work/chart.png",
    "It is 5\" wide: chart.png is 6\" tall": "/work/chart.png",
  };
  for (const [text, path] of Object.entries(texts)) assert.equal(found(text)[0], path, text);
});

test("other readings of a name are kept for when the first is not a file", onlyPosix, () => {
  const paths = (text: string) => mentionedImages(text, "/work", "linux")[0]?.paths;
  assert.deepEqual(paths("[chart](my%20chart.png)"), ["/work/my%20chart.png", "/work/my chart.png"]);
  assert.deepEqual(paths("Run `open out/chart.png`"), ["/work/open out/chart.png", "/work/out/chart.png"]);
  assert.deepEqual(paths("[chart](bad%zz.png)"), ["/work/bad%zz.png"]);
  assert.deepEqual(paths("_chart.png"), ["/work/_chart.png", "/work/chart.png"]);
});

test("web addresses, network paths and other files are not looked up", () => {
  for (const text of [
    "https://example.com/chart.png",
    "![chart](https://example.com/chart.png)",
    "![chart](//example.com/chart.png)",
    "`\\\\server\\share\\chart.png`",
    "![dot](data:image/png;base64,AAAA.png)",
    "file://server/share/chart.png?x",
    "notes.txt and png and chart.pngx",
    "",
  ]) {
    for (const platform of ["linux", "win32"] as const) assert.deepEqual(mentionedImages(text, "/work", platform), [], text);
  }
});

test("on Windows only paths with a drive letter or inside the working folder are used", () => {
  const paths = (text: string) => mentionedImages(text, "/work", "win32").flatMap(({ paths }) => paths);
  assert.deepEqual(paths("`C:\\out\\chart.png`"), ["C:\\out\\chart.png"]);
  assert.deepEqual(paths("![chart](D:/out/chart.png)"), ["D:/out/chart.png"]);
  assert.equal(paths("chart.png").length, 1);
  for (const text of ["`\\\\?\\C:\\chart.png`", "`\\chart.png`", "`/chart.png`", "`C:chart.png`", "`chart.txt:hidden.png`"]) {
    assert.deepEqual(paths(text), [], text);
  }
});

test("each file is found once, in the order of the text, and at most ten are used", onlyPosix, () => {
  assert.deepEqual(found("b.png, then ![a](a.png), `b.png` and [a](a.png)"), ["/work/b.png", "/work/a.png"]);
  assert.deepEqual(mentionedImages("a.png and ![a](a.png)", "/work", "linux").map(({ isEmbedded }) => isEmbedded), [true]);
  assert.equal(found(Array.from({ length: 30 }, (_, index) => `${index}.png`).join(" ")).length, 10);
});

test("very long texts are searched quickly", () => {
  const size = 300_000;
  const started = performance.now();
  for (const piece of [".", "a", "![", "](", "![a](", "`", '"', "(", "[", " ", "a.png", "](a ", "\\", "!", "<", "\t"]) {
    mentionedImages(`chart.png ${piece.repeat(size / piece.length)}x`, "/work");
  }
  const duration = performance.now() - started;
  assert.ok(duration < 5000, `took ${duration} ms`);
});

test("many long runs of punctuation and spaces are searched quickly", () => {
  const started = performance.now();
  for (const run of [".".repeat(4000), "_".repeat(4000), `[a](a${" ".repeat(1900)}b)`, `[a](${" \"".repeat(900)}b")`]) {
    mentionedImages(`chart.png ${`${run}x\n`.repeat(1_000_000 / run.length)}`, "/work");
  }
  const duration = performance.now() - started;
  assert.ok(duration < 1000, `took ${duration} ms`);
});
