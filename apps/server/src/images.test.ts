import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { maxImageBytes } from "@urakle/protocol";
import { createImages, maxAgentImageBytes, requireImages, type Images } from "./images.ts";

const png = Buffer.from("\x89PNG\r\n\x1a\nrest", "latin1");
const samples = {
  png: { data: png, mediaType: "image/png" },
  jpg: { data: Buffer.from("\xff\xd8\xff\xe0rest", "latin1"), mediaType: "image/jpeg" },
  gif: { data: Buffer.from("GIF89arest"), mediaType: "image/gif" },
  webp: { data: Buffer.from("RIFF\n\0\0\0WEBPVP8 "), mediaType: "image/webp" },
};

let root: string;
let folder: string;
let images: Images;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "urakle-images-"));
  folder = join(root, "images");
  images = createImages(folder);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

test("an image is saved under a new name that tells its type, read from its content", async () => {
  for (const [extension, { data, mediaType }] of Object.entries(samples)) {
    const name = await images.save(data);
    assert.match(name, new RegExp(`^[0-9a-f-]{36}\\.${extension}$`));
    assert.deepEqual(images.find(name), { name, path: join(folder, name), mediaType });
    assert.deepEqual(readFileSync(join(folder, name)), data);
  }
  assert.notEqual(await images.save(png), await images.save(png));
});

test("saved images can be read only by the user", { skip: process.platform === "win32" }, async () => {
  const name = await images.save(png);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(join(folder, name)).mode & 0o777, 0o600);
});

test("other files and images that are too large are not saved", async () => {
  for (const data of [Buffer.alloc(0), Buffer.from("<svg/>"), Buffer.from("BM bitmap")]) {
    await assert.rejects(images.save(data), /not a PNG, JPEG, GIF or WebP image/);
  }
  const largest = Buffer.concat([png, Buffer.alloc(maxImageBytes - png.length)]);
  await assert.rejects(images.save(Buffer.concat([largest, png])), /larger than 3\.75 MB/);
  assert.ok(images.find(await images.save(largest)));
});

const chatA = "00000000-0000-4000-8000-00000000000a";
const chatB = "00000000-0000-4000-8000-00000000000b";

const keep = async (chatId: string, data: Buffer) => (await images.keep(chatId, data))?.name;

test("an image from an agent is kept once per chat, never shared between chats", async () => {
  const kept = await images.keep(chatA, png);
  const name = kept!.name;
  assert.deepEqual([kept?.isNew, await images.keep(chatA, png)], [true, { name, isNew: false }]);
  assert.notEqual(await keep(chatB, png), name);
  assert.notEqual(await keep(chatA, samples.gif.data), name);
  assert.equal(readdirSync(folder).length, 3);
  assert.deepEqual(images.find(name), { name, path: join(folder, name), mediaType: "image/png" });
  writeFileSync(join(folder, name), "cut off");
  await keep(chatA, png);
  assert.deepEqual(readFileSync(join(folder, name)), png);
});

test("agents can also show SVG drawings and larger images, but no other files", async () => {
  const drawings = [
    '<svg xmlns="http://www.w3.org/2000/svg"/>',
    "<svg/>",
    '\ufeff<?xml version="1.0"?>\n<!-- made by a tool -->\n<!DOCTYPE svg>\n<svg\nwidth="1"/>',
    "<!-- a -> b, <svg> --><svg></svg>",
    `<!-- ${"long ".repeat(2000)}--><svg></svg>`,
    '<!DOCTYPE svg PUBLIC "x" "y" [ <!ENTITY ns "http://www.w3.org/2000/svg"> ]>\n<svg xmlns="&ns;"/>',
  ];
  for (const text of drawings) assert.match((await keep(chatA, Buffer.from(text))) ?? "", /\.svg$/, text.slice(0, 60));
  const others = ["", "<html><svg></svg></html>", "<svgx>", "chart.png", "<!-- <svg></svg>", "<!DOCTYPE html><html><svg>", "<?xml ?>"];
  for (const text of others) assert.equal(await keep(chatA, Buffer.from(text)), undefined, text);
  const largest = Buffer.concat([png, Buffer.alloc(maxAgentImageBytes - png.length)]);
  assert.ok(await keep(chatA, largest));
  assert.equal(await keep(chatA, Buffer.concat([largest, png])), undefined);
});

test("the start of a drawing is read quickly, also when it never becomes one", async () => {
  const started = performance.now();
  for (const piece of ["<!---->", "<!--", "<?>", "<!DOCTYPE[", "<!DOCTYPE>", "] ", "\n", "<"]) {
    await keep(chatA, Buffer.from(piece.repeat(100_000 / piece.length)));
  }
  const duration = performance.now() - started;
  assert.ok(duration < 2000, `took ${duration} ms`);
});

test("only names that urakle gave are looked up", async () => {
  const name = await images.save(png);
  writeFileSync(join(root, name), png);
  writeFileSync(join(folder, "notes.png"), png);
  const missing = "00000000-0000-4000-8000-000000000001.png";
  for (const other of ["", "notes.png", missing, `../${name}`, `..\\${name}`, `${name}/`, name.replace("png", "svg"), name.replace("png", "constructor")]) {
    assert.equal(images.find(other), undefined, other);
  }
});

test("a message is refused with too many images or one that is gone", async () => {
  const name = await images.save(png);
  assert.deepEqual(requireImages(images, "a", undefined), []);
  assert.deepEqual(requireImages(images, "a", [name]).map(({ path }) => path), [join(folder, name)]);
  assert.throws(() => requireImages(images, "a", Array(6).fill(name)), { message: "A message can have at most 5 images.", chatId: "a" });
  images.remove([name]);
  assert.throws(() => requireImages(images, "a", [name]), { message: /no longer available/, chatId: "a" });
});

test("cleaning up removes only old images that no chat uses", async () => {
  images.removeUnused([]);
  const [used, unused, recent] = [await images.save(png), await images.save(png), await images.save(png)];
  writeFileSync(join(folder, "notes.png"), png);
  const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
  for (const name of [used, unused, "notes.png"]) utimesSync(join(folder, name), twoDaysAgo, twoDaysAgo);
  images.removeUnused([used]);
  assert.deepEqual(readdirSync(folder).sort(), [used, recent, "notes.png"].sort());
  images.remove([unused, "notes.png", "../images"]);
  assert.deepEqual(readdirSync(folder).sort(), [used, recent, "notes.png"].sort());
});
