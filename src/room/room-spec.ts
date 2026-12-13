// The surface spec of the room (core docs/spec/plugin-ui.md#surface-spec): the tree that core draws from the state and the lists of
// src/room/room-ui.ts, written to ui/room.json. Every node is a generic kind of core; the room composes them and adds no kind of its
// own. Plain objects in the node shape of the protocol, as the builder of @soksak/plugin-api/ui-builder returns them.

const EXPOSE = "soksak-plugin-agents-clubhouse";

type Node = { kind: string } & Record<string, unknown>;
const node = (kind: string, members: Record<string, unknown> = {}, children: Node[] = []): Node =>
  children.length > 0 ? { kind, ...members, children } : { kind, ...members };
const when = (test: unknown, child: Node): Node => ({ ...child, when: test });
const text = (value: unknown, props: Record<string, unknown> = {}): Node => node("Text", { props: { text: value, ...props } });
const maybe = (pointer: string, child: Node): Node => when({ not: { empty: pointer } }, child);

// The room parts of the core inventory (docs/spec/component-inventory.json of soksak, F1987-6.94) are the named compositions below,
// collected in COMPOSITIONS; core holds no component of them.

// memberRow: a row of the member section, the MemberRow of the room design v19 (`.mrow`): a state Dot, the name, the Badge of its state
// (C239) and the problem of a failed row; a press on a row whose session a tab shows runs member.show, which shows the terminal of the
// member (docs/spec/room.md#member-section). A row that no tab shows has no press, so a press is never refused (C205).
const memberLine = [
  node("Row", {}, [
    node("Dot", { props: { state: "item:/dot" } }),
    text("item:/name", { weight: "strong" }),
    maybe("item:/badgeText", node("Badge", { props: { text: "item:/badgeText", tone: "item:/tone" } })),
  ]),
  maybe("item:/detail", text("item:/detail", { size: "caption", tone: "muted" })),
];
const memberRow = node("Switch", {
  on: "item:/shown",
  cases: { true: node("Card", { expose: `${EXPOSE}.member`, props: { tone: "item:/tone" }, press: { command: `${EXPOSE}.member.show`, params: { member: "item:/id" } } }, memberLine) },
  default: node("Card", { expose: `${EXPOSE}.member`, props: { tone: "item:/tone" } }, memberLine),
});
// memberSection: the member rows (C230). The section of the room card shows the members from the status members, with its head
// `멤버 N` (C234), in the tree of ui/members.json (MEMBERS_SPEC); the room view holds no member list.
const memberSection = node("List", { id: "members", item: memberRow });

// name: the name of the assigned group, which is also the group select.
const name = node("Select", { expose: `${EXPOSE}.group`, props: { options: "/header/groups", now: "/header/group", shrink: true }, select: { command: `${EXPOSE}.group.set`, params: {}, valueName: "group" } });
// head: the group name, the summary Badges, 다시 시작 while the last conversation ended with the stop of the owner (C235) and the stop
// button at its end (C273). At narrow
// widths, the name and resume control stay together while the summary may wrap to the next line (C231).
const head = node("Row", { props: { wrap: true, band: "head" } }, [
  name,
  when({ eq: ["/header/resumable", true] }, node("Button", { expose: `${EXPOSE}.resume`, props: { label: "/header/resumeLabel" }, press: { command: `${EXPOSE}.conversation.resume`, params: {} } })),
  node("Each", { props: { items: "/header/summary", key: "item:/id" }, item: node("Badge", { props: { text: "item:/text", tone: "item:/tone" } }) }),
  // The stop button `대화 멈추기` at the end of the head, as the room design v19 draws `.rv-head` (C273); disabled while the stop is not
  // enabled (docs/spec/room.md#commands).
  node("Button", { expose: `${EXPOSE}.stop`, props: { label: "/header/stopLabel", disabled: "/header/stopDisabled" }, press: { command: `${EXPOSE}.conversation.stop`, params: {} } }),
]);

