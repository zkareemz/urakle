import type { Profile } from "@urakle/protocol";
import type { QueryProblem } from "./profile-query.ts";

export type CheckedPart = "login" | "models" | "limits" | "skills";

export type CheckProblems = {
  report(profile: Profile, part: CheckedPart, problem: QueryProblem): string;
};

export function createCheckProblems(print: (message: string) => void): CheckProblems {
  const printed = new Set<string>();
  return {
    report({ id, label }, part, { reason, detail }) {
      const text = detail === undefined ? reason : `${reason}: ${detail}`;
      const key = JSON.stringify([id, reason]);
      if (!printed.has(key)) {
        printed.add(key);
        print(`could not check the ${part} of "${label}": ${text}`);
      }
      return text;
    },
  };
}
