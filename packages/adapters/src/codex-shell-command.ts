const wrapper = /^(?:\/usr(?:\/local)?|\/opt\/homebrew)?\/bin\/(?:ba|z)?sh -l?c /;
const quotedPart = /[\w@%+=:,./-]+|'([^']*)'|"([^"$`\\!]*)"/y;

export function withoutShellWrapper(command: string): string {
  let at = wrapper.exec(command)?.[0].length;
  if (at === undefined) return command;
  let script = "";
  while (at < command.length) {
    quotedPart.lastIndex = at;
    const part = quotedPart.exec(command);
    if (part === null) return command;
    script += part[1] ?? part[2] ?? part[0];
    at = quotedPart.lastIndex;
  }
  return script;
}
