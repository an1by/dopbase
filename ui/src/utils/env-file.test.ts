import { describe, expect, it } from "vitest";
import {
  dropLayoutKeys,
  issuesForKeys,
  mergeLayoutValues,
  parseEnvFile,
  parseEnvFileLines,
  serializeEnvFile,
  stripLayoutValues,
  summarizeEnvEntries,
} from "./env-file";

describe("parseEnvFile", () => {
  it("parses plain KEY=value lines", () => {
    const { entries, errors } = parseEnvFile("A=1\nB=two\n");
    expect(errors).toEqual([]);
    expect(entries).toEqual([
      { key: "A", value: "1" },
      { key: "B", value: "two" },
    ]);
  });

  it("skips blank lines and comments", () => {
    const { entries, errors } = parseEnvFile(
      "\n# comment\n  # indented\nA=1\n",
    );
    expect(errors).toEqual([]);
    expect(entries).toEqual([{ key: "A", value: "1" }]);
  });

  it("supports the export prefix", () => {
    const { entries } = parseEnvFile("export DATABASE_URL=postgres://x\n");
    expect(entries).toEqual([{ key: "DATABASE_URL", value: "postgres://x" }]);
  });

  it("unquotes double-quoted values with escapes", () => {
    const { entries } = parseEnvFile('A="line1\\nline2"\nB="say \\"hi\\""\n');
    expect(entries).toEqual([
      { key: "A", value: "line1\nline2" },
      { key: "B", value: 'say "hi"' },
    ]);
  });

  it("parses triple-quoted multiline values", () => {
    const text =
      'DEPLOY_SSH_KEY="""\n-----BEGIN OPENSSH PRIVATE KEY-----\nYWxj=\n-----END OPENSSH PRIVATE KEY-----\n"""\nPLAIN=ok\n';
    const { entries, errors } = parseEnvFile(text);
    expect(errors).toEqual([]);
    expect(entries).toEqual([
      {
        key: "DEPLOY_SSH_KEY",
        value:
          "-----BEGIN OPENSSH PRIVATE KEY-----\nYWxj=\n-----END OPENSSH PRIVATE KEY-----",
      },
      { key: "PLAIN", value: "ok" },
    ]);
  });

  it("parses triple-quoted multiline values (short body)", () => {
    const text = 'DEPLOY_SSH_KEY="""\ndasdas\n"""\nPLAIN=ok\n';
    const { entries, errors } = parseEnvFile(text);
    expect(errors).toEqual([]);
    expect(entries).toEqual([
      { key: "DEPLOY_SSH_KEY", value: "dasdas" },
      { key: "PLAIN", value: "ok" },
    ]);
  });

  it("reports unterminated triple-quoted values", () => {
    const { errors } = parseEnvFile('A="""\nstill open\n');
    expect(errors).toEqual(["Line 1: unterminated triple double quote"]);
  });

  it("reads an escaped backslash before n as a backslash, not a line break", () => {
    const { entries } = parseEnvFile(
      'PATH_WIN="C:\\\\new\\\\table"\nKEY="{\\"pem\\":\\"a\\\\nb\\"}"\n',
    );
    expect(entries).toEqual([
      { key: "PATH_WIN", value: "C:\\new\\table" },
      { key: "KEY", value: '{"pem":"a\\nb"}' },
    ]);
  });
  it("keeps single-quoted values literally", () => {
    const { entries } = parseEnvFile("A='keep \\n literal'\n");
    expect(entries).toEqual([{ key: "A", value: "keep \\n literal" }]);
  });

  it("reads a quoted value that runs over several lines", () => {
    const { entries, errors } = parseEnvFile(
      'PEM="-----BEGIN-----\nMIIE\n-----END-----\n"\nJSON=\'{\n  "a": 1\n}\'\r\nAFTER=1\n',
    );
    expect(errors).toEqual([]);
    expect(entries).toEqual([
      { key: "PEM", value: "-----BEGIN-----\nMIIE\n-----END-----\n" },
      { key: "JSON", value: '{\n  "a": 1\n}' },
      { key: "AFTER", value: "1" },
    ]);
  });

  it("takes KEY=value text inside a multi-line value as part of the value", () => {
    const { entries, errors } = parseEnvFile('A="first\nB=2\n# not a note"\n');
    expect(errors).toEqual([]);
    expect(entries).toEqual([{ key: "A", value: "first\nB=2\n# not a note" }]);
  });

  it("reads a comment after a quoted value", () => {
    const { entries, errors } = parseEnvFile("A=\"x y\" # note\nB='z'  \n");
    expect(errors).toEqual([]);
    expect(entries).toEqual([
      { key: "A", value: "x y" },
      { key: "B", value: "z" },
    ]);
  });

  it("strips inline comments after unquoted values", () => {
    const { entries } = parseEnvFile("A=value # trailing comment\n");
    expect(entries).toEqual([{ key: "A", value: "value" }]);
  });

  it("reports malformed lines", () => {
    const { entries, errors } = parseEnvFile("=novalue\n1BAD=x\nJUSTAKEY\n");
    expect(entries).toEqual([]);
    expect(errors).toEqual([
      "Line 1: expected KEY=value.",
      'Line 2: invalid key "1BAD".',
      "Line 3: expected KEY=value.",
    ]);
  });
});

