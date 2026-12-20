import { describe, expect, it } from "vitest";
import { parseEnvFileLines } from "./env-file";
import { highlightEnvContent, highlightEnvLine } from "./env-highlight";

/** Token shape helper: [text, type] pairs. */
function shape(line: string): Array<[string, string]> {
  return highlightEnvLine(line).map((token) => [token.text, token.type]);
}

describe("highlightEnvLine", () => {
  it("returns no tokens for a blank line", () => {
    expect(highlightEnvLine("")).toEqual([]);
  });

  it("keeps whitespace-only lines as a plain token", () => {
    expect(shape("   ")).toEqual([["   ", "plain"]]);
  });

  it("tokenizes a whole-line comment", () => {
    expect(shape("# hello world")).toEqual([["# hello world", "comment"]]);
  });

  it("tokenizes key, equals, and value", () => {
    expect(shape("DATABASE_URL=postgres://x")).toEqual([
      ["DATABASE_URL", "key"],
      ["=", "equals"],
      ["postgres://x", "value"],
    ]);
  });

  it("tokenizes the export prefix", () => {
    expect(shape("export A=1")).toEqual([
      ["export ", "export"],
      ["A", "key"],
      ["=", "equals"],
      ["1", "value"],
    ]);
  });

  it("preserves leading whitespace so the overlay stays aligned", () => {
    expect(shape("  A=1")).toEqual([
      ["  ", "plain"],
      ["A", "key"],
      ["=", "equals"],
      ["1", "value"],
    ]);
  });

  it("tokenizes quoted values", () => {
    expect(shape('A="x y"')).toEqual([
      ["A", "key"],
      ["=", "equals"],
      ['"x y"', "quote"],
    ]);
  });

  it("tokenizes trailing inline comments", () => {
    expect(shape("A=1 # note")).toEqual([
      ["A", "key"],
      ["=", "equals"],
      ["1", "value"],
      [" # note", "comment"],
    ]);
  });

  it("tokenizes a quoted value followed by a comment", () => {
    expect(shape('A="x" # note')).toEqual([
      ["A", "key"],
      ["=", "equals"],
      ['"x"', "quote"],
      [" # note", "comment"],
    ]);
  });

  it("flags text after a closing quote as an error", () => {
    expect(shape('A="x" junk')).toEqual([
      ["A", "key"],
      ["=", "equals"],
      ['"x" junk', "error"],
    ]);
  });

  it("ends a single-quoted value at its own closing quote, not at one in the comment", () => {
    expect(shape("A='a' # don't")).toEqual([
      ["A", "key"],
      ["=", "equals"],
      ["'a'", "quote"],
      [" # don't", "comment"],
    ]);
  });

  it("ends a double-quoted value at its own closing quote, not at one in the comment", () => {
    expect(shape('A="x" # say "hi" now')).toEqual([
      ["A", "key"],
      ["=", "equals"],
      ['"x"', "quote"],
      [' # say "hi" now', "comment"],
    ]);
  });

  it("keeps spaces after a closing quote as plain text", () => {
    expect(shape('A="x"  ')).toEqual([
      ["A", "key"],
      ["=", "equals"],
      ['"x"', "quote"],
      ["  ", "plain"],
    ]);
  });

  it("flags unterminated quotes as an error", () => {
    expect(shape('A="unterminated')).toEqual([
      ["A", "key"],
      ["=", "equals"],
      ['"unterminated', "error"],
    ]);
  });

  it("flags invalid key starts as a single error token", () => {
    expect(shape("1BAD=x")).toEqual([["1BAD=x", "error"]]);
  });

  it("flags missing equals signs as a single error token", () => {
    expect(shape("JUSTAKEY")).toEqual([["JUSTAKEY", "error"]]);
  });

  it("tolerates spaces around the equals sign", () => {
    expect(shape("A = 1")).toEqual([
      ["A", "key"],
      [" ", "plain"],
      ["=", "equals"],
      [" ", "plain"],
      ["1", "value"],
    ]);
  });
});

