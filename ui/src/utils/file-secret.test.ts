import { describe, expect, it } from "vitest";
import {
  FileSecretError,
  MAX_BINARY_BYTES,
  MAX_VALUE_BYTES,
  decodeText,
  fileBytes,
  lineCount,
  readSecretFile,
  slugifyFileName,
  suggestKey,
} from "./file-secret";

/** A keystore-like blob: starts with bytes that are not valid UTF-8. */
function binary(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  bytes.set([0xfe, 0xed, 0xfe, 0xed, 0x00, 0x00, 0x00, 0x02]);
  for (let index = 8; index < length; index++) bytes[index] = index % 251;
  return bytes;
}

function file(content: BlobPart, name: string): File {
  return new File([content], name);
}

async function refusal(input: File): Promise<string> {
  try {
    await readSecretFile(input);
  } catch (cause) {
    expect(cause).toBeInstanceOf(FileSecretError);
    return (cause as Error).message;
  }
  throw new Error("the file was accepted");
}

describe("readSecretFile", () => {
  it("keeps a text file exactly as it is, final line break included", async () => {
    const pem =
      "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";

    await expect(readSecretFile(file(pem, "server.pem"))).resolves.toEqual({
      name: "server.pem",
      size: pem.length,
      encoding: "text",
      value: pem,
    });
  });

  it("keeps Windows line endings and a byte order mark", async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d, 0x0d, 0x0a]);

    const draft = await readSecretFile(file(bytes, "account.json"));

    expect(draft.encoding).toBe("text");
    expect(draft.size).toBe(7);
    expect(Array.from(fileBytes({ value: draft.value }))).toEqual(
      Array.from(bytes),
    );
  });

  it("stores anything that isn't text as base64 that decodes to the same bytes", async () => {
    const bytes = binary(2048);

    const draft = await readSecretFile(file(bytes, "release.jks"));

    expect(draft).toMatchObject({
      name: "release.jks",
      size: 2048,
      encoding: "base64",
    });
    expect(draft.value).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(Array.from(fileBytes({ value: draft.value, file: draft }))).toEqual(
      Array.from(bytes),
    );
  });

  it("treats valid text that holds a NUL byte as binary", async () => {
    const draft = await readSecretFile(
      file(new Uint8Array([0x61, 0x00, 0x62]), "odd.bin"),
    );

    expect(draft.encoding).toBe("base64");
  });

  it("accepts a text file at the limit", async () => {
    await expect(
      readSecretFile(file("a".repeat(MAX_VALUE_BYTES), "chain.pem")),
    ).resolves.toMatchObject({ encoding: "text", size: MAX_VALUE_BYTES });
  });

  it("accepts a binary file at its limit", async () => {
    const atLimit = await readSecretFile(
      file(binary(MAX_BINARY_BYTES), "cacerts.jks"),
    );
    // A binary file at its limit encodes to exactly the value limit.
    expect(atLimit.value).toHaveLength(MAX_VALUE_BYTES);
  });

  it.each([
    [MAX_VALUE_BYTES + 1, "65 KB"],
    [MAX_VALUE_BYTES + 511, "65 KB"],
    [71 * 1024, "71 KB"],
  ])(
    "refuses a %i-byte text file with a size above the limit",
    async (size, shown) => {
      expect(await refusal(file("a".repeat(size), "chain.pem"))).toBe(
        `chain.pem is ${shown}. A secret can hold up to 64 KB.`,
      );
    },
  );

  it.each([
    [MAX_BINARY_BYTES + 1, "49 KB"],
    [MAX_BINARY_BYTES + 511, "49 KB"],
    [60 * 1024, "60 KB"],
  ])(
    "refuses a %i-byte binary file with a size above the limit",
    async (size, shown) => {
      expect(await refusal(file(binary(size), "cacerts.jks"))).toBe(
        `cacerts.jks is ${shown}. Binary files can be up to 48 KB because encoding makes them larger.`,
      );
    },
  );

  it("carries the name the file is stored under", async () => {
    const draft = await readSecretFile(file("{}", "My JSON secrets file.json"));
    expect(draft.name).toBe("my-json-secrets-file.json");
  });

  it("refuses an empty file", async () => {
    expect(await refusal(file("", "server.pem"))).toBe("server.pem is empty.");
  });
});

describe("decodeText", () => {
  it("returns null for bytes that aren't UTF-8", () => {
    expect(decodeText(new Uint8Array([0x30, 0x82, 0x01]))).toBeNull();
    expect(decodeText(new TextEncoder().encode("KEY=värde"))).toBe("KEY=värde");
  });
});

describe("slugifyFileName", () => {
  // The same names the server test checks, so both sides agree.
  it.each([
    ["My JSON secrets file.json", "my-json-secrets-file.json"],
    ["release.jks", "release.jks"],
    ["id_rsa", "id_rsa"],
    [".env.production", ".env.production"],
    ["AuthKey_8XK2P9.p8", "authkey_8xk2p9.p8"],
    ["Server (prod) #2.PEM", "server-prod-2.pem"],
    ["my file .json", "my-file.json"],
    ["certs/My Cert.pem", "my-cert.pem"],
    ["C:\\keys\\Release Key.jks", "release-key.jks"],
    ["v1.2.3 notes.txt", "v1.2.3-notes.txt"],
    ["weird..name", "weird.name"],
    ["trailing.", "trailing"],
    ["a%20b&c=d?.txt", "a-20b-c-d.txt"],
    ["Café menu.pdf", "caf-menu.pdf"],
    ["\u212Aey.pem", "ey.pem"],
    ["文件.pem", "file.pem"],
    ["---", "file"],
  ])("stores %s as %s", (name, stored) => {
    expect(slugifyFileName(name)).toBe(stored);
    expect(slugifyFileName(stored)).toBe(stored);
  });

  it("is empty when nothing usable is left", () => {
    for (const name of ["", "   ", ".", "..", "...", "certs/"])
      expect(slugifyFileName(name)).toBe("");
  });

  it("stays within the server's name length", () => {
    expect(slugifyFileName(`${"A".repeat(300)}.pem`)).toBe("a".repeat(255));
  });
});

describe("suggestKey", () => {
  it("turns a filename into a key", () => {
    expect(suggestKey("release.jks")).toBe("RELEASE_JKS");
    expect(suggestKey("AuthKey_8XK2P9.p8")).toBe("AUTHKEY_8XK2P9_P8");
    expect(suggestKey("service-account.json")).toBe("SERVICE_ACCOUNT_JSON");
  });

  it("starts with an underscore when the name starts with a digit or a dot", () => {
    expect(suggestKey("2026-cert.pem")).toBe("_2026_CERT_PEM");
    expect(suggestKey(".env.production")).toBe("_ENV_PRODUCTION");
  });

  it("stays within the key length limit", () => {
    expect(suggestKey(`${"a".repeat(200)}.pem`)).toHaveLength(128);
  });
});

describe("lineCount", () => {
  it("ignores one final line break", () => {
    expect(lineCount("")).toBe(0);
    expect(lineCount("one")).toBe(1);
    expect(lineCount("one\ntwo\n")).toBe(2);
    expect(lineCount("one\n\n")).toBe(2);
  });
});
