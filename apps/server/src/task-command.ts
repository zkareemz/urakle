export const helperErrorPrefix = "urakle-agent error: ";
export const chatStoppedMessage = "The user stopped this chat.";

const maxLength = 200_000;
const action = / +(?:list|run|wait)(?=[ \n]|$)/y;
const argument = / +(?:[\w.,:/@-]+|'[^']*'|"[^"$`\\!]*")(?=[ \n]|$)/y;
const hereDocument = / +<<'([A-Za-z_]\w*)'\n/y;
const lineBreak = /\n+/y;
const unsupportedCharacter = /[\0\r]/;

export function runsOnlyTaskCommands(
  script: string,
  taskCommand: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform === "win32" || script.length > maxLength || unsupportedCharacter.test(script)) return false;
  let at = 0;
  do {
    if (!script.startsWith(taskCommand, at)) return false;
    at += taskCommand.length;
    if (!skip(action)) return false;
    while (skip(argument));
    const endWord = skip(hereDocument)?.[1];
    if (endWord !== undefined) {
      const end = script.indexOf(`\n${endWord}\n`, at - 1);
      if (end === -1 && !script.endsWith(`\n${endWord}`)) return false;
      at = end === -1 ? script.length : end + endWord.length + 1;
    }
  } while (skip(lineBreak) && at < script.length);
  return at === script.length;

  function skip(pattern: RegExp): RegExpExecArray | undefined {
    pattern.lastIndex = at;
    const found = pattern.exec(script) ?? undefined;
    if (found) at = pattern.lastIndex;
    return found;
  }
}

export function reportsRefusal(output: string): boolean {
  const reasons = output.split(helperErrorPrefix).slice(1);
  return reasons.some((reason) => !reason.startsWith(chatStoppedMessage));
}
