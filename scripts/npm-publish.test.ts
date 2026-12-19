import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, test } from "bun:test";

const TEMPLATE = resolve("npm");
const SCRIPT = resolve("scripts/npm-publish.ts");
const PLATFORMS: {
  package: string;
  asset: string;
  os: string;
  cpu: string[];
}[] = JSON.parse(readFileSync(join(TEMPLATE, "platforms.json"), "utf8"));
const unix = process.platform !== "win32";

// Temp folders made by the current test, removed after it finishes.
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "dopbase-npm-test-"));
  roots.push(root);
  return root;
}

function executable(path: string, content: string): void {
  writeFileSync(path, content, { mode: 0o755 });
}

// ---- The shim -------------------------------------------------------------

// node_modules as npm lays it out: the dopbase package and, unless
// `withBinary` is false, the platform package for this machine with `binary`
// as its build.
function installed(binary: string, withBinary = true): string {
  const root = tempRoot();
  const wrapper = join(root, "node_modules/dopbase");
  cpSync(join(TEMPLATE, "bin"), join(wrapper, "bin"), { recursive: true });
  cpSync(join(TEMPLATE, "platforms.json"), join(wrapper, "platforms.json"));
  const platform = PLATFORMS.find(
    (entry) =>
      entry.os === process.platform && entry.cpu.includes(process.arch),
  );
  if (withBinary && platform) {
    const directory = join(root, "node_modules", platform.package);
    mkdirSync(join(directory, "bin"), { recursive: true });
    writeFileSync(join(directory, "package.json"), "{}\n");
    executable(join(directory, "bin/dopbase"), binary);
  }
  return join(wrapper, "bin/dopbase.js");
}

test.skipIf(!unix)(
  "the shim passes arguments through and exits with the binary's code",
  () => {
    const shim = installed('#!/bin/sh\nprintf "%s\\n" "$@"\nexit 3\n');

    const result = spawnSync("node", [shim, "run", "my app", "--", "npm"], {
      encoding: "utf8",
    });

    assert.equal(result.stdout, "run\nmy app\n--\nnpm\n");
    assert.equal(result.status, 3);
  },
);

test("the shim names the platform package when npm skipped it", () => {
  const shim = installed("", false);

  const result = spawnSync("node", [shim, "--version"], { encoding: "utf8" });

  const platform = PLATFORMS.find(
    (entry) =>
      entry.os === process.platform && entry.cpu.includes(process.arch),
  );
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    new RegExp(`${platform?.package} isn't installed`),
  );
});

test.skipIf(!unix)(
  "the shim passes SIGTERM on to the binary",
  async () => {
    const root = tempRoot();
    const ready = join(root, "ready");
    const received = join(root, "received");
    const shim = installed(`#!/bin/sh
trap 'echo TERM > "${received}"; exit 0' TERM
: > "${ready}"
while :; do sleep 0.05; done
`);
    const child = spawn("node", [shim], { stdio: "ignore" });
    const exited = new Promise<number | null>((done) =>
      child.on("exit", (code) => done(code)),
    );
    while (!existsSync(ready)) await Bun.sleep(20);

    child.kill("SIGTERM");

    assert.equal(await exited, 0);
    assert.equal(readFileSync(received, "utf8"), "TERM\n");
  },
  10_000,
);

test.skipIf(!unix)("the shim ends by the signal that ended the binary", () => {
  const shim = installed("#!/bin/sh\nkill -TERM $$\n");

  const result = spawnSync("node", [shim], { encoding: "utf8" });

  assert.equal(result.signal, "SIGTERM");
});

// ---- publish:npm ----------------------------------------------------------

// A release folder as the Release workflow leaves it: one archive per
// platform, each holding a binary that names its platform, and checksums.txt.
function release(version = "1.2.3"): string {
  const root = tempRoot();
  const assets = join(root, "assets");
  mkdirSync(assets);
  const sums: string[] = [];
  for (const platform of PLATFORMS) {
    const staging = join(root, "staging", platform.asset);
    mkdirSync(staging, { recursive: true });
    const windows = platform.os === "win32";
    const binary = windows ? "dopbase.exe" : "dopbase";
    executable(join(staging, binary), `binary for ${platform.asset}\n`);
    const archive = `dopbase_${version}_${platform.asset}.${windows ? "zip" : "tar.gz"}`;
    const packed = windows
      ? spawnSync("zip", ["-q", join(assets, archive), binary], {
          cwd: staging,
        })
      : spawnSync("tar", [
          "-czf",
          join(assets, archive),
          "-C",
          staging,
          binary,
        ]);
    assert.equal(packed.status, 0, packed.stderr?.toString());
    const hash = new Bun.CryptoHasher("sha256")
      .update(new Uint8Array(readFileSync(join(assets, archive))))
      .digest("hex");
    sums.push(`${hash}  ${archive}`);
  }
  writeFileSync(join(assets, "checksums.txt"), `${sums.join("\n")}\n`);
  return root;
}

