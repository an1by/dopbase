#!/usr/bin/env node
// Starts the native dopbase binary from the platform package npm installed
// next to this one, and exits the way it exited.
"use strict";

const { spawn } = require("node:child_process");
const { closeSync, openSync } = require("node:fs");
const { constants } = require("node:os");
const { dirname, join } = require("node:path");

// scripts/npm-publish.ts builds the platform packages from the same list,
// so a build this shim looks for is always one that was published.
const PLATFORMS = require("../platforms.json");

function fail(message) {
  process.stderr.write(`dopbase: ${message}\n`);
  process.exit(1);
}

function binaryPath() {
  const platform = PLATFORMS.find(
    (entry) =>
      entry.os === process.platform && entry.cpu.includes(process.arch),
  );
  if (!platform) {
    fail(
      `there is no dopbase build for ${process.platform} ${process.arch}. Run the Docker image instead: https://hub.docker.com/r/dopbase/dopbase`,
    );
  }
  const name = platform.package;
  let manifest;
  try {
    manifest = require.resolve(`${name}/package.json`);
  } catch {
    fail(
      `${name} isn't installed. npm skips it when optional dependencies are turned off, so reinstall without --omit=optional or --no-optional.`,
    );
  }
  const file = process.platform === "win32" ? "dopbase.exe" : "dopbase";
  return join(dirname(manifest), "bin", file);
}

// The same test the binary uses for `dopbase run`: a process with a
// controlling terminal shares its process group with the binary, so Ctrl-C
// and Ctrl-\ already reached the binary from the terminal.
function hasTerminal() {
  try {
    closeSync(openSync("/dev/tty", "r"));
    return true;
  } catch {
    return false;
  }
}

// Signals that reach only this process are passed on, so a process manager
// that stops the shim stops the binary too. The rest are swallowed so the
// shim stays alive to report the binary's exit. On Windows, Ctrl-C reaches
// every process on the console, and Node can only kill a child outright, so
// nothing is passed on there.
function relaySignals(child) {
  const handlers = new Map();
  const listen = (signal, handler) => {
    handlers.set(signal, handler);
    process.on(signal, handler);
  };
  const ignore = () => {};
  const forward = (signal) => () => child.kill(signal);
  if (process.platform === "win32") {
    listen("SIGINT", ignore);
    listen("SIGBREAK", ignore);
  } else {
    const fromTerminal = hasTerminal();
    listen("SIGINT", fromTerminal ? ignore : forward("SIGINT"));
    listen("SIGQUIT", fromTerminal ? ignore : forward("SIGQUIT"));
    listen("SIGTERM", forward("SIGTERM"));
    listen("SIGHUP", forward("SIGHUP"));
  }
  return () => {
    for (const [signal, handler] of handlers) process.off(signal, handler);
  };
}

const child = spawn(binaryPath(), process.argv.slice(2), { stdio: "inherit" });
const stopRelaying = relaySignals(child);

child.on("error", (error) => {
  stopRelaying();
  fail(`couldn't start the binary: ${error.message}`);
});

child.on("exit", (code, signal) => {
  stopRelaying();
  if (signal) {
    // Ending by the same signal keeps a shell's "128 + n" status and its
    // message, so callers can't tell the shim was there.
    process.kill(process.pid, signal);
    process.exit(128 + (constants.signals[signal] ?? 0));
  }
  process.exit(code ?? 1);
});
