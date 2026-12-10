// The member section of the room card as a spec surface (C205, C230, docs/spec/room.md#member-section). Core draws ui/members.json
// (MEMBERS_SPEC of src/room/room-spec.ts) for each section surface; the service builds one of these per mounted section. It reads in core.sidebars the
// surface that the section follows, the active tab of its card, and follows it only while core.surfaces lists it as a surface of this
// plugin, a room tab: it watches the status members of that tab and sends the head `멤버 <n>` and one row per member. A press on a row
// runs member.show through the tree; the service runs it in the room that the section follows (src/room/room-service.ts).
import { t, tp } from "../i18n";
import type { UiRow } from "./room-ui";

const PLUGIN = "soksak-plugin-agents-clubhouse";
export const MEMBERS_STATUS = `${PLUGIN}.members`;

type Lang = "en" | "ko";
type Tone = "ok" | "warn" | "err" | "acc" | "neutral";
type State = "work" | "wait" | "idle" | "none";

/** The outside calls of a member section surface. */
export interface MembersPorts {
  // The start value section {id, sidebar, card} of the section surface (core docs/spec/plugins.md#sections).
  section: unknown;
  /** Follows a status, of core or of a surface of the plugin; the returned function ends the watch. */
  watch(name: string, listener: (value: unknown) => void, options?: { surface: string }): Promise<() => void>;
  report(where: string, text: string): void;
  /** Runs after each change of what the section shows. */
  changed(): void;
}

/** A row of the section: the props of the memberRow composition. */
export interface MemberSectionRow {
  id: string;
  name: string;
  // The state Dot: work while it answers, wait while it asks or has a problem, idle else.
  dot: "work" | "wait" | "idle";
  badgeText: string | null;
  tone: Tone;
  // The problem of a failed row under its name, null on every other row.
  detail: string | null;
  // Whether a tab shows the session of the member, which a press of the row makes active.
  shown: boolean;
}

export interface MembersView {
  state: { head: string; empty: boolean; emptyText: string };
  lists: { members: UiRow[] };
}

const STATES: readonly State[] = ["work", "wait", "idle", "none"];
const TONES: readonly Tone[] = ["ok", "warn", "err", "acc", "neutral"];
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

// A row of the status members: {id, name, state, badge, shown, title} (docs/spec/room.md#member-section).
interface StatusRow {
  id: string;
  name: string;
  state: State;
  badge: { text: string; tone: Tone; title?: string | null } | null;
  shown: boolean;
  title: string;
}

function isRow(value: unknown): value is StatusRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  const badge = row.badge as Record<string, unknown> | null;
  const badgeValid =
    badge === null ||
    (typeof badge === "object" && typeof badge.text === "string" && TONES.includes(badge.tone as Tone) && (badge.title === undefined || badge.title === null || typeof badge.title === "string"));
  return isText(row.id) && typeof row.name === "string" && STATES.includes(row.state as State) && badgeValid && typeof row.shown === "boolean" && typeof row.title === "string";
}

/** The row of the section of a row of the status members. */
export function sectionRow(row: StatusRow): MemberSectionRow {
  const tone = row.badge?.tone ?? "neutral";
  return {
    id: row.id,
    name: row.name,
    dot: tone === "err" || row.state === "wait" ? "wait" : row.state === "work" ? "work" : "idle",
    badgeText: row.badge?.text ?? null,
    tone,
    detail: tone === "err" ? (row.badge?.title ?? null) : null,
    shown: row.shown,
  };
}

export function createMembersSurface(ports: MembersPorts, lang: Lang) {
  const section = ports.section as { id?: unknown; sidebar?: unknown } | null;
  if (!isText(section?.id) || !isText(section?.sidebar)) throw new Error(`the member section needs the start value section {id, sidebar}, got ${JSON.stringify(ports.section)}`);
  // The surface that core.sidebars reports for the section (undefined before its first value), the entries of core.surfaces, the surface
  // whose status the section watches (null while it follows none) and the end of that watch.
  let reported: string | null | undefined;
  let surfaces: unknown[] = [];
  let followed: string | null = null;
  let stop: Promise<() => void> | null = null;
  let rows: MemberSectionRow[] | null = null;
  const ends: Promise<() => void>[] = [];
  let disposed = false;

  const end = (watch: Promise<() => void> | null): void => {
    void watch?.then((done) => done()).catch((error: unknown) => ports.report("members", `unwatch: ${String((error as Error)?.message ?? error)}`));
  };

  const draw = (surface: string, value: unknown): void => {
    if (surface !== followed) return;
    // The registry gives null while the room tab has not registered the status.
    if (value === null) rows = null;
    else {
      const members = (value as { members?: unknown })?.members;
      if (!Array.isArray(members) || !members.every(isRow)) {
        ports.report("members", `${MEMBERS_STATUS} of ${surface} is not {members: [...]}: ${JSON.stringify(value)}`);
        return;
      }
      rows = members.map(sectionRow);
    }
    ports.changed();
  };

  const follow = (surface: string | null): void => {
    if (surface === followed) return;
    end(stop);
    stop = null;
    followed = surface;
    rows = null;
    if (surface !== null) stop = ports.watch(MEMBERS_STATUS, (value) => draw(surface, value), { surface });
    ports.changed();
  };

  // The section follows the reported surface only when core.surfaces lists it as a surface of this plugin.
  const decide = (): void => {
    if (reported === undefined || disposed) return;
    const entry = reported === null ? undefined : surfaces.find((item) => (item as { surface?: unknown })?.surface === reported);
    follow((entry as { plugin?: unknown } | undefined)?.plugin === PLUGIN ? reported : null);
  };

  ends.push(ports.watch("core.sidebars", (value) => {
    const bars = Array.isArray(value) ? value : [];
    const bar = bars.find((one) => (one as { sidebar?: unknown })?.sidebar === section!.sidebar) as { sections?: unknown } | undefined;
    const list = bar?.sections;
    const own = (Array.isArray(list) ? list : []).find((one) => (one as { id?: unknown })?.id === section!.id) as { surface?: unknown } | undefined;
    if (own === undefined) {
      // A set that leaves the sidebar changes the status before core removes the views of its sections.
      reported = null;
    } else if (own.surface !== null && !isText(own.surface)) {
      ports.report("members", `section ${String(section!.id)} follows ${JSON.stringify(own.surface)} in core.sidebars, which is not a surface`);
      reported = null;
    } else {
      reported = own.surface;
    }
    decide();
  }));
  ends.push(ports.watch("core.surfaces", (value) => {
    surfaces = Array.isArray(value) ? value : [];
    decide();
  }));

  return {
    /** The room tab that the section follows, null for none. */
    followed: (): string | null => followed,
    view: (): MembersView => {
      const shown = rows ?? [];
      return {
        state: {
          head: rows === null ? t("membersTitle", lang) : tp("membersCount", lang, { count: String(shown.length) }),
          empty: shown.length === 0,
          emptyText: t("membersNone", lang),
        },
        lists: { members: shown.map((row) => ({ key: row.id, value: row })) },
      };
    },
    dispose: (): void => {
      disposed = true;
      end(stop);
      stop = null;
      for (const watch of ends.splice(0)) end(watch);
    },
  };
}
