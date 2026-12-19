// Publishes a release to npm: one @dopbase/<os>-<arch> package per build in
// npm/platforms.json, then the dopbase package, whose `dopbase` command
// starts the build npm installed for the machine.
//
//   bun run publish:npm -- --version <X.Y.Z> --assets <DIR> [--dry-run]
//
// <DIR> holds the release archives and checksums.txt, as the Release
// workflow's verified bundle or `gh release download <X.Y.Z> --dir <DIR>`
// leaves them. The script refuses to publish when:
//
//   - the version isn't X.Y.Z
//   - an archive is missing or doesn't match checksums.txt
//   - an archive's binary doesn't come out of it
//   - the dopbase package on npm already has a newer latest version
//
// A package npm already has at this version is skipped, so a run that
// stopped halfway can be run again. The platform packages go first: the
// dopbase package depends on them, and an install must never find one
// missing.
//
// --dry-run builds every package and runs `npm publish --dry-run`, which
// prints what each tarball would hold and uploads nothing.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const TEMPLATE = join(ROOT, "npm");
const WRAPPER = "dopbase";
// Provenance and npm's trusted publishing need the repository field to match
// the repository the Release workflow runs in.
const REPOSITORY = {
  type: "git",
  url: "git+https://github.com/dophq/dopbase.git",
};
// npm 11.5.1 is the first release that publishes through trusted publishing.
const TRUSTED_NPM: Version = [11, 5, 1];

type Version = [number, number, number];
type Platform = {
  package: string;
  asset: string;
  os: string;
  cpu: string[];
  label: string;
};

function fail(message: string): never {
  console.error(`\nNot published: ${message}`);
  process.exit(1);
}

function step(message: string) {
  console.log(`\n==> ${message}`);
}

function parseVersion(value: string): Version | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compare(a: Version, b: Version): number {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function readArgs(): { version: string; assets: string; dryRun: boolean } {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  let version: string | undefined;
  let assets: string | undefined;
  let dryRun = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--version") version = args[++index];
    else if (arg === "--assets") assets = args[++index];
    else fail(`unknown option ${arg}`);
  }
  if (!version) fail("--version <X.Y.Z> is required.");
  if (!assets) fail("--assets <DIR> is required.");
  return { version, assets: resolve(assets), dryRun };
}

function platforms(): Platform[] {
  return JSON.parse(readFileSync(join(TEMPLATE, "platforms.json"), "utf8"));
}

function archiveName(version: string, platform: Platform): string {
  const extension = platform.os === "win32" ? "zip" : "tar.gz";
  return `dopbase_${version}_${platform.asset}.${extension}`;
}

function binaryName(platform: Platform): string {
  return platform.os === "win32" ? "dopbase.exe" : "dopbase";
}

function checkArchives(version: string, assets: string, list: Platform[]) {
  const manifest = join(assets, "checksums.txt");
  if (!existsSync(manifest)) fail(`${manifest} is missing.`);
  const sums = new Map<string, string>();
  for (const line of readFileSync(manifest, "utf8").split("\n")) {
    const [hash, name] = line.trim().split(/\s+/);
    if (hash && name) sums.set(name, hash);
  }
  for (const platform of list) {
    const name = archiveName(version, platform);
    const path = join(assets, name);
    if (!existsSync(path)) fail(`${name} is missing from ${assets}.`);
    const actual = new Bun.CryptoHasher("sha256")
      .update(new Uint8Array(readFileSync(path)))
      .digest("hex");
    if (sums.get(name) !== actual) {
      fail(`${name} doesn't match checksums.txt.`);
    }
  }
  console.log(`All ${list.length} archives match checksums.txt.`);
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) fail(`cannot run ${command}: ${result.error.message}`);
  return {
    status: result.status,
    stdout: result.stdout.toString().trim(),
    stderr: result.stderr.toString().trim(),
  };
}

function extract(archive: string, member: string, directory: string) {
  const result = archive.endsWith(".zip")
    ? run("unzip", ["-o", "-q", archive, member, "-d", directory])
    : run("tar", ["-xzf", archive, "-C", directory, member]);
  if (result.status !== 0 || !existsSync(join(directory, member))) {
    fail(`couldn't take ${member} out of ${archive}:\n${result.stderr}`);
  }
}

function writeJson(path: string, value: unknown) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function copyLegal(directory: string) {
  for (const name of ["LICENSE", "NOTICE"]) {
    copyFileSync(join(ROOT, name), join(directory, name));
  }
}

function buildPlatform(
  version: string,
  assets: string,
  out: string,
  platform: Platform,
): string {
  const directory = join(out, platform.package.replace("/", "__"));
  const bin = join(directory, "bin");
  mkdirSync(bin, { recursive: true });
  const binary = binaryName(platform);
  extract(join(assets, archiveName(version, platform)), binary, bin);
  chmodSync(join(bin, binary), 0o755);
  copyLegal(directory);
  writeFileSync(
    join(directory, "README.md"),
    `# ${platform.package}\n\nThe dopbase binary for ${platform.label}. Install [dopbase](https://www.npmjs.com/package/dopbase) instead, which picks this package for you.\n`,
  );
  writeJson(join(directory, "package.json"), {
    name: platform.package,
    version,
    description: `The dopbase binary for ${platform.label}.`,
    license: "Apache-2.0",
    homepage: "https://dopbase.com",
    repository: REPOSITORY,
    os: [platform.os],
    cpu: platform.cpu,
    files: ["bin", "LICENSE", "NOTICE", "README.md"],
    // Yarn's Plug'n'Play would otherwise keep the binary inside a zip.
    preferUnplugged: true,
  });
  return directory;
}

