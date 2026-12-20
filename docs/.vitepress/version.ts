import type { Plugin } from "vitepress";
import pkg from "../../package.json" with { type: "json" };

const versionPlaceholder = "{{version}}";

export const documentationVersion = pkg.version;
export const documentationVersionLabel = `v${documentationVersion}`;

export function replaceVersionPlaceholder(source: string): string {
  return source.replaceAll(versionPlaceholder, documentationVersion);
}

// Fills in the version in Markdown pages and leaves every other module alone.
export function transformVersionPlaceholder(
  source: string,
  id: string,
): { code: string; map: null } | null {
  const path = id.replace(/\?.*$/, "");
  if (!path.endsWith(".md")) return null;

  const code = replaceVersionPlaceholder(source);
  return code === source ? null : { code, map: null };
}

export function documentationVersionPlugin(): Plugin {
  return {
    name: "dopbase-docs-version",
    enforce: "pre",
    transform: transformVersionPlaceholder,
  };
}