describe("serializeEnvFile", () => {
  it("round-trips simple values", () => {
    const content = serializeEnvFile([
      { key: "A", value: "1" },
      { key: "B_URL", value: "postgres://x:5432/db" },
    ]);
    expect(content).toBe("A=1\nB_URL=postgres://x:5432/db\n");
  });

  it("quotes risky values", () => {
    const content = serializeEnvFile([
      { key: "A", value: 'has "quotes"' },
      { key: "B", value: "line1\nline2" },
      { key: "C", value: "" },
    ]);
    expect(content).toBe(
      'A="has \\"quotes\\""\nB="line1\\nline2"\nC=\n',
    );
  });
});

describe("summarizeEnvEntries", () => {
  it("previews keys and counts without values", () => {
    const summary = summarizeEnvEntries([
      { key: "A", value: "secret-value" },
      { key: "B", value: "another-secret" },
    ]);
    expect(summary).toEqual({ count: 2, keys: ["A", "B"] });
    expect(JSON.stringify(summary)).not.toContain("secret-value");
  });
});

describe("parseEnvFileLines", () => {
  it("anchors issues to their line numbers", () => {
    const { entries, issues } = parseEnvFileLines(
      "A=1\n1BAD=x\nJUSTAKEY\nA=2\n",
    );
    expect(entries).toEqual([{ key: "A", value: "1" }]);
    expect(issues).toEqual([
      { line: 2, message: 'invalid key "1BAD".' },
      { line: 3, message: "expected KEY=value." },
      { line: 4, message: 'duplicate key "A".' },
    ]);
  });

  it("reports no issues for valid content", () => {
    const { issues } = parseEnvFileLines("# app\nA=1\nexport B='two'\n");
    expect(issues).toEqual([]);
  });

  it("counts lines past a multi-line value", () => {
    const { issues } = parseEnvFileLines('A="one\ntwo\nthree"\nJUSTAKEY\n');
    expect(issues).toEqual([{ line: 4, message: "expected KEY=value." }]);
  });

  it("reports a quote that is never closed and keeps reading", () => {
    const { entries, issues } = parseEnvFileLines("A='open\nB=2\nJUSTAKEY\n");
    expect(entries).toEqual([{ key: "B", value: "2" }]);
    expect(issues).toEqual([
      { line: 1, message: "this quote is never closed." },
      { line: 3, message: "expected KEY=value." },
    ]);
  });

  it("reports text after a closing quote on the line it closes on", () => {
    const { entries, issues } = parseEnvFileLines(
      'A="{\n  "a": 1\n}"\nB=\'it\'s\'\nC=3\n',
    );
    expect(entries).toEqual([{ key: "C", value: "3" }]);
    expect(issues).toEqual([
      {
        line: 2,
        message:
          "text after the closing quote. Wrap a value that has double quotes in single quotes.",
      },
      { line: 3, message: "expected KEY=value." },
      { line: 4, message: "text after the closing quote." },
    ]);
  });
});

