import { Bot } from "lucide-react";
import type { AgentKind } from "@urakle/protocol";

const logos = import.meta.glob<string>("./logos/*.{png,svg}", { eager: true, import: "default", query: "?url" });

function logoUrl(kind: string) {
  return logos[`./logos/${kind}.svg`] ?? logos[`./logos/${kind}.png`];
}

export function AgentLogo({ agent, size = 20 }: { agent?: AgentKind; size?: number }) {
  const logo = agent && logoUrl(agent);
  if (!logo) return <Bot size={size} className="text-muted" aria-hidden="true" />;
  const dark = logoUrl(`${agent}.dark`);
  return (
    <picture className="shrink-0">
      {dark && <source media="(prefers-color-scheme: dark)" srcSet={dark} />}
      <img src={logo} alt="" width={size} height={size} className="aspect-square object-contain" />
    </picture>
  );
}
