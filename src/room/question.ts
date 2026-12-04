// The question of a blocked member (docs/spec/room.md#questions). A program that stops at a question of its own, such as the
// folder-trust prompt of Claude Code, reports `blocked` in core.sessions. The room reads the screen of the session with
// core.session.read, the owner read of core, and shows the question under the conversation; its answer button makes the tab that
// shows the session active with core.layout.select. A question with a cursor list also shows its choices as buttons; a choice reads
// the screen again at that moment and types the keys only when the screen still shows it, because core publishes no event when the
// screen of a session changes (C112).
import { shownByOf, type SessionCommandPort } from "./session-channel";

// The rows of a screen from the first to the last row with text, each without its trailing spaces.
export function questionRows(rows: readonly string[]): string[] {
  const trimmed = rows.map((row) => row.replace(/\s+$/u, ""));
  const first = trimmed.findIndex((row) => row !== "");
  if (first === -1) return [];
  let last = trimmed.length - 1;
  while (trimmed[last] === "") last -= 1;
  return trimmed.slice(first, last + 1);
}

// Reads the screen of the session and returns the rows of its question.
export async function readQuestion(port: SessionCommandPort, session: string): Promise<string[]> {
  const reply = await port.commands.execute("core.session.read", { session });
  const rows = reply?.rows;
  if (!Array.isArray(rows) || rows.some((row: unknown) => typeof row !== "string")) {
    throw new Error(`core.session.read rows of ${session} are not a list of texts`);
  }
  return questionRows(rows);
}

// Makes the tab that shows the session of the member active; a session that no tab shows is refused.
export async function showMember(
  port: SessionCommandPort,
  sessions: unknown,
  member: string,
  session: string,
): Promise<{ member: string; tab: string }> {
  const tab = shownByOf(sessions, session);
  if (tab === null) throw new Error(`member ${member}: no tab shows its session ${session}`);
  await port.commands.execute("core.layout.select", { tab });
  return { member, tab };
}

// The cursor marks of the selection lists of Claude Code (❯) and Codex (›), and the `>` of other programs.
const CURSOR = /^(\s*)[❯›>](\s+)(\S.*)$/u;

// The choices of a cursor list: the row of the cursor and the rows around it whose text starts in the same column after spaces only.
export function questionChoices(rows: readonly string[]): { index: number; text: string; current: boolean }[] {
  const at = rows.findIndex((row) => CURSOR.test(row));
  if (at === -1) return [];
  const match = CURSOR.exec(rows[at]!)!;
  const column = match[1]!.length + 1 + match[2]!.length;
  const option = (row: string | undefined): boolean =>
    row !== undefined && row.length > column && /^\s*$/u.test(row.slice(0, column)) && /\S/u.test(row[column]!);
  let first = at;
  while (option(rows[first - 1])) first -= 1;
  let last = at;
  while (option(rows[last + 1])) last += 1;
  return rows.slice(first, last + 1).map((row, index) => ({ index, text: row.slice(column).trim(), current: first + index === at }));
}

// Selects the choice in the question of the session: it reads the screen again, refuses a choice that the screen no longer shows,
// and types the arrow keys from the cursor to the choice and Enter with core.session.input.
export async function answerQuestion(
  port: SessionCommandPort,
  member: string,
  session: string,
  choice: string,
): Promise<{ member: string; choice: string }> {
  const choices = questionChoices(await readQuestion(port, session));
  const target = choices.find((one) => one.text === choice);
  const current = choices.find((one) => one.current);
  if (target === undefined || current === undefined) {
    throw new Error(`member ${member}: the question of session ${session} no longer shows the choice ${choice}`);
  }
  const steps = target.index - current.index;
  const text = (steps > 0 ? "\u001b[B".repeat(steps) : "\u001b[A".repeat(-steps)) + "\r";
  await port.commands.execute("core.session.input", { session, text });
  return { member, choice };
}

// The commands of the agents plugin that read and answer the cursor list of a session by its tab (docs/spec/room.md#questions). A view
// learns whether the exposure lists a command of a dependency only from the refusal of core, `view call <name> is not a declared
// command`, so the room runs agents.session.choices and keeps its own read of the screen when core refuses the name.
export const AGENTS_CHOICES = "agents.session.choices";
export const AGENTS_ANSWER = "agents.session.answer";

// Whether the error is the refusal of core for a command that the exposure does not list.
export function isUndeclared(error: unknown, name: string): boolean {
  return String((error as Error)?.message ?? error).includes(`${name} is not a declared command`);
}

// A choice of the question: its index in the cursor list and its text.
export interface QuestionChoice {
  index: number;
  text: string;
}

// The question of a blocked member. `via` is `agents` when the choices came from agents.session.choices, `screen` when the room read
// them from the screen, and `none` when agents refused the read, so the panel keeps only the answer in the tab.
export interface MemberQuestion {
  rows: string[];
  choices: QuestionChoice[];
  via: "agents" | "screen" | "none";
}

export interface QuestionReader {
  // Reads the question of the session; sessions is the value of core.sessions, which names the tab that shows the session.
  read(sessions: unknown, member: string, session: string): Promise<MemberQuestion>;
  // Answers the question with the choice of that text.
  answer(sessions: unknown, member: string, session: string, question: MemberQuestion, choice: string): Promise<{ member: string; choice: string }>;
}

function agentsChoices(reply: unknown): QuestionChoice[] {
  if (!Array.isArray(reply)) throw new Error(`${AGENTS_CHOICES} reply is not a list`);
  return reply.map((entry: unknown) => {
    const { index, text } = (entry ?? {}) as { index?: unknown; text?: unknown };
    if (!Number.isInteger(index) || typeof text !== "string" || text === "") {
      throw new Error(`${AGENTS_CHOICES} reply has a choice that is not {index, text}: ${JSON.stringify(entry)}`);
    }
    return { index: index as number, text };
  });
}

// The reader of the questions of a room. It remembers a refusal of agents.session.choices as undeclared for the life of the view,
// because the exposure of a window changes only with a new start of its workbench, which starts the view again.
export function createQuestionReader(port: SessionCommandPort, report: (text: string) => void): QuestionReader {
  let listed = true;
  return {
    async read(sessions, member, session) {
      const rows = await readQuestion(port, session);
      const screen = (): MemberQuestion => ({ rows, choices: questionChoices(rows).map(({ index, text }) => ({ index, text })), via: "screen" });
      const tab = shownByOf(sessions, session);
      if (!listed || tab === null) return screen();
      try {
        return { rows, choices: agentsChoices(await port.commands.execute(AGENTS_CHOICES, { tab })), via: "agents" };
      } catch (error) {
        if (isUndeclared(error, AGENTS_CHOICES)) {
          listed = false;
          return screen();
        }
        report(`member ${member}: ${String((error as Error)?.message ?? error)}`);
        return { rows, choices: [], via: "none" };
      }
    },
    async answer(sessions, member, session, question, choice) {
      if (question.via !== "agents") return answerQuestion(port, member, session, choice);
      const target = question.choices.find((one) => one.text === choice);
      if (target === undefined) throw new Error(`member ${member}: the question of session ${session} shows no choice ${choice}`);
      const tab = shownByOf(sessions, session);
      if (tab === null) throw new Error(`member ${member}: no tab shows its session ${session}`);
      await port.commands.execute(AGENTS_ANSWER, { tab, index: target.index, text: choice });
      return { member, choice };
    },
  };
}
