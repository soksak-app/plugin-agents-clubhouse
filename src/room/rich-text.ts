// The RichText blocks of a room message (core generic kind RichText, props `blocks`): a paragraph per group of lines, an item per
// `- ` line, a code block per fenced block; inside a paragraph or an item, inline code spans and member mentions are runs of their
// own. Quote lines that start with `>` stay plain text, as they hold no mention (src/room/mention.ts).

import { mentionRanges } from "./mention";

export interface RichRun {
  text: string;
  code?: boolean;
  mention?: boolean;
}

export interface RichBlock {
  block: "paragraph" | "item" | "code";
  runs: RichRun[];
}

// The runs of a line: inline code spans and, outside them, mentions of `names`.
function lineRuns(line: string, names: string[]): RichRun[] {
  if (/^\s*>/.test(line)) return [{ text: line }];
  const runs: RichRun[] = [];
  const plain = (text: string): void => {
    let at = 0;
    for (const range of mentionRanges(text, names)) {
      if (range.start > at) runs.push({ text: text.slice(at, range.start) });
      runs.push({ text: text.slice(range.start, range.end), mention: true });
      at = range.end;
    }
    if (at < text.length) runs.push({ text: text.slice(at) });
  };
  let at = 0;
  for (const match of line.matchAll(/`([^`]*)`/g)) {
    plain(line.slice(at, match.index));
    runs.push({ text: match[1], code: true });
    at = (match.index ?? 0) + match[0].length;
  }
  plain(line.slice(at));
  return runs;
}

// The runs of lines joined by newlines: neighbouring plain runs merge.
function joinedRuns(lines: string[], names: string[]): RichRun[] {
  const runs: RichRun[] = [];
  lines.forEach((line, index) => {
    const parts = lineRuns(line, names);
    if (index > 0) parts.unshift({ text: "\n" });
    for (const run of parts) {
      const last = runs[runs.length - 1];
      if (last && !last.code && !last.mention && !run.code && !run.mention) last.text += run.text;
      else runs.push({ ...run });
    }
  });
  return runs;
}

/** The blocks of `text` with mentions of `names`, the member names and identifiers and `all` and `owner`, compared without case. */
export function richBlocks(text: string, names: readonly string[]): RichBlock[] {
  const lower = names.map((name) => name.toLowerCase());
  const blocks: RichBlock[] = [];
  let paragraph: string[] = [];
  let code: string[] | null = null;
  const flush = (): void => {
    if (paragraph.length > 0) blocks.push({ block: "paragraph", runs: joinedRuns(paragraph, lower) });
    paragraph = [];
  };
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (code === null) {
        flush();
        code = [];
      } else {
        blocks.push({ block: "code", runs: [{ text: code.join("\n") }] });
        code = null;
      }
    } else if (code !== null) code.push(line);
    else if (line.trim() === "") flush();
    else if (/^\s*- /.test(line)) {
      flush();
      blocks.push({ block: "item", runs: joinedRuns([line.replace(/^\s*- /, "")], lower) });
    } else paragraph.push(line);
  }
  if (code !== null) blocks.push({ block: "code", runs: [{ text: code.join("\n") }] });
  flush();
  return blocks;
}
