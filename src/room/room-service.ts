// The service of the room spec surfaces (core docs/spec/plugin-ui.md#messages): it subscribes with ui.on, builds one room per mounted
// surface (src/room/room-core.ts), sends its view as ui.state at the mount and as ui.patch after each change, answers ui.rows, and
// serves the commands and the statuses of the rooms and gives each room the view of its lists (ui.scrolled). A command of the tree
// carries its surface in the caller of its request; each status is registered per surface with its source, which the exposure of
// the service answers (createExpose status with {surface}, plugin-ui.md#elements-and-statuses-of-a-spec-surface). Nothing here touches
// the DOM, so a test drives it through its ports.

import { roomPresence, type RoomPresenceState } from "./presence";
import type { Room, StatusSource } from "./room-core";
import { uiPatch, uiState, type RoomUiView, type SurfaceView } from "./room-ui";

/** The context that a command handler receives: the caller of the request and, for a press of a spec surface, its ui. */
export interface CommandContext {
  caller?: { kind?: string; surface?: string } | null;
  ui?: { surface?: string; revision?: number } | null;
}

/** The calls and events of the service. */
export interface ServicePorts {
  request(name: string, params: unknown): Promise<unknown>;
  on(event: "ui.mounted" | "ui.unmounted" | "ui.rows" | "ui.scrolled", listener: (data: Record<string, unknown>) => void): void;
  report(where: string, text: string): void;
  /** Registers a command of the plugin on the service; each request runs `run` with its params and context. */
  command(name: string, run: (params: unknown, context: CommandContext) => Promise<unknown>): Promise<void>;
  /** Registers a status on a spec surface with its source, whose reads and watches the exposure of the service answers. */
  status(name: string, surface: string, source: StatusSource): Promise<void>;
  /** Builds the room of a mounted surface; `changed` runs after each change of what the room shows. */
  room(surface: string, start: Record<string, unknown>, changed: () => void): Promise<Room>;
  /** Builds the member section of a mounted section surface (src/room/members-surface.ts); `changed` runs after each change. */
  section(surface: string, start: Record<string, unknown>, changed: () => void): Section;
  /** A status watch of the window (core.grid, core.projects); the returned function ends it. */
  watch(name: string, listener: (value: unknown) => void): Promise<() => void>;
}

/** A member section surface that the service serves: its view and the room tab that it follows. */
export interface Section {
  view(): SurfaceView;
  followed(): string | null;
  dispose(): void;
}

// The surface names of ui.surfaces in plugin.json: the room tab and the member section of the room card (C205).
const ROOM_UI = "room";
const MEMBERS_UI = "members";

// A watch of a status of a surface: its listener and the end of its subscription to the room that serves the surface now.
interface Watch {
  name: string;
  listener: (value: unknown) => void;
  off: () => void;
}

/** The names that plugin.json declares. */
export interface ServiceDeclarations {
  commands: string[];
  statuses: string[];
}

// A served surface: its view at the last revision that core took, the publish that runs, which the next one follows, and whether a change
// waits for the next publish.
interface Drawn {
  surface: string;
  current(): SurfaceView;
  view: SurfaceView;
  revision: number;
  running: Promise<void>;
  dirty: boolean;
}

interface Served extends Drawn {
  room: Room;
  view: RoomUiView;
}

interface SectionServed extends Drawn {
  section: Section;
}

// The commands of a member CLI, each of which names the token of a turn (src/room/answer.ts, src/room/work-reports.ts).
const TOKEN_COMMANDS = new Set(["answer", "read", "report", "claim", "release"].map((one) => `soksak-plugin-agents-clubhouse.${one}`));
const text = (error: unknown): string => String((error as Error)?.message ?? error);

