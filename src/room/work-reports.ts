// The work reports and the path claims of the members (docs/spec/room.md#work-reports). A member reports, claims and releases with the
// member key that its key line gave it, which names the member, and its turn goes on (C221). The key is a measure until core gives a
// command the session of its caller (core F1999); it proves nothing that the token of a turn proved more, and nothing else of the room
// depends on it. Each report, claim and release is a record line of the member,
// `(report) <text>` or with its progress `(report <done>/<total>) <text>` (C204), `(claim) <paths>` or `(release) <paths>`, which each other member reads in its next line
// (docs/spec/room.md#conversation-first). The room decides each claim at once in the handler, which runs to its end before another
// handler, so two overlapping claims never both succeed. The claims of a member are released when its turn ends, when no typed line of it
// waits any more (docs/spec/room.md#replies).
import { checkEntryText } from "./record-file";
import type { RoomRecord } from "./room-record";

export const REPORT_COMMAND = "soksak-plugin-agents-clubhouse.report";
export const CLAIM_COMMAND = "soksak-plugin-agents-clubhouse.claim";
export const RELEASE_COMMAND = "soksak-plugin-agents-clubhouse.release";

// The preface of a line into the turn of a member that holds an owner line, which the owner sent during the relay
// (docs/spec/room.md#owner-follow-up).
export const OWNER_INJECT_TEXT = "[@clubhouse] 방장의 새 지시야. 하던 작업에 반영하고 다음 답에서 답해.";

export interface WorkMember {
  id: string;
  session: string;
}

export interface WorkPorts {
  // The member of a member key; it throws the refusal of any other value.
  memberOf(key: unknown): string;
}

export interface WorkReports {
  reportCommand(params: unknown): { member: string };
  claim(params: unknown): { member: string; paths: string[] };
  release(params: unknown): { member: string; paths: string[] };
  // Releases the claims of a member whose turn ended.
  ended(member: string): void;
  // The claimed paths and their members.
  claims(): { path: string; member: string }[];
}

const overlaps = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

function pathsOf(params: unknown): string[] {
  const paths = (params as { paths?: unknown } | null)?.paths;
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every((path) => typeof path === "string" && path.trim() !== "")) {
    throw new Error(`paths must be a non-empty array of non-empty strings, got ${JSON.stringify(paths)}`);
  }
  return [...new Set(paths.map((path: string) => path.trim().replace(/\/+$/, "")))];
}

export function createWorkReports(ports: WorkPorts, record: RoomRecord): WorkReports {
  const claimed = new Map<string, { member: string }>();
  // An entry of a work command holds at most ENTRY_SCALARS Unicode scalar values, refused before the room appends it (C252).
  const appendChecked = (command: string, member: string, line: string): void => {
    checkEntryText(command, line);
    record.append(member, line);
  };
  const releaseOf = (member: string, paths: string[]): void => {
    const line = `(release) ${paths.join(", ")}`;
    checkEntryText("release", line);
    for (const path of paths) claimed.delete(path);
    record.append(member, line);
  };
  const memberOf = (params: unknown): string => ports.memberOf((params as { key?: unknown } | null)?.key);
  return {
    reportCommand(params) {
      const member = memberOf(params);
      const text = (params as { text?: unknown }).text;
      if (typeof text !== "string" || text.trim() === "") throw new Error(`text must be a non-empty string, got ${JSON.stringify(text)}`);
      // The room sees no file write, so it checks the paths that a report names: each must lie in a claim of the reporter.
      const named = (params as { paths?: unknown }).paths === undefined ? [] : pathsOf(params);
      const covered = (path: string): boolean =>
        [...claimed].some(([held, owner]) => owner.member === member && (path === held || path.startsWith(`${held}/`)));
      const unclaimed = named.filter((path) => !covered(path));
      if (unclaimed.length > 0) throw new Error(`paths ${unclaimed.join(", ")} are not claimed by ${member}`);
      // The progress of the report, both or neither of done and total (C204).
      const { done, total } = params as { done?: unknown; total?: unknown };
      let progress = "";
      if (done !== undefined || total !== undefined) {
        if (!Number.isInteger(done) || !Number.isInteger(total) || (done as number) < 0 || (total as number) < 1 || (done as number) > (total as number)) {
          throw new Error(`done and total must be integers with 0 <= done <= total and total >= 1, got ${JSON.stringify(done)} and ${JSON.stringify(total)}`);
        }
        progress = ` ${done}/${total}`;
      }
      appendChecked("report", member, `(report${progress}) ${text}${named.length > 0 ? ` [${named.join(", ")}]` : ""}`);
      return { member };
    },
    claim(params) {
      const member = memberOf(params);
      const paths = pathsOf(params);
      for (const path of paths) {
        for (const [held, owner] of claimed) {
          if (owner.member !== member && overlaps(path, held)) throw new Error(`paths ${path} are claimed by ${owner.member}`);
        }
      }
      const line = `(claim) ${paths.join(", ")}`;
      checkEntryText("claim", line);
      for (const path of paths) claimed.set(path, { member });
      record.append(member, line);
      return { member, paths };
    },
    release(params) {
      const member = memberOf(params);
      const paths = pathsOf(params);
      for (const path of paths) {
        if (claimed.get(path)?.member !== member) throw new Error(`path ${path} is not claimed by ${member}`);
      }
      releaseOf(member, paths);
      return { member, paths };
    },
    ended(member) {
      const paths = [...claimed].filter(([, owner]) => owner.member === member).map(([path]) => path);
      if (paths.length > 0) releaseOf(member, paths);
    },
    claims: () => [...claimed].map(([path, owner]) => ({ path, member: owner.member })),
  };
}
