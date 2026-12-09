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

// A member card of the header: an initials avatar beside the name and the state line; a problem shows the line in the warn tone.
const memberCard = node("Card", { expose: `${EXPOSE}.tab`, props: { tone: "item:/state" } }, [
  node("Row", {}, [
    node("Avatar", { props: { text: "item:/initials" } }),
    node("Column", {}, [
      text("item:/name", { weight: "strong" }),
      node("Switch", { on: "item:/problem", cases: { true: text("item:/stateText", { tone: "warn", size: "caption" }) }, default: text("item:/stateText", { tone: "muted", size: "caption" }) }),
    ]),
  ]),
]);

const header = node("Column", {}, [
  node("Row", {}, [
    node("Select", { expose: `${EXPOSE}.group`, props: { options: "/header/groups", now: "/header/group" }, select: { command: `${EXPOSE}.group.set`, params: {}, valueName: "group" } }),
    node("Button", { expose: `${EXPOSE}.fold`, props: { label: "/header/foldLabel" }, press: { command: `${EXPOSE}.members.fold`, params: { folded: "/header/unfolded" } } }),
  ]),
  when({ eq: ["/header/folded", false] }, node("List", { id: "members", props: { layout: "grid" }, item: memberCard })),
]);

// The claims, reports and releases of a turn, each a caption line `<kind> · <text>`.
const notes = node("Each", { props: { items: "item:/notes" }, item: text({ format: "{kind} · {text}", values: { kind: "item:/kind", text: "item:/text" } }, { size: "caption", tone: "muted" }) });
// The time of a line: the time since it for its first hour, then HH:mm on its day and the date on another day, in the language of the
// room (C199; core ElapsedText form time).
const lineTime = node("ElapsedText", { props: { start: "item:/at", form: "time", lang: "/lang", tone: "muted" } });
const received = maybe("item:/received", text("item:/received", { size: "caption", tone: "muted" }));
const who = node("Row", {}, [
  text("item:/who", { weight: "strong", size: "caption" }),
  maybe("item:/at", lineTime),
  maybe("item:/elapsed", text("item:/elapsed", { size: "caption", tone: "muted" })),
]);
// The sections of an answer (Each draws its item for each element of an array of the row): one block per addressee under its @name.
// The text of a bubble or a section as RichText blocks; the owner bubble draws them on its accent card.
const body = node("RichText", { props: { blocks: "item:/blocks", onAccent: "item:/owner" } });
const sections = node("Each", { props: { items: "item:/sections" }, item: node("Column", {}, [text("item:/to", { weight: "strong", size: "caption" }), body]) });

// A row of the conversation: a labeled round divider, a centered room line, the notes of an open turn, or a bubble, a card with
// the tone of its side and the color of its member.
const conversationRow = node("Switch", {
  on: "item:/kind",
  cases: {
    divider: node("Divider", { props: { label: "item:/text" } }),
    system: node("Column", { props: { align: "center" } }, [text("item:/text", { tone: "muted", size: "caption" }), maybe("item:/at", lineTime), received]),
    notes: node("Column", { props: { align: "start" } }, [text("item:/who", { weight: "strong", size: "caption" }), notes]),
    bubble: node("Column", { props: { align: "item:/side" } }, [
      who,
      node("Card", { props: { tone: "item:/side", color: "item:/color" } }, [
        node("Switch", { on: "item:/sectioned", cases: { true: sections }, default: body }),
      ]),
      notes,
      received,
    ]),
  },
});

// A blocked member: its question, the screen of its program, the choices of a cursor list and the button to its tab.
const question = node("Card", { expose: `${EXPOSE}.question`, props: { tone: "warn" } }, [
  text("item:/title", { weight: "strong" }),
  text("item:/screen", { mono: true, wrap: "pre" }),
  node("ChoiceGroup", { expose: `${EXPOSE}.question.choice`, props: { options: "item:/choices" }, select: { command: `${EXPOSE}.question.answer`, params: { member: "item:/member" }, valueName: "choice" } }),
  node("Button", { props: { label: "item:/answer" }, press: { command: `${EXPOSE}.member.show`, params: { member: "item:/member" } } }),
]);

const messages = node("Column", { props: { scroll: "y", fill: true } }, [
  node("List", { id: "conversation", stick: "end", item: conversationRow }),
  node("List", { id: "waiting", item: node("ElapsedText", { props: { start: "item:/start", prefix: { format: "{text} · ", values: { text: "item:/text" } }, tone: "muted" } }) }),
  node("List", { id: "questions", item: question }),
  when({ ne: ["/follow/unseen", 0] }, node("Button", { expose: `${EXPOSE}.pill`, props: { label: "/follow/label", tone: "accent" }, press: { command: `${EXPOSE}.conversation.scroll.bottom`, params: {} } })),
]);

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

/** The tree of ui/room.json. */
export const ROOM_SPEC: Node = node("Column", { props: { fill: true } }, [header, messages, when({ eq: ["/header/transportShown", true] }, text("/header/transport", { size: "caption", tone: "muted" })), composer]);
