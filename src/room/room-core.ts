// One room of a spec surface, without the DOM (docs/spec/room.md): the members of its assigned group, their owned sessions, the room
// record and its delivery, the room protocol, the questions of blocked members and the mention hint. The service
// (src/room/room-service.ts) keeps one room per mounted surface and sends view() as ui.state and ui.patch; every command of the room
// runs here. Each outside call goes through a port, so a test drives the room without a window.

import { t, tp } from "../i18n";
import type { RoomState } from "./commands";
import { createRoomCommands } from "./commands";
import { closeEndedTabs, createArrangementStatus, endedRoomSession, roomGroupOf } from "./arrangement";
import { arrangeRoom, arrangementCommand, openedMembers, type ArrangementMode } from "./arrangement-choice";
import { isolatedProgram } from "./isolation";
import { createFollow, type ScrolledView } from "./follow";
import { createStopState } from "./stop-state";
import { readAgentDefinitions, startFolders, type AgentDataGet, type AgentDefinition } from "./definitions";
import type { Collections } from "./collections";
import { createMemberSessionStore } from "./session-store";
import { serialRunner, summonAndArrange, type TriggerDeps } from "./trigger";
import { agentsSessions, createOpenedSessions, type LaunchOptions, type MemberDefinition } from "./summon";
import { relayMessage as relayToReceivers, type RelayPorts } from "./room-relay";
import { createSubmitQueue } from "./submit-queue";
import { createHarvester, type HarvestEvent } from "./harvest";
import { CLAIM_COMMAND, RELEASE_COMMAND, REPORT_COMMAND, createWorkReports, type WorkReports } from "./work-reports";
import { answerSections } from "./sections";
import { leaderRoute, receivedBy, recordOverFile, settledRelay } from "./room-record";
import { openRecord, type TabFile } from "./record-store";
import { conversationPage } from "./conversation-read";
import { agentFileText, agentNameOf, roleFileOf } from "./agent-file";
import { createConversationStatus, type ConversationValue } from "./conversation-status";
import { createRoomCheck, type RoomCheckValue } from "./check";
import { createMemberOpen, relayGroup } from "./member-open";
import { MEMORY_INDEX_LIMIT, createProtocolInjector, type AgentPlace, type MemberWorktree, type ProtocolOutcome } from "./protocol";
import { failedResume, resumeStart, type ConversationRecord } from "./resume";
import { parseRoomState, serializedRoomState, type WrittenRoomState } from "./room-state";
import { listedSessionIds, sessionProgram, sessionSend, shownByOf } from "./session-channel";
import { createQuestionReader, type MemberQuestion, showMember } from "./question";
import { insertMention, mentionQuery } from "./mention-hint";
import { groupMembers, readGroups, type AgentGroup, type RoomMember } from "./members";
import { conversationRows, questionRows, waitRows } from "./room-view";
import { conversationView } from "./bubbles";
import { createLoginGate, type ProgramReply } from "./login";
import { groupCardName, roomTitle } from "./title";
import { createRoomOperations } from "./operations";
import { conversationStart, minutesLabel, nextMinuteChange, stoppedLast } from "./summary";
import { memberRows } from "./member-card";
import type { MemberRowProps } from "./member-card";
import { roomUiLists, type RoomUiView } from "./room-ui";

const EXPOSE = "soksak-plugin-agents-clubhouse";
// The plugin whose stored definitions and accounts the room reads (agents docs/spec/definitions.md, dependencies in plugin.json).
const AGENTS_PLUGIN = "agents";
const ARRANGEMENT_CHOICES: Record<string, ArrangementMode> = { "탭으로": "tabs", "펼치기": "spread", "레이어로": "layers" };
const ARRANGEMENT_LABELS: Record<ArrangementMode, string> = { tabs: "탭으로", spread: "펼치기", layers: "레이어로" };
// The rows of the agent tabs that the agents plugin follows, whose changes tell the room to read the items of a member
// (agents docs/spec/sessions.md#rows, docs/spec/room.md#delivery).
const AGENTS_ROWS = "agents.session.list";

type Lang = "en" | "ko";

/** The outside calls of one room. */
export interface RoomCorePorts {
  /** The spec surface of the room, and the root of its project from the start values of ui.mounted. */
  surface: string;
  projectRoot: string | null;
  pluginName: string;
  settings: Record<string, unknown>;
  /** Withdraws the error of `where` once its cause is gone (C238, src/room/report.ts). */
  clear(where: string): void;
  /** A command or a view call of the service. */
  execute(name: string, params: unknown): Promise<unknown>;
  /** A declared program of the plugin. */
  run(program: string, args: string[]): Promise<ProgramReply>;
  /** The stored data of the agents plugin by key, and its changes. */
  agentData: AgentDataGet;
  onAgentData(listener: () => void): Promise<() => void>;
  /** The project data of the room (member sessions). */
  collections: Collections;
  /** Follows a status of core; the returned function ends the watch. */
  watch(name: string, listener: (value: unknown) => void): Promise<() => void>;
  /** Follows a native event of this view; the returned function ends the subscription. */
  onNative(name: string, listener: (value: unknown) => void): Promise<() => void>;
  /** The record file room.jsonl of the room tab (C252, docs/spec/room.md#record-file). */
  recordFile: TabFile;
  /** The settings of the plugin at each change (C228, C240). */
  onSettings(listener: (values: Record<string, unknown>) => void): Promise<() => void>;
  /** The tab state of the surface, its title and its keep while a relay runs. */
  readState(): Promise<unknown>;
  writeState(state: unknown): Promise<void>;
  title(text: string): Promise<void>;
  keep(on: boolean): Promise<void>;
  /** Asks core to show the start or the end of a list of the surface (ui.scroll, core docs/spec/plugin-ui.md#messages). */
  scroll(list: string, to: "start" | "end"): Promise<void>;
  report(where: string, text: string): void;
  /** Runs after each change of what the room shows. */
  changed(): void;
  now(): number;
  /** Runs `run` once after `ms` milliseconds; the returned function cancels it. The minutes of the working Badge use it (C229). */
  after(ms: number, run: () => void): () => void;
  uuid(): string;
}

export interface StatusSource {
  read(): unknown;
  subscribe(listener: (value: unknown) => void): () => void;
}

export interface Room {
  commands: Record<string, (params: any) => Promise<unknown>>;
  statuses: Record<string, StatusSource>;
  view(): RoomUiView;
  /** The view of a list of the surface that core reports with ui.scrolled (core docs/spec/plugin-ui.md#messages). */
  scrolled(view: ScrolledView & { list: string }): void;
  /**
   * Ends what the room holds once the service read it absent (docs/spec/room.md#restart): the waits of its relay and of its lines, and
   * each member session that it opened and that core.sessions lists, through agents.session.end of the agents
   * service that owns them. A second call ends nothing again; it may run after dispose.
   */
  end(): Promise<void>;
  dispose(): void;
}

const message = (error: unknown): string => String((error as Error)?.message ?? error);

const listeners = <T>() => {
  const set = new Set<(value: T) => void>();
  return {
    publish: (value: T) => {
      for (const listener of [...set]) listener(value);
    },
    subscribe: (listener: (value: T) => void) => {
      set.add(listener);
      return () => void set.delete(listener);
    },
  };
};

