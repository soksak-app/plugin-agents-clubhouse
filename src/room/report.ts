// The room error report (C12, C275). A room shows its failure on its spec tab with tab.error {surface, text}, which core serves to a
// service for a mounted spec surface of its plugin and which writes the error record when the text appears (core
// docs/spec/plugin-ui.md#elements-and-statuses-of-a-spec-surface, docs/spec/plugins.md#tab-reports), so the room records nothing else.
// A failure of the service itself, which has no tab, and a tab error that core refuses are recorded with runtime.error. The tab shows
// the newest open error; when its cause is gone the tab shows the next open error, or none with text null (C238). A report before the
// bridge exists waits for attach.

export interface ViewErrorApi {
  runtime: { error(where: string, text: string): Promise<unknown> };
  calls: { request(name: string, params: unknown): Promise<unknown> };
}

export interface RoomReport {
  report(where: string, text: string): void;
  // Withdraws the open error of where once its cause is gone.
  clear(where: string): void;
  attach(api: ViewErrorApi): void;
}

// The most characters of a tab error, the text limit of a notice (core docs/spec/notifications.md#notices).
const TAB_ERROR_LIMIT = 1024;

// The shown text of the error of where: each control character written as a space, cut with an ellipsis to the limit, as core cuts a
// refused save (core docs/spec/plugins.md#tab-reports).
export function tabErrorText(where: string, text: string): string {
  const shown = [...`${where}: ${text}`.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")];
  return shown.length <= TAB_ERROR_LIMIT ? shown.join("") : `${shown.slice(0, TAB_ERROR_LIMIT - 1).join("")}…`;
}

/** The report of the room of the spec surface surface, or of the service when surface is null. */
export function createRoomReport(surface: string | null = null): RoomReport {
  let attached: ViewErrorApi | null = null;
  // The open error of each where, the newest last.
  const open = new Map<string, string>();
  // The text that the tab shows, null for none.
  let shown: string | null = null;
  // Whether a change of the open errors waits for the bridge.
  let waiting = false;
  const record = (api: ViewErrorApi, where: string, text: string): void => void api.runtime.error(where, text);
  // The tab shows the newest open error, and a tab error that core refuses is recorded instead.
  const show = (api: ViewErrorApi): void => {
    const newest = [...open].at(-1);
    const text = newest === undefined ? null : tabErrorText(newest[0], newest[1]);
    if (text === shown) return;
    shown = text;
    api.calls.request("tab.error", { surface, text }).catch(() => {
      if (newest !== undefined) record(api, newest[0], newest[1]);
    });
  };
  const pending: Array<[string, string]> = [];
  return {
    report(where, text) {
      open.delete(where);
      open.set(where, text);
      if (attached === null) {
        if (surface === null) pending.push([where, text]);
        else waiting = true;
        return;
      }
      if (surface === null) record(attached, where, text);
      else show(attached);
    },
    clear(where) {
      if (!open.delete(where)) return;
      for (let at = pending.length - 1; at >= 0; at -= 1) if (pending[at]![0] === where) pending.splice(at, 1);
      if (attached !== null && surface !== null) show(attached);
    },
    attach(api) {
      attached = api;
      for (const [where, text] of pending.splice(0)) record(api, where, text);
      if (surface !== null && waiting) {
        waiting = false;
        show(api);
      }
    },
  };
}

// The report of the service, or of the room of the spec surface surface, on the bridge of the service.
export function serviceReport(api: ViewErrorApi, surface: string | null = null): RoomReport {
  const report = createRoomReport(surface);
  report.attach(api);
  return report;
}
