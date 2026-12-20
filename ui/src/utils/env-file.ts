export interface ParsedEnvEntry {
  key: string;
  value: string;
}

export interface ParsedEnvFile {
  entries: ParsedEnvEntry[];
  /** Human-readable problems for lines that could not be parsed. */
  errors: string[];
}

/** A validation problem anchored to a specific 1-based line number. */
export interface EnvFileIssue {
  line: number;
  message: string;
}

export interface ParsedEnvLines {
  entries: ParsedEnvEntry[];
  issues: EnvFileIssue[];
}

import {
  TRIPLE_DOUBLE,
  computeTripleQuoteContinuationLines,
  splitEnvLines,
} from "./env-triple-quote";

// Keep the browser grammar identical to the secrets endpoint.
const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A blank line or a comment, kept as written. */
interface EnvPlainNode {
  type: "plain";
  line: number;
  raw: string;
}

/** One `KEY=value`. A quoted value may run over several lines. */
interface EnvEntryNode {
  type: "entry";
  /** The 1-based line the key is on. */
  line: number;
  /** The line the value ends on. Equal to `line` for a one-line value. */
  endLine: number;
  key: string;
  /** Everything up to and including `=`, e.g. `export KEY=`. */
  prefix: string;
  value: string;
  /** A `# comment` after the value, or null. */
  comment: string | null;
  /** Where the closing quote ends on `endLine`, or null when unquoted. */
  endColumn: number | null;
  /** True when delimited by triple double quotes (`"""`). */
  tripleQuote?: boolean;
}

/** Text that can't be read as an entry. */
interface EnvInvalidNode {
  type: "invalid";
  line: number;
  endLine: number;
  /** The line the problem is reported on. */
  issueLine: number;
  message: string;
  /** The key, when the line got far enough to name a valid one. */
  key: string | null;
  /** Everything up to and including `=`, when the line has one. */
  prefix: string | null;
  /** The first line as written. */
  raw: string;
  /** Where the closing quote ends on `endLine`, when there is one. */
  endColumn: number | null;
}

export type EnvNode = EnvPlainNode | EnvEntryNode | EnvInvalidNode;

/** What a backslash escape stands for inside double quotes. */
function unescape(ch: string): string {
  switch (ch) {
    case "n":
      return "\n";
    case "r":
      return "\r";
    case "t":
      return "\t";
    case '"':
    case "\\":
      return ch;
    default:
      // Not an escape: the backslash stays.
      return `\\${ch}`;
  }
}

/**
 * Reads one line of a quoted value, starting just inside the opening quote
 * or at the start of a later line. `end` is the index just past the closing
 * quote, or -1 when the value runs on to the next line. Single quotes take
 * the text as it is. Double quotes read escapes one character at a time, so
 * `\\n` is a backslash and an `n`, never a line break.
 */
export function readQuotedLine(
  text: string,
  quote: string,
): { value: string; end: number } {
  if (quote === "'") {
    const close = text.indexOf("'");
    return close === -1
      ? { value: text, end: -1 }
      : { value: text.slice(0, close), end: close + 1 };
  }
  let value = "";
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (ch === '"') return { value, end: index + 1 };
    if (ch !== "\\") {
      value += ch;
      continue;
    }
    const next = text[index + 1];
    if (next === undefined) {
      // A backslash that ends the line stays, and so does the line break.
      value += "\\";
      break;
    }
    value += unescape(next);
    index++;
  }
  return { value, end: -1 };
}

/**
 * Splits `.env` content into nodes that together cover every line, in
 * order. A value in single or double quotes may contain line breaks, so one
 * entry can span several lines. A quote that is never closed is reported on
 * its own line and reading goes on from the next one, so one slip doesn't
 * hide the rest of the file.
 */
