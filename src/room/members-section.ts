// The member section of the room card (C230, docs/spec/room.md#member-section). The room design v19 draws the members in a card sidebar
// section of the room card, not in the room view: plugin.json declares the section `members` and a set of it for the right sidebar of the
// room cards (core docs/spec/plugins.md#sections and #default-sidebar-sets). Each section surface is a view of the page ui/members.html.
// It reads in core.sidebars the surface that it follows, the active tab of its card, and follows it only while core.surfaces lists it as a
// surface of this plugin, a room tab: it watches the status members of that tab, draws one MemberRow per member, and a press on a row runs
// member.show on that tab, which makes the tab of the session of the member active (docs/spec/room.md#header).
import type { MemberRowProps, RoomComponents, RowState } from "./components";

const PLUGIN = "soksak-plugin-agents-clubhouse";
export const MEMBERS_STATUS = `${PLUGIN}.members`;
export const MEMBER_SHOW = `${PLUGIN}.member.show`;

// The view calls of the section (core docs/spec/native-surfaces.md#view-surfaces): watch returns the function that ends the watch, which the
// declaration of the bridge gives as a promise of it, and command runs a command of the plugin on a surface that the window holds.
export interface SectionRuntime {
  status: { watch(name: string, listener: (value: unknown) => void, options?: { surface: string }): unknown };
  command(name: string, params: unknown, options?: { surface: string }): Promise<unknown>;
}

export interface MembersSectionOptions {
  runtime: SectionRuntime;
  // The element that holds the rows of the section.
  root: HTMLElement;
  // The head of the section and its text for the count of the members, null while the section follows no room tab (C234).
  head: HTMLElement;
  title: (count: number | null) => string;
  // The start value section {id, sidebar, card} of the section surface.
  section: { id: string; sidebar: string; card?: string | null };
  components: Pick<RoomComponents, "MemberRow">;
  // The text of a section that follows no room tab or a room without members.
  emptyText: string;
  report: (text: string) => void;
}

const STATES: readonly RowState[] = ["work", "wait", "idle", "none"];
const TONES: readonly string[] = ["ok", "warn", "err", "acc", "neutral"];
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

// Whether a value is a row of the status members, the props of a MemberRow.
function isRow(value: unknown): value is MemberRowProps {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  const badge = row.badge as Record<string, unknown> | null;
  const badgeValid =
    badge === null ||
    (typeof badge === "object" && typeof badge.text === "string" && TONES.includes(badge.tone as string) && (badge.title === undefined || badge.title === null || typeof badge.title === "string"));
  return isText(row.id) && typeof row.name === "string" && STATES.includes(row.state as RowState) && badgeValid && typeof row.shown === "boolean" && typeof row.title === "string";
}

// Ends a watch whose end function the runtime gives directly or as a promise.
function endWatch(stop: unknown, report: (text: string) => void): void {
  if (typeof stop === "function") {
    stop();
    return;
  }
  Promise.resolve(stop)
    .then((end) => {
      if (typeof end === "function") end();
    })
    .catch((error: unknown) => report(`unwatch ${MEMBERS_STATUS}: ${String((error as Error)?.message ?? error)}`));
}

export function createMembersSection({ runtime, root, head, title, section, components, emptyText, report }: MembersSectionOptions): { rows(): HTMLElement[] } {
  if (!isText(section?.id) || !isText(section?.sidebar)) throw new Error(`the member section needs the start value section {id, sidebar}, got ${JSON.stringify(section)}`);
  // The surface that core.sidebars reports for the section (undefined before its first value), the entries of core.surfaces, the surface
  // whose status the section watches (null while it follows none, undefined before the first decision) and the end of that watch.
  let reported: string | null | undefined;
  let surfaces: unknown[] = [];
  let followed: string | null | undefined;
  let stopValue: unknown = null;

  const count = (value: number | null): void => {
    head.textContent = title(value);
  };
  count(null);

  const empty = (): void => {
    const text = root.ownerDocument.createElement("p");
    text.className = "ch-empty";
    text.textContent = emptyText;
    root.replaceChildren(text);
  };

  // A press on a row runs member.show on the room tab that the section follows (core docs/spec/native-surfaces.md#view-surfaces, view calls).
  const bindRow = (row: HTMLButtonElement, member: string): void => {
    row.dataset.expose = `${PLUGIN}.member`;
    row.addEventListener("click", () => {
      const surface = followed;
      if (typeof surface !== "string") return;
      runtime.command(MEMBER_SHOW, { member }, { surface }).catch((error: unknown) => report(`member.show ${member}: ${String((error as Error)?.message ?? error)}`));
    });
  };

  const draw = (surface: string, value: unknown): void => {
    if (surface !== followed) return;
    // The registry gives null while the room tab has not registered the status.
    if (value === null) {
      count(null);
      root.replaceChildren();
      return;
    }
    const members = (value as { members?: unknown })?.members;
    if (!Array.isArray(members) || !members.every(isRow)) {
      report(`${MEMBERS_STATUS} of ${surface} is not {members: [...]}: ${JSON.stringify(value)}`);
      return;
    }
    count(members.length);
    if (members.length === 0) {
      empty();
      return;
    }
    root.replaceChildren(
      ...members.map((props) => {
        const row = components.MemberRow(props);
        bindRow(row, props.id);
        return row;
      }),
    );
  };

  const follow = (surface: string | null): void => {
    if (surface === followed) return;
    if (stopValue !== null) endWatch(stopValue, report);
    stopValue = null;
    followed = surface;
    count(null);
    if (surface === null) {
      empty();
      return;
    }
    root.replaceChildren();
    stopValue = runtime.status.watch(MEMBERS_STATUS, (value) => draw(surface, value), { surface });
  };

  // The section follows the reported surface only when core.surfaces lists it as a surface of this plugin.
  const decide = (): void => {
    if (reported === undefined) return;
    const entry = reported === null ? undefined : surfaces.find((item) => (item as { surface?: unknown })?.surface === reported);
    follow((entry as { plugin?: unknown } | undefined)?.plugin === PLUGIN ? reported : null);
  };

  runtime.status.watch("core.sidebars", (value) => {
    const bars = Array.isArray(value) ? value : [];
    const bar = bars.find((one) => (one as { sidebar?: unknown })?.sidebar === section.sidebar) as { sections?: unknown } | undefined;
    const list = bar?.sections;
    const own = (Array.isArray(list) ? list : []).find((one) => (one as { id?: unknown })?.id === section.id) as { surface?: unknown } | undefined;
    if (own === undefined) {
      // A set that leaves the sidebar changes the status before core removes the views of its sections.
      reported = null;
    } else if (own.surface !== null && !isText(own.surface)) {
      report(`section ${section.id} follows ${JSON.stringify(own.surface)} in core.sidebars, which is not a surface`);
      reported = null;
    } else {
      reported = own.surface;
    }
    decide();
  });

  runtime.status.watch("core.surfaces", (value) => {
    surfaces = Array.isArray(value) ? value : [];
    decide();
  });

  return { rows: () => [...root.querySelectorAll<HTMLElement>(".ch-mrow")] };
}
