import assert from "node:assert/strict";
import { test } from "node:test";
import { attachedImages, outgoingMessage } from "./outgoing-message.ts";

test("a message carries the images that were uploaded, and no list when there are none", () => {
  const attached = [...attachedImages(["one.png"]), { key: "still uploading" }];
  assert.deepEqual(outgoingMessage("look", attached), { prompt: "look", images: ["one.png"] });
  assert.deepEqual(outgoingMessage("look", attachedImages(undefined)), { prompt: "look" });
});
