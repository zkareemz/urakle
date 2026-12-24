import { agyAdapter } from "./agy-adapter.ts";
import { claudeAdapter } from "./claude-adapter.ts";
import { codexAdapter } from "./codex-adapter.ts";
import { openCodeAdapter } from "./opencode-adapter.ts";
import { createAdapterRegistry } from "./registry.ts";

export const { registerAdapter, getAdapter } = createAdapterRegistry();

registerAdapter(claudeAdapter);
registerAdapter(codexAdapter);
registerAdapter(agyAdapter);
registerAdapter(openCodeAdapter);
