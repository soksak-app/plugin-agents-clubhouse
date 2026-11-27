// The terminal plugins of core.plugin-categories that a summon reads (docs/spec/room.md#manifest). A summon waits for the first value of
// the watch. A watch that is refused or ends before its first value rejects each summon that waits for it, and the next summon starts a
// new watch, so no summon waits for a watch that has ended. A value without a terminal list rejects the summons with its reason.

// Starts a watch of core.plugin-categories: onValue receives each value and onFail the error of a watch that is refused or ends.
export type WatchStart = (onValue: (value: unknown) => void, onFail: (error: unknown) => void) => void;

type Waiter = { resolve: (ids: string[]) => void; reject: (error: Error) => void };
type Result = { ids: string[] } | { error: Error };

function terminalIds(value: unknown): string[] {
  const list = (value as { terminal?: unknown } | null | undefined)?.terminal;
  if (!Array.isArray(list)) throw new Error("core.plugin-categories has no terminal list");
  return list.map((entry) => {
    const id = (entry as { id?: unknown } | null | undefined)?.id;
    if (typeof id !== "string" || id === "") throw new Error(`core.plugin-categories terminal entry has no plugin id: ${JSON.stringify(entry)}`);
    return id;
  });
}

export function createTerminalPlugins(start: WatchStart, report: (text: string) => void): () => Promise<string[]> {
  // The value of the current watch, or null before its first value and after its failure.
  let result: Result | null = null;
  // The identity of the current watch; a callback of any other watch is stale and ignored.
  let current: object | null = null;
  let waiters: Waiter[] = [];

  const settle = (waiter: Waiter) => {
    if (result === null) return;
    if ("error" in result) waiter.reject(result.error);
    else waiter.resolve(result.ids);
  };

  const begin = () => {
    const run = {};
    current = run;
    start(
      (value) => {
        if (current !== run) return;
        try {
          result = { ids: terminalIds(value) };
        } catch (error) {
          result = { error: error instanceof Error ? error : new Error(String(error)) };
        }
        for (const waiter of waiters.splice(0)) settle(waiter);
      },
      (error) => {
        if (current !== run) return;
        current = null;
        result = null;
        const text = String((error as Error)?.message ?? error);
        const failure = new Error(`core.plugin-categories watch failed: ${text}`);
        const waiting = waiters.splice(0);
        // A failure that no summon waits for is reported here; a summon that waits reports it through its own error path.
        if (waiting.length === 0) report(failure.message);
        for (const waiter of waiting) waiter.reject(failure);
      },
    );
  };

  return () =>
    new Promise<string[]>((resolve, reject) => {
      if (result !== null) {
        if ("error" in result) reject(result.error);
        else resolve(result.ids);
        return;
      }
      waiters.push({ resolve, reject });
      if (current === null) begin();
    });
}
