/**
 * Line tokenizer for the `.env` editor's highlight overlay.
 *
 * Pure presentation: tokens must concatenate back to the exact line text so
 * the overlay stays pixel-aligned with the transparent textarea above it.
 * Authoritative validation comes from `parseEnvFileLines`. Malformed lines
 * here merely collapse into a single "error" token.
 */
import { readQuotedLine, scanEnvFile } from "./env-file";

import {
  TRIPLE_DOUBLE,
} from "./env-triple-quote";

export type EnvTokenType =
  | "plain"
  | "comment"
  | "export"
  | "key"
  | "equals"
  | "value"
  | "quote"
  | "error";

export interface EnvToken {
  text: string;
  type: EnvTokenType;
}

const KEY_START = /^[A-Za-z_]/;
const KEY_CHARS = /^[A-Za-z0-9_]*/;
const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

function whitespace(line: string, start: number): EnvToken | null {
  const match = /^\s+/.exec(line.slice(start));
  return match ? { text: match[0], type: "plain" } : null;
}

/** Tokenizes a line inside an open `KEY="""` … `"""` block. */
function highlightTripleContinuationLine(line: string): EnvToken[] {
  const trimmedEnd = line.trimEnd();
  if (!trimmedEnd.endsWith(TRIPLE_DOUBLE)) {
    if (line === "") {
      return [];
    }
    return [{ text: line, type: "value" }];
  }
  const part = trimmedEnd.slice(0, -TRIPLE_DOUBLE.length);
  const valueEnd = line.length - (trimmedEnd.length - part.length);
  const tokens: EnvToken[] = [];
  if (valueEnd > 0) {
    tokens.push({ text: line.slice(0, valueEnd), type: "value" });
  }
  const closer = line.slice(valueEnd);
  if (closer) {
    tokens.push({ text: closer, type: "quote" });
  } else {
    tokens.push({ text: line, type: "quote" });
  }
  return tokens;
}

/** Tokenizes a value part: quoted spans, plain text, and trailing comments. */
function tokenizeValue(rawValue: string): EnvToken[] {
  const tokens: EnvToken[] = [];
  const leading = /^\s*/.exec(rawValue)?.[0] ?? "";
  if (leading) tokens.push({ text: leading, type: "plain" });
  const rest = rawValue.slice(leading.length);
  if (rest === "") return tokens;

  if (rest.startsWith(TRIPLE_DOUBLE)) {
    const body = rest.slice(TRIPLE_DOUBLE.length);
    if (body.endsWith(TRIPLE_DOUBLE)) {
      tokens.push({ text: rest, type: "quote" });
      return tokens;
    }
    tokens.push({ text: leading + TRIPLE_DOUBLE, type: "quote" });
    if (body) {
      tokens.push({ text: body, type: "value" });
    }
    return tokens;
  }

  const quote = rest[0];
  if (quote === '"' || quote === "'") {
    // Close the quote where the parser does, so a quote inside a trailing
    // comment never counts as the closing one.
    const read = readQuotedLine(rest.slice(1), quote);
    const trailing = read.end === -1 ? "" : rest.slice(read.end + 1);
    const after = trailing.trimStart();
    if (read.end !== -1 && (after === "" || after.startsWith("#"))) {
      tokens.push({ text: rest.slice(0, read.end + 1), type: "quote" });
      if (trailing !== "") {
        tokens.push({
          text: trailing,
          type: after === "" ? "plain" : "comment",
        });
      }
      return tokens;
    }
    // An unclosed quote, or text after the closing one: the parser refuses
    // the line, so the whole value is flagged.
    tokens.push({ text: rest, type: "error" });
    return tokens;
  }

  const hashIndex = rest.indexOf(" #");
  if (hashIndex === -1) {
    tokens.push({ text: rest, type: "value" });
    return tokens;
  }
  if (hashIndex > 0)
    tokens.push({ text: rest.slice(0, hashIndex), type: "value" });
  tokens.push({ text: rest.slice(hashIndex), type: "comment" });
  return tokens;
}

