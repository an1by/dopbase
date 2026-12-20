// Uploads the built docs site (.vitepress/dist, made by `build:all`) to a
// Bunny storage zone, checks the upload, purges the pull zone cache and then
// checks that the live site serves the new build.
//
// The settings below come from Dopbase when DOPBASE_HOST and DOPBASE_TOKEN are
// set. The token is a runner token for the environment that holds them, such
// as bunny/dopbase-docs. A value already set in the shell wins over Dopbase.
//
//   BUNNY_STORAGE_URL    the storage zone's region host and name, such as
//                        https://sg.storage.bunnycdn.com/dopbase-docs-storage
//   BUNNY_STORAGE_KEY    storage zone password (read-write)
//   BUNNY_PULL_ZONE_ID   pull zone to purge after the upload
//   BUNNY_API_KEY        account API key, used only for the purge
//   DOCS_SITE_URL        optional, the public URL to check after the purge.
//                        Defaults to the docs site URL in versions.ts.
//
// Flags:
//   --dry-run            list what would be uploaded and send nothing
//   --skip-live-check    stop after the purge, for a zone that isn't the
//                        public site
//
// Every file is sent with its SHA256, so Bunny rejects a corrupt upload. After
// the upload the script lists the storage zone and fails before the purge if
// a file is missing or has the wrong size. Files are only added or replaced.
// Nothing on the storage zone is deleted.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import versions from "../.vitepress/versions.json" with { type: "json" };
import { documentationSiteUrl } from "../.vitepress/versions.ts";

const dist = fileURLToPath(new URL("../.vitepress/dist", import.meta.url));
const dryRun = process.argv.includes("--dry-run");
const skipLiveCheck = process.argv.includes("--skip-live-check");
const parallelRequests = 8;
const attempts = 3;
const requestTimeout = 60_000;
const liveCheckTimeout = 90_000;
// CI logs aren't a terminal, so they get a line every few seconds instead of
// one line that rewrites itself.
const interactive = Boolean(process.stdout.isTTY);
const progressEvery = 5_000;

const started = Date.now();

// A file of the build, by its path on disk and its path inside dist.
type Entry = { path: string; name: string; size: number };

// The fields this script reads from Bunny's directory listing.
type StorageObject = {
  ObjectName: string;
  Length: number;
  IsDirectory: boolean;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function files(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files(path, out);
    else out.push(path);
  }
  return out;
}

const settings = [
  "BUNNY_STORAGE_URL",
  "BUNNY_STORAGE_KEY",
  "BUNNY_PULL_ZONE_ID",
  "BUNNY_API_KEY",
  "DOCS_SITE_URL",
];

// Copies the publish settings from the Dopbase environment into process.env.
// Only these keys are copied, and the token is removed from process.env.
async function loadFromDopbase() {
  if (!process.env.DOPBASE_TOKEN) return;
  const { DopbaseSDK } = await import("@dopbase/sdk");
  const dopbase = new DopbaseSDK({ refresh: "once", fallback: false });
  try {
    await dopbase.load({ inject: { only: settings } });
    const found = settings.filter((key) => dopbase.has(key));
    const snapshot = dopbase.snapshot();
    const source = snapshot
      ? ` (${snapshot.project}/${snapshot.environment})`
      : "";
    console.log(`Loaded ${found.length} settings from Dopbase${source}.`);
  } finally {
    dopbase.close();
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Set ${name} in the Dopbase environment or in the shell to publish the docs.`,
    );
  }
  return value;
}

// Checks BUNNY_STORAGE_URL and returns it without a trailing slash, ready
// for file paths to be appended.
function storageUrl(value: string): string {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`BUNNY_STORAGE_URL isn't a URL: ${value}`);
  }
  const zone = url.pathname.replace(/^\/+|\/+$/g, "");
  if (url.protocol !== "https:" || !zone || zone.includes("/")) {
    throw new Error(
      `BUNNY_STORAGE_URL should look like https://sg.storage.bunnycdn.com/<zone>, not ${value}`,
    );
  }
  return `${url.origin}/${zone}`;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function elapsed(since = started) {
  return `${((Date.now() - since) / 1000).toFixed(1)}s`;
}

function remotePath(path: string): string {
  return relative(dist, path).split(sep).map(encodeURIComponent).join("/");
}

// A deploy without the older versions would leave their pages stale, so stop
// unless the folder is the full site.
function checkSite() {
  const expected = ["index.html", "robots.txt", "sitemap.xml"].concat(
    versions.archived.map((version) => join(version.base, "index.html")),
  );
  const missing = expected.filter((path) => !existsSync(join(dist, path)));
  if (missing.length > 0) {
    throw new Error(
      `The build in ${dist} is incomplete (missing ${missing.join(", ")}). Run "bun run build:docs:all" first.`,
    );
  }
}

// A failed response that retrying won't fix.
class FinalError extends Error {}

// Retries network errors, timeouts, 429 and 5xx. Any other status is final.
async function request(
  label: string,
  url: string,
  init: RequestInit,
): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let failure;
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(requestTimeout),
      });
      if (response.ok) return response;
      failure = `${label} failed with ${response.status}`;
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === attempts) {
        const detail = (await response.text()).trim().slice(0, 200);
        throw new FinalError(detail ? `${failure}: ${detail}` : `${failure}.`);
      }
    } catch (error) {
      if (error instanceof FinalError) throw error;
      failure = `${label} failed (${errorMessage(error)})`;
      if (attempt === attempts) throw new Error(`${failure}.`);
    }
    console.log(`  ${failure}, retrying (${attempt + 1}/${attempts}).`);
    await new Promise((resolve) => setTimeout(resolve, 1_000 * 2 ** attempt));
  }
}

