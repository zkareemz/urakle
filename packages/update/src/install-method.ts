export type Installation = {
  folder: string;
  version: string;
  repository: string;
};

export type CommandOptions = { workingFolder?: string; readsOutput?: boolean };

export type Tools = {
  fetch: typeof fetch;
  run(command: string, args: string[], options?: CommandOptions): Promise<string>;
};

export type InstallMethod = {
  description: string;
  updateCommand: string;
  recognizes(folder: string): boolean;
  latestVersion?(installation: Installation, get: typeof fetch): Promise<string>;
  update?(installation: Installation, version: string, tools: Tools): Promise<string>;
};

export const ownUpdateCommand = "urakle update";
export const packageName = "urakle";
