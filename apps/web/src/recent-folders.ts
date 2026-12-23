import type { Chat } from "@urakle/protocol";

export type FolderChoice = { path: string; label: string };

const maxFolders = 4;

const partsOf = (path: string) => path.split(/[\\/]/).filter(Boolean);

export function folderName(path: string): string {
  return partsOf(path).at(-1) ?? path;
}

export function recentFolders(chats: readonly Chat[], chosen: string | undefined, usual: string | undefined): FolderChoice[] {
  const used = chats.filter(({ parent }) => parent === undefined).map(({ workingFolder }) => workingFolder);
  const known = [...new Set([...(usual ? [usual] : []), ...used])].slice(0, maxFolders);
  const paths = !chosen || known.includes(chosen) ? known : [chosen, ...known.slice(0, maxFolders - 1)];
  return paths.map((path) => {
    const isAmbiguous = paths.some((other) => other !== path && folderName(other) === folderName(path));
    return { path, label: isAmbiguous ? partsOf(path).slice(-2).join("/") : folderName(path) };
  });
}
