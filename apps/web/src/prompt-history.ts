export type Recalled = { index: number; prompt: string };

export function recallPrompt(prompts: readonly string[], from: number | undefined, step: -1 | 1): Recalled | undefined {
  const start = from ?? prompts.length;
  const index = Math.min(Math.max(start + step, 0), prompts.length);
  if (index === start) return undefined;
  return { index, prompt: prompts[index] ?? "" };
}