export function scanEnvFile(content: string): EnvNode[] {
  const lines = content.split(/\r?\n/);
  const nodes: EnvNode[] = [];

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    const line = index + 1;
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      nodes.push({ type: "plain", line, raw });
      continue;
    }

    const separator = trimmed.indexOf("=");
    const prefix = separator > 0 ? trimmed.slice(0, separator + 1) : null;
    const invalid = (
      message: string,
      key: string | null = null,
      endLine = line,
      endColumn: number | null = null,
    ): EnvInvalidNode => ({
      type: "invalid",
      line,
      endLine,
      issueLine: endLine,
      message,
      key,
      prefix,
      raw,
      endColumn,
    });

    const withoutExport = trimmed.startsWith("export ")
      ? trimmed.slice(7).trim()
      : trimmed;
    const keyEnd = withoutExport.indexOf("=");
    if (prefix === null || keyEnd <= 0) {
      nodes.push(invalid("expected KEY=value."));
      continue;
    }
    const key = withoutExport.slice(0, keyEnd).trim();
    if (!KEY_PATTERN.test(key)) {
      nodes.push(invalid(`invalid key "${key}".`));
      continue;
    }

    const rawValue = withoutExport.slice(keyEnd + 1).trim();
    if (rawValue.startsWith(TRIPLE_DOUBLE)) {
      const open = raw.indexOf(TRIPLE_DOUBLE, raw.indexOf("=") + 1);
      const body = raw.slice(open + TRIPLE_DOUBLE.length);
      if (body.trimEnd().endsWith(TRIPLE_DOUBLE)) {
        const trimmedBody = body.trimEnd();
        const value = trimmedBody.slice(0, -TRIPLE_DOUBLE.length);
        nodes.push({
          type: "entry",
          line,
          endLine: line,
          key,
          prefix,
          value,
          comment: null,
          endColumn: open + TRIPLE_DOUBLE.length + trimmedBody.length,
          tripleQuote: true,
        });
        continue;
      }
      let value = body;
      let last = index + 1;
      let closed = false;
      while (last < lines.length) {
        const cur = lines[last];
        const trimmedEnd = cur.trimEnd();
        if (trimmedEnd.endsWith(TRIPLE_DOUBLE)) {
          const part = trimmedEnd.slice(0, -TRIPLE_DOUBLE.length);
          if (part !== "") {
            if (value !== "") value += "\n";
            value += part;
          }
          nodes.push({
            type: "entry",
            line,
            endLine: last + 1,
            key,
            prefix,
            value,
            comment: null,
            endColumn: trimmedEnd.length,
            tripleQuote: true,
          });
          index = last;
          closed = true;
          break;
        }
        if (value !== "") value += "\n";
        value += cur;
        last++;
      }
      if (!closed) {
        nodes.push(invalid("unterminated triple double quote", key));
      }
      continue;
    }

    const quote = rawValue[0];
    if (quote !== '"' && quote !== "'") {
      // Strip an inline comment that follows an unquoted value.
      const hashIndex = rawValue.indexOf(" #");
      const value = (
        hashIndex === -1 ? rawValue : rawValue.slice(0, hashIndex)
      ).trim();
      if (value.startsWith("#")) {
        nodes.push(invalid(`key "${key}" has no value.`, key));
        continue;
      }
      nodes.push({
        type: "entry",
        line,
        endLine: line,
        key,
        prefix,
        value,
        comment: hashIndex === -1 ? null : rawValue.slice(hashIndex).trim(),
        endColumn: null,
      });
      continue;
    }

    // Only whitespace sits between `=` and the opening quote.
    const open = raw.indexOf(quote, raw.indexOf("=") + 1);
    let value = "";
    let last = index;
    let text = raw.slice(open + 1);
    let offset = open + 1;
    let end = -1;
    for (;;) {
      const read = readQuotedLine(text, quote);
      value += read.value;
      if (read.end !== -1) {
        end = offset + read.end;
        break;
      }
      last++;
      if (last >= lines.length) break;
      value += "\n";
      text = lines[last];
      offset = 0;
    }
    if (end === -1) {
      nodes.push(invalid("this quote is never closed.", key));
      continue;
    }
    const after = lines[last].slice(end).trim();
    if (after !== "" && !after.startsWith("#")) {
      // The usual cause: JSON pasted between double quotes.
      const message =
        quote === '"'
          ? "text after the closing quote. Wrap a value that has double quotes in single quotes."
          : "text after the closing quote.";
      nodes.push(invalid(message, key, last + 1, end));
    } else {
      nodes.push({
        type: "entry",
        line,
        endLine: last + 1,
        key,
        prefix,
        value,
        comment: after === "" ? null : after,
        endColumn: end,
      });
    }
    index = last;
  }

  return nodes;
}

