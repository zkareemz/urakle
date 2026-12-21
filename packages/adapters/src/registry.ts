import type { AgentKind } from "@urakle/protocol";
import type { AgentAdapter } from "./adapter.ts";

export type AdapterRegistry = {
  registerAdapter(adapter: AgentAdapter): void;
  getAdapter(kind: AgentKind): AgentAdapter | undefined;
};

export function createAdapterRegistry(): AdapterRegistry {
  const adapters = new Map<AgentKind, AgentAdapter>();
  return {
    registerAdapter(adapter) {
      if (adapters.has(adapter.kind)) {
        throw new Error(`An adapter for agent kind "${adapter.kind}" is already registered`);
      }
      adapters.set(adapter.kind, adapter);
    },
    getAdapter: (kind) => adapters.get(kind),
  };
}
