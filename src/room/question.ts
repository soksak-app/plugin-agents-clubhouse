// The question of a blocked member (docs/spec/room.md#questions, C206). A program that stops at a question of its own, such as the
// folder-trust prompt of Claude Code, reports `blocked` in core.sessions. The agents service owns the member session, so the room reads
// the question with agents.session.meta {tab}, whose `wait` holds the question box that the screen of the tab shows, and answers a choice
// with agents.session.respond {tab, action: "choose", index, text, expect}, by the tab that shows the session in core.sessions. The room
// types no key and reads no screen itself; its answer button makes the tab that shows the session active with core.layout.select.
import { shownByOf, type SessionCommandPort } from "./session-channel";
import { showMemberTab } from "./layers-arrangement";

// Makes the tab that shows the session of the member active; a session that no tab shows is refused. grid is the value of core.grid: a tab
// that it marks with `layer` true is a layer of core F1980, which the press shows with core.layer.show (C211, docs/spec/room.md#layers).
export async function showMember(
  port: SessionCommandPort,
  sessions: unknown,
  member: string,
  session: string,
  grid: unknown = null,
): Promise<{ member: string; tab: string }> {
  const tab = shownByOf(sessions, session);
  if (tab === null) throw new Error(`member ${member}: no tab shows its session ${session}`);
  await showMemberTab(port, grid, tab);
  return { member, tab };
}

export const AGENTS_META = "agents.session.meta";
export const AGENTS_RESPOND = "agents.session.respond";

// A choice of the question: its index in the box and its text.
export interface QuestionChoice {
  index: number;
  text: string;
}

// The question of a blocked member: the rows of its box, its choices, and the title and question that agents drew, which the answer
// passes as `expect` so agents refuses another question.
export interface MemberQuestion {
  rows: string[];
  choices: QuestionChoice[];
  expect: { title: string | null; question: string | null } | null;
}

export interface QuestionReader {
  // Reads the question of the session; sessions is the value of core.sessions, which names the tab that shows the session.
  read(sessions: unknown, member: string, session: string): Promise<MemberQuestion>;
  // Answers the question with the choice of that text.
  answer(sessions: unknown, member: string, session: string, choice: string): Promise<{ member: string; choice: string }>;
}

const nullableText = (value: unknown): value is string | null => value === null || typeof value === "string";

// The question of a value of agents.session.meta: its `wait` box, or no question for a wait of null.
export function metaQuestion(reply: unknown): MemberQuestion {
  if (reply === null || typeof reply !== "object") throw new Error(`${AGENTS_META} reply is not an object`);
  const wait = (reply as { wait?: unknown }).wait;
  if (wait === null || wait === undefined) return { rows: [], choices: [], expect: null };
  const { title, question, lines, choices } = wait as { title?: unknown; question?: unknown; lines?: unknown; choices?: unknown };
  if (!nullableText(title) || !nullableText(question)) throw new Error(`${AGENTS_META} wait has no title and question texts or nulls`);
  if (!Array.isArray(lines) || lines.some((line) => typeof line !== "string")) throw new Error(`${AGENTS_META} wait lines are not a list of texts`);
  if (!Array.isArray(choices)) throw new Error(`${AGENTS_META} wait choices are not a list`);
  return {
    rows: [...lines],
    choices: choices.map((entry: unknown) => {
      const { index, text } = (entry ?? {}) as { index?: unknown; text?: unknown };
      if (!Number.isInteger(index) || typeof text !== "string" || text === "") {
        throw new Error(`${AGENTS_META} wait has a choice that is not {index, text}: ${JSON.stringify(entry)}`);
      }
      return { index: index as number, text };
    }),
    expect: { title, question },
  };
}

// The reader of the questions of a room. A session that no tab shows has no question to read, because agents reads by the tab.
export function createQuestionReader(port: SessionCommandPort): QuestionReader {
  const tabOf = (sessions: unknown, member: string, session: string): string => {
    const tab = shownByOf(sessions, session);
    if (tab === null) throw new Error(`member ${member}: no tab shows its session ${session}`);
    return tab;
  };
  const read = async (sessions: unknown, member: string, session: string): Promise<MemberQuestion> =>
    metaQuestion(await port.commands.execute(AGENTS_META, { tab: tabOf(sessions, member, session) }));
  return {
    read,
    // The answer reads the question again, so a choice is judged on the box that the screen shows now.
    async answer(sessions, member, session, choice) {
      const tab = tabOf(sessions, member, session);
      const current = metaQuestion(await port.commands.execute(AGENTS_META, { tab }));
      const target = current.choices.find((one) => one.text === choice);
      if (target === undefined || current.expect === null) {
        throw new Error(`member ${member}: the question of session ${session} shows no choice ${choice}`);
      }
      await port.commands.execute(AGENTS_RESPOND, { tab, action: "choose", index: target.index, text: choice, expect: current.expect });
      return { member, choice };
    },
  };
}