/**
 * Parses `.env` content into entries plus per-line validation issues.
 *
 * Deliberately strict and dependency-free: handles blank lines, `#`
 * comments, an optional `export ` prefix, single- and double-quoted values
 * that may run over several lines, triple-quoted multiline blocks (`KEY="""`
 * … `"""`), and a trailing `# comment`. Values are returned to callers that
 * need them (import submit, the editor buffer) but UI previews must use
 * {@link summarizeEnvEntries} so plaintext never renders.
 */
export function parseEnvFileLines(content: string): ParsedEnvLines {
  const entries: ParsedEnvEntry[] = [];
  const issues: EnvFileIssue[] = [];
  const seen = new Set<string>();
  const lines = splitEnvLines(content);

  for (const node of scanEnvFile(content)) {
    if (node.type === "plain") continue;
    if (node.type === "invalid") {
      issues.push({ line: node.issueLine, message: node.message });
      continue;
    }
    if (seen.has(node.key)) {
      issues.push({ line: node.line, message: `duplicate key "${node.key}".` });
      continue;
    }
    seen.add(node.key);
    entries.push({ key: node.key, value: node.value });
  }

  const continuation = computeTripleQuoteContinuationLines(lines);
  const filteredIssues = issues.filter(
    (issue) => !continuation.has(issue.line - 1),
  );

  return { entries, issues: filteredIssues };
}

/**
 * Parses `.env`-formatted content locally in the browser. A thin wrapper
 * over {@link parseEnvFileLines} that flattens the per-line issues into
 * human-readable strings.
 */
export function parseEnvFile(content: string): ParsedEnvFile {
  const { entries, issues } = parseEnvFileLines(content);
  return {
    entries,
    errors: issues.map((issue) => `Line ${issue.line}: ${issue.message}`),
  };
}

/** A value that needs no quotes. */
const BARE_VALUE = /^[A-Za-z0-9_@/+=.,:%~-]*$/;

/**
 * Quotes a value for an exported `.env` file when it contains risky
 * characters. Always one line, with line breaks written as `\n`, because
 * that is what most tools that read `.env` files expect.
 */
function serializeValue(value: string): string {
  if (BARE_VALUE.test(value)) return value;
  return `"${value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")}"`;
}

/**
 * Quotes a value for the `.env` editor, where it should read the way it was
 * pasted. Line breaks stay real line breaks. A value with double quotes or
 * backslashes goes in single quotes, which take the text as it is, so JSON
 * shows without a backslash before every quote. Anything single quotes
 * can't hold goes in double quotes with escapes.
 */
