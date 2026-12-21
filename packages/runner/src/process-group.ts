export const onlyCheckExistence = 0;

export type GroupSignal = NodeJS.Signals | typeof onlyCheckExistence;

export type ProcessGroup = {
  signalUnlessGone(signal: GroupSignal): boolean;
};

export function createProcessGroup(groupId: number): ProcessGroup {
  let gone = false;
  return {
    signalUnlessGone(signal) {
      if (gone) return false;
      try {
        process.kill(-groupId, signal);
      } catch (error) {
        gone = (error as NodeJS.ErrnoException).code === "ESRCH";
      }
      return !gone;
    },
  };
}