// reportBar: the bar of the progress of a report at the end of its body (C243); its Badge `<done>/<total>` stands in the head (C204).
const reportBar = maybe("item:/progress", node("Progress", { props: { fraction: "item:/fraction" } }));
// note: a claim or a release of a turn, the caption line `<kind> · <paths>` in the language of the room.
const note = text("item:/text", { size: "caption", tone: "muted" });
// The key of a note is the record index of its own line (C278): an append-only identity, never a place on the screen.
const notes = node("Each", { props: { items: "item:/notes", key: "item:/id" }, item: note });
// The time of a line: the time since it for its first hour, then HH:mm on its day and the date on another day, in the language of the
// room (C199; core ElapsedText form time).
const lineTime = node("ElapsedText", { props: { start: "item:/at", form: "time", lang: "/lang", tone: "muted" } });
// reads: the members that received a bubble, one Chip each, the first `읽음 · <name>` (C198, C204), as the design draws
// `읽음 · design`, `develop`, `advisor`; a bubble that no member received has none.
// The key of a read chip is the member id of the receiver (C278).
const reads = node("Each", { props: { items: "item:/reads", key: "item:/id" }, item: node("Chip", { props: { text: "item:/text" } }) });
// received: the small quiet line `<names> 받음` under a line of the room.
const received = maybe("item:/received", text("item:/received", { size: "caption", tone: "muted" }));
// who: the sender of a bubble outside it, and ` · 리더` of the leader or ` · 진행 보고` of a report with the Badge `<done>/<total>` of its
// progress, as the design draws `.bub .who` (C204).
const who = node("Row", {}, [
  text("item:/who", { weight: "strong", size: "caption" }),
  maybe("item:/role", text({ format: "· {role}", values: { role: "item:/role" } }, { size: "caption", tone: "muted" })),
  maybe("item:/progress", node("Badge", { props: { text: "item:/progress", tone: "acc" } })),
]);
// bubbleMeta: the line of the time, the time of the report before it (C204), the finished time of the turn, the waits-for-owner Badge
// and the read Chips under a bubble. Its texts are joined with ` · `, `14:09 · 이전 보고 14:05` (C204); a line without a time has no
// turn time and no earlier report time either (docs/spec/room.md#timing), so a dot never starts the line.
const bubbleMeta = node("Row", {}, [
  maybe("item:/at", lineTime),
  maybe("item:/previous", node("ElapsedText", { props: { start: "item:/previous", form: "time", lang: "/lang", prefix: { format: "· {label} ", values: { label: "item:/previousLabel" } }, tone: "muted" } })),
  maybe("item:/elapsed", text({ format: "· {elapsed}", values: { elapsed: "item:/elapsed" } }, { size: "caption", tone: "muted" })),
  // `답 기다림` while the bubble asks the owner (C241).
  maybe("item:/awaits", node("Badge", { props: { text: "item:/awaits", tone: "warn" } })),
  reads,
]);
// body: the text of a bubble as RichText blocks, which draw on the accent card of the owner. The sender stands outside the bubble and
// the addressees are mentions inside it (C204): the blocks start with them, a section of an answer as a paragraph after the mention of
// its addressee.
const body = node("RichText", { props: { blocks: "item:/blocks", onAccent: "item:/owner" } });
// mention: the @name of an addressee inside the body, a mention run of its RichText in the accent color, bold (core RichText look
// `mention`), so the composition roomMention of the core inventory is the body that draws it.
const mention = body;
// bubble: a card with the tone of its side, owner at the end on the accent, a member at the start in the color of its member; a report
// bubble ends with its bar (C243).
const bubble = node("Column", { props: { align: "item:/side" } }, [
  who,
  node("Card", { props: { tone: "item:/side", color: "item:/color" } }, [
    body,
    reportBar,
  ]),
  bubbleMeta,
  notes,
]);
// systemLine: a centered line of the room with its time and the quiet line of the members that received it.
const systemLine = node("Column", { props: { align: "center" } }, [text("item:/text", { tone: "muted", size: "caption" }), maybe("item:/at", lineTime), received]);

// A row of the conversation: a room line, the notes of an open turn, or a bubble, which also draws the reports of one turn of a member
// (C204), whose who names ` · 진행 보고` and whose body ends with its bar; no divider separates the turns (C227).
const conversationRow = node("Switch", {
  on: "item:/kind",
  cases: {
    system: systemLine,
    notes: node("Column", { props: { align: "start" } }, [who, notes]),
  },
  default: bubble,
});
// lines: the conversation, which keeps its end while its view is at the end.
const lines = node("List", { id: "conversation", stick: "end", item: conversationRow });
// pendingLine: a member that the room waits for, with the time since the wait began.
const pendingLine = node("ElapsedText", { props: { start: "item:/start", prefix: { format: "{text} · ", values: { text: "item:/text" } }, tone: "muted" } });

