import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { replyTo, seeText, seeTurnEnd, sendMessage, startApp, startNewChat, type AppUnderTest } from "./app-under-test.ts";

let app: AppUnderTest;

before(async () => {
  app = await startApp();
});

after(() => app?.close());

const section = (page: Page) => page.getByRole("region", { name: "Custom profiles" });
const agentChoice = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });

async function openPicker(page: Page) {
  await startNewChat(page);
  await page.getByRole("button", { name: "Agent, model and effort" }).click();
}

async function addProfile(page: Page, name: string, configFolder: string) {
  await page.getByRole("button", { name: "Settings" }).click();
  await section(page).getByRole("button", { name: "Add profile" }).click();
  await section(page).getByRole("textbox", { name: "Name" }).fill(name);
  await section(page).getByRole("textbox", { name: "Program path" }).fill(app.agentPath);
  await section(page).getByRole("textbox", { name: "Config folder" }).fill(configFolder);
  await section(page).getByRole("button", { name: "Save" }).click();
}

test("a custom profile is added in Settings, runs a chat at once and is gone after it is deleted", async () => {
  const page = await app.openPage();
  const folder = join(app.workingFolder, "account-b");
  await addProfile(page, "Second account", folder);
  await page.getByRole("alert").getByText(`The config folder was not found: ${folder}`).waitFor();
  mkdirSync(folder);
  await section(page).getByRole("button", { name: "Save" }).click();
  await section(page).getByRole("heading", { name: "Second account" }).waitFor();

  await openPicker(page);
  await agentChoice(page, "Second account").click();
  await page.keyboard.press("Escape");
  await sendMessage(page, "hello");
  await seeText(page, replyTo("hello"));
  await seeTurnEnd(page);
  await page.getByRole("complementary", { name: "Agent limits" }).getByRole("heading", { name: "Second account" }).waitFor();

  await page.getByRole("button", { name: "Settings" }).click();
  await section(page).getByRole("button", { name: "Delete Second account" }).click();
  await section(page).getByRole("button", { name: "Delete", exact: true }).click();
  await section(page).getByText("No custom profiles yet.").waitFor();
  await openPicker(page);
  assert.equal(await page.getByRole("radio", { name: /Second account/ }).count(), 0);
  assert.equal(await agentChoice(page, "Stand-in").count(), 1);
});

test("a profile that is not signed in is shown but cannot be chosen", async () => {
  const page = await app.openPage();
  const folder = join(app.workingFolder, "signed-out");
  mkdirSync(folder);
  await addProfile(page, "No login", folder);
  await openPicker(page);
  const choice = agentChoice(page, "No login, not signed in");
  await choice.waitFor();
  assert.equal(await choice.isDisabled(), true);
  await page.getByText("No login is not signed in. Sign in with its CLI").waitFor();
  assert.equal(await agentChoice(page, "Stand-in").isChecked(), true);
});

test("a form closes when another tab deletes its profile, and Settings stays usable", async () => {
  const [page, other] = [await app.openPage(), await app.openPage()];
  const folder = join(app.workingFolder, "short-lived");
  mkdirSync(folder);
  await addProfile(page, "Short lived", folder);
  await section(page).getByRole("button", { name: "Edit Short lived" }).click();
  await section(page).getByRole("textbox", { name: "Name" }).waitFor();
  await other.getByRole("button", { name: "Settings" }).click();
  await section(other).getByRole("button", { name: "Delete Short lived" }).click();
  await section(other).getByRole("button", { name: "Delete", exact: true }).click();
  await section(page).getByRole("textbox", { name: "Name" }).waitFor({ state: "detached" });
  assert.equal(await section(page).getByRole("button", { name: "Add profile" }).isEnabled(), true);
});
