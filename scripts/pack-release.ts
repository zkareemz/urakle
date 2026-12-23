import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderHomebrewFormula } from "./homebrew-formula.ts";

type RootManifest = {
  name: string;
  version: string;
  description?: string;
  license?: string;
  engines?: Record<string, string>;
  repository?: { type: string; url: string };
  homepage?: string;
  bugs?: { url: string };
  keywords?: string[];
};

type WorkspacePackageManifest = {
  name: string;
  dependencies?: Record<string, string>;
};

export type PackReleaseOptions = {
  rootFolder?: string;
  outFolder?: string;
  versionOverride?: string;
  repoSlugOverride?: string;
};

export type PackedRelease = {
  version: string;
  tarballPath: string;
  latestTarballPath: string;
  checksumPath: string;
  formulaPath: string;
  sha256: string;
};

const defaultRootFolder = fileURLToPath(new URL("../", import.meta.url));

export function packRelease(options: PackReleaseOptions = {}): PackedRelease {
  const rootFolder = resolve(options.rootFolder ?? defaultRootFolder);
  const outFolder = resolve(options.outFolder ?? join(rootFolder, "dist", "release"));
  const rootManifest = JSON.parse(readFileSync(join(rootFolder, "package.json"), "utf8")) as RootManifest;
  const version = normalizeVersion(options.versionOverride ?? process.env.URAKLE_RELEASE_VERSION ?? rootManifest.version);
  const repoSlug = options.repoSlugOverride ?? process.env.URAKLE_REPO ?? parseRepoSlug(rootManifest.repository?.url);

  verifyBuiltOutputs(rootFolder);

  rmSync(outFolder, { recursive: true, force: true });
  const stageFolder = join(outFolder, "package");
  mkdirSync(stageFolder, { recursive: true });

  for (const docFile of ["README.md", "LICENSE"]) {
    const source = join(rootFolder, docFile);
    if (existsSync(source)) copyFileSync(source, join(stageFolder, docFile));
  }

  const binFolder = join(stageFolder, "apps", "server", "bin");
  mkdirSync(binFolder, { recursive: true });
  for (const binFile of ["urakle.js", "urakle-agent.js"]) {
    copyFileSync(join(rootFolder, "apps", "server", "bin", binFile), join(binFolder, binFile));
  }
  chmodSync(join(binFolder, "urakle.js"), 0o755);

  copyRuntimeFolder(
    join(rootFolder, "apps", "server", "dist"),
    join(stageFolder, "apps", "server", "dist"),
    (name) => !name.endsWith(".d.ts"),
  );
  copyRuntimeFolder(join(rootFolder, "apps", "web", "dist"), join(stageFolder, "apps", "web", "dist"), () => true);

  const bundledNames = stageInternalPackages(rootFolder, stageFolder, version);
  const releaseManifest = {
    name: rootManifest.name,
    version,
    description: rootManifest.description ?? "Local browser UI for AI coding agent CLIs.",
    license: rootManifest.license ?? "MIT",
    type: "module",
    bin: {
      urakle: "./apps/server/bin/urakle.js",
    },
    engines: rootManifest.engines ?? { node: ">=22.18" },
    repository: { type: "git", url: `git+https://github.com/${repoSlug}.git` },
    homepage: rootManifest.homepage,
    bugs: rootManifest.bugs,
    keywords: rootManifest.keywords,
    dependencies: Object.fromEntries(bundledNames.map((pkgName) => [pkgName, version])),
    bundleDependencies: bundledNames,
  };

  writeFileSync(join(stageFolder, "package.json"), `${JSON.stringify(releaseManifest, null, 2)}\n`);
  writeFileSync(join(stageFolder, ".npmignore"), "");

  runNpmPack(stageFolder, outFolder);
  rmSync(stageFolder, { recursive: true, force: true });

  const tarballName = `${rootManifest.name}-${version}.tgz`;
  const tarballPath = join(outFolder, tarballName);
  if (!existsSync(tarballPath)) {
    throw new Error(`Expected packed tarball was not created: ${tarballPath}`);
  }

  const latestTarballPath = join(outFolder, `${rootManifest.name}.tgz`);
  copyFileSync(tarballPath, latestTarballPath);

  const sha256 = createHash("sha256").update(readFileSync(tarballPath)).digest("hex");
  const checksumPath = `${tarballPath}.sha256`;
  writeFileSync(checksumPath, `${sha256}  ${tarballName}\n`);

  const formulaPath = join(outFolder, "urakle.rb");
  writeFileSync(
    formulaPath,
    renderHomebrewFormula({
      repoSlug,
      version,
      sha256,
      description: releaseManifest.description,
      license: releaseManifest.license,
    }),
  );

  return { version, tarballPath, latestTarballPath, checksumPath, formulaPath, sha256 };
}