// question: a blocked member, its question, the screen of its program, the choices of a cursor list and the button to its tab.
const question = node("Card", { expose: `${EXPOSE}.question`, props: { tone: "warn" } }, [
  text("item:/title", { weight: "strong" }),
  text("item:/screen", { mono: true, wrap: "pre" }),
  node("ChoiceGroup", { expose: `${EXPOSE}.question.choice`, props: { options: "item:/choices" }, select: { command: `${EXPOSE}.question.answer`, params: { member: "item:/member" }, valueName: "choice" } }),
  node("Button", { props: { label: "item:/answer" }, press: { command: `${EXPOSE}.member.show`, params: { member: "item:/member" } } }),
]);
// unseenPill: the count of the lines below the view, whose press scrolls to the end.
const unseenPill = when({ ne: ["/follow/unseen", 0] }, node("Button", { expose: `${EXPOSE}.pill`, props: { label: "/follow/label", tone: "accent" }, press: { command: `${EXPOSE}.conversation.scroll.bottom`, params: {} } }));

// emptyLines: the centered muted line of a conversation without rows (C273), so the empty lines are not a blank area.
const emptyLines = when({ eq: ["/lines/empty", true] }, node("Column", { props: { align: "center" } }, [text("/lines/emptyText", { tone: "muted", size: "caption" })]));

// The lines band of core (F2177): padding 12/14 on bg1, as the design draws `.rv-lines` (C273).
const messages = node("Column", { props: { scroll: "y", fill: true, band: "lines" } }, [
  emptyLines,
  lines,
  node("List", { id: "waiting", item: pendingLine }),
  node("List", { id: "questions", item: question }),
  unseenPill,
]);

// statusLine: the transport status above the composer, only while the room cannot take a message or a member is not isolated.
const statusLine = when({ eq: ["/header/transportShown", true] }, text("/header/transport", { size: "caption", tone: "muted" }));

// composer: the draft with its mention list and the send button (C273: the stop stands in the head); the mood is a setting of the room
// (C228).
const composer = node("Row", {}, [
  node("TextArea", {
    expose: `${EXPOSE}.input`,
    autoFocus: true,
    // Two lines high, as the composer of the room design v19 (C226); core grows it to its content up to maxRows.
    props: { hint: "/composer/hint", rows: 2, maxRows: 8, disabled: "/composer/disabled" },
    suggest: { list: "mentions", item: text("item:/name"), command: `${EXPOSE}.mention.insert` },
    commit: { command: `${EXPOSE}.message.send`, params: {}, valueName: "text", on: ["enter"] },
  }),
  // The send button is disabled with the input while the room cannot take a message, as before a group is assigned (C273).
  node("Button", { expose: `${EXPOSE}.send`, props: { label: "/composer/sendLabel", tone: "accent", disabled: "/composer/disabled" }, press: { command: `${EXPOSE}.message.send`, params: {} } }),
]);

// foot: the foot band of core (F2177), padding 8/10 with the rule above, as the design draws `.composer`: the status line over the
// composer (C273).
const foot = node("Column", { props: { band: "foot" } }, [statusLine, composer]);

// view: the room view, the head band, the lines band and the foot band (C273).
const view: Node = node("Column", { props: { fill: true } }, [head, messages, foot]);

/** The tree of ui/room.json. */
export const ROOM_SPEC: Node = view;

// The tree of ui/members.json, the member section of the room card (C205, C230, docs/spec/room.md#member-section): the head `멤버 <n>`
// (C234), the empty text while it shows no member and the member rows, which src/room/members-surface.ts sends.
const membersView: Node = node("Column", { props: { scroll: "y", fill: true } }, [
  text("/head", { size: "caption", tone: "muted" }),
  // The empty text is a caption, as the head, so the head does not read smaller than the line under it (C273).
  when({ eq: ["/empty", true] }, text("/emptyText", { tone: "muted", size: "caption" })),
  memberSection,
]);

/** The tree of ui/members.json. */
export const MEMBERS_SPEC: Node = membersView;

/** The room parts by the name of their composition, which the core inventory names. */
export const COMPOSITIONS: Readonly<Record<string, Node>> = Object.freeze({
  view, head, name, memberSection, memberRow, lines, bubble, who, body, mention, bubbleMeta, reportBar, note, systemLine, pendingLine,
  question, unseenPill, statusLine, composer,
});
