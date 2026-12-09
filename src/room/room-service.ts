// The service of the room spec surfaces (core docs/spec/plugin-ui.md#messages): it subscribes with ui.on, builds one room per mounted
// surface (src/room/room-core.ts), sends its view as ui.state at the mount and as ui.patch after each change, answers ui.rows, and
// serves the commands and the statuses of the rooms. A command of the tree carries its surface in the caller of its request; each
// status is registered per surface ({kind: "status", name, surface}, plugin-ui.md#elements-and-statuses-of-a-spec-surface). Nothing
// here touches the DOM, so a test drives it through its ports.

import type { Room } from "./room-core";
import { LIST_NAMES, uiPatch, uiState, type RoomUiView } from "./room-ui";

/** The context that a command handler receives: the caller of the request and, for a press of a spec surface, its ui. */
export interface CommandContext {
  caller?: { kind?: string; surface?: string } | null;
  ui?: { surface?: string; revision?: number } | null;
}

/** A forwarded status request for a status registered on a served spec surface. */
export interface StatusRequest {
  id: number;
  served: string;
  method: string;
  params: { name?: string } | null;
}

/** The calls and events of the service. */
export interface ServicePorts {
  request(name: string, params: unknown): Promise<unknown>;
  on(event: "ui.mounted" | "ui.unmounted" | "ui.rows", listener: (data: Record<string, unknown>) => void): void;
  report(where: string, text: string): void;
  /** Registers a command of the plugin on the service; each request runs `run` with its params and context. */
  command(name: string, run: (params: unknown, context: CommandContext) => Promise<unknown>): Promise<void>;
  /** Registers a status on a spec surface, sends a value of its watch, and answers a forwarded status request. */
  status(name: string, surface: string): Promise<void>;
  changed(name: string, surface: string, value: unknown, version: number): Promise<void>;
  onStatusRequest(listener: (request: StatusRequest) => void): void;
  reply(id: number, payload: { result: unknown } | { error: { code: number; message: string } }): Promise<void>;
  /** Builds the room of a mounted surface; `changed` runs after each change of what the room shows. */
  room(surface: string, start: Record<string, unknown>, changed: () => void): Promise<Room>;
}

/** The names that plugin.json declares. */
export interface ServiceDeclarations {
  commands: string[];
  statuses: string[];
}

interface Served {
  surface: string;
  room: Room;
  view: RoomUiView;
  revision: number;
  // The publish that runs, which the next one follows, and whether a change waits for the next publish.
  running: Promise<void>;
  dirty: boolean;
  watches: Map<string, { version: number; stop: () => void }>;
}

const FAILED = -32000;
// The commands of a member CLI, each of which names the token of a turn (src/room/answer.ts, src/room/work-reports.ts).
const TOKEN_COMMANDS = new Set(["answer", "read", "report", "claim", "release"].map((one) => `soksak-plugin-agents-clubhouse.${one}`));
const text = (error: unknown): string => String((error as Error)?.message ?? error);

