// One room of a spec surface, without the DOM (docs/spec/room.md): the members of its assigned group, their owned sessions, the room
// record and its delivery, the room protocol, the questions of blocked members and the mention hint. The service
// (src/room/room-service.ts) keeps one room per mounted surface and sends view() as ui.state and ui.patch; every command of the room
// runs here. Each outside call goes through a port, so a test drives the room without a window.

import { t, tp } from "../i18n";
import { MOODS } from "./mood";
import type { RoomState } from "./commands";
import { createRoomCommands } from "./commands";
import { closeEndedTabs, createArrangementStatus, endedRoomSession } from "./arrangement";
import { isolatedProgram } from "./isolation";
import { createFollow, type ScrolledView } from "./follow";
import { createStopState } from "./stop-state";
import { readAgentDefinitions, startFolders, type AgentDataGet, type AgentDefinition } from "./definitions";
import type { Collections } from "./collections";
import { createMemberSessionStore } from "./session-store";
import { serialRunner, summonAndArrange, type TriggerDeps } from "./trigger";
import { createOpenedSessions, type LaunchValues, type MemberDefinition, type SessionSize } from "./summon";
import { createTerminalPlugins } from "./terminal-plugins";
import { relayMessage as relayToReceivers, type RelayPorts } from "./room-relay";
import { createSubmitQueue } from "./submit-queue";
import { CLAIM_COMMAND, RELEASE_COMMAND, REPORT_COMMAND, createWorkReports, type WorkReports } from "./work-reports";
import { answerSections } from "./sections";
import { createRoomRecord, leaderRoute, receivedBy, settledRelay } from "./room-record";
import { agentFileText, agentNameOf, roleFileOf } from "./agent-file";
import { createConversationStatus, type ConversationValue } from "./conversation-status";
import { createRoomCheck, type RoomCheckValue } from "./check";
import { createMemberOpen, relayGroup } from "./member-open";
import { MEMORY_INDEX_LIMIT, createProtocolInjector, type AgentPlace, type MemberWorktree, type ProtocolOutcome } from "./protocol";
import { failedResume, resumeStart, type ConversationRecord } from "./resume";
import { parseRoomState, serializedRoomState, type RoomState as RoomTabState } from "./room-state";
import { ownedSessionIds, sessionProgram, shownByOf } from "./session-channel";
import { createQuestionReader, type MemberQuestion, showMember } from "./question";
import { insertMention, mentionQuery } from "./mention-hint";
import { groupMembers, readGroups, type AgentGroup, type RoomMember } from "./members";
import { conversationRows, memberCards, questionRows, waitRows } from "./room-view";
import { createLoginGate, type ProgramReply } from "./login";
import { roomTitle } from "./title";
import { createRoomOperations, stoppedLast } from "./operations";
import { ANSWER_COMMAND, READ_COMMAND, createAnswerChannel } from "./answer";
import { roomUiLists, type RoomUiView } from "./room-ui";

const EXPOSE = "soksak-plugin-agents-clubhouse";
// The plugin whose stored definitions and accounts the room reads (agents docs/spec/definitions.md, dependencies in plugin.json).
const AGENTS_PLUGIN = "agents";
// The command of agents that resolves the session of a definition, which the room opens itself (agents docs/spec/definitions.md#soul-sessions).
const AGENTS_LAUNCH = "agents.definition.launch";

type Lang = "en" | "ko";

