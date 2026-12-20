// The docs versions on docs.dopbase.com. The latest docs are this folder,
// served at the site root. Each older version is a frozen copy with its own
// VitePress config under docs/versions/, served under its base path.
import versions from "./versions.json" with { type: "json" };

export const documentationSiteUrl = "https://docs.dopbase.com";
export const archivedDocumentation = versions.archived;

// Entries for the version menu. Links are absolute and open in the same tab,
// because each version is its own VitePress build.
export function documentationVersionLinks(latestLabel: string) {
  return [
    { text: latestLabel, link: `${documentationSiteUrl}/` },
    ...archivedDocumentation.map((version) => ({
      text: version.label,
      link: `${documentationSiteUrl}${version.base}`,
    })),
  ].map((item) => ({ ...item, target: "_self", rel: "" }));
}
