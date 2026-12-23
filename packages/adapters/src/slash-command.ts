const slashCommand = /^\/[^\s/]+(?=\s|$)/;

export function leadingSlashCommand(prompt: string): string | undefined {
  return slashCommand.exec(prompt)?.[0];
}