/** The outside calls of one room. */
export interface RoomCorePorts {
  /** The spec surface of the room, and the root of its project from the start values of ui.mounted. */
  surface: string;
  projectRoot: string | null;
  pluginName: string;
  settings: Record<string, unknown>;
  /** A command or a view call of the service. */
  execute(name: string, params: unknown): Promise<unknown>;
  /** A declared program of the plugin. */
  run(program: string, args: string[]): Promise<ProgramReply>;
  /** The stored data of the agents plugin by key, and its changes. */
  agentData: AgentDataGet;
  onAgentData(listener: () => void): void;
  /** The project data of the room (member sessions). */
  collections: Collections;
  /** Follows a status of core; the returned function ends the watch. */
  watch(name: string, listener: (value: unknown) => void): Promise<() => void>;
  /** The card size of the room surface, for the sessions that it opens. */
  size(): Promise<SessionSize>;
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
export async function createRoom(ports: RoomCorePorts, lang: Lang): Promise<Room> {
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
  // The state of this room tab, which core keeps per tab across a restart (docs/spec/room.md#restart).
  const saved = parseRoomState(await ports.readState());
  let folded = saved?.folded ?? false;
  const worktrees = new Map<string, MemberWorktree>(Object.entries(saved?.worktrees ?? {}));
  const conversations = new Map<string, ConversationRecord>(Object.entries(saved?.conversations ?? {}));
  const resuming = new Map<string, string>();
  const memories = new Map<string, string>();
  let group: string | null = saved?.group ?? null;
  let groups: Record<string, AgentGroup> = {};
  const conversation: RoomTabState["conversation"] = [...(saved?.conversation ?? [])];
  const roomSessions = new Set<string>(saved?.sessions ?? []);
  const taughtSessions = new Set<string>(saved?.protocolSessions ?? []);
  let lastWrite: Promise<void> = Promise.resolve();
  let mood = "";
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
    const value: RoomTabState = {
      group,
      folded,
      conversation,
      sessions: [...roomSessions],
      protocolSessions: [...taughtSessions],
      addressed: record.addressed(),
      delivered: record.delivered(),
      sent: record.sent(),
      turns: answers.tokens(),
      worktrees: Object.fromEntries(worktrees),
      conversations: Object.fromEntries(conversations),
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
  let waitedMembers: () => ReadonlySet<string> = () => new Set();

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
    refreshMembers().catch(failed("room members"));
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
  }).then((end) => ends.push(end), (error: unknown) => report("core.roles", `status watch: ${message(error)}`));
  let sessionsArrived: () => void = () => {};
  const sessionsReady = new Promise<void>((resolve) => (sessionsArrived = resolve));
  const terminalPlugins = createTerminalPlugins(
    (onValue) => {
      ports.watch("core.plugin-categories", onValue).then((end) => ends.push(end), (error: unknown) => report("core.plugin-categories", message(error)));
    },
    (text) => report("core.plugin-categories", text),
  );
  const trigger: TriggerDeps = {
    summon: {
      room,
      sessions,
      now: () => ports.now(),
      openSessions: async () => [...openSessionIds],
      terminalPlugins,
      opened: openedSessions,
    },
    arrange: { commands: room.commands, report, shownBy: (session) => shownByOf(sessionsValue, session) },
    status: arrangement,
    size: () => ports.size(),
  };
  const ended = (session: string): boolean => endedRoomSession(session, roomSessions, taughtSessions, openSessionIds);
  // The first value of core.grid, whose cards list every tab with its params; the watch ends with that value.
  const readGrid = (): Promise<unknown> => new Promise((resolve, reject) => {
    let stop: (() => void) | null = null;
    let read = false;
    ports.watch("core.grid", (value) => {
      if (read) return;
      read = true;
      resolve(value);
      stop?.();
    }).then((end) => {
      stop = end;
      if (read) end();
    }, reject);
  });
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
          await room.commands.execute("core.session.end", { session: memberSessions.get(definition.id)! });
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
      // The session of a starting member is resolved by agents.definition.launch; the room opens it and stays its owner
      // (docs/spec/room.md#summon).
      const memberDefinitions: MemberDefinition[] = definitions.map((definition) => ({
        id: definition.id,
        name: definition.name,
        plugin: definition.plugin,
        cwd: folders.get(definition.id) ?? definition.cwd,
      }));
      const launchOf = async (member: MemberDefinition): Promise<LaunchValues> => {
        if (group === null) throw new Error(`member ${member.id}: the room has no assigned group`);
        const project = ports.projectRoot;
        if (typeof project !== "string" || project === "") throw new Error(`member ${member.id}: the start values of the room name no project root`);
        const agent = isClaude(member.id) ? await agentOf(member.id) : null;
        const reply = await room.commands.execute(AGENTS_LAUNCH, {
          group,
          definition: member.id,
          project,
          acceptAll,
          isolation: isolatedMember(member.id),
          directory: member.cwd,
          resume: resumeArgs.get(member.id) ?? [],
          ...(agent === null ? {} : { agent }),
        });
        const launch = reply as LaunchValues | null;
        if (launch === null || typeof launch !== "object" || typeof launch.plugin !== "string" || typeof launch.cwd !== "string" ||
            launch.params === null || typeof launch.params !== "object") {
          throw new Error(`member ${member.id}: ${AGENTS_LAUNCH} answered no session values`);
        }
        return launch;
      };
      await summonAndArrange(trigger, memberDefinitions, starting, launchOf);
      await closeEndedTabs(room.commands, await readGrid(), ended);
      for (const session of [...roomSessions]) if (!openSessionIds.has(session)) roomSessions.delete(session);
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
  const keptWaits = new Map<string, () => void>();
  const keptOpen = (): boolean => keptWaits.size > 0;
  const answers = createAnswerChannel({
    restored: saved?.turns ?? [],
    delivered: (session, count) => record.markDelivered(session, count),
    restoredAnswer: (token, reply) => record.append(token.member, reply.text, { elapsedMs: null, index: reply.index }),
    closed: (token) => {
      work?.closed(token);
      keptWaits.get(token.turn)?.();
      keptWaits.delete(token.turn);
    },
    changed: () => {
      persist();
      stopState.update(busy, keptOpen());
    },
  });
  const lines = createSubmitQueue(room);
  const relayPorts: RelayPorts = {
    commands: room.commands,
    answers,
    lines,
    surface,
    persisted: () => lastWrite,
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
  type OpenMember = { id: string; name: string; session: string; mcp: boolean };
  const isOpen = (id: string): boolean => memberSessions.has(id) && openSessionIds.has(memberSessions.get(id)!);
  const openMembers = (): OpenMember[] =>
    members
      .filter((entry) => isOpen(entry.id))
      .map((entry) => ({ id: entry.id, name: entry.name, session: memberSessions.get(entry.id)!, mcp: !isolatedMember(entry.id) }));
  const roomMembers = () => openMembers().filter((member) => taughtSessions.has(member.session));
  const deliveryEntries = () =>
    roomMembers().map((member) => ({
      member: member.id,
      name: member.name,
      session: member.session,
      sent: record.sent()[member.session] ?? 0,
      delivered: record.delivered()[member.session] ?? 0,
      length: record.addressed()[member.session]?.length ?? 0,
      unreceived: record.unsent(member.session, member.id).length,
    }));
  // The questions of the blocked members by session, and the sessions whose screen the room reads (docs/spec/room.md#questions).
  const questions = new Map<string, { member: string; question: MemberQuestion }>();
  const questionReads = new Set<string>();
  const questionReader = createQuestionReader(room, (text) => report("room question", text));
  const conversationStatus = createConversationStatus(conversation, () => sessionsValue, () => deliveryEntries(), (entry) =>
    entry.speaker === "owner" || entry.speaker === "clubhouse" ? [] : answerSections(entry.text, members),
    () =>
      [...questions.entries()].map(([session, entry]) => ({
        member: entry.member,
        session,
        rows: entry.question.rows,
        choices: entry.question.choices.map((one) => one.text),
      })),
    () => receivedBy(record, members.flatMap((entry) => (memberSessions.has(entry.id) ? [{ id: entry.id, session: memberSessions.get(entry.id)! }] : []))),
  );
  // The last value of the conversation status that the view shows; a read that fails keeps it and is reported.
  let shown: ConversationValue = { entries: [], waiting: [], delivery: [], questions: [] };
  conversationStatus.subscribe((value) => {
    shown = value;
    ports.changed();
  });
  waitedMembers = () => new Set(conversationStatus.read().waiting.map((wait) => wait.member));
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
  const record = createRoomRecord(conversation, saved?.delivered ?? {}, speakerName, () => {
    conversationStatus.changed();
    persist();
  }, saved?.sent ?? {}, () => ports.now(), saved?.addressed ?? {}, route);
  try {
    shown = conversationStatus.read();
  } catch (error) {
    report("room conversation", message(error));
  }
  // The watch of core.sessions reads the conversation status, the delivery entries and the record, so it starts after them (C96).
  ports.watch("core.sessions", (value) => {
    openSessionIds.clear();
    try {
      for (const session of ownedSessionIds(value, surface)) openSessionIds.add(session);
      openedSessions.listed(openSessionIds);
    } catch (error) {
      report("core.sessions", message(error));
    }
    sessionsArrived();
    sessionsValue = value;
    for (const listener of [...sessionListeners]) listener(value);
    refreshReported();
  }).then((end) => ends.push(end), (error: unknown) => report("core.sessions", `status watch: ${message(error)}`));
  sessionListeners.add(() => {
    work?.inject();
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
  for (const token of answers.tokens()) keptWaits.set(token.turn, relayPorts.waiting({ id: token.member, session: token.session }, "answer"));
  stopState.update(busy, keptOpen());
  work = createWorkReports({ answers, lines, sessions: () => sessionsValue, report }, record, roomMembers);
  const protocolOutcomes = (list: OpenMember[]) =>
    Promise.all(
      list.map(async (member) => {
        const result = await protocol.ensure({ ...member, place: placeOf(member), agent: memberAgents.get(member.id) ?? null, worktree: worktrees.get(member.id) ?? null, memory: memories.get(member.id) ?? null });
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
  const relayMessage = (text: string, stopped: () => boolean): Promise<{ id: string; text: string }[]> =>
    settledRelay(record, async (accepted) => {
      const leader = leaderEntry();
      if (leader === undefined) throw new Error("no group is assigned");
      const relayed = relayGroup(members, openMembers(), taughtSessions);
      const replies = await relayToReceivers(relayPorts, relayed, text, record, {
        stopped, accepted, stopping, leader: leader.id, followUps,
      });
      return replies.map((answer) => ({ id: answer.id, text: answer.text }));
    });
  const operations = createRoomOperations({
    group: () => group,
    setGroup: (next) => {
      group = next;
      members = groupMembers(definitions, groups, group, (text) => report("room group", text));
      setTransport(members.length > 0);
    },
    groupDefined: async (id) => id in readGroups(await ports.agentData("groups")),
    folded: () => folded,
    setFolded: (next) => {
      folded = next;
    },
    changed: () => persist(),
    summon,
    accept: (text) => {
      mood = "";
      record.append("owner", text);
    },
    acceptRoom: (text) => {
      record.append("clubhouse", text);
    },
    resumable: () => stoppedLast(shown.entries),
    busy: (value) => {
      busy = value;
      // A relay in progress keeps the tab loaded: an unload would end the surface whose service waits for the turns.
      ports.keep(value).catch(failed("tab keep"));
      stopState.update(value, keptOpen());
      ports.changed();
    },
    relay: relayMessage,
    followUp: () => {
      work?.followUp();
      for (const listener of [...followListeners]) listener();
    },
    stopWaits: () => {
      stopCount += 1;
      for (const listener of [...stopListeners]) listener();
      return answers.closeWaits().length;
    },
    failed: (reason) => report("room relay", reason),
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

  // The view of the room for the spec surface: the state of the tree and its list rows (src/room/room-spec.ts).
  const waitStarts = new Map<string, number>();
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
    const cards = memberCards(members, (id) => memberSessions.has(id), waitedMembers(), (id) => roomCheck.problemOf(id), lang);
    // The summary Badges of the head: the members that work, and the members whose question waits for the owner.
    const working = cards.filter((card) => card.state === "answering").length;
    const asking = new Set(shown.questions.map((question) => question.member)).size;
    const summary = [
      ...(working > 0 ? [{ text: tp("summaryWorking", lang, { count: String(working) }), tone: "acc" as const }] : []),
      ...(asking > 0 ? [{ text: tp("summaryAsks", lang, { count: String(asking) }), tone: "warn" as const }] : []),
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
          folded,
          unfolded: !folded,
          foldLabel: t(folded ? "unfoldButton" : "foldButton", lang),
          group: assigned ?? "",
          groups: [...(assigned === null ? [placeholder] : []), ...groupIds.map((id) => ({ value: id, label: groups[id].name }))],
        },
        composer: {
          hint: t("placeholder", lang),
          disabled: transport.state !== "ready",
          busy,
          stopEnabled: stopState.enabled(),
          mood,
          moods: [{ value: "", label: t("moodNone", lang) }, ...MOODS.map((one) => ({ value: one.id, label: one.emoji }))],
          sendLabel: t("sendBtn", lang),
          stopLabel: t("stopBtn", lang),
        },
        follow: { unseen: follow_.unseen, label: tp("unseen", lang, { count: String(follow_.unseen) }) },
        mention: { open: false },
        lang,
      },
      lists: roomUiLists({
        members: cards,
        conversation: conversationRows(shown, members.map((entry) => entry.id), memberName, lang),
        waiting: waits,
        questions: questionRows(shown, memberName, lang),
        mentions: members.map((entry) => entry.name),
      }),
    };
  };

  // At start the room reads the agents data, and after the first value of core.sessions it closes the tabs of its member sessions that
  // ended while the application was closed (docs/spec/room.md#restart, C145).
  ports.onAgentData(() => refreshDefinitions());
  refreshDefinitions();
  runTrigger(async () => {
    await sessionsReady;
    await closeEndedTabs(room.commands, await readGrid(), ended);
    for (const session of [...roomSessions]) if (!openSessionIds.has(session)) roomSessions.delete(session);
    persist();
  }).catch(failed("room restart"));

  const P = EXPOSE;
  return {
    commands: {
      ...createRoomCommands({ state }),
      ...operations,
      // mood.set chooses the mood of the next message; the send resets it (docs/spec/room.md#mood).
      [`${P}.mood.set`]: async (params: unknown) => {
        const value = (params as { value?: unknown } | null)?.value;
        if (value !== "" && !MOODS.some((one) => one.id === value)) throw new Error(`mood.set value must be the empty text or a mood id, got ${JSON.stringify(value)}`);
        mood = value as string;
        ports.changed();
        return { mood };
      },
      [ANSWER_COMMAND]: async (params: unknown) => answers.deliver(params),
      [READ_COMMAND]: async (params: unknown) => answers.read(params),
      [`${P}.login.check`]: async () => checkLogins(),
      [`${P}.mention.insert`]: async (params: unknown) => insertMentionName(params),
      [`${P}.question.answer`]: async (params: unknown) => {
        const { member, choice } = (params ?? {}) as { member?: unknown; choice?: unknown };
        if (typeof member !== "string" || member === "") throw new Error("question.answer member must be a non-empty text");
        if (typeof choice !== "string" || choice === "") throw new Error("question.answer choice must be a non-empty text");
        const question = [...questions.entries()].find(([, entry]) => entry.member === member);
        if (question === undefined) throw new Error(`member ${member} has no question`);
        return questionReader.answer(sessionsValue, member, question[0], question[1].question, choice);
      },
      [`${P}.member.show`]: async (params: unknown) => {
        const member = (params as { member?: unknown } | null)?.member;
        if (typeof member !== "string" || member === "") throw new Error("member.show member must be a non-empty text");
        const value = conversationStatus.read();
        const session = value.waiting.find((wait) => wait.member === member)?.session ?? memberSessions.get(member) ?? null;
        if (typeof session !== "string") throw new Error(`member ${member} has no open session`);
        return showMember(room, sessionsValue, member, session);
      },
      [REPORT_COMMAND]: async (params: unknown) => work!.reportCommand(params),
      [CLAIM_COMMAND]: async (params: unknown) => work!.claim(params),
      [RELEASE_COMMAND]: async (params: unknown) => work!.release(params),
      [`${P}.conversation.scroll.bottom`]: async () => follow.bottom(),
      [`${P}.room.check`]: async () => checkAll(),
    },
    statuses: {
      [`${P}.arrangement`]: { read: () => arrangement.read(), subscribe: (listener) => arrangement.subscribe(listener).dispose },
      [`${P}.check`]: { read: () => roomCheck.read(), subscribe: (listener) => checkListeners.subscribe(listener) },
      [`${P}.conversation`]: { read: () => conversationStatus.read(), subscribe: (listener) => conversationStatus.subscribe(listener) },
      [`${P}.view`]: { read: () => viewState(), subscribe: (listener) => viewListeners.subscribe(listener) },
      [`${P}.transport`]: { read: () => ({ ...transport }), subscribe: (listener) => transportListeners.subscribe(listener) },
    },
    view,
    scrolled: (scrolled) => {
      if (scrolled.list === "conversation") follow.scrolled(scrolled);
    },
    dispose: () => {
      for (const end of ends.splice(0)) end();
    },
  };
}
