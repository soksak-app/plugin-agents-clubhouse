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

// memberRow: a row of the member section, a state Dot, the name and a Badge of its state on the card of its tab.
const memberRow = node("Card", { expose: `${EXPOSE}.tab`, props: { tone: "item:/state" } }, [
  node("Row", {}, [
    node("Dot", { props: { state: "item:/dot" } }),
    text("item:/name", { weight: "strong" }),
    node("Badge", { props: { text: "item:/stateText", tone: "item:/tone" } }),
  ]),
]);
// memberSection: the members of the group, while the head is unfolded.
const memberSection = when({ eq: ["/header/folded", false] }, node("List", { id: "members", props: { layout: "grid" }, item: memberRow }));

// name: the name of the assigned group, which is also the group select.
const name = node("Select", { expose: `${EXPOSE}.group`, props: { options: "/header/groups", now: "/header/group" }, select: { command: `${EXPOSE}.group.set`, params: {}, valueName: "group" } });
// head: the group name, the summary Badges, 다시 시작 while the last conversation ended with the stop of the owner (C235) and the fold
// button.
const head = node("Row", {}, [
  name,
  node("Each", { props: { items: "/header/summary" }, item: node("Badge", { props: { text: "item:/text", tone: "item:/tone" } }) }),
  when({ eq: ["/header/resumable", true] }, node("Button", { expose: `${EXPOSE}.resume`, props: { label: "/header/resumeLabel" }, press: { command: `${EXPOSE}.conversation.resume`, params: {} } })),
  node("Button", { expose: `${EXPOSE}.fold`, props: { label: "/header/foldLabel" }, press: { command: `${EXPOSE}.members.fold`, params: { folded: "/header/unfolded" } } }),
]);

const header = node("Column", {}, [head, memberSection]);

// reportBar: the progress `<done>/<total>` of a report as a Badge and a Progress bar.
const reportBar = maybe("item:/progress", node("Row", {}, [
  node("Badge", { props: { text: "item:/progress", tone: "acc" } }),
  node("Progress", { props: { fraction: "item:/fraction" } }),
]));
// note: a claim, a report or a release of a turn, a caption line `<kind> · <text>`, and the bar of a report.
const note = node("Column", {}, [
  text({ format: "{kind} · {text}", values: { kind: "item:/kind", text: "item:/text" } }, { size: "caption", tone: "muted" }),
  reportBar,
]);
const notes = node("Each", { props: { items: "item:/notes" }, item: note });
// The time of a line: the time since it for its first hour, then HH:mm on its day and the date on another day, in the language of the
// room (C199; core ElapsedText form time).
const lineTime = node("ElapsedText", { props: { start: "item:/at", form: "time", lang: "/lang", tone: "muted" } });
// The members that received a line, a Chip.
const received = maybe("item:/received", node("Chip", { props: { text: "item:/received" } }));
// who: the sender of a bubble.
const who = text("item:/who", { weight: "strong", size: "caption" });
// bubbleMeta: the line of the time, the finished time of the turn and the received Chip under a bubble.
const bubbleMeta = node("Row", {}, [
  maybe("item:/at", lineTime),
  maybe("item:/elapsed", text("item:/elapsed", { size: "caption", tone: "muted" })),
  received,
]);
// body: the text of a bubble or a section as RichText blocks, which draw on the accent card of the owner.
const body = node("RichText", { props: { blocks: "item:/blocks", onAccent: "item:/owner" } });
// mention: the @name of the addressee of a section of an answer.
const mention = text("item:/to", { weight: "strong", size: "caption", tone: "accent" });
// The sections of an answer (Each draws its item for each element of an array of the row): one block per addressee under its @name.
const sections = node("Each", { props: { items: "item:/sections" }, item: node("Column", {}, [mention, body]) });
// bubble: a card with the tone of its side, owner at the end on the accent, a member at the start in the color of its member.
const bubble = node("Column", { props: { align: "item:/side" } }, [
  who,
  node("Card", { props: { tone: "item:/side", color: "item:/color" } }, [
    node("Switch", { on: "item:/sectioned", cases: { true: sections }, default: body }),
  ]),
  bubbleMeta,
  notes,
]);
// systemLine: a centered line of the room with its time and its received Chip.
const systemLine = node("Column", { props: { align: "center" } }, [text("item:/text", { tone: "muted", size: "caption" }), maybe("item:/at", lineTime), received]);

// A row of the conversation: a labeled round divider, a room line, the notes of an open turn, or a bubble.
const conversationRow = node("Switch", {
  on: "item:/kind",
  cases: {
    divider: node("Divider", { props: { label: "item:/text" } }),
    system: systemLine,
    notes: node("Column", { props: { align: "start" } }, [who, notes]),
    bubble,
  },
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

const messages = node("Column", { props: { scroll: "y", fill: true } }, [
  lines,
  node("List", { id: "waiting", item: pendingLine }),
  node("List", { id: "questions", item: question }),
  unseenPill,
]);

// statusLine: the transport status above the composer, only while the room cannot take a message or a member is not isolated.
const statusLine = when({ eq: ["/header/transportShown", true] }, text("/header/transport", { size: "caption", tone: "muted" }));

// composer: the draft with its mention list, the mood, the stop and the send button.
const composer = node("Row", {}, [
  node("TextArea", {
    expose: `${EXPOSE}.input`,
    autoFocus: true,
    props: { hint: "/composer/hint", rows: 1, maxRows: 8, disabled: "/composer/disabled" },
    suggest: { list: "mentions", item: text("item:/name"), command: `${EXPOSE}.mention.insert` },
    commit: { command: `${EXPOSE}.message.send`, params: { mood: "/composer/mood" }, valueName: "text", on: ["enter"] },
  }),
  node("Select", { expose: `${EXPOSE}.mood`, props: { options: "/composer/moods", now: "/composer/mood", disabled: "/composer/disabled" }, select: { command: `${EXPOSE}.mood.set`, params: {} } }),
  when({ eq: ["/composer/stopEnabled", true] }, node("Button", { expose: `${EXPOSE}.stop`, props: { label: "/composer/stopLabel" }, press: { command: `${EXPOSE}.conversation.stop`, params: {} } })),
  node("Button", { expose: `${EXPOSE}.send`, props: { label: "/composer/sendLabel", tone: "accent" }, press: { command: `${EXPOSE}.message.send`, params: { mood: "/composer/mood" } } }),
]);

// view: the room view, the head, the messages, the status line and the composer.
const view: Node = node("Column", { props: { fill: true } }, [header, messages, statusLine, composer]);

/** The tree of ui/room.json. */
export const ROOM_SPEC: Node = view;

/** The room parts by the name of their composition, which the core inventory names. */
export const COMPOSITIONS: Readonly<Record<string, Node>> = Object.freeze({
  view, head, name, memberSection, memberRow, lines, bubble, who, body, mention, bubbleMeta, reportBar, note, systemLine, pendingLine,
  question, unseenPill, statusLine, composer,
});