/** Builds the room of `ports.surface` from its tab state, in the language `lang`. */
export async function createRoom(given: RoomCorePorts, lang: Lang): Promise<Room> {
  // Core holds the surface of an absent room no more, refuses each call for it and ended its keep with it (docs/spec/room.md#restart), so
  // the room makes none once its end runs. A dispose alone is no absence: an unload keeps the tab, and a refused write of it is reported.
  let gone = false;
  let disposed = false;
  const held = <A extends unknown[]>(call: (...args: A) => Promise<void>) => async (...args: A): Promise<void> => {
    if (!gone) await call(...args);
  };
  const ports: RoomCorePorts = { ...given, keep: held(given.keep), writeState: held(given.writeState), title: held(given.title), scroll: held(given.scroll) };
  const { surface, report } = ports;
  const failed = (where: string) => (error: unknown) => report(where, message(error));
  const settings = ports.settings;
  // Whether each member starts with the flag of its program that accepts every request (docs/spec/room.md#accept-all).
  if (settings.acceptAll !== "ask" && settings.acceptAll !== "accept") {
    throw new Error(`settings.acceptAll must be ask or accept, got ${JSON.stringify(settings.acceptAll)}`);
  }
  const acceptAll = settings.acceptAll === "accept";
  const room = { commands: { execute: (name: string, params: unknown) => ports.execute(name, params) } };
  const ends: (() => void)[] = [];
  // A subscription that core answers after the dispose ends at once.
  const endWithRoom = (end: () => void): void => {
    if (disposed) end();
    else ends.push(end);
  };
  // The state of this room tab, which core keeps per tab across a restart (docs/spec/room.md#restart).
  const saved = parseRoomState(await ports.readState());
  // The record file room.jsonl of the room tab (C252, docs/spec/room.md#record-file): the open moves a state written before C252, takes
  // the appends whose state write did not happen and refuses a file smaller than the stored size, so the room writes nothing to it then.
  const openedRecord = await openRecord(ports.recordFile, saved);
  const worktrees = new Map<string, MemberWorktree>(Object.entries(saved?.worktrees ?? {}));
  const conversations = new Map<string, ConversationRecord>(Object.entries(saved?.conversations ?? {}));
  const resuming = new Map<string, string>();
  const memories = new Map<string, string>();
  let group: string | null = saved?.group ?? null;
  let arrangementMode: ArrangementMode = saved?.arrangement ?? "tabs";
  let groups: Record<string, AgentGroup> = {};
  const roomSessions = new Set<string>(saved?.sessions ?? []);
  const taughtSessions = new Set<string>(saved?.protocolSessions ?? []);
  // The member key of each session, which its key line gave it; a session that received the protocol without a key receives the protocol
  // and the key line again, because report, claim and release take only a key (C221, docs/spec/room.md#work-reports).
  const memberKeys = new Map<string, string>(Object.entries(saved?.keys ?? {}));
  for (const session of [...taughtSessions]) if (!memberKeys.has(session)) taughtSessions.delete(session);
  let lastWrite: Promise<void> = Promise.resolve();
  // The setting mood of the room (C228, docs/spec/room.md#mood), and the setting 진행 보고 보이기 (C240), whose default true shows the
  // report bubbles; each change that the settings give applies to the next message and the next view.
  let roomMood: unknown = settings.mood;
  let roomReports = settings.reports !== false;
  ports.onSettings((values) => {
    roomMood = values.mood;
    roomReports = values.reports !== false;
    ports.changed();
  }).then(endWithRoom, failed("room settings"));
  // The tab title of the room follows its assigned group (C149).
  let shownTitle: string | null = null;
  const titleText = (): string => roomTitle(group === null ? null : (groups[group]?.name ?? null), ports.pluginName);
  const showTitle = (): void => {
    const title = titleText();
    if (title === shownTitle) return;
    shownTitle = title;
    ports.title(title).catch(failed("tab title"));
  };
  const persist = (): void => {
    showTitle();
    // The record and the positions as of the appends that the file answered (docs/spec/room.md#restart).
    const kept = record.persisted();
    const value: WrittenRoomState = {
      group,
      record: kept.record,
      sessions: [...roomSessions],
      protocolSessions: [...taughtSessions],
      delivered: kept.delivered,
      sent: kept.sent,
      worktrees: Object.fromEntries(worktrees),
      conversations: Object.fromEntries(conversations),
      harvest: harvester.cursors(),
      keys: Object.fromEntries(memberKeys),
      arrangement: arrangementMode,
    };
    let json: string;
    try {
      json = serializedRoomState(value);
    } catch (error) {
      report("room tab state", message(error));
      lastWrite = Promise.reject(error);
      lastWrite.catch(() => {});
      return;
    }
    lastWrite = ports.writeState(JSON.parse(json));
    lastWrite.catch(failed("room tab state"));
    ports.changed();
  };
  let members: RoomMember[] = [];
  let definitions: AgentDefinition[] = [];
  let memberSessions = new Map<string, string>();
  const loginGate = createLoginGate({ run: (program, args) => ports.run(program, args) });
  const openSessionIds = new Set<string>();
  const runTrigger = serialRunner();
  let ownedGroup: string | null = null;
  type Transport = { state: "unavailable" | "ready"; reason: string; notIsolated: string[] };
  const transport: Transport = { state: "unavailable", reason: t("transportUnavailable", lang), notIsolated: [] };
  const transportListeners = listeners<Transport>();
  const checkListeners = listeners<RoomCheckValue>();
  let sessionsValue: unknown = [];
  const roomCheck = createRoomCheck({
    run: async (folder, cli) => {
      const reply = await ports.run("member-check", ["check", folder, cli]);
      if (reply.code !== 0) throw new Error(`member-check ${folder} ${cli} exited with ${reply.code}: ${reply.stderr.trim()}`);
      const answer = JSON.parse(reply.stdout) as { folder: unknown; cli: unknown };
      const reason = (one: unknown): string | null => {
        if (one === null || typeof one === "string") return one;
        throw new Error(`member-check answered ${reply.stdout.trim()}`);
      };
      return { folder: reason(answer.folder), cli: reason(answer.cli) };
    },
    readLogins: async (ids) => {
      await loginGate.startable(definitions.filter((one) => ids.includes(one.id)));
    },
    loginProblem: (id) => {
      const definition = definitions.find((one) => one.id === id);
      return definition !== undefined && loginGate.needs(id) ? `the home ${definition.home.folder} has no login` : null;
    },
    session: (id) => {
      const session = memberSessions.get(id);
      if (session === undefined || !Array.isArray(sessionsValue) || !sessionsValue.some((entry) => entry?.session === session)) return null;
      return { session, reports: sessionProgram(sessionsValue, session) !== null };
    },
    publish: (value) => checkListeners.publish(value),
  });
  const checkedMembers = () =>
    members.flatMap((entry) => {
      const definition = definitions.find((one) => one.id === entry.id);
      return definition === undefined ? [] : [{ id: definition.id, cwd: definition.cwd, program: definition.program }];
    });
  const checkAll = async () => {
    const value = await roomCheck.all(checkedMembers());
    ports.changed();
    return value;
  };
  const isolatedMember = (id: string): boolean => {
    const definition = definitions.find((entry) => entry.id === id);
    return definition !== undefined && isolatedProgram(definition.program);
  };
  const arrangement = createArrangementStatus();
  const state = (): RoomState => ({
    group,
    members: members.map((member) => ({ id: member.id, leader: member.leader })),
    transport: { ...transport, notIsolated: [...transport.notIsolated] },
  });
  // Core keeps the conversation at its end while it shows its end (List stick end) and reports its view with ui.scrolled, from which
  // the room follows or counts the unseen rows.
  type ViewState = { following: boolean; unseen: number; stopEnabled: boolean };
  const viewListeners = listeners<ViewState>();
  const follow = createFollow({
    scrollToEnd: () => void ports.scroll("conversation", "end").catch((error: unknown) => ports.report("conversation", String((error as Error)?.message ?? error))),
    changed: () => publishView(),
  });
  const viewState = (): ViewState => ({ ...follow.state(), stopEnabled: stopState.enabled() });
  const publishView = (): void => {
    viewListeners.publish(viewState());
    ports.changed();
  };
  const stopButton = { disabled: true };
  const stopState = createStopState(stopButton, () => publishView());
  let busy = false;
  let definitionsRefusal: string | null = null;
  const setTransport = (ready: boolean): void => {
    transport.state = ready ? "ready" : "unavailable";
    transport.notIsolated = [...memberSessions.keys()].filter((id) => !isolatedMember(id));
    const unavailable = definitionsRefusal === null ? t("transportUnavailable", lang) : tp("transportDefinitions", lang, { error: definitionsRefusal });
    transport.reason =
      (ready ? t("transportReady", lang) : unavailable) +
      (transport.notIsolated.length > 0 ? ` ${tp("notIsolated", lang, { members: transport.notIsolated.join(", ") })}` : "");
    transportListeners.publish({ ...transport });
    ports.changed();
  };

  const sessions = createMemberSessionStore(ports.collections, surface);
  const openedSessions = createOpenedSessions();
  const refreshMembers = async (): Promise<void> => {
    const present = new Set(members.map((entry) => entry.id));
    const next = new Map<string, string>();
    for (const definition of definitions) {
      if (!present.has(definition.id)) continue;
      const stored = await sessions.get(definition.id);
      if (stored !== null && openSessionIds.has(stored.sessionId)) next.set(definition.id, stored.sessionId);
    }
    memberSessions = next;
    setTransport(members.length > 0);
  };
  const refreshReported = (): void => {
    // A read of the project data that meets the end of the room has no room to answer.
    refreshMembers().catch((error: unknown) => {
      if (!disposed) failed("room members")(error);
    });
  };

  // The definitions and the groups are the stored data of the agents plugin (C17), read again on each data change.
  const refreshDefinitions = (): void => {
    Promise.all([readAgentDefinitions(ports.agentData, (text) => report("room members", text)), ports.agentData("groups")])
      .then(([next, stored]) => {
        definitionsRefusal = null;
        definitions = next;
        groups = readGroups(stored);
        const before = members.map((entry) => entry.id).join("\n");
        members = groupMembers(definitions, groups, group, (text) => report("room group", text));
        setTransport(members.length > 0);
        showTitle();
        refreshReported();
        if (members.length > 0 && members.map((entry) => entry.id).join("\n") !== before) summon();
      })
      .catch((error: unknown) => {
        definitionsRefusal = message(error);
        setTransport(members.length > 0);
        report("agents.definitions", definitionsRefusal);
      });
  };

  const sessionListeners = new Set<(value: unknown) => void>();
  let rolesValue: unknown = undefined;
  ports.watch("core.roles", (value) => {
    rolesValue = value;
  }).then(endWithRoom, (error: unknown) => report("core.roles", `status watch: ${message(error)}`));
  // The value of agents.session.list, one row per followed agent tab, whose changes tell the room to read the items of a member
  // (docs/spec/room.md#delivery).
  let rowsValue: unknown = [];
  const rowListeners = new Set<(value: unknown) => void>();
  ports.watch(AGENTS_ROWS, (value) => {
    rowsValue = value;
    for (const listener of [...rowListeners]) listener(value);
  }).then(endWithRoom, (error: unknown) => report(AGENTS_ROWS, `status watch: ${message(error)}`));
  let sessionsArrived: () => void = () => {};
  const sessionsReady = new Promise<void>((resolve) => (sessionsArrived = resolve));
  // The agents service starts and ends the member sessions (docs/spec/room.md#summon, C206).
  const memberSessionCommands = agentsSessions(room);
  const trigger: TriggerDeps = {
    summon: {
      sessions,
      now: () => ports.now(),
      isOpen: (session) => openSessionIds.has(session),
      ...memberSessionCommands,
      opened: openedSessions,
    },
    arrange: {
      commands: room.commands,
      report,
      shownBy: (session) => shownByOf(sessionsValue, session),
      // A new group card of the room is named after its assigned group (C245, docs/spec/room.md#arrangement).
      groupName: () => groupCardName(group === null ? null : (groups[group]?.name ?? null)),
      // The group card of the room tab after the apply, whose name decides a rename (C246).
      groupCard: async () => roomGroupOf(await readGrid(), surface),
    },
    arrangeWith: async (opened) => {
      const result = await arrangeInMode(opened);
      if (result.state === "group") await syncArrangementChoice();
      return result;
    },
    status: arrangement,
  };
  const ended = (session: string): boolean => endedRoomSession(session, roomSessions, taughtSessions, openSessionIds);
  // The record forgets the addressed list and the positions of each session that core.sessions no longer lists and that no summon opened
  // before core listed it, after the room closed the tabs of the ended sessions; a session ends for good, and a member that comes back
  // opens a new one (C251, docs/spec/room.md#restart).
  const forgetEndedSessions = (): void => {
    const unlisted = new Set(openedSessions.unlisted());
    if (record.forgetUnless((session) => openSessionIds.has(session) || unlisted.has(session)).length > 0) publishMemory();
  };
  // The first value of core.grid, whose cards list every tab with its params; the watch ends with that value.
  let readGridValue: unknown = null;
  const readGrid = (): Promise<unknown> => new Promise((resolve, reject) => {
    let stop: (() => void) | null = null;
    let read = false;
    ports.watch("core.grid", (value) => {
      readGridValue = value;
      ownedGroup = roomGroupOf(value, surface)?.group ?? ownedGroup;
      if (read) return;
      read = true;
      resolve(value);
      stop?.();
    }).then((end) => {
      stop = end;
      if (read) end();
    }, reject);
  });
  const arrangeInMode = async (opened: { plugin: string; session: string; title: string }[], mode: ArrangementMode = arrangementMode) => {
    const arranged = await arrangeRoom(
      { commands: room.commands, grid: readGrid, report },
      { mode, roomTab: surface, members: opened, owner: surface, name: groupCardName(group === null ? null : (groups[group]?.name ?? null)) },
    );
    return arranged;
  };
  const syncArrangementChoice = async (groupId?: string): Promise<void> => {
    let current = groupId ?? ownedGroup;
    if (current === null) {
      const grid = await readGrid();
      current = roomGroupOf(grid, surface)?.group ?? null;
      ownedGroup = current;
    }
    if (current === null) return;
    await room.commands.execute("core.group.choices", {
      group: current,
      choices: Object.keys(ARRANGEMENT_CHOICES),
      choice: ARRANGEMENT_LABELS[arrangementMode],
    });
  };
  const setArrangement = arrangementCommand({
    mode: () => arrangementMode,
    setMode: (mode) => {
      arrangementMode = mode;
      persist();
    },
    opened: () => openedMembers(members, memberSessions, definitions, openSessionIds),
    run: runTrigger,
    arrange: async (mode, opened) => {
      const state = await arrangeInMode(opened, mode);
      if (state.state === "group") await syncArrangementChoice();
      return state;
    },
    status: arrangement,
  });
  const runArrangement = async (params: unknown) => {
    const result = await setArrangement(params);
    await syncArrangementChoice();
    return result;
  };
  void ports.onNative("group-choice", (value) => {
    const event = value as { group?: unknown; choice?: unknown } | null;
    if (event === null || typeof event?.group !== "string" || typeof event.choice !== "string") return;
    const mode = ARRANGEMENT_CHOICES[event.choice];
    if (mode === undefined) return;
    void (async () => {
      const grid = await readGrid();
      if (roomGroupOf(grid, surface)?.group !== event.group) return;
      await runArrangement({ mode });
    })().catch((error: unknown) => report("room arrangement", message(error)));
  }).then(endWithRoom, (error: unknown) => report("group choice", message(error)));
  const isClaude = (id: string): boolean => definitions.find((one) => one.id === id)?.program === "claude";
  const agentPlaceOf = async (id: string): Promise<AgentPlace | null> => {
    const file = roleFileOf(id, rolesValue);
    if (file === null) return null;
    const reply = await ports.run("agent-file", [file]);
    return { agent: agentNameOf(agentFileText(reply, file), file), file };
  };
  const agentOf = async (id: string): Promise<string | null> => (await agentPlaceOf(id))?.agent ?? null;
  const memberAgents = new Map<string, AgentPlace>();
  const firstStart = async (name: string, args: string[], id: string): Promise<Record<string, unknown>> => {
    const reply = await ports.run(name, args);
    if (reply.code !== 0) throw new Error(`member ${id}: ${reply.stderr.trim()}`);
    return JSON.parse(reply.stdout) as Record<string, unknown>;
  };
  const prepareStart = async (definition: AgentDefinition, folder: string): Promise<void> => {
    if (!isClaude(definition.id)) return;
    for (const one of startFolders(definition, folder)) {
      const args = ["start", definition.home.folder, one];
      const reply = await ports.run("member-start", args);
      if (reply.code !== 0) throw new Error(`member-start ${args.join(" ")} exited with ${reply.code}: ${reply.stderr.trim()}`);
    }
  };
  // login.check reads the login of each member that waits for one again and opens the session of each one whose home now has a login
  // (docs/spec/room.md#login).
  const checkLogins = async (): Promise<null> => {
    await summonRun(members.filter((entry) => loginGate.needs(entry.id)).map((entry) => entry.id));
    return null;
  };
  // Reattaches the members with an open session of this room and opens the sessions of the members in `opening` whose home has a login;
  // a member opens its session only at its first turn (docs/spec/room.md#receivers).
  const summonRun = (opening: string[] = []): Promise<void> => {
    const ids = members.map((entry) => entry.id);
    let starting: string[] = [];
    return runTrigger(async () => {
      await sessionsReady;
      const closed = ids.flatMap((id) => {
        if (memberSessions.has(id) || !opening.includes(id)) return [];
        const definition = definitions.find((one) => one.id === id);
        return definition === undefined ? [] : [{ ...definition, id }];
      });
      await loginGate.startable(closed);
      starting = ids.filter((id) => memberSessions.has(id) || (opening.includes(id) && !loginGate.needs(id)));
      ports.changed();
      // A member whose session opens works in its own worktree when the folder of its definition is in a git repository
      // (docs/spec/room.md#worktrees).
      const folders = new Map<string, string>();
      for (const definition of definitions) {
        if (!starting.includes(definition.id)) continue;
        const kept = worktrees.get(definition.id);
        if (memberSessions.has(definition.id)) {
          if (kept === undefined) continue;
          const { root } = await firstStart("member-root", ["root", definition.cwd], definition.id);
          if (root === kept.root) {
            folders.set(definition.id, kept.worktree);
            continue;
          }
          await memberSessionCommands.end(memberSessions.get(definition.id)!);
          memberSessions.delete(definition.id);
          worktrees.delete(definition.id);
          record.append("clubhouse", `@${definition.name} starts a new session: its folder ${definition.cwd} left the repository ${kept.root}, and its worktree ${kept.worktree} stays`);
        }
        const tree = await firstStart("member-worktree", ["worktree", definition.cwd, surface, definition.id], definition.id);
        if (tree.worktree === null) {
          worktrees.delete(definition.id);
          record.append("clubhouse", `@${definition.name} works in ${definition.cwd} without a worktree`);
        } else {
          const { root, worktree, branch, integration } = tree;
          if (![root, worktree, branch, integration].every((one) => typeof one === "string" && one !== "")) {
            throw new Error(`member ${definition.id}: member-worktree answered ${JSON.stringify(tree)}`);
          }
          worktrees.set(definition.id, { root, worktree, branch, integration } as MemberWorktree);
          folders.set(definition.id, worktree as string);
        }
      }
      // Each starting member keeps the memory of its project in the folder .memory of its folder (docs/spec/room.md#memory).
      for (const definition of definitions) {
        if (!starting.includes(definition.id)) continue;
        const answer = await firstStart("member-memory", ["memory", folders.get(definition.id) ?? definition.cwd], definition.id);
        const { memory, indexLines } = answer;
        if (typeof memory !== "string" || !memory.startsWith("/") || !Number.isInteger(indexLines)) {
          throw new Error(`member ${definition.id}: member-memory answered ${JSON.stringify(answer)}`);
        }
        memories.set(definition.id, memory);
        if ((indexLines as number) > MEMORY_INDEX_LIMIT) {
          record.append("clubhouse", `the memory index ${memory}/index.md has ${indexLines} lines, over ${MEMORY_INDEX_LIMIT}; move pages into topic folders`);
        }
      }
      for (const definition of definitions) {
        if (starting.includes(definition.id)) await prepareStart(definition, folders.get(definition.id) ?? definition.cwd);
      }
      // A starting member whose program takes no --agent learns the agent of its definition from the agent line (C110).
      for (const definition of definitions) {
        if (!starting.includes(definition.id) || isClaude(definition.id)) continue;
        const place = await agentPlaceOf(definition.id);
        if (place === null) memberAgents.delete(definition.id);
        else memberAgents.set(definition.id, place);
      }
      // A member whose session opens continues the conversation of its CLI (docs/spec/room.md#conversation-resume).
      const resumeArgs = new Map<string, string[]>();
      for (const definition of definitions) {
        if (!starting.includes(definition.id) || memberSessions.has(definition.id)) continue;
        const folder = folders.get(definition.id) ?? definition.cwd;
        const start = resumeStart(
          { program: definition.program, home: definition.home.folder, folder, ownWorktree: worktrees.get(definition.id)?.worktree === folder },
          conversations.get(definition.id),
          ports.uuid(),
        );
        resumeArgs.set(definition.id, start.args);
        if (start.record === null) conversations.delete(definition.id);
        else conversations.set(definition.id, start.record);
        if (start.resuming === null) resuming.delete(definition.id);
        else resuming.set(definition.id, start.resuming);
      }
      // A starting member opens through agents.session.start, which owns the session; the room passes the folder of the member and the
      // isolation of its program (docs/spec/room.md#summon, #isolation).
      const memberDefinitions: MemberDefinition[] = definitions.map((definition) => ({
        id: definition.id,
        name: definition.name,
        plugin: definition.plugin,
      }));
      const optionsOf = async (member: MemberDefinition): Promise<LaunchOptions> => {
        if (group === null) throw new Error(`member ${member.id}: the room has no assigned group`);
        const project = ports.projectRoot;
        if (typeof project !== "string" || project === "") throw new Error(`member ${member.id}: the start values of the room name no project root`);
        const definition = definitions.find((one) => one.id === member.id);
        if (definition === undefined) throw new Error(`member ${member.id} has no agent definition`);
        const agent = isClaude(member.id) ? await agentOf(member.id) : null;
        return {
          group,
          definition: member.id,
          project,
          acceptAll,
          isolation: isolatedMember(member.id),
          directory: folders.get(member.id) ?? definition.cwd,
          resume: resumeArgs.get(member.id) ?? [],
          ...(agent === null ? {} : { agent }),
        };
      };
      await summonAndArrange(trigger, memberDefinitions, starting, optionsOf);
      await closeEndedTabs(room.commands, await readGrid(), ended);
      for (const session of [...roomSessions]) if (!openSessionIds.has(session)) roomSessions.delete(session);
      forgetEndedSessions();
    })
      .then(refreshMembers)
      .then(() => {
        for (const session of memberSessions.values()) roomSessions.add(session);
        persist();
      })
      .then(() => {
        // The protocol turns of the open members run without holding the summon (C153).
        void teachMembers();
      });
  };
  const summon = (): void => {
    summonRun().catch(failed("room summon"));
  };

  let work: WorkReports | null = null;
  // The room follows each line that it typed in the items of its member session: the line counts as received when the agent took it, and
  // the turn that took it gives the reply of the member (docs/spec/room.md#delivery, docs/spec/room.md#replies).
  const harvester = createHarvester(
    {
      commands: room.commands,
      sessions: () => sessionsValue,
      watchSessions: (listener) => {
        sessionListeners.add(listener);
        return () => void sessionListeners.delete(listener);
      },
      rows: () => rowsValue,
      watchRows: (listener) => {
        rowListeners.add(listener);
        return () => void rowListeners.delete(listener);
      },
    },
    saved?.harvest ?? {},
    () => {
      persist();
      syncKeptWaits();
      stopState.update(busy, keptOpen());
    },
  );
  // The relays that follow the replies; a reply that no relay handles, such as the reply of a line typed before a restart or one that
  // arrives after its conversation ended, is appended to the record without starting a turn (docs/spec/room.md#replies).
  const replyHandlers = new Set<(event: HarvestEvent) => boolean | void>();
  const sessionMember = (session: string) => roomMembers().find((member) => member.session === session);
  harvester.on((event) => {
    if (event.kind === "taken") record.markDelivered(event.session, event.count);
    if (event.kind === "failed") report("room delivery", `session ${event.session}: ${event.reason}`);
    const handled = [...replyHandlers].some((handler) => handler(event) === true);
    const member = sessionMember(event.session);
    if (!handled && member !== undefined) {
      if (event.kind === "reply") record.append(member.id, event.text, { elapsedMs: null, index: null });
      if (event.kind === "ended") report("room delivery", `member ${member.id}: ${event.reason}`);
    }
    if (event.kind === "no-reply") report("room reply", `member ${member?.id ?? event.session}: its turn ended without a reply: ${event.last}`);
    // The claims of a member end with its turn (docs/spec/room.md#work-reports).
    if (member !== undefined && event.kind !== "taken" && event.kind !== "failed" && !harvester.awaiting(event.session)) work?.ended(member.id);
    conversationStatus.changed();
  });
  // The waits of the lines that no relay follows, such as the lines typed before a restart, by session: the conversation status names
  // their members at the step answer until their turn ends or conversation.stop drops them (docs/spec/room.md#restart).
  const keptWaits = new Map<string, () => void>();
  const keptOpen = (): boolean => keptWaits.size > 0;
  function syncKeptWaits(): void {
    const waiting = new Set(busy ? [] : harvester.waiting());
    for (const [session, end] of [...keptWaits]) {
      if (waiting.has(session)) continue;
      end();
      keptWaits.delete(session);
    }
    for (const session of waiting) {
      const member = sessionMember(session);
      if (member !== undefined && !keptWaits.has(session)) keptWaits.set(session, conversationStatus.waiting({ id: member.id, session }, "answer"));
    }
  }
  // One submit queue per member session, so each line is built from the sent number that the previous line left; agents types each
  // line (C206), and the reader follows it until the agent takes it.
  const lines = createSubmitQueue((session, input, text) => sessionSend(room, session, input)(text), (session, text, count) => harvester.sent(session, text, count));
  const relayPorts: RelayPorts = {
    commands: room.commands,
    harvest: {
      awaiting: (session) => harvester.awaiting(session),
      drop: (session) => harvester.drop(session),
      on: (handler) => {
        replyHandlers.add(handler);
        return () => void replyHandlers.delete(handler);
      },
    },
    lines,
    surface,
    sessions: () => sessionsValue,
    waiting: (member, step) => conversationStatus.waiting(member, step),
    watchSessions: (listener) => {
      sessionListeners.add(listener);
      return () => void sessionListeners.delete(listener);
    },
    open: createMemberOpen({
      check: async (id) => {
        const member = checkedMembers().find((one) => one.id === id);
        if (member === undefined) throw new Error(`member ${id} is not a member of the group`);
        try {
          await roomCheck.beforeOpen(member);
        } catch (error) {
          await checkAll();
          throw error;
        }
      },
      summon: (id) => summonRun([id]),
      loginless: (id) => {
        if (!loginGate.needs(id)) return null;
        const definition = definitions.find((one) => one.id === id);
        if (definition === undefined) throw new Error(`member ${id} has no agent definition`);
        return definition.account;
      },
      protocol: async (id) => {
        const [outcome] = await protocolOutcomes(openMembers().filter((entry) => entry.id === id));
        return outcome === undefined ? undefined : { session: outcome.member.session, result: outcome.result };
      },
      stops: () => stopCount,
    }),
  };
  const memberName = (speaker: string): string => members.find((one) => one.id === speaker)?.name || speaker;
  const speakerName = (speaker: string): string => (speaker === "owner" ? "owner" : memberName(speaker));
  type OpenMember = { id: string; name: string; session: string };
  const isOpen = (id: string): boolean => memberSessions.has(id) && openSessionIds.has(memberSessions.get(id)!);
  const openMembers = (): OpenMember[] =>
    members
      .filter((entry) => isOpen(entry.id))
      .map((entry) => ({ id: entry.id, name: entry.name, session: memberSessions.get(entry.id)! }));
  const roomMembers = () => openMembers().filter((member) => taughtSessions.has(member.session));
  // One copy of the positions per value, and the unreceived lines from the counts of the record (C249, C252).
  const deliveryEntries = () => {
    const sent = record.sent();
    const delivered = record.delivered();
    return roomMembers().map((member) => ({
      member: member.id,
      name: member.name,
      session: member.session,
      sent: sent[member.session] ?? 0,
      delivered: delivered[member.session] ?? 0,
      length: record.total(),
      unreceived: record.unreceived(member.session, member.id),
      noReply: harvester.noReply(member.session),
    }));
  };
  // The questions of the blocked members by session, and the sessions whose screen the room reads (docs/spec/room.md#questions).
  const questions = new Map<string, { member: string; question: MemberQuestion }>();
  const questionReads = new Set<string>();
  const questionReader = createQuestionReader(room);
  const conversationStatus = createConversationStatus(() => record.lines, () => sessionsValue, () => deliveryEntries(), (entry) =>
    entry.speaker === "owner" || entry.speaker === "clubhouse" ? [] : answerSections(entry.text, members),
    () =>
      [...questions.entries()].map(([session, entry]) => ({
        member: entry.member,
        session,
        rows: entry.question.rows,
        choices: entry.question.choices.map((one) => one.text),
      })),
    () => receivedBy(record, members.flatMap((entry) => (memberSessions.has(entry.id) ? [{ id: entry.id, session: memberSessions.get(entry.id)! }] : []))),
    // The number of record entries, the withdrawn ones too (C252).
    () => record.total(),
  );
  // The last value of the conversation status that the view shows; a read that fails keeps it and is reported.
  let shown: ConversationValue = { entries: [], total: 0, waiting: [], delivery: [], questions: [] };
  conversationStatus.subscribe((value) => {
    shown = value;
    ports.changed();
  });
  // The question of each blocked member: the room reads the screen of its session once when its program reports blocked, and drops the
  // question when the state changes.
  conversationStatus.subscribe((value) => {
    const blocked = new Map(value.waiting.filter((wait) => wait.program === "blocked").map((wait) => [wait.session, wait.member]));
    let dropped = false;
    for (const session of [...questions.keys()]) if (!blocked.has(session)) dropped = questions.delete(session) || dropped;
    for (const [session, member] of blocked) {
      if (questions.has(session) || questionReads.has(session)) continue;
      questionReads.add(session);
      questionReader
        .read(sessionsValue, member, session)
        .then((question) => {
          if (!conversationStatus.read().waiting.some((wait) => wait.session === session && wait.program === "blocked")) return;
          questions.set(session, { member, question });
          conversationStatus.changed();
        })
        .catch((error: unknown) => report("room question", `member ${member}: ${message(error)}`))
        .finally(() => questionReads.delete(session));
    }
    if (dropped) conversationStatus.changed();
  });
  const leaderEntry = () => members.find((entry) => entry.leader);
  const route = leaderRoute(
    () => {
      const leader = leaderEntry();
      return leader === undefined ? null : (memberSessions.get(leader.id) ?? null);
    },
    () => openMembers(),
  );
  const record = recordOverFile(ports.recordFile, openedRecord, speakerName, () => {
    conversationStatus.changed();
    persist();
  }, () => ports.now(), route, (error) => report("room record", message(error)));
  // A moved record or appends taken after the stored size give the state a new record (docs/spec/room.md#record-file).
  if (openedRecord.write) persist();
  try {
    shown = conversationStatus.read();
  } catch (error) {
    report("room conversation", message(error));
  }
  // The watch of core.sessions reads the conversation status, the delivery entries and the record, so it starts after them (C96).
  ports.watch("core.sessions", (value) => {
    openSessionIds.clear();
    try {
      for (const session of listedSessionIds(value)) openSessionIds.add(session);
      openedSessions.listed(openSessionIds);
    } catch (error) {
      report("core.sessions", message(error));
    }
    sessionsArrived();
    sessionsValue = value;
    for (const listener of [...sessionListeners]) listener(value);
    refreshReported();
  }).then(endWithRoom, (error: unknown) => report("core.sessions", `status watch: ${message(error)}`));
  sessionListeners.add(() => {
    try {
      conversationStatus.changed();
    } catch (error) {
      report("room conversation", message(error));
    }
  });
  const protocol = createProtocolInjector(relayPorts, report, {
    taught: [...taughtSessions],
    onTaught: (session) => {
      taughtSessions.add(session);
      persist();
    },
    stopping: (listener) => stopping(listener),
  });
  // A line typed before a restart shows its member as waiting for the reply until its turn ends or conversation.stop drops it.
  syncKeptWaits();
  stopState.update(busy, keptOpen());
  // The work reports, claims and releases of the members (docs/spec/room.md#work-reports).
  work = createWorkReports({ memberOf: (key) => keyMember(key) }, record);
  // The member key of a session, made when its protocol turn starts (C221).
  const keyOf = (session: string): string => {
    let key = memberKeys.get(session);
    if (key === undefined) {
      key = ports.uuid();
      memberKeys.set(session, key);
      persist();
    }
    return key;
  };
  // The member of a key: a member of the room whose session received the protocol with that key.
  const keyMember = (key: unknown): string => {
    if (typeof key !== "string" || key === "") throw new Error(`key must be a non-empty string, got ${JSON.stringify(key)}`);
    const session = [...memberKeys].find(([, one]) => one === key)?.[0];
    const member = session === undefined ? undefined : roomMembers().find((one) => one.session === session);
    if (member === undefined) throw new Error(`key ${key} is not a member key of this room`);
    return member.id;
  };
  const protocolOutcomes = (list: OpenMember[]) =>
    Promise.all(
      list.map(async (member) => {
        const result = await protocol.ensure({ ...member, place: placeOf(member), agent: memberAgents.get(member.id) ?? null, worktree: worktrees.get(member.id) ?? null, memory: memories.get(member.id) ?? null, key: keyOf(member.session) });
        resumeEnded(member.id, result);
        return { member, result };
      }),
    );
  const resumeEnded = (id: string, result: ProtocolOutcome): void => {
    const failure = failedResume(id, resuming.get(id), result);
    resuming.delete(id);
    if (failure === null) return;
    conversations.delete(id);
    report("room resume", failure);
    persist();
  };
  const placeOf = (member: OpenMember) => {
    const leader = leaderEntry();
    if (leader === undefined) return null;
    return member.id === leader.id ? { leader: null } : { leader: leader.name };
  };
  const teachMembers = async (): Promise<void> => {
    await protocolOutcomes(openMembers());
  };
  const stopListeners = new Set<() => void>();
  let stopCount = 0;
  const stopping = (listener: () => void): (() => void) => {
    stopListeners.add(listener);
    return () => void stopListeners.delete(listener);
  };
  const followListeners = new Set<() => void>();
  const followUps = (listener: () => void): (() => void) => {
    followListeners.add(listener);
    return () => void followListeners.delete(listener);
  };
  // The relay resolves when the conversation ends; message.send answers before it, at the first line that agents accepted (C224,
  // docs/spec/room.md#commands).
  const relayMessage = (text: string, stopped: () => boolean, first: () => void): Promise<{ id: string; text: string }[]> =>
    settledRelay(record, async (settled) => {
      const accepted = (): void => {
        settled();
        first();
      };
      const leader = leaderEntry();
      if (leader === undefined) throw new Error("no group is assigned");
      const relayed = relayGroup(members, openMembers(), taughtSessions);
      const replies = await relayToReceivers(relayPorts, relayed, text, record, {
        stopped, accepted, stopping, leader: leader.id, followUps,
      });
      return replies.map((reply) => ({ id: reply.id, text: reply.text }));
    });
  const operations = createRoomOperations({
    group: () => group,
    setGroup: (next) => {
      group = next;
      members = groupMembers(definitions, groups, group, (text) => report("room group", text));
      setTransport(members.length > 0);
    },
    groupDefined: async (id) => id in readGroups(await ports.agentData("groups")),
    changed: () => persist(),
    summon,
    accept: (text) => record.append("owner", text),
    // The resume line is a line of the room (C235).
    acceptRoom: (text) => record.append("clubhouse", text),
    resumable: () => stoppedLast(conversationStatus.latest().entries),
    busy: (value) => {
      busy = value;
      // A relay in progress keeps the tab loaded: an unload would end the surface whose service waits for the turns.
      ports.keep(value).catch(failed("tab keep"));
      syncKeptWaits();
      stopState.update(value, keptOpen());
      ports.changed();
    },
    relay: relayMessage,
    // The relay types the owner line into each member that it starts (docs/spec/room.md#owner-follow-up).
    followUp: () => {
      for (const listener of [...followListeners]) listener();
    },
    stopWaits: () => {
      stopCount += 1;
      for (const listener of [...stopListeners]) listener();
      // The lines that no relay follows end their wait; a relay drops its own lines at the stop.
      const kept = busy ? [] : harvester.waiting();
      for (const session of kept) harvester.drop(session);
      return kept.length;
    },
    failed: (reason) => report("room relay", reason),
    settled: () => ports.clear("room relay"),
    // The setting mood of the room, so a change on the settings page applies to the next message (C228).
    mood: () => (roomMood === "none" ? "" : roomMood),
  });
  // mention.insert replaces the @ word that ends at the caret of the draft with @<name> and a space; the TextArea of the tree sends its
  // draft and caret and takes the answer as its new draft (docs/spec/room.md#mention-hint).
  const insertMentionName = (params: unknown): { text: string; caret: number } => {
    const { name, text, caret } = (params ?? {}) as { name?: unknown; text?: unknown; caret?: unknown };
    if (typeof name !== "string" || name === "") throw new Error("mention.insert name must be a non-empty text");
    if (typeof text !== "string") throw new Error("mention.insert: no @ word ends at the caret of the composer");
    const at = Number.isInteger(caret) && (caret as number) >= 0 && (caret as number) <= text.length ? (caret as number) : text.length;
    const query = mentionQuery(text, at);
    if (query === null) throw new Error("mention.insert: no @ word ends at the caret of the composer");
    return insertMention(text, at, query.start, name);
  };

  // Whether a tab shows the session of a member; a value of core.sessions of another form is reported and shows no tab.
  const shownSession = (id: string): boolean => {
    const session = memberSessions.get(id);
    if (session === undefined) return false;
    try {
      return shownByOf(sessionsValue, session) !== null;
    } catch (error) {
      report("core.sessions", message(error));
      return false;
    }
  };
  // The progress done/total of the open report of each member, which its row shows while it works (C204), and the members whose last
  // report reached its total, which the row shows as 끝 while they are idle (C239), from the reports of the shown conversation.
  const reportFacts = (): { progress: Map<string, string>; finished: Set<string> } => {
    const progress = new Map<string, string>();
    const finished = new Set<string>();
    for (const item of conversationView(shown.entries, members.map((entry) => entry.id))) {
      if (item.kind !== "report") continue;
      if (item.open && item.total !== null) progress.set(item.speaker, `${item.done}/${item.total}`);
      if (item.total !== null && item.done === item.total) finished.add(item.speaker);
      else finished.delete(item.speaker);
    }
    return { progress, finished };
  };
  // The rows of the member section (C230) and of the conversation, built once for each view; each view counts as a draw of the
  // conversation and the rows that its key changed as built (C248, C250).
  let draws = 0;
  let built = 0;
  let drawnKeys = new Map<string, string>();
  let publishedMembers = "";
  let memberRowsValue: MemberRowProps[] = [];
  const membersListeners = listeners<unknown>();
  // The member rows, published to the status members only when a row changed (C230).
  const memberRowsNow = (): MemberRowProps[] => {
    const waited = new Set(shown.waiting.map((wait) => wait.member));
    const asking = new Set(shown.waiting.filter((wait) => wait.program === "blocked").map((wait) => wait.member));
    const rows = memberRows(members, { open: (id) => memberSessions.has(id), waited, asking, problemOf: (id) => roomCheck.problemOf(id), ...reportFacts(), shown: shownSession }, lang);
    const value = JSON.stringify(rows);
    if (value !== publishedMembers) {
      publishedMembers = value;
      memberRowsValue = rows;
      membersListeners.publish({ members: rows });
    }
    return rows;
  };
  const shownRows = (): { members: MemberRowProps[]; conversation: ReturnType<typeof conversationRows> } => {
    const rows = memberRowsNow();
    const conversation = conversationRows(shown, members.map((entry) => entry.id), memberName, lang, { leader: leaderEntry()?.id ?? null, reports: roomReports });
    const next = new Map(conversation.map((row) => [row.key, JSON.stringify(row)]));
    for (const [key, value] of next) if (drawnKeys.get(key) !== value) built += 1;
    drawnKeys = next;
    draws += 1;
    publishMemory();
    return { members: rows, conversation };
  };
  // The member section follows the status members without a view of the room, so each change of the conversation, of the members and of
  // core.sessions publishes the rows that changed (C230).
  conversationStatus.subscribe(() => void memberRowsNow());
  // What the room keeps in memory and how often it builds and draws the conversation (C248, docs/spec/room.md#memory-status).
  const memoryListeners = listeners<unknown>();
  const memoryValue = () => ({ ...record.memory(), reads: conversationStatus.reads(), draws, built });
  function publishMemory(): void {
    memoryListeners.publish(memoryValue());
  }

  // The view of the room for the spec surface: the state of the tree and its list rows (src/room/room-spec.ts).
  const waitStarts = new Map<string, number>();
  // The minutes of the working Badge (C229, docs/spec/room.md#timing): no event announces a minute, so one timer runs to the next change
  // of the label and draws again; a draw that shows no minutes ends it, and so does the end of the view.
  let minuteTimer: { due: number; end: () => void } | null = null;
  const armMinute = (start: number | null): void => {
    const now = ports.now();
    const due = start === null ? null : now + nextMinuteChange(now - start);
    if (minuteTimer !== null && minuteTimer.due === due) return;
    minuteTimer?.end();
    minuteTimer = null;
    if (due === null) return;
    minuteTimer = {
      due,
      end: ports.after(due - now, () => {
        minuteTimer = null;
        ports.changed();
      }),
    };
  };
  ends.push(() => armMinute(null));
  const view = (): RoomUiView => {
    const groupIds = Object.keys(groups).sort();
    const placeholder = { value: "", label: groupIds.length === 0 ? t("groupNone", lang) : t("groupChoose", lang) };
    const assigned = group !== null && group in groups ? group : null;
    const waits = waitRows(shown, memberName, lang, (key) => {
      if (!waitStarts.has(key)) waitStarts.set(key, ports.now());
      return waitStarts.get(key)!;
    });
    const keys = new Set(waits.map((wait) => wait.key));
    for (const key of [...waitStarts.keys()]) if (!keys.has(key)) waitStarts.delete(key);
    const follow_ = follow.state();
    const rows = shownRows();
    // The summary Badges of the head: the members that work, with the whole minutes since the conversation started (C229), and the
    // members whose program asks the owner.
    const working = rows.members.filter((row) => row.state === "work").length;
    const asking = rows.members.filter((row) => row.state === "wait").length;
    const start = working > 0 ? conversationStart(shown.entries) : null;
    armMinute(start);
    const workingText = tp("summaryWorking", lang, { count: String(working) }) + (start === null ? "" : ` · ${minutesLabel(ports.now() - start, lang)}`);
    const summary = [
      ...(working > 0 ? [{ id: "working", text: workingText, tone: "acc" as const }] : []),
      ...(asking > 0 ? [{ id: "asks", text: tp("summaryAsks", lang, { count: String(asking) }), tone: "warn" as const }] : []),
    ];
    return {
      state: {
        header: {
          title: titleText(),
          summary,
          resumable: !busy && stoppedLast(shown.entries),
          resumeLabel: t("resumeBtn", lang),
          transport: transport.reason,
          // The status line shows only while the room cannot take a message or a member is not isolated.
          transportShown: transport.state !== "ready" || transport.notIsolated.length > 0,
          group: assigned ?? "",
          groups: [...(assigned === null ? [placeholder] : []), ...groupIds.map((id) => ({ value: id, label: groups[id].name }))],
          // The stop button of the head (C273).
          stopLabel: t("stopBtn", lang),
          stopDisabled: !stopState.enabled(),
        },
        composer: {
          hint: t("placeholder", lang),
          disabled: transport.state !== "ready",
          busy,
          stopEnabled: stopState.enabled(),
          sendLabel: t("sendBtn", lang),
          stopLabel: t("stopBtn", lang),
        },
        lines: { empty: rows.conversation.length === 0, emptyText: t("linesEmpty", lang) },
        follow: { unseen: follow_.unseen, label: tp("unseen", lang, { count: String(follow_.unseen) }) },
        mention: { open: false },
        lang,
      },
      lists: roomUiLists({
        conversation: rows.conversation,
        waiting: waits,
        questions: questionRows(shown, memberName, lang),
        mentions: members.map((entry) => entry.name),
      }),
    };
  };

  // At start the room reads the agents data, and after the first value of core.sessions it closes the tabs of its member sessions that
  // ended while the application was closed (docs/spec/room.md#restart, C145).
  ports.onAgentData(() => refreshDefinitions()).then(endWithRoom, failed("agents data"));
  refreshDefinitions();
  runTrigger(async () => {
    await sessionsReady;
    await closeEndedTabs(room.commands, await readGrid(), ended);
    for (const session of [...roomSessions]) if (!openSessionIds.has(session)) roomSessions.delete(session);
    forgetEndedSessions();
    persist();
  }).catch(failed("room restart"));

  // The end of an absent room (C213), which runs once.
  let endRun: Promise<void> | null = null;
  async function endRoom(): Promise<void> {
    gone = true;
    record.close();
    if (busy || harvester.waiting().length > 0) {
      await operations[`${EXPOSE}.conversation.stop`]({}).catch(failed("room end"));
    }
    const opened = new Set([...roomSessions, ...memberSessions.values()].filter((session) => openSessionIds.has(session)));
    for (const session of opened) {
      await room.commands.execute("agents.session.end", { session }).catch((error: unknown) => report("room end", `agents.session.end ${session} failed: ${message(error)}`));
    }
  }

  const P = EXPOSE;
  return {
    commands: {
      ...createRoomCommands({ state }),
      ...operations,
      [`${P}.arrangement.set`]: runArrangement,
      [`${P}.login.check`]: async () => checkLogins(),
      [`${P}.mention.insert`]: async (params: unknown) => insertMentionName(params),
      [`${P}.question.answer`]: async (params: unknown) => {
        const { member, choice } = (params ?? {}) as { member?: unknown; choice?: unknown };
        if (typeof member !== "string" || member === "") throw new Error("question.answer member must be a non-empty text");
        if (typeof choice !== "string" || choice === "") throw new Error("question.answer choice must be a non-empty text");
        const question = [...questions.entries()].find(([, entry]) => entry.member === member);
        if (question === undefined) throw new Error(`member ${member} has no question`);
        return questionReader.answer(sessionsValue, member, question[0], choice);
      },
      [`${P}.member.show`]: async (params: unknown) => {
        const member = (params as { member?: unknown } | null)?.member;
        if (typeof member !== "string" || member === "") throw new Error("member.show member must be a non-empty text");
        const value = conversationStatus.read();
        const session = value.waiting.find((wait) => wait.member === member)?.session ?? memberSessions.get(member) ?? null;
        if (typeof session !== "string") throw new Error(`member ${member} has no open session`);
        // A layer tab of core F1980 is a tab of core.grid with `layer` true (C211), so the press reads the grid and no core.layers.
        return showMember(room, sessionsValue, member, session, await readGrid());
      },
      [REPORT_COMMAND]: async (params: unknown) => work!.reportCommand(params),
      [CLAIM_COMMAND]: async (params: unknown) => work!.claim(params),
      [RELEASE_COMMAND]: async (params: unknown) => work!.release(params),
      [`${P}.conversation.scroll.bottom`]: async () => follow.bottom(),
      // A page of the record by record index (C252, docs/spec/room.md#record-file).
      [`${P}.conversation.read`]: async (params: unknown) => conversationPage(surface, params, record.read),
      [`${P}.room.check`]: async () => checkAll(),
    },
    statuses: {
      [`${P}.arrangement`]: { read: () => arrangement.read(), subscribe: (listener) => arrangement.subscribe(listener).dispose },
      [`${P}.check`]: { read: () => roomCheck.read(), subscribe: (listener) => checkListeners.subscribe(listener) },
      [`${P}.conversation`]: { read: () => conversationStatus.read(), subscribe: (listener) => conversationStatus.subscribe(listener) },
      [`${P}.memory`]: { read: () => memoryValue(), subscribe: (listener) => memoryListeners.subscribe(listener) },
      // The rows of the member section of the room card (C230, docs/spec/room.md#member-section).
      [`${P}.members`]: { read: () => ({ members: memberRowsValue }), subscribe: (listener) => membersListeners.subscribe(listener) },
      [`${P}.view`]: { read: () => viewState(), subscribe: (listener) => viewListeners.subscribe(listener) },
      [`${P}.transport`]: { read: () => ({ ...transport }), subscribe: (listener) => transportListeners.subscribe(listener) },
    },
    view,
    scrolled: (scrolled) => {
      if (scrolled.list === "conversation") follow.scrolled(scrolled);
    },
    end: () => (endRun ??= endRoom()),
    dispose: () => {
      disposed = true;
      for (const end of ends.splice(0)) end();
    },
  };
}
