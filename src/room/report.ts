// The error report of the room page (C12). Each failure goes to the one error display path of the window through the view call
// tab.error (core docs/spec/native-surfaces.md#view-surfaces): the window shows it as a toast and writes its record. runtime.error
// only records an error that the view shows itself, so it is not the display call. A refused tab.error (its text must be 1 to
// 1024 characters without control characters) is recorded with runtime.error, so the error stays in the application log.
// A report before the bridge exists waits for attach. An error stays on the tab only while its cause lasts (C238).

export interface ViewErrorApi {
  calls: { request(command: string, params: unknown): Promise<unknown> };
  runtime: { error(where: string, text: string): Promise<unknown> };
}

export interface RoomReport {
  report(where: string, text: string): void;
  // Withdraws the error of where once its cause is gone (C238): the tab shows the newest other open error, or none with tab.error(null),
  // which returns the tab to the phase `ready` of core.surfaces.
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
      if (attached === null) return;
      const newest = [...open].at(-1);
      if (newest === undefined) withdraw(attached);
      else show(attached, newest[0], newest[1]);
    },
    attach(api) {
      attached = api;
      for (const [where, text] of pending.splice(0)) show(api, where, text);
    },
  };
}

function withdraw(api: ViewErrorApi): void {
  void api.calls.request("tab.error", null).catch((refusal: unknown) => {
    void api.runtime.error("room report", `tab.error(null) refused: ${String((refusal as Error)?.message ?? refusal)}`);
  });
}

function show(api: ViewErrorApi, where: string, text: string): void {
  const shown = `${where}: ${text}`;
  void api.calls.request("tab.error", shown).catch((refusal: unknown) => {
    // The fallback record is the last path: when runtime.error fails too, its rejection is unhandled and stays visible.
    void api.runtime.error("room report", `tab.error refused (${String((refusal as Error)?.message ?? refusal)}): ${shown}`);
  });
}

// The report of the service (src/service.ts), attached to its bridge. Core refuses tab.error to a service (core docs/spec/plugins.md#services),
// so each failure reaches the application log through runtime.error, which records the refusal with the full text (C264).
export function serviceReport(api: ViewErrorApi): RoomReport {
  const report = createRoomReport();
  report.attach(api);
  return report;
}