describe("stripLayoutValues", () => {
  it("strips values while keeping comments, blanks, and ordering", () => {
    expect(stripLayoutValues("# app\nA=1\n\nB=two\n")).toBe(
      "# app\nA=\n\nB=\n",
    );
  });

  it("strips quoted values and preserves export prefixes", () => {
    expect(stripLayoutValues("export A=\"x y\"\nB='z'\n")).toBe(
      "export A=\nB=\n",
    );
  });

  it("moves inline comments onto their own line above the key", () => {
    expect(stripLayoutValues("A=1 # trailing\nB=2\n")).toBe(
      "# trailing\nA=\nB=\n",
    );
  });

  it("strips triple-quoted multiline values", () => {
    expect(
      stripLayoutValues('DEPLOY_SSH_KEY="""\nsecret\n"""\nPLAIN=x\n'),
    ).toBe("DEPLOY_SSH_KEY=\nPLAIN=\n");
  });

  it("keeps unparsable lines untouched", () => {
    expect(stripLayoutValues("JUSTAKEY\n")).toBe("JUSTAKEY\n");
  });

  it("leaves one slot for a value that runs over several lines", () => {
    const layout = stripLayoutValues(
      '# tls\nexport PEM="-----BEGIN-----\nMIIE-private\n-----END-----" # prod\nB=2\n',
    );
    expect(layout).toBe("# tls\n# prod\nexport PEM=\nB=\n");
    expect(layout).not.toContain("MIIE-private");
  });
});

describe("mergeLayoutValues", () => {
  it("fills layout slots in place and keeps comments", () => {
    const content = mergeLayoutValues("# app\nA=\n\nB=\n", [
      { key: "A", value: "1" },
      { key: "B", value: "two" },
    ]);
    expect(content).toBe("# app\nA=1\n\nB=two\n");
  });

  it("appends keys missing from the layout", () => {
    const content = mergeLayoutValues("A=\n", [
      { key: "A", value: "1" },
      { key: "NEW", value: "x" },
    ]);
    expect(content).toBe("A=1\nNEW=x\n");
  });

  it("preserves export prefixes when filling", () => {
    expect(mergeLayoutValues("export A=\n", [{ key: "A", value: "1" }])).toBe(
      "export A=1\n",
    );
  });

  it("quotes risky values", () => {
    expect(
      mergeLayoutValues(null, [
        { key: "A", value: "two words" },
        { key: "B", value: 'has "quotes"' },
        { key: "C", value: 'it\'s "both"' },
        { key: "D", value: "tab\there" },
      ]),
    ).toBe(
      'A="two words"\nB=\'has "quotes"\'\nC="it\'s \\"both\\""\nD="tab\\there"',
    );
  });

  it("writes line breaks as line breaks", () => {
    expect(
      mergeLayoutValues("PEM=\nJSON=\n", [
        { key: "PEM", value: "-----BEGIN-----\nMIIE\n-----END-----\n" },
        { key: "JSON", value: '{\n  "a": "x y"\n}' },
      ]),
    ).toBe(
      'PEM="-----BEGIN-----\nMIIE\n-----END-----\n"\nJSON=\'{\n  "a": "x y"\n}\'\n',
    );
  });

  it("gives back every value it wrote, unchanged", () => {
    const entries = [
      "",
      " padded ",
      "line1\nline2",
      "ends with a break\n",
      "windows\r\nbreaks\r\n",
      "C:\\new\\table",
      "literal\\n",
      '{"private_key":"-----BEGIN-----\\nMIIE\\n-----END-----\\n"}',
      '{\n  "a": 1,\n  "b": "it\'s"\n}',
      "a: 1\nb:\n  - x # not a comment\n",
      "trailing backslash\\",
      "backslash before a break\\\nnext",
      "#hash",
      "KEY=inside\nOTHER='x'",
    ].map((value, index) => ({ key: `KEY_${index}`, value }));

    const content = mergeLayoutValues(null, entries);
    const parsed = parseEnvFileLines(content);

    expect(parsed.issues).toEqual([]);
    expect(parsed.entries).toEqual(entries);
  });

  it("round-trips content through strip and merge", () => {
    const original = '# app\nA=1\nB="two words"\n';
    const parsed = parseEnvFileLines(original);
    const layout = stripLayoutValues(original);
    const restored = mergeLayoutValues(layout, parsed.entries);
    expect(parseEnvFileLines(restored).entries).toEqual(parsed.entries);
    expect(layout).not.toContain("1");
    expect(layout).not.toContain("two words");
  });
});

