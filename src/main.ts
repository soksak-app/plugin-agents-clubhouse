// soksak-plugin-agents-clubhouse — the room page (ui/clubhouse.html, the view surface of plugin.json).
//
// The page starts through the view bridge of @soksak/plugin-api/view (core docs/spec/native-surfaces.md#view-surfaces): it
// reads the settings and the project data, builds the room (member cards and the conversation), and then
// registers the commands, elements and status that plugin.json declares (src/room/page.ts).

import { createExpose } from "@soksak/plugin-api";
import { createUi } from "@soksak/plugin-api/ui";
import { createViewBridge, type ViewBridge } from "@soksak/plugin-api/view";
import manifest from "../plugin.json";
import { t, tp } from "./i18n";
import { createRoomCommands, type RoomState } from "./room/commands";
import type { ElementTarget, RoomHandlers } from "./room/exposure";
import { startRoomPage, type RoomContext } from "./room/page";
import type { RoomPort } from "./room/port";
import { createRoomReport } from "./room/report";
import { closeEndedTabs, createArrangementStatus, endedRoomSession, roomGroupOf } from "./room/arrangement";
import { createGroupSelect, fillGroupSelect } from "./room/group-select";
import { ROOM_CSS, createRoomComponents, type MemberRowProps } from "./room/components";
import { isolatedProgram } from "./room/isolation";
import { conversationView, drawsItem, elapsedLabel, lineTime, nextLabelChange, type NoteKind } from "./room/bubbles";
import { createFollow, type FollowState } from "./room/follow";
import { createStopState } from "./room/stop-state";
import { readAgentDefinitions, startFolders, type AgentDataGet, type AgentDefinition } from "./room/definitions";
import { createMemberSessionStore } from "./room/session-store";
import { serialRunner, summonAndArrange, type TriggerDeps } from "./room/trigger";
import { createOpenedSessions, type LaunchValues, type MemberDefinition } from "./room/summon";
import { createTerminalPlugins } from "./room/terminal-plugins";
import { relayMessage as relayToReceivers, type RelayPorts } from "./room/room-relay";
import type { HarvestEvent } from "./room/harvest";
import { createSubmitQueue } from "./room/submit-queue";
import { createHarvester } from "./room/harvest";
import { CLAIM_COMMAND, RELEASE_COMMAND, REPORT_COMMAND, createWorkReports, type WorkReports } from "./room/work-reports";
import { answerSections } from "./room/sections";
import { leaderRoute, receivedBy, recordOverFile, settledRelay } from "./room/room-record";
import { openRecord, viewTabFile } from "./room/record-store";
import { conversationPage } from "./room/conversation-read";
import { drawnText } from "./room/record-file";
import { agentFileText, agentNameOf, roleFileOf } from "./room/agent-file";
import { createConversationStatus, type ConversationValue } from "./room/conversation-status";
import { createKeyedRows, type KeyedRow } from "./room/keyed-rows";
import { noteText, systemText, waitText } from "./room/system-text";
import { createRoomCheck, type RoomCheckValue } from "./room/check";
import { createMemberOpen, relayGroup } from "./room/member-open";
import { MEMORY_INDEX_LIMIT, createProtocolInjector, type AgentPlace, type MemberWorktree, type ProtocolOutcome } from "./room/protocol";
import { failedResume, resumeStart, type ConversationRecord } from "./room/resume";
import { parseRoomState, serializedRoomState, type WrittenRoomState } from "./room/room-state";
import { ownedSessionIds, sessionProgram, shownByOf } from "./room/session-channel";
import { createQuestionReader, type MemberQuestion, showMember } from "./room/question";
import { insertMention, mentionCandidates, mentionQuery } from "./room/mention-hint";
import { groupMembers, readGroups, type AgentGroup, type RoomMember } from "./room/members";
import { memberRows } from "./room/member-card";
import { createLoginGate } from "./room/login";
import { groupCardName, roomTitle } from "./room/title";
import { measuredCardSize } from "./room/card-size";
import { createRoomOperations, shownByRoom } from "./room/operations";
import { createMessageField } from "./room/composer";
import { conversationStart, minutesLabel, nextMinuteChange, stoppedLast } from "./room/summary";

const EXPOSE = "soksak-plugin-agents-clubhouse";
// The plugin whose stored definitions and accounts the room reads (agents docs/spec/definitions.md, dependencies in plugin.json).
const AGENTS_PLUGIN = "agents";
// The command of agents that resolves the session of a definition, which the room opens itself (agents docs/spec/definitions.md#soul-sessions).
const AGENTS_LAUNCH = "agents.definition.launch";
// The rows of the agent tabs that the agents plugin follows (agents docs/spec/sessions.md#rows).
const AGENTS_ROWS = "agents.session.list";


const CSS = `
.st{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--bg,#1e1e1e);color:var(--fg,#ddd);font:12.5px var(--font,system-ui,-apple-system,sans-serif);overflow:hidden}
.st-msgs-box{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}
.st-pill{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);padding:3px 12px;border-radius:999px;border:1px solid var(--edge);background:var(--card);color:var(--fg);font-size:11.5px;cursor:pointer}
.st-pill[hidden]{display:none}
.st-msgs{flex:1;min-height:0;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.st-received{font-size:10px;color:var(--muted);padding:0 4px}
.st-system{align-self:center;font-size:11px;color:var(--muted);text-align:center;max-width:88%}
.st-at{margin-left:6px;font-variant-numeric:tabular-nums}
.st-pending{align-self:flex-start;font-size:11px;color:var(--muted);display:flex;align-items:center;gap:6px}
.st-question{align-self:stretch;border:1px solid var(--warn);border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:6px;background:var(--bg)}
.st-question-title{font-size:12px;color:var(--warn)}
.st-question-screen{margin:0;font:11px/1.4 var(--font-mono,ui-monospace,monospace);white-space:pre-wrap;color:var(--fg2);max-height:220px;overflow:auto}
.st-question-answer{align-self:flex-start}
.st-question-choices{display:flex;flex-wrap:wrap;gap:6px}
.st-mention{position:absolute;left:10px;bottom:calc(100% + 4px);min-width:160px;background:var(--card);border:1px solid var(--edge);border-radius:8px;padding:4px;box-shadow:0 6px 20px rgba(0,0,0,.3);z-index:20}
.st-mention-item{display:flex;align-items:center;gap:5px;padding:5px 9px;border-radius:6px;cursor:pointer;font-size:12.5px}
.st-mention-item.on{background:var(--bg4)}
.st-mention-at{color:var(--muted)}
.st-mention-nm{font-weight:600;color:var(--fg)}
`;



// The page bootstrap. Errors of the page and of its start go through the window error display (tab.error, src/room/report.ts),
// which shows them and writes them to the application log; reports that come before the bridge exists wait for it.
const roomReport = createRoomReport();
const report = roomReport.report;
let bridge: ViewBridge | null = null;

const handler = window.webkit.messageHandlers["sok-view"];
bridge = createViewBridge({
  handler,
  report: (event) => {
    if (event.kind !== "open-calls") report("calls", JSON.stringify(event));
  },
});
roomReport.attach(bridge);
addEventListener("error", (event) => report("page", String(event.error?.message ?? event.message)));
addEventListener("unhandledrejection", (event) => report("rejection", String(event.reason?.message ?? event.reason)));

const room: RoomPort = {
  commands: { execute: (name, params) => bridge!.calls.request(name, params) },
};

const expose = createExpose(
  {
    register: (kind, name) => (kind === "command" ? Promise.resolve() : bridge!.exposure.register(kind, name).then(() => undefined)),
    onRequest: (answer) =>
      bridge!.runtime.native.on("exposure-request", ({ id, surface, method, params }) => {
        if (surface !== window.sokSurface?.surface) {
          report("exposure", `request ${id} names surface ${surface}, not ${window.sokSurface?.surface}`);
          return;
        }
        answer({ id, method, params });
      }),
    reply: (id, payload) => bridge!.exposure.reply(id, payload),
    changed: (name, value, version) => bridge!.exposure.changed(name, value, version),
    report: (text) => Promise.resolve(report("exposure", text)),
  },
  () => window.sokSurface?.declarations,
);

