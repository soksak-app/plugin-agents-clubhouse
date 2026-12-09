// The surface spec of the room (core docs/spec/plugin-ui.md#surface-spec): the tree that core draws from the state and the lists of
// src/room/room-ui.ts. The build writes it to ui/room.json. Plain objects in the node shape of the protocol, as the builder of
// @soksak/plugin-api/ui-builder returns them; no state, no lifecycle and no DOM.

const EXPOSE = "soksak-plugin-agents-clubhouse";

type Node = { kind: string } & Record<string, unknown>;
const node = (kind: string, members: Record<string, unknown> = {}, children: Node[] = []): Node =>
  children.length > 0 ? { kind, ...members, children } : { kind, ...members };
const when = (test: unknown, child: Node): Node => ({ ...child, when: test });

// A member card of the header: initials, name and the state line, with the dot of its state.
const memberCard = node("roomMemberCard", {
  expose: `${EXPOSE}.tab`,
  props: { initials: "item:/initials", name: "item:/name", state: "item:/state", stateText: "item:/stateText", problem: "item:/problem" },
});

const header = node("Column", {}, [
  node("Row", {}, [
    node("controlsSelect", {
      expose: `${EXPOSE}.group`,
      props: { options: "/header/groups", now: "/header/group" },
      select: { command: `${EXPOSE}.group.assign`, params: {} },
    }),
    node("statusButton", { expose: `${EXPOSE}.fold`, props: { label: "/header/foldLabel" }, press: { command: `${EXPOSE}.members.fold`, params: { folded: "/header/folded" } } }),
  ]),
  when({ eq: ["/header/folded", false] }, node("List", { id: "members", props: { layout: "grid" }, item: memberCard })),
  node("statusBar", { props: { topLine: true } }, [node("statusText", { props: { text: "/header/transport" } })]),
]);

// A row of the conversation: a round divider, a room line, the notes of an open turn or a bubble with its sections.
const conversationRow = node("Switch", {
  on: "item:/kind",
  cases: {
    divider: node("roomRound", { props: { text: "item:/text" } }),
    system: node("roomSystemLine", { props: { text: "item:/text", at: "item:/at", received: "item:/received" } }),
    notes: node("roomBubble", { props: { owner: false, color: "item:/color", who: "item:/who", notes: "item:/notes" } }),
    bubble: node("roomBubble", {
      props: {
        owner: "item:/owner",
        color: "item:/color",
        who: "item:/who",
        at: "item:/at",
        elapsed: "item:/elapsed",
        text: "item:/text",
        sections: "item:/sections",
        notes: "item:/notes",
        received: "item:/received",
      },
    }),
  },
});

const question = node("roomQuestion", {
  expose: `${EXPOSE}.question`,
  props: { title: "item:/title", screen: "item:/screen", choices: "item:/choices", answer: "item:/answer" },
  press: { command: `${EXPOSE}.member.show`, params: { member: "item:/member" } },
  select: { command: `${EXPOSE}.question.answer`, params: { member: "item:/member" } },
});

const messages = node("Column", { props: { scroll: "end" } }, [
  node("List", { id: "conversation", virtual: {}, stick: "end", item: conversationRow }),
  node("List", { id: "waiting", item: node("roomWaitLine", { props: { text: "item:/text", key: "item:/key" } }) }),
  node("List", { id: "questions", item: question }),
  when({ ne: ["/follow/unseen", 0] }, node("roomPill", { expose: `${EXPOSE}.unseen`, props: { label: "/follow/label" }, press: { command: `${EXPOSE}.view.follow`, params: {} } })),
]);

const composer = node("Row", {}, [
  node("TextArea", {
    expose: `${EXPOSE}.input`,
    autoFocus: true,
    props: { hint: "/composer/hint", rows: 1, maxRows: 8, disabled: "/composer/disabled" },
    suggest: { list: "mentions", item: node("menuItem", { props: { label: "item:/name" } }), command: `${EXPOSE}.mention.insert` },
    commit: { command: `${EXPOSE}.message.send`, params: { mood: "/composer/mood" }, valueName: "text", on: ["enter"] },
  }),
  node("controlsSelect", {
    expose: `${EXPOSE}.mood`,
    props: { options: "/composer/moods", now: "/composer/mood", disabled: "/composer/disabled" },
    select: { command: `${EXPOSE}.mood.set`, params: {} },
  }),
  when({ eq: ["/composer/stopEnabled", true] }, node("statusButton", { expose: `${EXPOSE}.stop`, props: { label: "/composer/stopLabel" }, press: { command: `${EXPOSE}.message.stop`, params: {} } })),
  node("statusButton", { expose: `${EXPOSE}.send`, props: { label: "/composer/sendLabel" }, press: { command: `${EXPOSE}.message.send`, params: { mood: "/composer/mood" } } }),
]);

/** The tree of ui/room.json. */
export const ROOM_SPEC: Node = node("Column", { props: { fill: true } }, [header, messages, composer]);