describe("highlightEnvContent", () => {
  it("tokenizes content into one list per line", () => {
    const lines = highlightEnvContent("# app\nA=1\n\nB='two'\n");
    // A trailing newline yields a final empty line, exactly like an editor.
    expect(lines).toHaveLength(5);
    expect(lines[0]).toEqual([{ text: "# app", type: "comment" }]);
    expect(lines[1].map((token) => token.type)).toEqual([
      "key",
      "equals",
      "value",
    ]);
    expect(lines[2]).toEqual([]);
    expect(lines[3].map((token) => token.type)).toEqual([
      "key",
      "equals",
      "quote",
    ]);
    expect(lines[4]).toEqual([]);
  });

  it("highlights multiline triple-quoted bodies as values, not errors", () => {
    const lines = highlightEnvContent(
      'A=1\nDEPLOY_SSH_KEY="""\ndsadasdsa\n"""\n',
    );
    expect(lines[0].map((t) => t.type)).toEqual(["key", "equals", "value"]);
    expect(lines[1].map((t) => t.type)).toEqual(["key", "equals", "quote"]);
    expect(lines[2]).toEqual([{ text: "dsadasdsa", type: "value" }]);
    expect(lines[3]).toEqual([{ text: '"""', type: "quote" }]);
    expect(lines.every((row) => !row.some((t) => t.type === "error"))).toBe(
      true,
    );
  });

  it("does not treat PEM or base64 padding lines as key=value", () => {
    const content =
      'DEPLOY_SSH_KEY="""\n-----BEGIN OPENSSH PRIVATE KEY-----\nYWxj=\n-----END OPENSSH PRIVATE KEY-----\n"""\n';
    const lines = highlightEnvContent(content);
    expect(lines[1].every((t) => t.type !== "key" && t.type !== "equals")).toBe(
      true,
    );
    expect(lines[2]).toEqual([{ text: "YWxj=", type: "value" }]);
    expect(lines.every((row) => !row.some((t) => t.type === "error"))).toBe(
      true,
    );
  });

  it("colors every line of a multi-line value as the value", () => {
    const content = 'export A = "one\n\n  B=2"  # note\nC=3';
    const lines = highlightEnvContent(content);

    expect(lines.map((tokens) => tokens.map((t) => [t.text, t.type]))).toEqual([
      [
        ["export ", "export"],
        ["A", "key"],
        [" ", "plain"],
        ["=", "equals"],
        [" ", "plain"],
        ['"one', "quote"],
      ],
      [],
      [
        ['  B=2"', "quote"],
        ["  # note", "comment"],
      ],
      [
        ["C", "key"],
        ["=", "equals"],
        ["3", "value"],
      ],
    ]);
    // The overlay only lines up when the tokens spell the text exactly.
    expect(
      lines.map((tokens) => tokens.map((t) => t.text).join("")).join("\n"),
    ).toBe(content);
  });

  it("marks the text after a closing quote as an error", () => {
    const lines = highlightEnvContent('A="{\n  "a": 1\n}"');

    expect(lines[1]).toEqual([
      { text: '  "', type: "quote" },
      { text: 'a": 1', type: "error" },
    ]);
    // The scan picks up again on the next line.
    expect(lines[2]).toEqual([{ text: '}"', type: "error" }]);
  });

  it("keeps an unclosed quote to its own line", () => {
    const lines = highlightEnvContent("A='open\nB=2");

    expect(lines[0].map((token) => token.type)).toEqual([
      "key",
      "equals",
      "error",
    ]);
    expect(lines[1].map((token) => token.type)).toEqual([
      "key",
      "equals",
      "value",
    ]);
  });
});

describe("highlight edge cases", () => {
  const types = (tokens: { type: string }[]) =>
    tokens.map((token) => token.type);

  it("flags a bare export with no key", () => {
    expect(types(highlightEnvLine("export "))).toEqual(["export", "error"]);
  });

  it("keeps blank lines inside a multi-line value and colors what follows it", () => {
    const lines = highlightEnvContent('A="one\n\ntwo" # c\nB="x\ny"  ');
    expect(lines[1]).toEqual([]);
    expect(types(lines[2]!)).toEqual(["quote", "comment"]);
    expect(types(lines[4]!)).toEqual(["quote", "plain"]);
  });
  it("colors a middle line as the value and stops at a closing quote", () => {
    const lines = highlightEnvContent('A="one\nmid\nend"');
    expect(lines[1]).toEqual([{ text: "mid", type: "quote" }]);
    expect(lines[2]).toEqual([{ text: 'end"', type: "quote" }]);
  });
});

describe("quoted values against the parser", () => {
  const lines = [
    "A='a' # don't",
    'A="x" # say "hi" now',
    'A="a\\"b" # c',
    'A="x"  ',
    "A='x'",
    'A="x" junk',
    "A='it''s'",
    "A='open",
  ];

  it.each(lines)(
    "flags %s as an error only when the parser refuses it",
    (line) => {
      const flagged = highlightEnvLine(line).some((t) => t.type === "error");
      expect(flagged).toBe(parseEnvFileLines(line).issues.length > 0);
    },
  );

  it.each(lines)("spells %s back exactly", (line) => {
    const text = highlightEnvLine(line)
      .map((token) => token.text)
      .join("");
    expect(text).toBe(line);
  });
});