function buildWrapper(version: string, out: string, list: Platform[]): string {
  const directory = join(out, WRAPPER);
  mkdirSync(directory, { recursive: true });
  cpSync(join(TEMPLATE, "bin"), join(directory, "bin"), { recursive: true });
  chmodSync(join(directory, "bin", "dopbase.js"), 0o755);
  for (const name of ["platforms.json", "README.md"]) {
    copyFileSync(join(TEMPLATE, name), join(directory, name));
  }
  copyLegal(directory);
  writeJson(join(directory, "package.json"), {
    name: WRAPPER,
    version,
    description:
      "The Dopbase CLI: a self-hosted secrets manager that replaces .env files.",
    keywords: ["secrets", "secrets-manager", "env", "dotenv", "cli"],
    license: "Apache-2.0",
    homepage: "https://dopbase.com",
    bugs: "https://github.com/dophq/dopbase/issues",
    repository: REPOSITORY,
    bin: { dopbase: "bin/dopbase.js" },
    files: ["bin", "platforms.json", "LICENSE", "NOTICE", "README.md"],
    engines: { node: ">=18" },
    // Exact versions: the shim and the binary come from one release.
    optionalDependencies: Object.fromEntries(
      list.map((platform) => [platform.package, version]),
    ),
  });
  return directory;
}

// Whether npm has `name` at `version`. `npm view` prints nothing for a
// version a package doesn't have and fails with E404 for a package npm has
// never seen; any other failure stops the publish.
function published(name: string, version: string): boolean {
  const result = run("npm", ["view", `${name}@${version}`, "version"]);
  if (result.status === 0) return result.stdout === version;
  if (result.stderr.includes("E404")) return false;
  fail(`npm view ${name}@${version} failed:\n${result.stderr}`);
}

function checkLatest(version: string, parsed: Version) {
  const result = run("npm", ["view", WRAPPER, "dist-tags.latest"]);
  if (result.status !== 0) {
    if (result.stderr.includes("E404")) {
      console.log(`npm has no ${WRAPPER} package yet.`);
      return;
    }
    fail(`npm view ${WRAPPER} failed:\n${result.stderr}`);
  }
  const latest = parseVersion(result.stdout);
  if (!latest) fail(`npm's latest ${WRAPPER} is ${result.stdout}, not X.Y.Z.`);
  // npm moves `latest` to whatever was published last, so an older release
  // would become the one everybody installs.
  if (compare(latest, parsed) > 0) {
    fail(`npm's latest ${WRAPPER} is ${result.stdout}, newer than ${version}.`);
  }
  console.log(`npm's latest ${WRAPPER} is ${result.stdout}.`);
}

function checkTrustedNpm() {
  const result = run("npm", ["--version"]);
  const version = parseVersion(result.stdout);
  if (!version || compare(version, TRUSTED_NPM) < 0) {
    fail(
      `trusted publishing needs npm ${TRUSTED_NPM.join(".")} or later; this runner has ${result.stdout || "none"}.`,
    );
  }
}

function publish(directory: string, dryRun: boolean) {
  const args = ["publish", directory, "--access", "public"];
  if (dryRun) args.push("--dry-run");
  const result = spawnSync("npm", args, { stdio: "inherit" });
  if (result.error) fail(`cannot run npm: ${result.error.message}`);
  if (result.status !== 0) fail(`npm publish ${directory} failed.`);
}

function main() {
  const { version, assets, dryRun } = readArgs();
  const parsed = parseVersion(version);
  if (!parsed) fail(`${version} isn't an X.Y.Z version.`);
  const list = platforms();

  step("Checking the release archives");
  checkArchives(version, assets, list);

  step("Checking npm");
  if (process.env.GITHUB_ACTIONS === "true") checkTrustedNpm();
  checkLatest(version, parsed);

  step("Building the packages");
  const out = mkdtempSync(join(tmpdir(), "dopbase-npm-"));
  try {
    const packages = [
      ...list.map((platform) => ({
        name: platform.package,
        directory: buildPlatform(version, assets, out, platform),
      })),
      { name: WRAPPER, directory: buildWrapper(version, out, list) },
    ];
    for (const { name, directory } of packages) {
      if (published(name, version)) {
        console.log(`${name}@${version} is already on npm.`);
        continue;
      }
      step(`Publishing ${name}@${version}${dryRun ? " (dry run)" : ""}`);
      publish(directory, dryRun);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  console.log(`\nDone: ${WRAPPER}@${version}${dryRun ? " (dry run)" : ""}.`);
}

main();
