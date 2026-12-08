// The state of a member row of the member section (C205, docs/spec/room.md#header). The view draws the rows from these values.
import type { RowState } from "./components";

// The state of a member: none without an open session, wait while its program asks a question, work while the room waits for its
// answer, and idle otherwise. The row shows nothing of the login of an account (docs/spec/room.md#header).
export function memberRowState(open: boolean, waited: boolean, asking: boolean): RowState {
  if (!open) return "none";
  if (asking) return "wait";
  return waited ? "work" : "idle";
}
