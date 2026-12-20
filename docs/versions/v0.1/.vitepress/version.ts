import type { Plugin } from "vite";

const versionPlaceholder = "{{version}}";

// These docs are frozen at the last 0.1 release.
export const documentationVersion = "0.1.10";
export const documentationVersionLabel = `v${documentationVersion}`;

export function replaceVersionPlaceholder(source: string): string {
  return source.replaceAll(versionPlaceholder, documentationVersion);
}

export function documentationVersionPlugin(): Plugin {
  return {
    name: "dopbase-docs-version",
    enforce: "pre",
    transform(source, id) {
      const path = id.replace(/\?.*$/, "");
      if (!path.endsWith(".md")) return null;

      const code = replaceVersionPlaceholder(source);
      return code === source ? null : { code, map: null };
    },
  };
}
