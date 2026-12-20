import type { SecretFile, SecretFileEncoding } from "~/services/secrets.api";
import { formatBytes } from "./format";

/** The most a secret value may hold, in bytes. Matches the server. */
export const MAX_VALUE_BYTES = 64 * 1024;
/**
 * The largest binary file that still fits once base64 has grown it by a
 * third.
 */
export const MAX_BINARY_BYTES = 48 * 1024;

/** Said when more than one file is dropped or picked. */
export const ONE_FILE_MESSAGE = "Add one file at a time.";

/** How a secret's value is given: typed text, or one file. */
export type SecretValueKind = "text" | "file";

/** A file read in the browser and ready to store as a secret. */
export interface SecretFileDraft {
  name: string;
  /** The file's own size in bytes. */
  size: number;
  encoding: SecretFileEncoding;
  /** What gets stored: the text as it is, or base64 for a binary file. */
  value: string;
}

/** Why a file can't be stored. `message` is ready to show. */
export class FileSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileSecretError";
  }
}

/**
 * The bytes as text, or null when they aren't valid UTF-8 or contain a NUL
 * byte. A byte order mark is kept, so the text round-trips byte for byte.
 */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return null;
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In chunks: spreading a whole file into one call can overflow the stack.
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** The longest file name the server keeps, in bytes. */
const MAX_FILE_NAME_BYTES = 255;

/**
 * The name a file is stored under, safe to put in a URL: lower case, with
 * spaces and anything else a URL would have to escape turned into `-`, so
 * `My JSON secrets file.json` becomes `my-json-secrets-file.json`. Letters,
 * digits, `_`, the dots between parts and a leading dot stay. A name with
 * nothing usable before its first dot starts with `file`. The server does
 * the same to every name it is sent; this copy lets the upload box show the
 * name before saving. Empty when nothing usable is left.
 */
export function slugifyFileName(name: string): string {
  const last = (name.split(/[/\\]/).pop() ?? "").trim();
  const hidden = last.startsWith(".");
  const parts: string[] = [];
  last.split(".").forEach((part, index) => {
    // Lower case last: lowering first can turn other letters into ASCII.
    const slug = part
      .replace(/[^A-Za-z0-9_]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase();
    if (slug !== "") parts.push(slug);
    else if (index === 0 && !hidden && last !== "") parts.push("file");
  });
  if (parts.length === 0) return "";
  return `${hidden ? "." : ""}${parts.join(".")}`
    .slice(0, MAX_FILE_NAME_BYTES)
    .replace(/[.-]+$/, "");
}

/**
 * Reads a picked or dropped file for storing as a secret. Valid UTF-8 with
 * no NUL byte is kept as text, exactly as it is. Anything else is base64.
 * The draft carries the name the file will be stored under (see
 * {@link slugifyFileName}). Throws {@link FileSecretError} for an empty or
 * oversized file.
 */
export async function readSecretFile(file: File): Promise<SecretFileDraft> {
  // A name with nothing usable is sent as it is, and the server refuses it.
  const name = slugifyFileName(file.name) || file.name;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) throw new FileSecretError(`${file.name} is empty.`);
  const text = decodeText(bytes);
  if (text === null) {
    if (bytes.length > MAX_BINARY_BYTES)
      throw new FileSecretError(
        `${file.name} is ${formatBytes(bytes.length, { roundUp: true })}. Binary files can be up to ${formatBytes(MAX_BINARY_BYTES)} because encoding makes them larger.`,
      );
    return {
      name,
      size: bytes.length,
      encoding: "base64",
      value: toBase64(bytes),
    };
  }
  if (bytes.length > MAX_VALUE_BYTES)
    throw new FileSecretError(
      `${file.name} is ${formatBytes(bytes.length, { roundUp: true })}. A secret can hold up to ${formatBytes(MAX_VALUE_BYTES)}.`,
    );
  return { name, size: bytes.length, encoding: "text", value: text };
}

/**
 * A key to offer for a file: upper case, anything that isn't a letter or
 * digit becomes `_`, and a leading digit gets `_` in front, so
 * `release.jks` gives `RELEASE_JKS`.
 */
export function suggestKey(name: string): string {
  const key = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  return (/^[0-9]/.test(key) ? `_${key}` : key).slice(0, 128);
}

/** The original bytes of a revealed value, decoded when it holds base64. */
export function fileBytes(revealed: {
  value: string;
  file?: Pick<SecretFile, "encoding"> | null;
}): Uint8Array<ArrayBuffer> {
  return revealed.file?.encoding === "base64"
    ? fromBase64(revealed.value)
    : new Uint8Array(new TextEncoder().encode(revealed.value));
}

/** How many lines a text value has, ignoring one final line break. */
export function lineCount(value: string): number {
  if (value === "") return 0;
  const lines = value.split("\n");
  return value.endsWith("\n") ? lines.length - 1 : lines.length;
}