/** The service of the rooms of the plugin in a window. */
export function createRoomService(ports: ServicePorts, declared: ServiceDeclarations) {
  const rooms = new Map<string, Served>();
  const sections = new Map<string, SectionServed>();
  const drawn = (surface: string): Drawn | undefined => rooms.get(surface) ?? sections.get(surface);
  // The mounts whose room is being built, so a second mount of the same surface waits for none.
  const building = new Map<string, Promise<void>>();
  const failed = (where: string) => (error: unknown) => ports.report(where, text(error));
  // The watches of the statuses of each surface: each follows the room that serves the surface now and holds the end of its
  // subscription to that room.
  const watches = new Map<string, Set<Watch>>();
  // The presence of each room (C213, docs/spec/room.md#restart): its last known state and the room whose resources an absent ends. A
  // room enters at its mount and leaves when it has been ended; an unmount keeps it, so a room tab that closes after its view ended is
  // still ended. The status values are the last of core.grid and core.projects, undefined before the first, which reads unknown.
  const presence = new Map<string, { state: RoomPresenceState; room: Room }>();
  let grid: unknown = undefined;
  let projects: unknown = undefined;

  /** Sends the change of `served` as ui.patch; a patch that core does not take is answered with the whole ui.state. */
  async function publish(served: Drawn): Promise<void> {
    served.dirty = false;
    const next = served.current();
    const patch = uiPatch(served.surface, served.revision, served.view, next);
    if (patch === null) return;
    const reply = (await ports.request("ui.patch", patch)) as { outcome: string; current: number } | null;
    if (reply?.outcome === "applied") {
      served.view = next;
      served.revision = patch.revision;
      return;
    }
    served.revision = Math.max(served.revision, reply?.current ?? served.revision) + 1;
    served.view = next;
    await ports.request("ui.state", uiState(served.surface, served.revision, next));
  }

  // A change marks the room and queues one publish after the running one, so changes in one turn send one patch.
  function changed(surface: string): void {
    const served = drawn(surface);
    if (served === undefined || served.dirty) return;
    served.dirty = true;
    served.running = served.running.then(() => (drawn(surface) === served && served.dirty ? publish(served) : undefined)).catch(failed(`ui ${surface}`));
  }

  // A member section surface: the service builds its section and sends its view; it holds no status of its own (C205).
  async function mountedSection(surface: string, data: Record<string, unknown>): Promise<void> {
    const start = (data.start ?? {}) as Record<string, unknown>;
    let ready = false;
    const section = ports.section(surface, start, () => {
      if (ready) changed(surface);
    });
    const view = section.view();
    const served: SectionServed = { surface, section, current: () => section.view(), view, revision: Number(data.revision ?? 0) + 1, running: Promise.resolve(), dirty: false };
    sections.get(surface)?.section.dispose();
    sections.set(surface, served);
    ready = true;
    await ports.request("ui.state", uiState(surface, served.revision, view));
    // A change that came before the first state is sent after it.
    if (JSON.stringify(section.view()) !== JSON.stringify(view)) changed(surface);
  }

  async function mounted(data: Record<string, unknown>): Promise<void> {
    const surface = String(data.surface);
    const ui = data.ui === undefined ? ROOM_UI : String(data.ui);
    if (ui === MEMBERS_UI) return mountedSection(surface, data);
    if (ui !== ROOM_UI) throw new Error(`ui ${surface}: the service serves no surface ${ui}`);
    const start = (data.start ?? {}) as Record<string, unknown>;
    let ready = false;
    const room = await ports.room(surface, start, () => {
      if (ready) changed(surface);
    });
    const view = room.view();
    const served: Served = { surface, room, current: () => room.view(), view, revision: Number(data.revision ?? 0) + 1, running: Promise.resolve(), dirty: false };
    const replaced = rooms.get(surface);
    rooms.set(surface, served);
    // A room starts as not read present, so a value older than its mount ends nothing; the next change reads it again.
    presence.set(surface, { state: "unknown", room });
    // The watches of the replaced room follow the new one and get its value; then the replaced room is disposed.
    for (const watch of watches.get(surface) ?? []) {
      watch.off();
      bind(surface, watch);
      watch.listener(room.statuses[watch.name].read());
    }
    replaced?.room.dispose();
    ready = true;
    await ports.request("ui.state", uiState(surface, served.revision, view));
    for (const name of declared.statuses) {
      // A status of a surface is read from the room that serves it now, so a room built again for the surface keeps its registration.
      const source: StatusSource = {
        read: () => statusOf(surface, name).read(),
        subscribe: (listener) => {
          const watch: Watch = { name, listener, off: () => {} };
          bind(surface, watch);
          const held = watches.get(surface) ?? new Set<Watch>();
          held.add(watch);
          watches.set(surface, held);
          return () => {
            watch.off();
            held.delete(watch);
          };
        },
      };
      await ports.status(name, surface, source);
    }
  }

  function unmounted(surface: string): void {
    const section = sections.get(surface);
    if (section !== undefined) {
      sections.delete(surface);
      section.section.dispose();
      return;
    }
    const served = rooms.get(surface);
    if (served === undefined) return;
    rooms.delete(surface);
    // The watches of the surface end with its room.
    for (const watch of watches.get(surface) ?? []) watch.off();
    watches.delete(surface);
    served.room.dispose();
  }

  // Reads the presence of each room at a change of core.grid or core.projects and ends a room once at its change from present to absent;
  // unknown ends nothing and keeps the last known state, so unknown then present ends nothing either.
  function presenceChanged(): void {
    for (const [surface, held] of [...presence]) {
      const next = roomPresence(surface, grid, projects);
      if (next === "unknown") continue;
      const was = held.state;
      held.state = next;
      if (was !== "present" || next !== "absent") continue;
      presence.delete(surface);
      void held.room.end().catch(failed(`room end ${surface}`));
    }
  }

  // Subscribes watch to its status in the room that serves surface now.
  function bind(surface: string, watch: Watch): void {
    watch.off = statusOf(surface, watch.name).subscribe(watch.listener);
  }

  // ui.rows asks for a range of a list at the current revision; the service holds every row, so it answers from its view.
  async function rows(data: Record<string, unknown>): Promise<void> {
    const surface = String(data.surface);
    const served = drawn(surface);
    if (served === undefined) return;
    const list = String(data.list);
    const from = Number(data.from);
    const count = Number(data.count);
    const held = served.view.lists[list];
    if (held === undefined) throw new Error(`ui ${surface}: no list ${list}`);
    await ports.request("ui.rows.reply", { surface, list, revision: served.revision, from, rows: held.slice(from, from + count) });
  }

  // The room of a command: the surface of the press or of the caller, the room tab that a pressed member section follows (C205), or the
  // one room of the window.
  function roomOf(name: string, context: CommandContext): Served {
    const pressed = context?.ui?.surface ?? context?.caller?.surface;
    const section = typeof pressed === "string" ? sections.get(pressed) : undefined;
    const surface = section === undefined ? pressed : section.section.followed();
    if (section !== undefined && (typeof surface !== "string" || !rooms.has(surface))) throw new Error(`ui ${pressed}: the member section follows no mounted room`);
    if (typeof surface === "string" && rooms.has(surface)) return rooms.get(surface)!;
    if (typeof surface === "string" && context?.caller?.kind === "surface") throw new Error(`ui ${surface}: not a mounted room`);
    if (rooms.size === 1) return [...rooms.values()][0];
    throw new Error(`command ${name} names no room: ${rooms.size} rooms are mounted and its caller names none of them`);
  }

  // The commands of a member CLI (answer, read, report, claim, release) carry the token of a turn, which one room holds; without a
  // surface the service runs it in each room until one takes it.
  async function run(name: string, params: unknown, context: CommandContext): Promise<unknown> {
    const surface = context?.ui?.surface ?? context?.caller?.surface;
    if (!TOKEN_COMMANDS.has(name) || (typeof surface === "string" && (rooms.has(surface) || sections.has(surface))) || rooms.size <= 1) {
      const served = roomOf(name, context);
      const handler = served.room.commands[name];
      if (handler === undefined) throw new Error(`command ${name} has no handler`);
      return handler(params);
    }
    let refusal: unknown = new Error(`command ${name} names no room: no room is mounted`);
    for (const served of rooms.values()) {
      try {
        return await served.room.commands[name](params);
      } catch (error) {
        refusal = error;
      }
    }
    throw refusal;
  }

  // The status name of the room that serves surface now.
  function statusOf(surface: string, name: string): StatusSource {
    const status = rooms.get(surface)?.room.statuses[name];
    if (status === undefined) throw new Error(`status ${name} of ${surface} is not served`);
    return status;
  }

  return {
    /** Registers the commands, subscribes to the mounts of the room surfaces of the window and serves their statuses. */
    async start(): Promise<void> {
      ports.on("ui.mounted", (data) => {
        const surface = String(data.surface);
        const next = (building.get(surface) ?? Promise.resolve()).then(() => mounted(data)).catch(failed("ui.mounted"));
        building.set(surface, next);
      });
      ports.on("ui.unmounted", (data) => unmounted(String(data.surface)));
      ports.on("ui.rows", (data) => void rows(data).catch(failed("ui.rows")));
      // The view of a list that core reports goes to the room of its surface (core docs/spec/plugin-ui.md#messages).
      ports.on("ui.scrolled", (data) => {
        const { surface, list, first, visible, length, atEnd } = data as Record<string, any>;
        rooms.get(String(surface))?.room.scrolled({ list: String(list), first: Number(first), visible: Number(visible), length: Number(length), atEnd: atEnd === true });
      });
      await Promise.all(declared.commands.map((name) => ports.command(name, (params, context) => run(name, params, context))));
      await Promise.all([
        ports.watch("core.grid", (value) => {
          grid = value;
          presenceChanged();
        }),
        ports.watch("core.projects", (value) => {
          projects = value;
          presenceChanged();
        }),
      ]);
      await ports.request("ui.on", {});
    },
    /** The surfaces that the service serves. */
    surfaces: (): string[] => [...rooms.keys(), ...sections.keys()],
    /** Waits for the mounts and publishes that run. */
    settled: async (): Promise<void> => {
      await Promise.all(building.values());
      await Promise.all([...rooms.values(), ...sections.values()].map((served) => served.running));
    },
  };
}