// Runs `task` over `items` with a fixed number of workers. The first error
// stops the workers from taking new items and is rethrown.
async function eachInParallel<T>(
  items: T[],
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failed = false;
  await Promise.all(
    Array.from({ length: parallelRequests }, async () => {
      while (!failed && next < items.length) {
        const item = items[next++];
        try {
          await task(item);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    }),
  );
}

function progress(label: string, total: number, totalBytes: number) {
  let done = 0;
  let doneBytes = 0;
  const since = Date.now();
  let lastLog = since;

  function line() {
    const percent = Math.floor((doneBytes / totalBytes) * 100);
    return `${label} ${done}/${total} files, ${megabytes(doneBytes)} of ${megabytes(totalBytes)} (${percent}%) in ${elapsed(since)}`;
  }

  return {
    tick(bytes: number) {
      done++;
      doneBytes += bytes;
      if (interactive) {
        process.stdout.write(`\r  ${line()}`);
      } else if (Date.now() - lastLog >= progressEvery && done < total) {
        lastLog = Date.now();
        console.log(`  ${line()}`);
      }
    },
    finish() {
      if (interactive) process.stdout.write("\n");
      else console.log(`  ${line()}`);
    },
  };
}

async function uploadAll(
  label: string,
  entries: Entry[],
  storage: string,
): Promise<void> {
  if (entries.length === 0) return;
  const bytes = entries.reduce((sum, entry) => sum + entry.size, 0);
  console.log(
    `Uploading ${label}: ${entries.length} files, ${megabytes(bytes)}`,
  );
  const bar = progress(label, entries.length, bytes);
  await eachInParallel(entries, async (entry) => {
    const body = await Bun.file(entry.path).bytes();
    const checksum = new Bun.CryptoHasher("sha256")
      .update(body)
      .digest("hex")
      .toUpperCase();
    await request(
      `Upload of ${entry.name}`,
      `${storage}/${remotePath(entry.path)}`,
      {
        method: "PUT",
        headers: {
          AccessKey: requireEnv("BUNNY_STORAGE_KEY"),
          "Content-Type": "application/octet-stream",
          Checksum: checksum,
        },
        body,
      },
    );
    bar.tick(entry.size);
  });
  bar.finish();
}

// Lists every directory the build has and checks that each local file is on
// the storage zone with the same size. Bunny already checked the content
// against the Checksum header during the upload.
async function verifyStorage(entries: Entry[], storage: string): Promise<void> {
  const directories = [...new Set(entries.map((entry) => dirname(entry.name)))];
  console.log(`Checking the storage zone: ${directories.length} folders`);
  const remote = new Map<string, number>();
  await eachInParallel(directories, async (directory) => {
    const path =
      directory === "."
        ? ""
        : `${directory.split(sep).map(encodeURIComponent).join("/")}/`;
    const response = await request(
      `Listing ${directory === "." ? "/" : directory}`,
      `${storage}/${path}`,
      { headers: { AccessKey: requireEnv("BUNNY_STORAGE_KEY") } },
    );
    const objects = (await response.json()) as StorageObject[];
    for (const object of objects) {
      if (object.IsDirectory) continue;
      remote.set(join(directory, object.ObjectName), object.Length);
    }
  });

  const missing: string[] = [];
  const wrongSize: string[] = [];
  for (const entry of entries) {
    const length = remote.get(entry.name);
    if (length === undefined) missing.push(entry.name);
    else if (length !== entry.size) {
      wrongSize.push(`${entry.name} (${length} bytes, expected ${entry.size})`);
    }
  }
  if (missing.length > 0 || wrongSize.length > 0) {
    const problems = [
      ...missing.map((name) => `  missing: ${name}`),
      ...wrongSize.map((name) => `  wrong size: ${name}`),
    ];
    throw new Error(
      `The storage zone doesn't match the build. The cache was not purged.\n${problems.join("\n")}`,
    );
  }
  console.log(`  All ${entries.length} files are on the storage zone.`);
}

async function purge() {
  const id = process.env.BUNNY_PULL_ZONE_ID;
  await request(
    "Cache purge",
    `https://api.bunny.net/pullzone/${id}/purgeCache`,
    {
      method: "POST",
      headers: { AccessKey: requireEnv("BUNNY_API_KEY") },
    },
  );
  console.log("Purged the pull zone cache.");
}

// Each version's index.html loads a hashed app.<hash>.js, so a live page that
// names the same file is the new build and not a cached copy.
async function verifyLive(siteUrl: string): Promise<void> {
  const bases = ["/", ...versions.archived.map((version) => version.base)];
  const pages = bases.map((base) => {
    const html = readFileSync(join(dist, base, "index.html"), "utf8");
    const marker = html.match(/src="([^"]*\/assets\/app\.[^"]+\.js)"/)?.[1];
    if (!marker)
      throw new Error(`No app script in ${join(base, "index.html")}.`);
    return { url: `${siteUrl}${base}`, marker };
  });

  console.log(`Checking the live site: ${pages.length} pages on ${siteUrl}`);
  const deadline = Date.now() + liveCheckTimeout;
  for (const page of pages) {
    let last = "";
    while (true) {
      try {
        const response = await fetch(page.url, {
          cache: "no-store",
          signal: AbortSignal.timeout(requestTimeout),
        });
        const body = await response.text();
        if (response.ok && body.includes(page.marker)) break;
        last = response.ok
          ? `still serves an older build (no ${page.marker})`
          : `returned ${response.status}`;
      } catch (error) {
        last = `failed (${errorMessage(error)})`;
      }
      if (Date.now() > deadline) {
        throw new Error(
          `${page.url} ${last} after ${liveCheckTimeout / 1000}s. The upload worked, so check the pull zone.`,
        );
      }
      console.log(`  ${page.url} ${last}, checking again in 5s.`);
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
    console.log(`  ${page.url} serves the new build.`);
  }
}

async function main() {
  checkSite();

  const entries = files(dist).map((path) => ({
    path,
    name: relative(dist, path),
    size: statSync(path).size,
  }));
  // Pages go after every asset has finished, so a page never points at an asset
  // that isn't uploaded yet.
  const assets = entries.filter((entry) => !entry.name.endsWith(".html"));
  const pages = entries.filter((entry) => entry.name.endsWith(".html"));
  const totalBytes = entries.reduce((sum, entry) => sum + entry.size, 0);

  if (dryRun) {
    for (const entry of [...assets, ...pages]) console.log(entry.name);
    console.log(
      `Dry run: ${entries.length} files, ${megabytes(totalBytes)}. Nothing was uploaded.`,
    );
  } else {
    await loadFromDopbase();
    const storage = storageUrl(requireEnv("BUNNY_STORAGE_URL"));
    requireEnv("BUNNY_STORAGE_KEY");
    requireEnv("BUNNY_PULL_ZONE_ID");
    requireEnv("BUNNY_API_KEY");
    const siteUrl = (process.env.DOCS_SITE_URL || documentationSiteUrl).replace(
      /\/+$/,
      "",
    );

    console.log(
      `Publishing ${entries.length} files (${megabytes(totalBytes)}) to ${storage}.`,
    );
    await uploadAll("assets", assets, storage);
    await uploadAll("pages", pages, storage);
    await verifyStorage(entries, storage);
    await purge();
    if (skipLiveCheck) console.log("Skipped the live site check.");
    else await verifyLive(siteUrl);
    console.log(`Published the docs in ${elapsed()}.`);
  }
}

// Print only the message, so a failed deploy in CI ends on one clear line.
main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exit(1);
});