function serializeEditorValue(value: string): string {
  if (BARE_VALUE.test(value)) return value;
  if (/["\\]/.test(value) && !/['\r\t]/.test(value)) return `'${value}'`;
  return `"${value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")}"`;
}

/** Serializes entries back into `.env` format for export downloads. */
export function serializeEnvFile(entries: ParsedEnvEntry[]): string {
  return (
    entries
      .map((entry) => `${entry.key}=${serializeValue(entry.value)}`)
      .join("\n") + (entries.length > 0 ? "\n" : "")
  );
}

/** Safe import preview: key names and counts, never values. */
export function summarizeEnvEntries(entries: ParsedEnvEntry[]): {
  count: number;
  keys: string[];
} {
  return { count: entries.length, keys: entries.map((entry) => entry.key) };
}

/**
 * Builds the persistable layout from edited `.env` content: comments, blank
 * lines, key ordering, and `export` prefixes are preserved while every
 * value is stripped, so no plaintext is ever stored. A value that runs over
 * several lines leaves one `KEY=` slot. A value's inline comment is moved
 * onto its own line above the key, because a bare `KEY= # comment` slot
 * would not re-parse as a valid empty value.
 */
export function stripLayoutValues(content: string): string {
  const out: string[] = [];
  for (const node of scanEnvFile(content)) {
    if (node.type === "plain") {
      out.push(node.raw);
    } else if (node.type === "entry") {
      if (node.comment !== null) out.push(node.comment);
      out.push(node.prefix);
    } else {
      // A line with no `=` is kept as-is (it blocks saving anyway).
      out.push(node.prefix ?? node.raw);
    }
  }
  return out.join("\n");
}

/**
 * Fills a stored layout with plaintext values for an editor session: every
 * `KEY=` slot in the layout receives its value re-serialized in place, keys
 * without a layout slot are appended at the end, and comments/blank lines
 * are untouched. Layout lines never carry values (see
 * {@link stripLayoutValues}), so simple slot substitution is safe. A value
 * with line breaks is written over several lines.
 */
export function mergeLayoutValues(
  layout: string | null,
  entries: ParsedEnvEntry[],
): string {
  const values = new Map(entries.map((entry) => [entry.key, entry.value]));
  const out: string[] = [];
  const placed = new Set<string>();
  for (const line of layout ? layout.split(/\r?\n/) : []) {
    const trimmed = line.trim();
    let replaced = false;
    if (trimmed !== "" && !trimmed.startsWith("#")) {
      const withoutExport = trimmed.startsWith("export ")
        ? trimmed.slice(7).trim()
        : trimmed;
      const separator = withoutExport.indexOf("=");
      if (separator > 0) {
        const key = withoutExport.slice(0, separator).trim();
        const value = values.get(key);
        if (value !== undefined) {
          placed.add(key);
          const exportPrefix = trimmed.startsWith("export ") ? "export " : "";
          out.push(`${exportPrefix}${key}=${serializeEditorValue(value)}`);
          replaced = true;
        }
      }
    }
    if (!replaced) out.push(line);
  }
  const trailingBlank = out.length > 0 && out[out.length - 1] === "";
  if (trailingBlank) out.pop();
  for (const entry of entries) {
    if (!placed.has(entry.key)) {
      out.push(`${entry.key}=${serializeEditorValue(entry.value)}`);
    }
  }
  if (trailingBlank) out.push("");
  return out.join("\n");
}

/** The key a layout line assigns, or null for comments and junk. */
function lineKey(line: string): string | null {
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.startsWith("#")) return null;
  const withoutExport = trimmed.startsWith("export ")
    ? trimmed.slice(7).trim()
    : trimmed;
  const separator = withoutExport.indexOf("=");
  return separator > 0 ? withoutExport.slice(0, separator).trim() : null;
}

/**
 * Removes the slots of `keys` from a stored layout. The `.env` editor
 * leaves file secrets out, so a key that used to be plain text must not
 * come back as an empty `KEY=` line once it holds a file.
 */
export function dropLayoutKeys(
  layout: string | null,
  keys: Iterable<string>,
): string | null {
  if (layout === null) return null;
  const dropped = new Set(keys);
  if (dropped.size === 0) return layout;
  return layout
    .split(/\r?\n/)
    .filter((line) => {
      const key = lineKey(line);
      return key === null || !dropped.has(key);
    })
    .join("\n");
}

/**
 * One issue per entry that assigns one of `keys`, worded by `describe`. A
 * line inside a value that runs over several lines is never an entry.
 */
export function issuesForKeys(
  content: string,
  keys: Iterable<string>,
  describe: (key: string) => string,
): EnvFileIssue[] {
  const flagged = new Set(keys);
  if (flagged.size === 0) return [];
  const issues: EnvFileIssue[] = [];
  for (const node of scanEnvFile(content)) {
    if (node.type === "plain" || node.key === null) continue;
    if (flagged.has(node.key))
      issues.push({ line: node.line, message: describe(node.key) });
  }
  return issues;
}
