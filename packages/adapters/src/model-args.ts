import type { TurnRequest } from "./adapter.ts";

export function modelArgs({ profile, model, effort }: TurnRequest, style: "long" | "go" | "codex" = "long") {
  const codex = style === "codex";
  const options: string[] = [];
  if (model !== undefined) options.push("--model", model);
  if (effort !== undefined) {
    if (codex) options.push("-c", `model_reasoning_effort=${JSON.stringify(effort)}`);
    else options.push("--effort", effort);
  }
  const args = profile.extraArgs ?? [];
  if (!options.length) return { options, extra: args };

  const extra: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") {
      extra.push(...args.slice(i));
      break;
    }
    const flag = style === "go" ? arg.replace(/^-([^-])/, "--$1") : arg;
    if (model !== undefined) {
      if (flag === "--model" || (codex && arg === "-m")) {
        i++;
        continue;
      }
      if (flag.startsWith("--model=") || (codex && arg.startsWith("-m"))) continue;
    }
    if (effort !== undefined && !codex) {
      if (flag === "--effort") {
        i++;
        continue;
      }
      if (flag.startsWith("--effort=")) continue;
    }
    if (codex) {
      const separate = arg === "-c" || arg === "--config";
      const setting = separate ? args[i + 1] : /^(?:--config=|-c=?)(.+)$/.exec(arg)?.[1];
      const key = setting?.split("=", 1)[0]?.trim();
      if ((model !== undefined && key === "model") || (effort !== undefined && key === "model_reasoning_effort")) {
        if (separate) i++;
        continue;
      }
    }
    extra.push(arg);
  }
  return { options, extra };
}
