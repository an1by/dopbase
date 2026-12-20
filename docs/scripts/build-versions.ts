// Builds the whole docs site into .vitepress/dist: the latest docs at the
// root, then every older version listed in .vitepress/versions.json under its
// base path (for example dist/v0.1/). The result is one folder to upload.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import versions from "../.vitepress/versions.json" with { type: "json" };

const docs = new URL("..", import.meta.url).pathname;
const dist = join(docs, ".vitepress/dist");

function run(command: string, args: string[]): void {
  execFileSync(command, args, { cwd: docs, stdio: "inherit" });
}

function htmlFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) htmlFiles(path, out);
    else if (entry.name.endsWith(".html")) out.push(path);
  }
  return out;
}

// An older version must stay out of search engines: no robots.txt or sitemap
// of its own, noindex on every page, and no URL in the root sitemap.
function checkArchive(version: (typeof versions.archived)[number]): void {
  const target = join(dist, version.base);
  const problems: string[] = [];
  for (const file of ["robots.txt", "sitemap.xml"]) {
    if (existsSync(join(target, file))) {
      problems.push(`${version.base}${file} must not exist`);
    }
  }
  const pages = htmlFiles(target);
  if (pages.length === 0) problems.push(`${version.base} has no pages`);
  for (const page of pages) {
    const html = readFileSync(page, "utf8");
    if (!html.includes('<meta name="robots" content="noindex"')) {
      problems.push(`${page.slice(dist.length)} has no noindex tag`);
    }
  }
  const sitemap = readFileSync(join(dist, "sitemap.xml"), "utf8");
  if (sitemap.includes(`docs.dopbase.com${version.base}`)) {
    problems.push(`sitemap.xml lists ${version.base} pages`);
  }
  if (problems.length > 0) {
    throw new Error(
      `${version.label} would be indexed by search engines:\n- ${problems.slice(0, 20).join("\n- ")}`,
    );
  }
  console.log(`${version.label}: ${pages.length} pages, all noindex.`);
}

// The latest build empties dist, so it goes first.
run("bun", ["run", "build"]);

for (const version of versions.archived) {
  run("bunx", ["vitepress", "build", version.dir]);
}

// Turn the older versions' page.html files into page/index.html as well.
run("bun", ["./scripts/postbuild.ts"]);

for (const version of versions.archived) checkArchive(version);

console.log(`Docs site ready in ${dist}`);
