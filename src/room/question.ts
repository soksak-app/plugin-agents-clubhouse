// The question of a blocked member (docs/spec/room.md#questions). A program that stops at a question of its own, such as the
// folder-trust prompt of Claude Code, reports `blocked` in core.sessions. The room reads the screen of the session with
// core.session.read, the owner read of core, and shows the question under the conversation; its answer button makes the tab that
// shows the session active with core.layout.select. A question with a cursor list also shows its choices as buttons; a choice reads
// the screen again at that moment and types the keys only when the screen still shows it, because core publishes no event when the
// screen of a session changes (C112).
import { shownByOf, type SessionCommandPort } from "./session-channel";
import { showMemberTab } from "./layers-arrangement";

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

// A choice of the question: its index in the cursor list and its text.
export interface QuestionChoice {
  index: number;
  text: string;
}

// The question of a blocked member: the rows of its screen and the choices of its cursor list.
export interface MemberQuestion {
  rows: string[];
  choices: QuestionChoice[];
}

export interface QuestionReader {
  // Reads the question of the session from its screen.
  read(member: string, session: string): Promise<MemberQuestion>;
  // Answers the question with the choice of that text.
  answer(member: string, session: string, question: MemberQuestion, choice: string): Promise<{ member: string; choice: string }>;
}

// The reader of the questions of a room (C236). The session of a member is owned by the room tab and core refuses its screen to any
// other caller, so the room reads the question and its choices with core.session.read and answers with core.session.input itself; it
// does not ask agents.session.choices or agents.session.answer, whose read of an owned session core refuses.
export function createQuestionReader(port: SessionCommandPort): QuestionReader {
  return {
    async read(_member, session) {
      const rows = await readQuestion(port, session);
      return { rows, choices: questionChoices(rows).map(({ index, text }) => ({ index, text })) };
    },
    async answer(member, session, question, choice) {
      if (!question.choices.some((one) => one.text === choice)) {
        throw new Error(`member ${member}: the question of session ${session} shows no choice ${choice}`);
      }
      return answerQuestion(port, member, session, choice);
    },
  };
}
