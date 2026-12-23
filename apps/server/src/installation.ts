import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Installation } from "@urakle/update";
import { installFolder } from "./app-folders.ts";

type Manifest = { version: string; repository: { url: string } };

export const installation: Installation = readInstallation();

function readInstallation(): Installation {
  const { version, repository } = JSON.parse(readFileSync(join(installFolder, "package.json"), "utf8")) as Manifest;
  const { pathname } = new URL(repository.url);
  return { folder: installFolder, version, repository: pathname.replace(/^\/|\.git$/g, "") };
}