function verifyBuiltOutputs(rootFolder: string): void {
  const required = [
    join(rootFolder, "apps", "server", "dist", "main.js"),
    join(rootFolder, "apps", "web", "dist", "index.html"),
  ];
  for (const packageDir of readdirSync(join(rootFolder, "packages"))) {
    const packageRoot = join(rootFolder, "packages", packageDir);
    if (statSync(packageRoot).isDirectory()) {
      required.push(join(packageRoot, "dist", "index.js"));
    }
  }
  const missing = required.filter((path) => !existsSync(path));
  if (missing.length > 0) {
    throw new Error(`Build outputs are missing (run pnpm build first): ${missing.join(", ")}`);
  }
}

function stageInternalPackages(rootFolder: string, stageFolder: string, version: string): string[] {
  const packagesRoot = join(rootFolder, "packages");
  const packageFolders = readdirSync(packagesRoot)
    .map((entry) => join(packagesRoot, entry))
    .filter((fullPath) => statSync(fullPath).isDirectory())
    .sort();

  const bundledNames: string[] = [];
  for (const packageFolder of packageFolders) {
    const sourceManifest = JSON.parse(
      readFileSync(join(packageFolder, "package.json"), "utf8"),
    ) as WorkspacePackageManifest;
    bundledNames.push(sourceManifest.name);

    const internalDeps = Object.keys(sourceManifest.dependencies ?? {}).filter((dep) => dep.startsWith("@urakle/"));
    const targetFolder = join(stageFolder, "node_modules", ...sourceManifest.name.split("/"));
    mkdirSync(targetFolder, { recursive: true });

    const packagedManifest = {
      name: sourceManifest.name,
      version,
      type: "module",
      exports: "./dist/index.js",
      ...(internalDeps.length > 0
        ? { dependencies: Object.fromEntries(internalDeps.map((dep) => [dep, version])) }
        : {}),
    };
    writeFileSync(join(targetFolder, "package.json"), `${JSON.stringify(packagedManifest, null, 2)}\n`);
    copyRuntimeFolder(
      join(packageFolder, "dist"),
      join(targetFolder, "dist"),
      (name) => !name.endsWith(".d.ts"),
    );
  }
  return bundledNames.sort();
}

function copyRuntimeFolder(sourceFolder: string, targetFolder: string, includeFile: (name: string) => boolean): void {
  mkdirSync(targetFolder, { recursive: true });
  for (const entry of readdirSync(sourceFolder, { withFileTypes: true })) {
    const sourcePath = join(sourceFolder, entry.name);
    const targetPath = join(targetFolder, entry.name);
    if (entry.isDirectory()) {
      copyRuntimeFolder(sourcePath, targetPath, includeFile);
    } else if (entry.isFile() && includeFile(entry.name)) {
      copyFileSync(sourcePath, targetPath);
    }
  }
}

function runNpmPack(stageFolder: string, outFolder: string): void {
  const cacheFolder = mkdtempSync(join(tmpdir(), "urakle-npm-cache-"));
  try {
    const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
    const result = spawnSync(npmCommand, ["pack", "--quiet", "--pack-destination", outFolder], {
      cwd: stageFolder,
      encoding: "utf8",
      shell: process.platform === "win32",
      env: { ...process.env, npm_config_cache: cacheFolder, npm_config_update_notifier: "false" },
    });
    if (result.status !== 0) {
      throw new Error(`npm pack failed (${String(result.status)}): ${result.stderr || result.stdout}`);
    }
  } finally {
    rmSync(cacheFolder, { recursive: true, force: true });
  }
}

function normalizeVersion(raw: string): string {
  const cleaned = raw.trim().replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(cleaned)) {
    throw new Error(`Invalid release version: ${raw}`);
  }
  return cleaned;
}

function parseRepoSlug(repositoryUrl: string | undefined): string {
  const match = /github\.com[:/]([^/]+\/[^/.]+)(?:\.git)?$/i.exec(repositoryUrl ?? "");
  return match?.[1] ?? "zkareemz/urakle";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packed = packRelease();
  console.log(`Packed urakle ${packed.version}:`);
  console.log(`  ${packed.tarballPath}`);
  console.log(`  ${packed.latestTarballPath}`);
  console.log(`  ${packed.checksumPath} (${packed.sha256})`);
  console.log(`  ${packed.formulaPath}`);
}