describe("dropLayoutKeys", () => {
  it("removes the slots of the given keys and keeps everything else", () => {
    const layout = "# tls\nTLS_CERT=\nexport TLS_KEY=\n\n# app\nAPI_KEY=\n";

    expect(dropLayoutKeys(layout, ["TLS_CERT", "TLS_KEY"])).toBe(
      "# tls\n\n# app\nAPI_KEY=\n",
    );
  });

  it("leaves the layout alone when there is nothing to drop", () => {
    expect(dropLayoutKeys("A=\nB=\n", [])).toBe("A=\nB=\n");
    expect(dropLayoutKeys("A=\nB=\n", ["C"])).toBe("A=\nB=\n");
    expect(dropLayoutKeys(null, ["A"])).toBeNull();
  });

  it("stops a key that became a file from coming back as an empty slot", () => {
    const layout = dropLayoutKeys("A=\nTLS_CERT=\n", ["TLS_CERT"]);

    expect(mergeLayoutValues(layout, [{ key: "A", value: "1" }])).toBe("A=1\n");
  });
});

describe("issuesForKeys", () => {
  it("flags each line that assigns one of the keys", () => {
    const content = "# note\nA=1\nexport TLS_CERT=x\nB=2\nTLS_CERT=y\n";

    expect(
      issuesForKeys(content, ["TLS_CERT"], (key) => `${key} is taken.`),
    ).toEqual([
      { line: 3, message: "TLS_CERT is taken." },
      { line: 5, message: "TLS_CERT is taken." },
    ]);
  });

  it("skips a matching line inside a multi-line value", () => {
    const content = 'NOTE="first\nTLS_CERT=inside\nlast"\nTLS_CERT=y\n';

    expect(issuesForKeys(content, ["TLS_CERT"], () => "taken")).toEqual([
      { line: 4, message: "taken" },
    ]);
  });

  it("finds nothing in comments or without keys", () => {
    expect(issuesForKeys("# TLS_CERT=x\n", ["TLS_CERT"], () => "x")).toEqual(
      [],
    );
    expect(issuesForKeys("TLS_CERT=x\n", [], () => "x")).toEqual([]);
  });
});

describe("env file edge cases", () => {
  it("reads \\r in double quotes as a carriage return", () => {
    const parsed = parseEnvFile('A="x\\ry"\n');
    expect(parsed.entries).toEqual([{ key: "A", value: "x\ry" }]);
  });

  it("keeps the backslash of an escape it doesn't know", () => {
    const parsed = parseEnvFile('A="y\\qz"\n');
    expect(parsed.entries).toEqual([{ key: "A", value: "y\\qz" }]);
  });

  it("keeps a backslash at the end of a line inside double quotes", () => {
    const parsed = parseEnvFile('B="end\\\nmore"\n');
    expect(parsed.entries).toEqual([{ key: "B", value: "end\\\nmore" }]);
  });

  it("calls a value that is only a comment missing", () => {
    expect(parseEnvFileLines("A=#nothing\n")).toEqual({
      entries: [],
      issues: [{ line: 1, message: 'key "A" has no value.' }],
    });
  });

  it("serializes no entries to an empty file", () => {
    expect(serializeEnvFile([])).toBe("");
  });

  it("leaves layout junk and unknown keys alone when merging", () => {
    const merged = mergeLayoutValues("=x\nexport B=\nC=\n", [
      { key: "B", value: "2" },
    ] as Parameters<typeof mergeLayoutValues>[1]);
    expect(merged).toBe("=x\nexport B=2\nC=\n");
  });

  it("keeps lines without a key when dropping keys", () => {
    expect(dropLayoutKeys("export A=\n=junk\nB=", ["A"])).toBe("=junk\nB=");
  });
});
