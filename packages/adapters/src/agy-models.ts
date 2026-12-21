import type { AgentModel, Profile } from "@urakle/protocol";
import type { ModelsQuery } from "./adapter.ts";

const effortLabel = /^(.+) \((none|low|medium|high|xhigh|max)\)$/i;

export function agyModelsQuery(profile: Profile): ModelsQuery {
  const models = new Map<string, AgentModel>();
  return {
    command: profile.binaryPath ?? "agy",
    args: ["models"],
    env: { ...profile.env },
    read(line) {
      const [id, label, extra] = line.trim().split("\t");
      if (!id || /\s/.test(id) || !label || extra !== undefined) return;
      const match = effortLabel.exec(label);
      const level = match?.[2]?.toLowerCase();
      if (!level || !match?.[1] || !id.endsWith("-" + level)) {
        if (!models.has(id)) models.set(id, { id, label });
        return;
      }
      const base = id.slice(0, -level.length - 1);
      if (!base) return;
      const model = models.get(base) ?? { id: base, label: match[1] };
      model.effortLevels ??= [];
      if (!model.effortLevels.includes(level)) model.effortLevels.push(level);
      models.set(base, model);
    },
    finish: () => models.size ? { models: [...models.values()] } : undefined,
  };
}