/**
 * Tokenizes a single `.env` line. Blank lines yield an empty token list.
 * Multiline `"""` continuations must go through {@link highlightEnvContent}.
 */
export function highlightEnvLine(line: string): EnvToken[] {
  const trimmed = line.trim();
  if (trimmed === "") return line === "" ? [] : [{ text: line, type: "plain" }];
  if (trimmed.startsWith("#")) return [{ text: line, type: "comment" }];

  const tokens: EnvToken[] = [];
  let index = 0;
  const leading = whitespace(line, 0);
  if (leading) {
    tokens.push(leading);
    index = leading.text.length;
  }
  if (line.startsWith("export ", index)) {
    tokens.push({ text: "export ", type: "export" });
    index += 7;
  }
  if (!KEY_START.test(line[index] ?? "")) {
    tokens.push({ text: line.slice(index), type: "error" });
    return tokens;
  }
  const key = KEY_CHARS.exec(line.slice(index))?.[0] ?? "";
  if (!KEY_PATTERN.test(key)) {
    tokens.push({ text: line.slice(index), type: "error" });
    return tokens;
  }
  tokens.push({ text: key, type: "key" });
  index += key.length;
  const gap = whitespace(line, index);
  if (gap) {
    tokens.push(gap);
    index += gap.text.length;
  }
  if (line[index] !== "=") {
    return [{ text: line, type: "error" }];
  }
  tokens.push({ text: "=", type: "equals" });
  tokens.push(...tokenizeValue(line.slice(index + 1)));
  return tokens;
}

/** A whole line inside a quoted value. */
function quotedLine(line: string): EnvToken[] {
  return line === "" ? [] : [{ text: line, type: "quote" }];
}

/** The line a multi-line value opens on: the key, then the quoted start. */
function openingLine(line: string): EnvToken[] {
  const equals = line.indexOf("=") + 1;
  const tokens = highlightEnvLine(line.slice(0, equals));
  const rest = line.slice(equals);
  const leading = /^\s*/.exec(rest)?.[0] ?? "";
  if (leading) tokens.push({ text: leading, type: "plain" });
  tokens.push({ text: rest.slice(leading.length), type: "quote" });
  return tokens;
}

/** The line a multi-line value closes on, and whatever follows the quote. */
function closingLine(
  line: string,
  endColumn: number,
  invalid: boolean,
): EnvToken[] {
  const tokens: EnvToken[] = [
    { text: line.slice(0, endColumn), type: "quote" },
  ];
  const trailing = line.slice(endColumn);
  if (trailing === "") return tokens;
  const type = invalid
    ? "error"
    : trailing.trimStart().startsWith("#")
      ? "comment"
      : "plain";
  tokens.push({ text: trailing, type });
  return tokens;
}

/**
 * Tokenizes full `.env` content into one token list per line. A quoted
 * value that runs over several lines is colored as a value on every line
 * it covers. Triple-quoted blocks render body lines as `value` and delimiters
 * as `quote`.
 */
export function highlightEnvContent(content: string): EnvToken[][] {
  const lines = content.split("\n");
  const tokens: EnvToken[][] = [];
  for (const node of scanEnvFile(content)) {
    const first = node.line - 1;
    if (node.type === "plain" || node.endLine === node.line) {
      tokens.push(highlightEnvLine(lines[first]));
      continue;
    }
    const last = node.endLine - 1;
    if (node.type === "entry" && node.tripleQuote) {
      tokens.push(highlightEnvLine(lines[first]));
      for (let index = first + 1; index <= last; index++)
        tokens.push(highlightTripleContinuationLine(lines[index]));
      continue;
    }
    tokens.push(openingLine(lines[first]));
    for (let index = first + 1; index < last; index++)
      tokens.push(quotedLine(lines[index]));
    tokens.push(
      closingLine(lines[last], node.endColumn ?? 0, node.type === "invalid"),
    );
  }
  return tokens;
}
