import { flushSync } from "react-dom";

export type TransitionKind = "switch" | "layout";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

export async function withTransition(kind: TransitionKind, update: () => void): Promise<void> {
  const isAnimated = "startViewTransition" in document && !reducedMotion.matches && !document.hidden;
  if (!isAnimated) return flushSync(update);
  document.documentElement.dataset.transition = kind;
  const transition = document.startViewTransition(() => flushSync(update));
  transition.ready.catch(() => undefined);
  await transition.updateCallbackDone;
}