/** The service of the rooms of the plugin in a window. */
export function createRoomService(ports: ServicePorts, declared: ServiceDeclarations) {
  const rooms = new Map<string, Served>();
  // The mounts whose room is being built, so a second mount of the same surface waits for none.
  const building = new Map<string, Promise<void>>();
  const failed = (where: string) => (error: unknown) => ports.report(where, text(error));

  /** Sends the change of `served` as ui.patch; a patch that core does not take is answered with the whole ui.state. */
  async function publish(served: Served): Promise<void> {
    served.dirty = false;
    const next = served.room.view();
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
    const served = rooms.get(surface);
    if (served === undefined || served.dirty) return;
    served.dirty = true;
    served.running = served.running.then(() => (rooms.get(surface) === served && served.dirty ? publish(served) : undefined)).catch(failed(`ui ${surface}`));
  }

  async function mounted(data: Record<string, unknown>): Promise<void> {
    const surface = String(data.surface);
    const start = (data.start ?? {}) as Record<string, unknown>;
    let ready = false;
    const room = await ports.room(surface, start, () => {
      if (ready) changed(surface);
    });
    const view = room.view();
    const served: Served = { surface, room, view, revision: Number(data.revision ?? 0) + 1, running: Promise.resolve(), dirty: false, watches: new Map() };
    rooms.get(surface)?.room.dispose();
    rooms.set(surface, served);
    ready = true;
    await ports.request("ui.state", uiState(surface, served.revision, view));
    for (const name of declared.statuses) await ports.status(name, surface);
  }

  function unmounted(surface: string): void {
    const served = rooms.get(surface);
    if (served === undefined) return;
    rooms.delete(surface);
    for (const watch of served.watches.values()) watch.stop();
    served.room.dispose();
  }

  // ui.rows asks for a range of a list at the current revision; the service holds every row, so it answers from its view.
  async function rows(data: Record<string, unknown>): Promise<void> {
    const surface = String(data.surface);
    const served = rooms.get(surface);
    if (served === undefined) return;
    const list = String(data.list) as (typeof LIST_NAMES)[number];
    const from = Number(data.from);
    const count = Number(data.count);
    const held = served.view.lists[list];
    if (held === undefined) throw new Error(`ui ${surface}: no list ${list}`);
    await ports.request("ui.rows.reply", { surface, list, revision: served.revision, from, rows: held.slice(from, from + count) });
  }

  // The room of a command: the surface of the press or of the caller, or the one room of the window.
  function roomOf(name: string, context: CommandContext): Served {
    const surface = context?.ui?.surface ?? context?.caller?.surface;
    if (typeof surface === "string" && rooms.has(surface)) return rooms.get(surface)!;
    if (typeof surface === "string" && context?.caller?.kind === "surface") throw new Error(`ui ${surface}: not a mounted room`);
    if (rooms.size === 1) return [...rooms.values()][0];
    throw new Error(`command ${name} names no room: ${rooms.size} rooms are mounted and its caller names none of them`);
  }

  // The commands of a member CLI (answer, read, report, claim, release) carry the token of a turn, which one room holds; without a
  // surface the service runs it in each room until one takes it.
  async function run(name: string, params: unknown, context: CommandContext): Promise<unknown> {
    const surface = context?.ui?.surface ?? context?.caller?.surface;
    if (!TOKEN_COMMANDS.has(name) || (typeof surface === "string" && rooms.has(surface)) || rooms.size <= 1) {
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

  function answerStatus(request: StatusRequest): void {
    const answer = async (): Promise<unknown> => {
      const name = request.params?.name;
      const served = rooms.get(request.served);
      if (served === undefined) throw new Error(`ui ${request.served}: not a mounted room`);
      const status = typeof name === "string" ? served.room.statuses[name] : undefined;
      if (status === undefined) throw new Error(`status ${name} is not registered`);
      if (request.method === "status.get") return status.read();
      if (request.method === "status.unwatch") {
        served.watches.get(name!)?.stop();
        served.watches.delete(name!);
        return null;
      }
      if (request.method !== "status.watch") throw new Error(`unknown method ${request.method}`);
      served.watches.get(name!)?.stop();
      let last: string | undefined;
      const watch = { version: 0, stop: () => {} };
      const send = (value: unknown): void => {
        const next = JSON.stringify(value);
        if (next === last) return;
        last = next;
        watch.version += 1;
        ports.changed(name!, served.surface, value, watch.version).catch(failed(`status ${name}`));
      };
      watch.stop = status.subscribe(send);
      served.watches.set(name!, watch);
      send(status.read());
      return null;
    };
    answer().then(
      (result) => ports.reply(request.id, { result: result ?? null }),
      (error) => ports.reply(request.id, { error: { code: FAILED, message: text(error) } }),
    ).catch(failed("status reply"));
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
      ports.onStatusRequest(answerStatus);
      await Promise.all(declared.commands.map((name) => ports.command(name, (params, context) => run(name, params, context))));
      await ports.request("ui.on", {});
    },
    /** The surfaces that the service serves. */
    surfaces: (): string[] => [...rooms.keys()],
    /** Waits for the mounts and publishes that run. */
    settled: async (): Promise<void> => {
      await Promise.all(building.values());
      await Promise.all([...rooms.values()].map((served) => served.running));
    },
  };
}
