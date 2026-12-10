// The rows of the member section (C205, C230, docs/spec/room.md#header and #member-section). The room publishes them in the status members,
// and the member section of the room card draws one memberRow of ui/members.json per row.
import { t } from "../i18n";

// The state of a member row: work while the room waits for its answer, wait while its program asks a question, idle while its session is
// open, none without an open session.
export type RowState = "work" | "wait" | "idle" | "none";

/** A row of the status members: the props of a member row of the section (src/room/members-surface.ts). */
export interface MemberRowProps {
  id: string;
  name: string;
  state: RowState;
  badge: { text: string; tone: "ok" | "warn" | "err" | "acc" | "neutral"; title?: string | null } | null;
  // Whether a tab shows the session of the member, which the press of the row makes active.
  shown: boolean;
  title: string;
}

// The state of a member: none without an open session, wait while its program asks a question, work while the room waits for its
// answer, and idle otherwise. The row shows nothing of the login of an account (docs/spec/room.md#header).
export function memberRowState(open: boolean, waited: boolean, asking: boolean): RowState {
  if (!open) return "none";
  if (asking) return "wait";
  return waited ? "work" : "idle";
}

// What the room knows of its members: whether a session is open, the members whose answer it waits for and whose program asks, the
// problem of the last check, the progress of the open report and whether a tab shows the session.
export interface RowFacts {
  open: (id: string) => boolean;
  waited: ReadonlySet<string>;
  asking: ReadonlySet<string>;
  problemOf: (id: string) => string | null;
  progress: ReadonlyMap<string, string>;
  // The members whose last report reached its total (C239).
  finished: ReadonlySet<string>;
  shown: (id: string) => boolean;
}

const WORDS = { work: "stateWorking", wait: "stateAsks", idle: "stateIdle", none: "stateNone" } as const;

// The row of each member in the order of the group. Its Badge is the problem of the last check (docs/spec/room.md#check), else the
// question of its program, else the leader, else the work with the progress of its open report (C204), else 끝 for an idle member
// whose last report reached its total (C239); an idle row draws no Badge, as the board `Room — 탭으로` shows.
export function memberRows(members: readonly { id: string; name: string; leader: boolean }[], facts: RowFacts, lang: "en" | "ko"): MemberRowProps[] {
  return members.map((entry) => {
    const state = memberRowState(facts.open(entry.id), facts.waited.has(entry.id), facts.asking.has(entry.id));
    const problem = facts.problemOf(entry.id);
    const badge: MemberRowProps["badge"] =
      problem !== null ? { text: t("stateProblem", lang), tone: "err", title: problem }
      : state === "wait" ? { text: t("stateAsks", lang), tone: "warn" }
      : entry.leader ? { text: t("leader", lang), tone: state === "work" ? "acc" : "neutral" }
      : state === "work" ? { text: facts.progress.get(entry.id) ?? t("stateWorking", lang), tone: "acc" }
      : state === "idle" && facts.finished.has(entry.id) ? { text: t("stateDone", lang), tone: "ok" }
      : null;
    const word = state === "idle" && facts.finished.has(entry.id) ? t("stateDone", lang) : t(WORDS[state], lang);
    return { id: entry.id, name: entry.name, state, badge, shown: facts.shown(entry.id), title: `${entry.name} · ${problem ?? word}` };
  });
}