// The room of the page: the member cards, the conversation and the composer. Its elements and
// status are the handlers that startRoomPage registers.
async function buildRoom({ settings, collections }: RoomContext): Promise<RoomHandlers> {
  const lang = navigator.language.startsWith("ko") ? "ko" : "en";
  // Whether each member starts with the flag of its program that accepts every request (docs/spec/room.md#accept-all).
  if (settings.acceptAll !== "ask" && settings.acceptAll !== "accept") {
    throw new Error(`settings.acceptAll must be ask or accept, got ${JSON.stringify(settings.acceptAll)}`);
  }
  const acceptAll = settings.acceptAll === "accept";
  // The setting mood of the room (C228, docs/spec/room.md#mood): the value at the start and each change that runtime.settings.on delivers.
  let roomMood: unknown = settings.mood;
  // The setting 진행 보고 보이기 (C240): a value other than false shows the report bubbles, as its default true does.
  let roomReports = settings.reports !== false;
  // The draw of the conversation, set once the view exists, which a change of the setting runs again.
  let redrawConversation: (() => void) | null = null;
  bridge!.runtime.settings
    .on((values) => {
      roomMood = (values as Record<string, unknown>).mood;
      const reports = (values as Record<string, unknown>).reports !== false;
      if (reports !== roomReports) {
        roomReports = reports;
        redrawConversation?.();
      }
    })
    .catch((error: unknown) => report("room settings", String((error as Error)?.message ?? error)));
  // The state of this room tab, which core keeps per tab across a restart (docs/spec/room.md#restart).
  const saved = parseRoomState(await bridge!.calls.request("tab.state.read", null));
  // The record file room.jsonl of the room tab (C252, docs/spec/room.md#record-file): the open moves a state written before C252, takes
  // the appends whose state write did not happen and refuses a file smaller than the stored size, so the room writes nothing to it then.
  const recordFile = viewTabFile((method, params) => bridge!.calls.request(method, params));
  const openedRecord = await openRecord(recordFile, saved === null ? null : saved);
  // The worktree of each member that has one (docs/spec/room.md#worktrees).
  const worktrees = new Map<string, MemberWorktree>(Object.entries(saved?.worktrees ?? {}));
  // The conversation of each member whose session opened, and the conversation that each opening member resumes, which the report of a
  // failed resume names (docs/spec/room.md#conversation-resume).
  const conversations = new Map<string, ConversationRecord>(Object.entries(saved?.conversations ?? {}));
  const resuming = new Map<string, string>();
  // The memory folder of the project of each started member, which its memory line names (docs/spec/room.md#memory).
  const memories = new Map<string, string>();
  // The assigned group of the agents plugin; a room tab without a state has none (docs/spec/room.md#group).
  let group: string | null = saved?.group ?? null;
  // The groups of the agents plugin, read with the definitions.
  let groups: Record<string, AgentGroup> = {};
  // The member sessions that this room opened, and the sessions that received the room protocol.
  const roomSessions = new Set<string>(saved?.sessions ?? []);
  const taughtSessions = new Set<string>(saved?.protocolSessions ?? []);
  // The member key of each session, which its key line gave it; a session that received the protocol without a key receives the protocol
  // and the key line again, because report, claim and release take only a key (C221, docs/spec/room.md#work-reports).
  const memberKeys = new Map<string, string>(Object.entries(saved?.keys ?? {}));
  for (const session of [...taughtSessions]) if (!memberKeys.has(session)) taughtSessions.delete(session);
  // The last write of the tab state, which a turn line waits for (docs/spec/room.md#restart).
  let lastWrite: Promise<void> = Promise.resolve();
  // The tab title of the room follows its assigned group (C149); a refused title is reported through the room error path.
  let shownTitle: string | null = null;
  const showTitle = (): void => {
    const title = roomTitle(group === null ? null : (groups[group]?.name ?? null), manifest.name);
    if (title === shownTitle) return;
    shownTitle = title;
    void bridge!.calls.request("tab.title", title).catch((error: unknown) => report("tab title", String((error as Error)?.message ?? error)));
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
    };
    let json: string;
    try {
      json = serializedRoomState(value);
    } catch (error) {
      report("room tab state", String((error as Error)?.message ?? error));
      lastWrite = Promise.reject(error);
      lastWrite.catch(() => {});
      return;
    }
    lastWrite = bridge!.calls.request("tab.state.write", JSON.parse(json)).then(() => undefined);
    lastWrite.catch((error: unknown) => report("room tab state", String((error as Error)?.message ?? error)));
  };
  // The members of the room are the members of the assigned group (docs/spec/room.md#group); they are empty until the data arrives.
  let members: RoomMember[] = [];
  let definitions: AgentDefinition[] = [];
  // The open session of each member of the room, read again after each change of core.sessions (C3).
  let memberSessions = new Map<string, string>();
  // The members that wait for the login of their home (docs/spec/room.md#login).
  const loginGate = createLoginGate({ run: async (program, args) => bridge!.runtime.program.run(program, args) });
  // The ids of the sessions that core.sessions lists as open, and the summons that run one after the other (C3, C4).
  const openSessionIds = new Set<string>();
  const runTrigger = serialRunner();
  // The transport is ready while a member has an open session; the composer takes a message only then (C5).
  type Transport = { state: "unavailable" | "ready"; reason: string; notIsolated: string[] };
  const transport: Transport = { state: "unavailable", reason: t("transportUnavailable", lang), notIsolated: [] };
  const transportListeners = new Set<(value: Transport) => void>();
  // The check of the members (C152, docs/spec/room.md#check), published as the status check.
  const checkListeners = new Set<(value: RoomCheckValue) => void>();
  const roomCheck = createRoomCheck({
    run: async (folder, cli) => {
      const reply = await bridge!.runtime.program.run("member-check", ["check", folder, cli]);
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
      // A session that core.sessions no longer lists is no open session; a program state of another form fails the check.
      if (session === undefined || !Array.isArray(sessionsValue) || !sessionsValue.some((entry) => entry?.session === session)) return null;
      return { session, reports: sessionProgram(sessionsValue, session) !== null };
    },
    publish: (value) => {
      for (const listener of [...checkListeners]) listener(value);
    },
  });
  const checkedMembers = () =>
    members.flatMap((entry) => {
      const definition = definitions.find((one) => one.id === entry.id);
      return definition === undefined ? [] : [{ id: definition.id, cwd: definition.cwd, program: definition.program }];
    });
  const checkAll = async () => {
    const value = await roomCheck.all(checkedMembers());
    showStates();
    return value;
  };
  // Whether the isolation table isolates the CLI of the member (docs/spec/room.md#isolation).
  const isolatedMember = (id: string): boolean => {
    const definition = definitions.find((entry) => entry.id === id);
    return definition !== undefined && isolatedProgram(definition.program);
  };
  const arrangement = createArrangementStatus();
  // The value of core.sessions, which the relay and the member rows read.
  let sessionsValue: unknown = [];
  const state = (): RoomState => ({
    group,
    members: members.map((member) => ({ id: member.id, leader: member.leader })),
    transport: { ...transport, notIsolated: [...transport.notIsolated] },
  });

  // The view draws with the component kit of core (@soksak/plugin-api/ui) and the two components of the room, Bubble and MemberRow
  // (C205, src/room/components.ts). Each press of a kit component runs its declared command through the exposure binder of the page;
  // message.send takes the text of the input at the press, and the room adds the mood of its settings (C228). A refused binding or a
  // failed run is shown through the error display, except a refusal that message.send already showed (C159).
  const SEND = `${EXPOSE}.message.send`;
  const sendParams = () => ({ text: input.value });
  const kit = createUi({
    root: document,
    binder: {
      bind: (element, command, params, options) =>
        command === SEND
          ? expose.bind(element as HTMLElement, command, sendParams, { ...(options as object), failed: (error: unknown) => shownBySend(error) })
          : expose.bind(element as HTMLElement, command, params as Record<string, unknown>, options as never),
    },
    report: (error) => {
      if (!shownByRoom(error)) report("view", String((error as Error)?.message ?? error));
    },
  });
  const failed = (where: string) => (error: unknown) => report(where, String((error as Error)?.message ?? error));
  // A binding is refused only for an undeclared command; the refusal is reported.
  const bound = (binding: Promise<unknown>, where: string): void => void binding.catch(failed(`bind ${where}`));
  // The room view draws Bubbles; the MemberRows are drawn by the member section of the room card (C230, src/members.ts).
  const components = createRoomComponents(document, kit, () => {});
  const style = document.createElement("style");
  style.textContent = ROOM_CSS + CSS;
  const root = el("div", "st");
  // The head of the conversation (docs/spec/room.md#header): the group select, which shows the name of the assigned group, the summary
  // Badges of the members and the stop button.
  const head = el("div", "ch-head");
  const { box: groupBox, select: groupSelect } = createGroupSelect(document);
  const summary = el("span", "ch-sum");
  const headEnd = el("div", "ch-head-end");
  // The stop button ends the conversation of the relayed message; it is enabled only while a message is relayed.
  const stop = kit.Button({ label: t("stopBtn", lang), variant: "ghost", size: "sm", disabled: true, command: `${EXPOSE}.conversation.stop`, params: {}, expose: `${EXPOSE}.stop` });
  // 다시 시작 continues a conversation that the owner stopped (C235); it shows only while no relay runs and the last conversation ended
  // with the stop of the owner.
  const resume = kit.Button({ label: t("resumeBtn", lang), size: "sm", command: `${EXPOSE}.conversation.resume`, params: {}, expose: `${EXPOSE}.resume` });
  resume.hidden = true;
  headEnd.append(resume, stop);
  head.append(groupBox, summary, headEnd);
  const msgs = el("div", "st-msgs ch-lines");
  // The view follows new entries only at the bottom; in reading mode the pill counts the unseen entries (docs/spec/room.md#follow-mode).
  const msgsBox = el("div", "st-msgs-box");
  const pill = el("button", "st-pill") as HTMLButtonElement;
  pill.hidden = true;
  msgsBox.append(msgs, pill);
  // The threshold in points within which the last entry counts as fully visible.
  const BOTTOM_POINTS = 4;
  type ViewState = FollowState & { stopEnabled: boolean };
  const viewListeners = new Set<(value: ViewState) => void>();
  const viewState = (): ViewState => ({ ...follow.state(), stopEnabled: !stop.disabled });
  const follow = createFollow({
    atBottom: () => msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight <= BOTTOM_POINTS,
    scrollToBottom: () => void (msgs.scrollTop = msgs.scrollHeight),
    changed: (value) => {
      pill.hidden = value.following || value.unseen === 0;
      pill.textContent = tp("unseen", lang, { count: String(value.unseen) });
      publishView();
    },
  });
  // The top of the shown entries reads the page before them, and the view keeps its place over the new rows; the return to the newest
  // entries drops the earlier pages (C252, docs/spec/room.md#record-file).
  let readingEarlier = false;
  const readEarlier = async (): Promise<void> => {
    if (readingEarlier || msgs.scrollTop > BOTTOM_POINTS || (record.shown()[0]?.record ?? 0) === 0) return;
    readingEarlier = true;
    try {
      const height = msgs.scrollHeight;
      if ((await record.earlier()) > 0) {
        redrawConversation?.();
        msgs.scrollTop += msgs.scrollHeight - height;
      }
    } catch (error) {
      report("room record", String((error as Error)?.message ?? error));
    } finally {
      readingEarlier = false;
    }
  };
  const dropEarlier = (): void => {
    if (record.shown() === record.lines) return;
    record.dropEarlier();
    redrawConversation?.();
    msgs.scrollTop = msgs.scrollHeight;
  };
  msgs.addEventListener("scroll", () => {
    follow.scrolled();
    if (follow.state().following) dropEarlier();
    else void readEarlier();
  });
  function publishView(): void {
    const value = viewState();
    for (const listener of [...viewListeners]) listener(value);
  }
  // The observer reports each unseen entry that scrolls into view; it observes only entries of the record, keyed by data-index.
  const seen = new IntersectionObserver(
    (records) => {
      for (const entry of records) if (entry.isIntersecting) follow.visible(Number((entry.target as HTMLElement).dataset.index));
    },
    { root: msgs, threshold: 1 },
  );
  let drawnEntries = 0;
  // The transport status, shown above the composer only while the room cannot take a message or a member is not isolated.
  const statusLine = el("div", "ch-status");
  const composer = el("div", "ch-composer");
  // The input grows to the lines of the hint of its placeholder, so the placeholder shows whole at any width (C232).
  const { field: inputField, input } = createMessageField(document, t("placeholder", lang));
  input.className = "set-input set-input--multi";
  input.disabled = true;
  input.title = transport.reason;
  const send = kit.Button({ label: t("sendBtn", lang), variant: "primary", disabled: true, command: SEND, params: {}, expose: `${EXPOSE}.send` });
  send.title = transport.reason;
  composer.append(inputField, send);
  const stopState = createStopState(stop, () => publishView());
  let busy = false;
  // The refusal of the last read of the agents definitions, or null after a read that the room took (C188).
  let definitionsRefusal: string | null = null;
  // Sets the transport state and the composer. A status subscriber receives each new value. A room that is not ready because it could
  // not read the agents definitions states that refusal, not a room without a group (docs/spec/room.md#group).
  const setTransport = (ready: boolean): void => {
    transport.state = ready ? "ready" : "unavailable";
    transport.notIsolated = [...memberSessions.keys()].filter((id) => !isolatedMember(id));
    const unavailable = definitionsRefusal === null ? t("transportUnavailable", lang) : tp("transportDefinitions", lang, { error: definitionsRefusal });
    transport.reason =
      (ready ? t("transportReady", lang) : unavailable) +
      (transport.notIsolated.length > 0 ? ` ${tp("notIsolated", lang, { members: transport.notIsolated.join(", ") })}` : "");
    statusLine.textContent = transport.reason;
    statusLine.title = transport.reason;
    statusLine.hidden = ready && transport.notIsolated.length === 0;
    input.disabled = !ready;
    input.title = transport.reason;
    send.disabled = !ready || busy;
    send.title = transport.reason;
    for (const listener of [...transportListeners]) listener({ ...transport });
  };
  // The members are drawn by the member section of the room card, a card sidebar section (C230, docs/spec/room.md#member-section).
  const talk = el("div", "ch-talk");
  talk.append(head, msgsBox, statusLine, composer);
  const roomBox = el("div", "ch-room");
  roomBox.append(talk);
  root.append(roomBox);
  document.head.append(style);
  document.body.style.cssText = "margin:0;height:100%";
  document.body.replaceChildren(root);

  // The members that the room waits for an answer of, and the members whose program asks a question; the conversation status gives them
  // once it exists (docs/spec/room.md#header).
  let waitedMembers: () => ReadonlySet<string> = () => new Set();
  let askingMembers: () => ReadonlySet<string> = () => new Set();
  // The time of the first owner line of the running conversation, or null; the conversation status gives it once it exists (C229).
  let conversationStartAt: () => number | null = () => null;
  // The progress done/total of the open report of each member, which its row shows while it works (C204).
  let memberProgress = new Map<string, string>();
  // The members whose last report reached its total, which the member section shows as 끝 while they are idle (C239).
  let memberFinished = new Set<string>();
  // Choosing a group runs group.set with it (docs/spec/room.md#header).
  groupSelect.dataset.expose = `${EXPOSE}.group`;
  bound(expose.bind(groupSelect, `${EXPOSE}.group.set`, () => ({ group: groupSelect.value }), { event: "change", failed: failed("group.set") }), "group.set");
  const showGroups = (): void => fillGroupSelect(groupSelect, groups, group, t("groupChoose", lang), t("groupNone", lang));
  function renderTabs(): void {
    showGroups();
    showStates();
  }
  // Whether a tab shows the session of a member; a value of core.sessions of another form is reported and shows no tab.
  const shownSession = (id: string): boolean => {
    const session = memberSessions.get(id);
    if (session === undefined) return false;
    try {
      return shownByOf(sessionsValue, session) !== null;
    } catch (error) {
      report("core.sessions", String((error as Error)?.message ?? error));
      return false;
    }
  };
  // The summary Badges, drawn again only when a text changed, and the member rows of the status members with its listeners (C230).
  let drawnSummary = "";
  let publishedMembers = "";
  let memberRowsValue: MemberRowProps[] = [];
  const membersListeners = new Set<(value: unknown) => void>();
  let summaryTimer: ReturnType<typeof setTimeout> | null = null;
  addEventListener("pagehide", () => {
    if (summaryTimer !== null) clearTimeout(summaryTimer);
    summaryTimer = null;
  });
  // Shows 다시 시작 only while no relay runs and the last conversation ended with the stop of the owner (C235).
  function syncResume(): void {
    const hidden = busy || !stoppedLast(conversationStatus.latest().entries);
    if (resume.hidden !== hidden) resume.hidden = hidden;
  }
  function showStates(): void {
    const waited = waitedMembers();
    const asking = askingMembers();
    const rows: MemberRowProps[] = memberRows(
      members,
      { open: (id) => memberSessions.has(id), waited, asking, problemOf: (id) => roomCheck.problemOf(id), progress: memberProgress, finished: memberFinished, shown: shownSession },
      lang,
    );
    const working = rows.filter((row) => row.state === "work").length;
    const waiting = rows.filter((row) => row.state === "wait").length;
    // The working Badge carries the whole minutes since the conversation started (C229); one timer draws the summary again at the next
    // change of that label, and it ends when no member works, when no conversation runs and when the view ends.
    if (summaryTimer !== null) clearTimeout(summaryTimer);
    summaryTimer = null;
    const start = working > 0 ? conversationStartAt() : null;
    const elapsed = start === null ? null : Date.now() - start;
    if (elapsed !== null) summaryTimer = setTimeout(showStates, nextMinuteChange(elapsed));
    const workingText = tp("summaryWorking", lang, { count: String(working) }) + (elapsed === null ? "" : ` · ${minutesLabel(elapsed, lang)}`);
    const key = JSON.stringify([workingText, waiting]);
    if (key !== drawnSummary) {
      drawnSummary = key;
      summary.replaceChildren(
        ...(working > 0 ? [kit.Badge({ text: workingText, tone: "acc" })] : []),
        ...(waiting > 0 ? [kit.Badge({ text: tp("summaryAsks", lang, { count: String(waiting) }), tone: "warn" })] : []),
      );
    }
    // The rows go to the member section of the room card through the status members, published only when a row changed (C230).
    const value = JSON.stringify(rows);
    if (value === publishedMembers) return;
    publishedMembers = value;
    memberRowsValue = rows;
    for (const listener of [...membersListeners]) listener({ members: memberRowsValue });
  }

  renderTabs();

  // The member sessions of the room: the owned session of each member, while core.sessions lists it as open (C3).
  // The room reattaches only to the sessions that it owns, and its member relations are kept per room surface (docs/spec/room.md#restart).
  const surface = window.sokSurface?.surface;
  if (typeof surface !== "string" || surface === "") throw new Error("the room needs the surface identifier of its start values");
  if (collections === undefined) throw new Error("the room needs project data for its member sessions");
  const sessions = createMemberSessionStore(collections, surface);
  // The sessions that a summon opened before core.sessions listed them.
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
    // The transport is ready while the assigned group has a member, which opens its session at its first turn (docs/spec/room.md#header).
    setTransport(members.length > 0);
    showStates();
  };
  const refreshReported = (): void => {
    refreshMembers().catch((error: unknown) => report("room members", String((error as Error)?.message ?? error)));
  };

  // The definitions and the groups are the stored data of the agents plugin (C17): read with runtime.data.get {key, plugin: "agents"}
  // (core F1075), and read again on each data change. The members follow the assigned group; a stored value of another form is reported
  // through the room error path.
  const agentData: AgentDataGet = (key) => bridge!.calls.request("runtime.data.get", { key, plugin: AGENTS_PLUGIN });
  const refreshDefinitions = (): void => {
    Promise.all([readAgentDefinitions(agentData, (text) => report("room members", text)), agentData("groups")])
      .then(([next, stored]) => {
        definitionsRefusal = null;
        definitions = next;
        groups = readGroups(stored);
        const before = members.map((entry) => entry.id).join("\n");
        members = groupMembers(definitions, groups, group, (text) => report("room group", text));
        setTransport(members.length > 0);
        showTitle();
        renderTabs();
        // The conversation names each member by the name of its definition.
        showConversation();
        refreshReported();
        // A change of the members opens no session: it reattaches the members with an open session of this room and arranges them
        // (docs/spec/room.md#group, docs/spec/room.md#restart).
        if (members.length > 0 && members.map((entry) => entry.id).join("\n") !== before) summon();
      })
      .catch((error: unknown) => {
        const text = String((error as Error)?.message ?? error);
        definitionsRefusal = text;
        setTransport(members.length > 0);
        report("agents.definitions", text);
      });
  };
  // The definitions are data of the agents plugin, whose changes runtime.data.on follows only with {plugin} (C115).
  bridge!.runtime.data.on(() => refreshDefinitions(), { plugin: AGENTS_PLUGIN });
  refreshDefinitions();

  // The listeners that the relay watches core.sessions with; sessionsValue, declared before the view, holds its value.
  const sessionListeners = new Set<(value: unknown) => void>();
  // The value of core.roles, which gives the agent file of the role of each definition (docs/spec/room.md#group).
  let rolesValue: unknown = undefined;
  Promise.resolve(bridge!.runtime.status.watch("core.roles", (value: unknown) => {
    rolesValue = value;
  })).catch((error: unknown) => report("core.roles", `status watch: ${String((error as Error)?.message ?? error)}`));
  // A summon waits for the first value, so that it opens no member whose session is open (docs/spec/room.md#restart).
  let sessionsArrived: () => void = () => {};
  const sessionsReady = new Promise<void>((resolve) => (sessionsArrived = resolve));
  Promise.resolve(bridge!.runtime.status.watch("core.sessions", (value: unknown) => {
    openSessionIds.clear();
    try {
      for (const session of ownedSessionIds(value, surface)) openSessionIds.add(session);
      openedSessions.listed(openSessionIds);
    } catch (error) {
      report("core.sessions", String((error as Error)?.message ?? error));
    }
    sessionsArrived();
    sessionsValue = value;
    for (const listener of [...sessionListeners]) listener(value);
    refreshReported();
  })).catch((error: unknown) => report("core.sessions", `status watch: ${String((error as Error)?.message ?? error)}`));
  // The value of agents.session.list, one row per followed agent tab, whose changes tell the room to read the items of a member
  // (docs/spec/room.md#delivery).
  let rowsValue: unknown = [];
  const rowListeners = new Set<(value: unknown) => void>();
  Promise.resolve(bridge!.runtime.status.watch(AGENTS_ROWS, (value: unknown) => {
    rowsValue = value;
    for (const listener of [...rowListeners]) listener(value);
  })).catch((error: unknown) => report(AGENTS_ROWS, `status watch: ${String((error as Error)?.message ?? error)}`));

  // The terminal plugins of core.plugin-categories, which a member may start in (docs/spec/room.md#manifest). A refused watch is written
  // to the error line of the view only, and the view does not pass the refusal to this callback before C168-2 (F1223) ships, so a summon
  // that waits for a refused watch waits without a reason until then.
  const terminalPlugins = createTerminalPlugins(
    (onValue) => {
      bridge!.runtime.status.watch("core.plugin-categories", onValue);
    },
    (text) => report("core.plugin-categories", text),
  );

  // A change of the members summons them and arranges the opened ones (C3-1, C4). Each run waits for the previous one, and the member
  // sessions are read again after it.
  const trigger: TriggerDeps = {
    summon: {
      room,
      sessions,
      now: () => Date.now(),
      openSessions: async () => [...openSessionIds],
      terminalPlugins,
      opened: openedSessions,
    },
    arrange: {
      commands: room.commands,
      report,
      shownBy: (session) => shownByOf(sessionsValue, session),
      // A new group card of the room is named after its assigned group (C245, docs/spec/room.md#arrangement).
      groupName: () => groupCardName(group === null ? null : (groups[group]?.name ?? null)),
      // The group card of the room tab after the apply, whose name decides a rename (C246).
      groupCard: async () => (typeof surface === "string" ? roomGroupOf(await readGrid(), surface) : null),
    },
    status: arrangement,
    size: () =>
      measuredCardSize({
        size: () => ({ width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio }),
        onResize: (listener) => {
          addEventListener("resize", listener);
          return () => removeEventListener("resize", listener);
        },
      }),
  };
  // Whether a session is a member session of this room that core.sessions no longer lists (docs/spec/room.md#restart, C146).
  const ended = (session: string): boolean => endedRoomSession(session, roomSessions, taughtSessions, openSessionIds);
  // The record forgets the addressed list and the positions of each session that core.sessions no longer lists and that no summon opened
  // before core listed it, after the room closed the tabs of the ended sessions; a session ends for good, and a member that comes back
  // opens a new one (C251, docs/spec/room.md#restart).
  const forgetEndedSessions = (): void => {
    const unlisted = new Set(openedSessions.unlisted());
    if (record.forgetUnless((session) => openSessionIds.has(session) || unlisted.has(session)).length > 0) publishMemory();
  };
  // The first value of core.grid, whose cards list every tab with its params; the watch ends with that value.
  const readGrid = (): Promise<unknown> => new Promise((resolve, reject) => {
    let stop: (() => void) | null = null;
    let read = false;
    Promise.resolve(bridge!.runtime.status.watch("core.grid", (value: unknown) => {
      if (read) return;
      read = true;
      resolve(value);
      stop?.();
    })).then((end) => {
      stop = end;
      if (read) end();
    }).catch(reject);
  });
  // Whether the program of a definition is Claude Code, which takes --session-id, --resume and --agent.
  const isClaude = (id: string): boolean => definitions.find((one) => one.id === id)?.program === "claude";
  // The agent name of a definition: the frontmatter name of the agent file of its role in core.roles, read with the declared program
  // agent-file, or null when core.roles lists no file for it (docs/spec/room.md#group).
  const agentFileOf = (id: string): string | null => roleFileOf(id, rolesValue);
  const agentPlaceOf = async (id: string): Promise<AgentPlace | null> => {
    const file = agentFileOf(id);
    if (file === null) return null;
    const reply = await bridge!.runtime.program.run("agent-file", [file]);
    return { agent: agentNameOf(agentFileText(reply, file), file), file };
  };
  const agentOf = async (id: string): Promise<string | null> => (await agentPlaceOf(id))?.agent ?? null;
  // The agents of the open members whose program takes no --agent, by member id, which their agent line states (docs/spec/room.md#agent-line).
  const memberAgents = new Map<string, AgentPlace>();
  // Before a Claude Code member starts in folder, its configuration file holds the answers of the questions of a first start: member-start
  // ends the first-start steps and trusts each folder of the member in the home of its account (docs/spec/room.md#first-start).
  // Runs a command of the first start program and reads its JSON answer; a refusal fails with the member and the error of the program.
  const firstStart = async (name: string, args: string[], id: string): Promise<Record<string, unknown>> => {
    const reply = await bridge!.runtime.program.run(name, args);
    if (reply.code !== 0) throw new Error(`member ${id}: ${reply.stderr.trim()}`);
    return JSON.parse(reply.stdout) as Record<string, unknown>;
  };
  const prepareStart = async (definition: AgentDefinition, folder: string): Promise<void> => {
    if (!isClaude(definition.id)) return;
    for (const one of startFolders(definition, folder)) {
      const args = ["start", definition.home.folder, one];
      const reply = await bridge!.runtime.program.run("member-start", args);
      if (reply.code !== 0) throw new Error(`member-start ${args.join(" ")} exited with ${reply.code}: ${reply.stderr.trim()}`);
    }
  };
  // login.check summons the members again, which reads the login of their homes, after the person logs in to an account in the agents
  // plugin (docs/spec/room.md#login).
  // login.check reads the login of each member that waits for a login again and opens the session of each one whose home now has a
  // login (docs/spec/room.md#login).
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
      // A member without an open session starts only while the home of its account has a login; the others stay members with the state
      // login (docs/spec/room.md#login).
      const closed = ids.flatMap((id) => {
        if (memberSessions.has(id) || !opening.includes(id)) return [];
        const definition = definitions.find((one) => one.id === id);
        return definition === undefined ? [] : [{ ...definition, id }];
      });
      await loginGate.startable(closed);
      starting = ids.filter((id) => memberSessions.has(id) || (opening.includes(id) && !loginGate.needs(id)));
      showStates();
      // A member whose session opens works in its own worktree when the folder of its definition is in a git repository; a reattached
      // member whose definition folder is now in another repository starts a new session (docs/spec/room.md#worktrees).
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
      // Each starting member keeps the memory of its project in the folder .memory of the folder it works in, tracked by git
      // (docs/spec/room.md#memory).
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
      // A starting member starts in its folder without a question of a first start.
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
      // A member whose session opens continues the conversation of its CLI from the same home and folder (docs/spec/room.md#conversation-resume).
      const resumeArgs = new Map<string, string[]>();
      for (const definition of definitions) {
        if (!starting.includes(definition.id) || memberSessions.has(definition.id)) continue;
        const folder = folders.get(definition.id) ?? definition.cwd;
        const start = resumeStart(
          { program: definition.program, home: definition.home.folder, folder, ownWorktree: worktrees.get(definition.id)?.worktree === folder },
          conversations.get(definition.id),
          crypto.randomUUID(),
        );
        resumeArgs.set(definition.id, start.args);
        if (start.record === null) conversations.delete(definition.id);
        else conversations.set(definition.id, start.record);
        if (start.resuming === null) resuming.delete(definition.id);
        else resuming.set(definition.id, start.resuming);
      }
      // The session of a starting member is resolved by agents (agents.definition.launch) from its group, its definition, the accept-all
      // setting, the agent of a Claude Code definition (C101), the resume arguments of its CLI and its folder; the room opens the session
      // and stays its owner (docs/spec/room.md#summon).
      const memberDefinitions: MemberDefinition[] = definitions.map((definition) => ({
        id: definition.id,
        name: definition.name,
        plugin: definition.plugin,
        cwd: folders.get(definition.id) ?? definition.cwd,
      }));
      const launchOf = async (member: MemberDefinition): Promise<LaunchValues> => {
        if (group === null) throw new Error(`member ${member.id}: the room has no assigned group`);
        const project = window.sokSurface?.project?.root;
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
      // The room forgets an ended session only after it closed every tab of the grid that shows it, also a tab that no plan names, so
      // no member tab of the room stays without its session (docs/spec/room.md#restart, C145).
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
        // The protocol turns of the open members run without holding the summon; the open of a member waits for its own (C153).
        void teachMembers();
      });
  };
  const summon = (): void => {
    summonRun().catch((error: unknown) => report("room summon", String((error as Error)?.message ?? error)));
  };
  // At start, after the first value of core.sessions, the room closes the tabs of its member sessions that ended while the application was
  // closed and forgets those sessions, whether or not a summon runs (docs/spec/room.md#restart, C145).
  runTrigger(async () => {
    await sessionsReady;
    await closeEndedTabs(room.commands, await readGrid(), ended);
    for (const session of [...roomSessions]) if (!openSessionIds.has(session)) roomSessions.delete(session);
    forgetEndedSessions();
    persist();
  }).catch((error: unknown) => report("room restart", String((error as Error)?.message ?? error)));

  // A message goes to the members that it mentions and to the leader of the group (docs/spec/room.md#receivers). The room reads the reply of each member from its session, and the conversation shows it as text.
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
  // One submit queue per member session, so each line is built from the sent number that the previous submit left.
  const lines = createSubmitQueue(room, (session, text, count) => harvester.sent(session, text, count));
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
    // The first turn of a member without a session summons it, which arranges its tab, and submits the room protocol before the turn line
    // (docs/spec/room.md#receivers).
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
  // The conversation shows the room record: it names the owner or a member by its identifier and shows the name of the member.
  const memberName = (speaker: string): string => {
    return members.find((one) => one.id === speaker)?.name || speaker;
  };
  // The draws of the conversation since the start, and the subscribers of the status memory, which publishes after each draw and each
  // forget of a session (C248, docs/spec/room.md#memory-status).
  let draws = 0;
  // The rows of the conversation view by key (C250).
  const keyedRows = createKeyedRows();
  const memoryListeners = new Set<(value: unknown) => void>();
  const memoryValue = () => ({ ...record.memory(), reads: conversationStatus.reads(), draws, built: keyedRows.built() });
  const publishMemory = (): void => {
    if (memoryListeners.size === 0) return;
    const value = memoryValue();
    for (const listener of [...memoryListeners]) listener(value);
  };
  // Below the entries the page shows one line per member whose turn the room waits for (docs/spec/room.md#conversation-status).
  // A change gives its value; a draw without one, such as a change of the members, builds it (C249).
  const showConversation = (given?: ConversationValue): void => {
    let value;
    try {
      value = given ?? conversationStatus.read();
    } catch (error) {
      report("room conversation", String((error as Error)?.message ?? error));
      return;
    }
    // The entries that the view shows: the earlier pages that the person scrolled to, then the newest page of the status, each by its record
    // index (C252, docs/spec/room.md#record-file).
    const delivered = record.delivered();
    const earlier = record.shown().filter((line) => line.record < (value.entries[0]?.record ?? record.total())).map((line) => ({
      ...line,
      sections: line.speaker === "owner" || line.speaker === "clubhouse" ? [] : answerSections(line.text, members),
      receivedBy: members.filter((one) => memberSessions.has(one.id) && one.id !== line.speaker && line.record < (delivered[memberSessions.get(one.id)!] ?? 0)).map((one) => one.id),
    }));
    const entries = [...earlier, ...value.entries];
    const byRecord = new Map(entries.map((entry) => [entry.record, entry]));
    // The members that received a line, by name (C198).
    const receivedNames = (index: number): string[] => (byRecord.get(index)?.receivedBy ?? []).map(memberName);
    // The small mark of the members that received a room line, null for a line that no member received (C198).
    const receivedMark = (index: number): HTMLElement | null => {
      const names = receivedNames(index);
      return names.length === 0 ? null : elText("div", tp("receivedBy", lang, { members: names.join(", ") }), "st-received");
    };
    // The time of each line is read against the clock of this draw (C199, docs/spec/room.md#timing).
    const now = Date.now();
    // The words that a bubble marks as mentions: the member names, all and the owner.
    const owner = t("ownerName", lang);
    const mentions = [...members.map((entry) => entry.name), "all", "owner", owner];
    // An addressee of a bubble as its mention: @<owner name>, @all or @<member name> (C204).
    const mention = (to: string): string => (to === "owner" ? `@${owner}` : to === "all" ? "@all" : `@${memberName(to)}`);
    const timeOf = (index: number): string | null => lineTime(byRecord.get(index)?.at ?? null, now, lang);
    const progress = new Map<string, string>();
    const finished = new Set<string>();
    const leaderId = members.find((entry) => entry.leader)?.id ?? null;
    const noteLine = (note: { kind: NoteKind; text: string }): string => noteText(note, lang);
    // Each entry is a Bubble or a room line (docs/spec/room.md#conversation-view). A row is keyed by everything that it draws, so a draw
    // builds only the rows whose key changed and keeps the elements of the others (C250).
    const context = JSON.stringify([lang, leaderId, members.map((entry) => [entry.id, entry.name])]);
    const keyOf = (kind: string, data: unknown): string => `${kind}|${context}|${JSON.stringify(data)}`;
    const items = conversationView(entries, members.map((entry) => entry.id)).map((item): KeyedRow | null => {
      if (item.kind === "system") {
        const time = timeOf(item.index);
        const names = receivedNames(item.index);
        return {
          key: keyOf("system", [item, time, names]),
          build: () => {
            // The record keeps the English text; the view draws it in the language of the page (C233).
            // A cut reply is drawn in the language of the page (C252).
            const line = elText("div", systemText(drawnText(item.text, lang), lang), "st-system");
            if (time !== null) line.append(elText("span", time, "st-at"));
            const received = receivedMark(item.index);
            if (received !== null) line.append(received);
            return indexed(line, item.index);
          },
        };
      }
      // The claims and reports of an open turn show under the name of their member until the answer of the turn takes them.
      if (item.kind === "notes") {
        return {
          key: keyOf("notes", item),
          build: () => {
            const box = el("div", "ch-bub");
            const who = el("div", "ch-who");
            who.append(elText("b", memberName(item.speaker)));
            box.append(who, ...item.notes.map((note) => elText("div", noteLine(note), "ch-note")));
            return indexed(box, item.index);
          },
        };
      }
      // The reports of one turn are one bubble of their member, addressed to the speakers of the lines of its turn, with the last report,
      // its progress as a Badge and a bar, the kit Progress of core F1985 (C243), and the time of the report before it (C204).
      if (item.kind === "report") {
        if (item.open && item.total !== null) progress.set(item.speaker, `${item.done}/${item.total}`);
        if (item.total !== null && item.done === item.total) finished.add(item.speaker);
        else finished.delete(item.speaker);
        if (!drawsItem(item, roomReports)) return null;
        const time = timeOf(item.last);
        const before = item.previous === null ? null : timeOf(item.previous);
        return {
          key: keyOf("report", [item, time, before]),
          build: () => {
            const bubble = components.Bubble({
              side: "member",
              name: memberName(item.speaker),
              role: t("reportLabel", lang),
              extras: item.total === null ? [] : [kit.Badge({ text: `${item.done}/${item.total}`, tone: "acc" })],
              // The bar of the progress, with the kit Progress of core F1985 (C243).
              progress: item.total === null || item.done === null ? null : { done: item.done, total: item.total, label: tp("reportProgress", lang, { done: String(item.done), total: String(item.total) }) },
              parts: [[...item.to.map(mention), item.text].join(" ")],
              mentions,
              meta: [...(time === null ? [] : [time]), ...(before === null ? [] : [tp("previousReport", lang, { time: before })])],
              received: [],
              receivedLabel: t("readLabel", lang),
            });
            return indexed(bubble, item.index);
          },
        };
      }
      const fromOwner = item.side === "right";
      const time = timeOf(item.index);
      const names = receivedNames(item.index);
      return {
        key: keyOf("bubble", [item, time, names]),
        build: () => {
          // The sender stands outside the bubble and the addressees are mentions inside it (C204): an answer with sections starts each part
          // with its addressee, and an answer without sections starts with the speakers of the lines of its turn.
          const parts = item.sections.length > 0
            ? item.sections.map((section) => `${mention(section.to)} ${section.text}`)
            : [[...item.to.map(mention), item.text].join(" ")];
          const bubble = components.Bubble({
            side: fromOwner ? "owner" : "member",
            name: fromOwner ? owner : memberName(item.speaker),
            role: !fromOwner && item.speaker === leaderId ? t("leader", lang) : null,
            parts,
            mentions,
            meta: [...(time === null ? [] : [time]), ...(item.elapsedMs === null ? [] : [elapsedLabel(item.elapsedMs, lang)])],
            // A question to the owner (`@owner?:`) carries the warn Badge `답 기다림` until the owner's next line (C241).
            metaExtras: item.awaitsOwner === true ? [kit.Badge({ text: t("awaitsOwner", lang), tone: "warn" })] : [],
            received: names,
            receivedLabel: t("readLabel", lang),
            notes: item.notes.map(noteLine),
          });
          return indexed(bubble, item.index);
        },
      };
    });
    // A report that the setting hides draws nothing (C240).
    const rows = items.filter((row): row is KeyedRow => row !== null);
    memberProgress = progress;
    memberFinished = finished;
    // A waiting member shows the time since the room began to wait for it, which tickWaits writes at each change of its label.
    const waitRows = value.waiting.map((wait): KeyedRow => {
      const key = `${wait.member}/${wait.session}/${wait.step}`;
      if (!waitStarts.has(key)) waitStarts.set(key, Date.now());
      const text = waitText(memberName(wait.member), wait, lang);
      return {
        key: `wait|${key}|${text}`,
        build: () => {
          const line = elText("div", "", "st-pending st-waiting");
          line.dataset.key = key;
          line.dataset.text = text;
          return line;
        },
      };
    });
    // A blocked member shows the question that its program asks and the button that makes the tab of its session active, where the
    // person answers it (docs/spec/room.md#questions). The buttons are kit Buttons.
    const questionRows = value.questions.map((question): KeyedRow => ({
      key: keyOf("question", question),
      build: () => {
        const box = el("div", "st-question");
        box.append(elText("div", tp("questionAsks", lang, { name: memberName(question.member) }), "st-question-title"));
        box.append(elText("pre", question.rows.join("\n"), "st-question-screen"));
        // Each option of a cursor list is a button that selects it in the program (C112).
        if (question.choices.length > 0) {
          const choices = el("div", "st-question-choices");
          for (const choice of question.choices) {
            const button = kit.Button({ label: choice, size: "sm", command: `${EXPOSE}.question.answer`, params: { member: question.member, choice }, expose: `${EXPOSE}.question.choice` });
            button.classList.add("st-question-choice");
            choices.append(button);
          }
          box.append(choices);
        }
        const answer = kit.Button({ label: tp("questionAnswer", lang, { name: memberName(question.member) }), variant: "primary", size: "sm", command: `${EXPOSE}.member.show`, params: { member: question.member }, expose: `${EXPOSE}.question` });
        answer.classList.add("st-question-answer");
        box.append(answer);
        return box;
      },
    }));
    const keys = new Set(value.waiting.map((wait) => `${wait.member}/${wait.session}/${wait.step}`));
    for (const key of [...waitStarts.keys()]) if (!keys.has(key)) waitStarts.delete(key);
    // A draw keeps the scroll position; the follow mode decides whether the view moves to the new entries.
    const top = msgs.scrollTop;
    keyedRows.draw(msgs, [...rows, ...waitRows, ...questionRows]);
    msgs.scrollTop = top;
    tickWaits();
    seen.disconnect();
    const added: number[] = [];
    for (const row of [...msgs.children] as HTMLElement[]) {
      if (row.dataset.index === undefined) continue;
      const index = Number(row.dataset.index);
      if (index >= drawnEntries) added.push(index);
      seen.observe(row);
    }
    // The record index after the newest drawn entry: a later draw counts only the entries above it as added.
    drawnEntries = Math.max(drawnEntries, (entries.at(-1)?.record ?? -1) + 1);
    follow.added(added);
    draws += 1;
    publishMemory();
  };
  redrawConversation = showConversation;
  const indexed = (row: HTMLElement, index: number): HTMLElement => {
    row.dataset.index = String(index);
    return row;
  };
  // The counter of each waiting member shows elapsedLabel of the time since the wait began. No event announces that a label unit has
  // passed, and the label is not tied to the display frames, so one timer runs to the next change of the label of any waiting line;
  // a line is written only when its text differs, and the timer ends when no wait remains and at the teardown of the view
  // (docs/spec/room.md#timing).
  const waitStarts = new Map<string, number>();
  let waitTimer: ReturnType<typeof setTimeout> | null = null;
  const tickWaits = (): void => {
    if (waitTimer !== null) clearTimeout(waitTimer);
    waitTimer = null;
    const lines = [...msgs.querySelectorAll<HTMLElement>(".st-waiting")];
    if (lines.length === 0) return;
    const now = Date.now();
    let delay = Number.POSITIVE_INFINITY;
    for (const line of lines) {
      const elapsed = now - (waitStarts.get(line.dataset.key!) ?? now);
      const text = `${line.dataset.text} · ${elapsedLabel(elapsed, lang)}`;
      if (line.textContent !== text) line.textContent = text;
      delay = Math.min(delay, nextLabelChange(elapsed));
    }
    waitTimer = setTimeout(tickWaits, delay);
  };
  addEventListener("pagehide", () => {
    if (waitTimer !== null) clearTimeout(waitTimer);
    waitTimer = null;
  });
  // Each member receives the record lines that it has not received at the start of its turn (docs/spec/room.md#room-record).
  const speakerName = (speaker: string): string => (speaker === "owner" ? "owner" : memberName(speaker));
  // The declared conversation status carries the entries that the page shows and the members that the room waits for; the page draws
  // each value, and each value of core.sessions publishes the program states again (docs/spec/room.md#conversation-status).
  // The sections of an answer name the addressees by the mention rules among the members (docs/spec/room.md#sections).
  type OpenMember = { id: string; name: string; session: string };
  const isOpen = (id: string): boolean => memberSessions.has(id) && openSessionIds.has(memberSessions.get(id)!);
  const openMembers = (): OpenMember[] =>
    members
      // The stored relation is read again after each change of core.sessions; until then a session that has ended is left out.
      .filter((entry) => isOpen(entry.id))
      .map((entry) => ({ id: entry.id, name: entry.name, session: memberSessions.get(entry.id)! }));
  // The members of the room whose session received the protocol, and the record lines that each has not received, which its next turn
  // line carries (docs/spec/room.md#conversation-status).
  const roomMembers = () => openMembers().filter((member) => taughtSessions.has(member.session));
  // One copy of the positions per value, and the unreceived lines from the counts of the record (C249, C252).
  const deliveryEntries = () => {
    const sent = record.sent();
    const delivered = record.delivered();
    return roomMembers().map((member) => {
      return {
        member: member.id,
        name: member.name,
        session: member.session,
        sent: sent[member.session] ?? 0,
        delivered: delivered[member.session] ?? 0,
        length: record.total(),
        unreceived: record.unreceived(member.session, member.id),
        noReply: harvester.noReply(member.session),
      };
    });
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
    // The members of the group that received each line, by the delivered index of their session (docs/spec/room.md#conversation-view).
    () => receivedBy(record, members.flatMap((entry) => (memberSessions.has(entry.id) ? [{ id: entry.id, session: memberSessions.get(entry.id)! }] : []))),
    // The number of record entries, the withdrawn ones too (C252).
    () => record.total(),
  );
  // Every subscriber takes the value of the change, so a change builds the conversation once (C249).
  conversationStatus.subscribe((value) => showConversation(value));
  // The member cards show answering while the room waits for an answer of the member (docs/spec/room.md#header).
  waitedMembers = () => new Set(conversationStatus.latest().waiting.map((wait) => wait.member));
  askingMembers = () => new Set(conversationStatus.latest().waiting.filter((wait) => wait.program === "blocked").map((wait) => wait.member));
  conversationStartAt = () => conversationStart(conversationStatus.latest().entries);
  conversationStatus.subscribe(() => showStates());
  conversationStatus.subscribe(() => syncResume());
  // The question of each blocked member (docs/spec/room.md#questions): the room reads the screen of its session once when its program
  // reports blocked, at the value of core.sessions that carries the state, and drops the question when the state changes.
  conversationStatus.subscribe((value) => {
    const blocked = new Map(value.waiting.filter((wait) => wait.program === "blocked").map((wait) => [wait.session, wait.member]));
    let dropped = false;
    for (const session of [...questions.keys()]) if (!blocked.has(session)) dropped = questions.delete(session) || dropped;
    for (const [session, member] of blocked) {
      if (questions.has(session) || questionReads.has(session)) continue;
      questionReads.add(session);
      questionReader
        .read(member, session)
        .then((question) => {
          if (!conversationStatus.latest().waiting.some((wait) => wait.session === session && wait.program === "blocked")) return;
          roomReport.clear("room question");
          questions.set(session, { member, question });
          conversationStatus.changed();
        })
        .catch((error: unknown) => report("room question", `member ${member}: ${String((error as Error)?.message ?? error)}`))
        .finally(() => questionReads.delete(session));
    }
    if (dropped) conversationStatus.changed();
  });
  // With a leader the leader receives every line and a worker its owner lines and the lines that mention it
  // (docs/spec/room.md#addressed-views).
  const leaderEntry = () => members.find((entry) => entry.leader);
  const route = leaderRoute(
    () => {
      const leader = leaderEntry();
      return leader === undefined ? null : (memberSessions.get(leader.id) ?? null);
    },
    () => openMembers(),
  );
  const record = recordOverFile(recordFile, openedRecord, speakerName, () => {
    conversationStatus.changed();
    persist();
  }, () => Date.now(), route, (error) => report("room record", String((error as Error)?.message ?? error)));
  // A moved record or appends taken after the stored size give the state a new record (docs/spec/room.md#record-file).
  if (openedRecord.write) persist();
  showConversation();
  // The listener of core.sessions reads the conversation status, the delivery entries and the record, so it is added after them (C96).
  sessionListeners.add((value) => {
    try {
      conversationStatus.changed();
    } catch (error) {
      report("room conversation", String((error as Error)?.message ?? error));
    }
  });
  // Each member session receives the room protocol once, after it first reports idle and before its first relayed message
  // (docs/spec/room.md#room-protocol). The injector reports each refusal itself and resolves with the outcome of each member.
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
      key = crypto.randomUUID();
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
  // Resolves with the members whose protocol turn has ended; a refused member receives no relayed message.
  const protocolOutcomes = (members: OpenMember[]) =>
    Promise.all(
      members.map(async (member) => {
        const result = await protocol.ensure({ ...member, place: placeOf(member), agent: memberAgents.get(member.id) ?? null, worktree: worktrees.get(member.id) ?? null, memory: memories.get(member.id) ?? null, key: keyOf(member.session) });
        resumeEnded(member.id, result);
        return { member, result };
      }),
    );
  // A resume whose session ended before its protocol turn removes the record, so the next open starts a new conversation
  // (docs/spec/room.md#conversation-resume).
  const resumeEnded = (id: string, result: ProtocolOutcome): void => {
    const failure = failedResume(id, resuming.get(id), result);
    resuming.delete(id);
    if (failure === null) return;
    conversations.delete(id);
    report("room resume", failure);
    persist();
  };
  const taughtMembers = async (members: OpenMember[]): Promise<OpenMember[]> =>
    (await protocolOutcomes(members)).filter((one) => one.result.ok).map((one) => one.member);
  // The place of a member in a room with a leader, which its protocol line states (docs/spec/room.md#leader).
  const placeOf = (member: OpenMember) => {
    const leader = leaderEntry();
    if (leader === undefined) return null;
    return member.id === leader.id ? { leader: null } : { leader: leader.name };
  };
  const teachMembers = async (): Promise<void> => {
    await taughtMembers(openMembers());
  };
  // A message runs message.send from the send button and from Enter without Shift in the input (docs/spec/room.md#commands).
  // The relay resolves when the conversation ends; message.send answers before it, at the first submit that core accepted (C224,
  // docs/spec/room.md#commands).
  // A relay in which core accepted no submit withdraws the line of the owner, and any other failed relay appends the failure line
  // (docs/spec/room.md#room-record).
  // conversation.stop ends each wait for a blocked session and drops the waiting lines of the members (docs/spec/room.md#turn-end).
  const stopListeners = new Set<() => void>();
  // The number of stops of the owner, which the open of a member compares (C151).
  let stopCount = 0;
  const stopping = (listener: () => void): (() => void) => {
    stopListeners.add(listener);
    return () => void stopListeners.delete(listener);
  };
  // The relay listens to the owner lines that a send adds during the relay (docs/spec/room.md#owner-follow-up).
  const followListeners = new Set<() => void>();
  const followUps = (listener: () => void): (() => void) => {
    followListeners.add(listener);
    return () => void followListeners.delete(listener);
  };
  const relayMessage = (text: string, stopped: () => boolean, first: () => void): Promise<{ id: string; text: string }[]> =>
    settledRelay(record, async (settled) => {
      const accepted = (): void => {
        settled();
        first();
      };
      const leader = leaderEntry();
      if (leader === undefined) throw new Error("no group is assigned");
      // A member without a session that received the room protocol opens it at its own turn, so a message waits for no protocol turn of
      // another member (docs/spec/room.md#receivers, C153).
      const group = relayGroup(members, openMembers(), taughtSessions);
      const answers = await relayToReceivers(relayPorts, group, text, record, {
        stopped, accepted, stopping, leader: leader.id, followUps,
      });
      return answers.map((reply) => ({ id: reply.id, text: reply.text }));
    });
  const operations = createRoomOperations({
    group: () => group,
    setGroup: (next) => {
      group = next;
      members = groupMembers(definitions, groups, group, (text) => report("room group", text));
      setTransport(members.length > 0);
    },
    groupDefined: async (id) => id in readGroups(await agentData("groups")),
    changed: () => {
      renderTabs();
      persist();
    },
    summon,
    accept: (text) => {
      input.value = "";
      return record.append("owner", text);
    },
    // The resume line is a line of the room (C235).
    acceptRoom: (text) => {
      return record.append("clubhouse", text);
    },
    resumable: () => stoppedLast(conversationStatus.latest().entries),
    busy: (value) => {
      busy = value;
      // A relay in progress keeps the tab loaded: an unload would end the page that waits for the turns.
      bridge!.calls.request("tab.keep", { reason: "busy", on: value }).catch((error: unknown) => report("tab keep", String((error as Error)?.message ?? error)));
      send.disabled = value || transport.state !== "ready";
      syncKeptWaits();
      stopState.update(value, keptOpen());
      syncResume();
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
    settled: () => roomReport.clear("room relay"),
    // The setting mood of the room, which the page follows, so a change on the settings page applies to the next message (C228).
    mood: () => (roomMood === "none" ? "" : roomMood),
  });
  // message.send shows each of its refusals and failures through the error display before it rejects, so a binding shows only a rejection
  // that message.send did not show, such as a refusal of the registry before message.send ran (C159).
  const shownBySend = (error: unknown): void => {
    if (!shownByRoom(error)) report("message.send", String((error as Error)?.message ?? error));
  };
  bound(expose.bind(pill, `${EXPOSE}.conversation.scroll.bottom`, {}, { failed: failed("conversation.scroll.bottom") }), "conversation.scroll.bottom");
  // The mention hint (C102, docs/spec/room.md#mention-hint): while the word before the caret starts with @, the list above the composer
  // shows all and the names of the members that start with its text. A click on an item, or Enter
  // or Tab on the marked item, runs mention.insert; the arrow keys move the mark and Escape closes the list.
  const mentionBox = el("div", "st-mention");
  mentionBox.hidden = true;
  composer.append(mentionBox);
  let mentionItems: string[] = [];
  let mentionMark = 0;
  let mentionClosed = false;
  const roomNames = (): { id: string; name: string }[] => members.map((entry) => ({ id: entry.id, name: entry.name }));
  const drawMentions = (): void => {
    const query = input.disabled || mentionClosed ? null : mentionQuery(input.value, input.selectionStart ?? input.value.length);
    mentionItems = query === null ? [] : mentionCandidates(roomNames(), query.query);
    if (mentionMark >= mentionItems.length) mentionMark = 0;
    mentionBox.hidden = mentionItems.length === 0;
    mentionBox.replaceChildren(
      ...mentionItems.map((name, index) => {
        const item = el("div", `st-mention-item${index === mentionMark ? " on" : ""}`);
        item.dataset.expose = `${EXPOSE}.mention`;
        item.append(elText("span", "@", "st-mention-at"), elText("span", name, "st-mention-nm"));
        item.addEventListener("pointerdown", (event) => event.preventDefault());
        bound(expose.bind(item, `${EXPOSE}.mention.insert`, { name }, { failed: failed("mention.insert") }), "mention.insert");
        return item;
      }),
    );
  };
  const mentionOpen = (): boolean => mentionItems.length > 0;
  const insertMentionName = (params: unknown): { text: string } => {
    const name = (params as { name?: unknown } | null)?.name;
    if (typeof name !== "string" || name === "") throw new Error("mention.insert name must be a non-empty text");
    const caret = input.selectionStart ?? input.value.length;
    const query = mentionQuery(input.value, caret);
    if (query === null) throw new Error("mention.insert: no @ word ends at the caret of the composer");
    const next = insertMention(input.value, caret, query.start, name);
    input.value = next.text;
    input.setSelectionRange(next.caret, next.caret);
    input.focus();
    drawMentions();
    return { text: input.value };
  };
  input.addEventListener("input", () => {
    mentionClosed = false;
    drawMentions();
  });
  input.addEventListener("click", () => drawMentions());
  input.addEventListener("blur", () => {
    mentionItems = [];
    mentionBox.hidden = true;
  });
  input.addEventListener("keydown", (event) => {
    if (!mentionOpen() || event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      mentionMark = (mentionMark + (event.key === "ArrowDown" ? 1 : mentionItems.length - 1)) % mentionItems.length;
      drawMentions();
    } else if (event.key === "Escape") {
      event.preventDefault();
      mentionClosed = true;
      drawMentions();
    } else if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
      event.preventDefault();
      expose.run(`${EXPOSE}.mention.insert`, { name: mentionItems[mentionMark] }).catch(failed("mention.insert"));
    }
  });
  // Enter without Shift sends; the newline that it would insert is prevented. Enter during an IME composition commits the text, and
  // Enter while the mention list is open chooses its marked item.
  const sendKey = (event: KeyboardEvent): boolean => event.key === "Enter" && !event.shiftKey && !event.isComposing && !mentionOpen();
  input.addEventListener("keydown", (event) => {
    if (sendKey(event)) event.preventDefault();
  });
  bound(
    expose.bind(input, `${EXPOSE}.message.send`, () => ({ text: input.value }), {
      event: "keydown",
      when: (event: Event) => sendKey(event as KeyboardEvent),
      failed: shownBySend,
    }),
    "message.send",
  );

  const elements: Record<string, ElementTarget> = {
    [`${EXPOSE}.send`]: send,
    [`${EXPOSE}.stop`]: stop,
    [`${EXPOSE}.resume`]: resume,
    [`${EXPOSE}.pill`]: pill,
    [`${EXPOSE}.input`]: input,
    [`${EXPOSE}.group`]: groupSelect,
    [`${EXPOSE}.question`]: () => [...msgs.querySelectorAll<HTMLElement>(".st-question-answer")],
    [`${EXPOSE}.question.choice`]: () => [...msgs.querySelectorAll<HTMLElement>(".st-question-choice")],
    [`${EXPOSE}.mention`]: () => [...mentionBox.querySelectorAll<HTMLElement>(".st-mention-item")],
  };
  return {
    commands: {
      ...createRoomCommands({ state }),
      ...operations,
      [`${EXPOSE}.login.check`]: async () => checkLogins(),
      [`${EXPOSE}.mention.insert`]: async (params: unknown) => insertMentionName(params),
      [`${EXPOSE}.question.answer`]: async (params: unknown) => {
        const { member, choice } = (params ?? {}) as { member?: unknown; choice?: unknown };
        if (typeof member !== "string" || member === "") throw new Error("question.answer member must be a non-empty text");
        if (typeof choice !== "string" || choice === "") throw new Error("question.answer choice must be a non-empty text");
        const question = [...questions.entries()].find(([, entry]) => entry.member === member);
        if (question === undefined) throw new Error(`member ${member} has no question`);
        return questionReader.answer(member, question[0], question[1].question, choice);
      },
      [`${EXPOSE}.member.show`]: async (params: unknown) => {
        const member = (params as { member?: unknown } | null)?.member;
        if (typeof member !== "string" || member === "") throw new Error("member.show member must be a non-empty text");
        const value = conversationStatus.read();
        const session =
          value.waiting.find((wait) => wait.member === member)?.session ??
          memberSessions.get(member) ??
          null;
        if (typeof session !== "string") throw new Error(`member ${member} has no open session`);
        // A layer tab of core F1980 is a tab of core.grid with `layer` true (C211), so the press reads the grid and no core.layers.
        return showMember(room, sessionsValue, member, session, await readGrid());
      },
      [REPORT_COMMAND]: async (params: unknown) => work!.reportCommand(params),
      [CLAIM_COMMAND]: async (params: unknown) => work!.claim(params),
      [RELEASE_COMMAND]: async (params: unknown) => work!.release(params),
      [`${EXPOSE}.conversation.scroll.bottom`]: async () => {
        const state = follow.bottom();
        dropEarlier();
        return state;
      },
      // A page of the record by record index (C252, docs/spec/room.md#record-file).
      [`${EXPOSE}.conversation.read`]: async (params: unknown) => conversationPage(surface, params, record.read),
      [`${EXPOSE}.room.check`]: async () => checkAll(),
    },
    elements,
    statuses: {
      [`${EXPOSE}.arrangement`]: {
        read: () => arrangement.read(),
        subscribe: (listener) => arrangement.subscribe(listener).dispose,
      },
      [`${EXPOSE}.check`]: {
        read: () => roomCheck.read(),
        subscribe: (listener) => {
          checkListeners.add(listener);
          return () => void checkListeners.delete(listener);
        },
      },
      [`${EXPOSE}.conversation`]: {
        read: () => conversationStatus.read(),
        subscribe: (listener) => conversationStatus.subscribe(listener),
      },
      // What the room keeps in memory and how often it builds and draws the conversation (C248, docs/spec/room.md#memory-status).
      [`${EXPOSE}.memory`]: {
        read: () => memoryValue(),
        subscribe: (listener) => {
          memoryListeners.add(listener);
          return () => void memoryListeners.delete(listener);
        },
      },
      // The rows of the member section of the room card (C230, docs/spec/room.md#member-section).
      [`${EXPOSE}.members`]: {
        read: () => ({ members: memberRowsValue }),
        subscribe: (listener) => {
          membersListeners.add(listener);
          return () => void membersListeners.delete(listener);
        },
      },
      [`${EXPOSE}.view`]: {
        read: () => viewState(),
        subscribe: (listener) => {
          viewListeners.add(listener);
          return () => void viewListeners.delete(listener);
        },
      },
      [`${EXPOSE}.transport`]: {
        read: () => ({ ...transport }),
        subscribe: (listener) => {
          transportListeners.add(listener);
          return () => void transportListeners.delete(listener);
        },
      },
    },
  };
}

function el(tag: string, cls: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = cls;
  return node;
}

function elText(tag: string, text: string, cls = ""): HTMLElement {
  const node = el(tag, cls);
  node.textContent = text;
  return node;
}

startRoomPage(
  {
    manifest,
    settings: async () => (await bridge!.runtime.settings.read()) as Record<string, unknown>,
    data: bridge!.runtime.data,
    expose,
    commands: bridge!.commands,
  },
  buildRoom,
).catch((error: unknown) => report("start", String((error as Error)?.message ?? error)));