// Runs publish:npm against a fake npm. NPM_PUBLISHED lists the specs npm
// already has, NPM_LATEST is the dopbase package's latest version. Each
// publish is logged in order and its folder copied to captured/.
function publishNpm(
  root: string,
  env: { NPM_PUBLISHED?: string; NPM_LATEST?: string } = {},
  version = "1.2.3",
) {
  mkdirSync(join(root, "bin"), { recursive: true });
  mkdirSync(join(root, "captured"), { recursive: true });
  executable(
    join(root, "bin/npm"),
    `#!/bin/sh
case "$1" in
  --version) echo 11.6.0 ;;
  view)
    if [ "$3" = dist-tags.latest ]; then
      [ -n "$NPM_LATEST" ] && { echo "$NPM_LATEST"; exit 0; }
      echo "npm error code E404" >&2; exit 1
    fi
    case " $NPM_PUBLISHED " in *" $2 "*) echo "\${2##*@}"; exit 0 ;; esac
    echo "npm error code E404" >&2; exit 1 ;;
  publish)
    name=$(node -p "require('$2/package.json').name")
    echo "$name" >> "$NPM_LOG"
    cp -R "$2" "$NPM_CAPTURE/$(echo "$name" | tr / _)" ;;
  *) exit 1 ;;
esac
`,
  );
  return spawnSync(
    "bun",
    [SCRIPT, "--version", version, "--assets", join(root, "assets")],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        NPM_LOG: join(root, "published"),
        NPM_CAPTURE: join(root, "captured"),
        NPM_PUBLISHED: env.NPM_PUBLISHED ?? "",
        NPM_LATEST: env.NPM_LATEST ?? "",
      },
    },
  );
}

function publishedNames(root: string): string[] {
  const log = join(root, "published");
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
}

function captured(root: string, name: string): string {
  return join(root, "captured", name.replace("/", "_"));
}

test.skipIf(!unix)(
  "publish:npm publishes every platform package before the dopbase package",
  () => {
    const root = release();

    const result = publishNpm(root);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(publishedNames(root), [
      ...PLATFORMS.map((platform) => platform.package),
      "dopbase",
    ]);
  },
);

test.skipIf(!unix)(
  "each platform package carries the executable binary from its own archive",
  () => {
    const root = release();

    const result = publishNpm(root);

    assert.equal(result.status, 0, result.stderr);
    for (const platform of PLATFORMS) {
      const binary = join(
        captured(root, platform.package),
        "bin",
        platform.os === "win32" ? "dopbase.exe" : "dopbase",
      );
      assert.equal(
        readFileSync(binary, "utf8"),
        `binary for ${platform.asset}\n`,
      );
      assert.equal(statSync(binary).mode & 0o111, 0o111, binary);
    }
  },
);

test.skipIf(!unix)(
  "the dopbase package pins every platform package to the release version",
  () => {
    const root = release();

    const result = publishNpm(root);

    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(
      readFileSync(join(captured(root, "dopbase"), "package.json"), "utf8"),
    );
    assert.deepEqual(
      manifest.optionalDependencies,
      Object.fromEntries(
        PLATFORMS.map((platform) => [platform.package, "1.2.3"]),
      ),
    );
  },
);

test.skipIf(!unix)("publish:npm skips packages npm already has", () => {
  const root = release();
  const [first] = PLATFORMS;

  const result = publishNpm(root, {
    NPM_PUBLISHED: `${first.package}@1.2.3`,
    NPM_LATEST: "1.2.2",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(publishedNames(root), [
    ...PLATFORMS.slice(1).map((platform) => platform.package),
    "dopbase",
  ]);
});

test.skipIf(!unix)(
  "publish:npm refuses a version older than npm's latest",
  () => {
    const root = release();

    const result = publishNpm(root, { NPM_LATEST: "1.3.0" });

    assert.equal(result.status, 1);
    assert.deepEqual(publishedNames(root), []);
  },
);

test.skipIf(!unix)(
  "publish:npm refuses an archive that doesn't match checksums.txt",
  () => {
    const root = release();
    const assets = join(root, "assets");
    const archive = readdirSync(assets).find((name) => name.endsWith(".zip"));
    writeFileSync(join(assets, archive ?? ""), "tampered\n");

    const result = publishNpm(root);

    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`${archive} doesn't match`));
    assert.deepEqual(publishedNames(root), []);
  },
);
