// The room error report (C12). A service cannot present a tab error, so every failure uses runtime.error, which records it in the
// application log. Core defines no error state for a spec surface, so this path cannot show the failure on the room card. A report before
// the bridge exists waits for attach. Clearing a cause prevents later reports but cannot withdraw an existing record (C238).

export interface ViewErrorApi {
  runtime: { error(where: string, text: string): Promise<unknown> };
}

export interface RoomReport {
  report(where: string, text: string): void;
  // Stops tracking the cause; runtime.error records each failure and has no withdrawal call.
  clear(where: string): void;
  attach(api: ViewErrorApi): void;
}

export function createRoomReport(): RoomReport {
  let attached: ViewErrorApi | null = null;
  const pending: Array<[string, string]> = [];
  // The open error of each where, the newest last.
  const open = new Map<string, string>();
  return {
    report(where, text) {
      open.delete(where);
      open.set(where, text);
      if (attached === null) {
        pending.push([where, text]);
        return;
      }
      show(attached, where, text);
    },
    clear(where) {
      if (!open.delete(where)) return;
      for (let at = pending.length - 1; at >= 0; at -= 1) if (pending[at]![0] === where) pending.splice(at, 1);
    },
    attach(api) {
      attached = api;
      for (const [where, text] of pending.splice(0)) show(api, where, text);
    },
  };
}

function show(api: ViewErrorApi, where: string, text: string): void {
  void api.runtime.error(where, text);
}

// The room and its service share the same runtime error path. The service cannot call tab.* (core docs/spec/plugins.md#services).
export function serviceReport(api: ViewErrorApi): RoomReport {
  const report = createRoomReport();
  report.attach(api);
  return report;
}
