import assert from "node:assert/strict";
import { test } from "node:test";
import { pastedImages } from "./pasted-image.ts";

const screenshot = new File(["x"], "image.png", { type: "image/png" });
const notes = new File(["x"], "notes.txt", { type: "text/plain" });

function pasted(files: File[], text: string): string[] {
  return pastedImages({ files, getData: () => text }).map(({ name }) => name);
}

test("images are taken from the clipboard, and other files are left out", () => {
  assert.deepEqual(pasted([screenshot, notes], ""), ["image.png"]);
  assert.deepEqual(pasted([notes], ""), []);
});

test("text on the clipboard wins over an image of it, but the name of a copied file does not count as text", () => {
  assert.deepEqual(pasted([screenshot], "a\tb\n1\t2"), []);
  assert.deepEqual(pasted([screenshot], "image.png"), ["image.png"]);
});
