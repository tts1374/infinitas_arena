import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const releaseScript = fileURLToPath(new URL("./phase-d-release.mjs", import.meta.url));
const bumpScript = fileURLToPath(new URL("../bump-version.mjs", import.meta.url));
const downloadUrl = "https://github.com/tts1374/infinitas_arena/releases/download/v2.0.0/app.msi";
const workflows = [
  "Release Desktop",
  "Deploy INFINITAS ARENA Web to GitHub Pages",
  "Deploy infinitas-arena Worker",
];

// Intercept GitHub CLI before the release script imports spawnSync, on Windows and POSIX.
const mockGitHub = `
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const childProcess = require("node:child_process");
const { spawnSync } = childProcess;
childProcess.spawnSync = (command, args, options) => {
  if (command === "git" && ["push", "tag"].includes(args[0])) {
    throw new Error("Unexpected git write: " + args.join(" "));
  }
  if (command !== "gh") {
    return spawnSync(command, args, options);
  }
  appendFileSync(".git/gh-calls", JSON.stringify(args) + "\\n");
  if (args[0] === "run" && args[1] === "list") {
    const run = { databaseId: 123, createdAt: new Date().toISOString(), headBranch: "main" };
    return { status: 0, stdout: JSON.stringify([run]) };
  }
  if (args[0] === "release" && args[1] === "view") {
    const release = JSON.parse(readFileSync(".git/mock-release.json", "utf8"));
    return release === null
      ? { status: 1, stderr: "release not found" }
      : { status: 0, stdout: JSON.stringify(release) };
  }
  if (args[0] === "release" && args[1] === "edit") {
    const notes = readFileSync(args[args.indexOf("--notes-file") + 1], "utf8");
    writeFileSync(".git/release-notes", notes);
    return { status: 0, stdout: "" };
  }
  if (args[0] === "--version" || ["workflow run", "run watch"].includes(args.slice(0, 2).join(" "))) {
    return { status: 0, stdout: "" };
  }
  throw new Error("Unexpected gh command: " + args.join(" "));
};
require("node:module").syncBuiltinESMExports();
`;

function setup(t, { mixed = false } = {}) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "phase-d-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const write = (file, content) => {
    const filePath = path.join(cwd, file);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, "utf8");
  };

  git("init", "--quiet", "--initial-branch=main", "--template=");
  git("config", "user.name", "Release tests");
  git("config", "user.email", "release-test@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  git("config", "core.hooksPath", ".git/hooks");
  git("commit", "--quiet", "--allow-empty", "-m", "Previous release");
  const fromRef = git("rev-parse", "HEAD");

  write("package.json", JSON.stringify({
    version: "2.0.0",
    scripts: { "version:bump": "node scripts/bump-version.mjs" },
  }, null, 2) + "\n");
  for (const name of ["packages/shared", "apps/client", "apps/worker", "apps/update-worker"]) {
    write(`${name}/package.json`, '{\n  "version": "2.0.0"\n}\n');
  }
  write("apps/web/index.html", "<!doctype html>\n");
  write("apps/client/src-tauri/tauri.conf.json", mixed ? '{"version":"2.0.0"}\n' : '{\n  "version": "2.0.0"\n}\n');
  write("apps/client/src-tauri/Cargo.toml", `[package]\nname = "fixture"\nversion = "${mixed ? "1.5.0" : "2.0.0"}"\n`);
  mkdirSync(path.join(cwd, "scripts"));
  copyFileSync(bumpScript, path.join(cwd, "scripts/bump-version.mjs"));
  git("add", ".");
  git("commit", "--quiet", "-m", "Release candidate");
  write(".git/mock-gh.cjs", mockGitHub);
  write(".git/mock-release.json", JSON.stringify({
    isDraft: false,
    isPrerelease: false,
    assets: ["app.msi", "app.msi.sig", "latest.json"].map((name) => ({ name })),
    body: "- Windows (windows-x86_64): https://legacy.example/releases/2.0.0/windows-x86_64/app.msi",
  }));

  return {
    git,
    write,
    readReleaseNotes: () => readFileSync(path.join(cwd, ".git/release-notes"), "utf8"),
    run(...options) {
      write(".git/gh-calls", "");
      const result = spawnSync(process.execPath, [
        "--require", path.join(cwd, ".git/mock-gh.cjs"), releaseScript,
        "--version", "2.0.0", "--from-ref", fromRef, "--no-bump-min-supported",
        "--no-push", "--no-update-release-notes", ...options,
      ], { cwd, encoding: "utf8", timeout: 15_000 });
      assert.ifError(result.error);
      const calls = readFileSync(path.join(cwd, ".git/gh-calls"), "utf8")
        .trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
        .filter(([command]) => command !== "--version");
      return { ...result, calls };
    },
  };
}

function plannedWorkflows(stdout) {
  return [...stdout.matchAll(/^\[dry-run\] gh workflow run "([^"]+)"/gm)].map(([, name]) => name);
}

function workflowCalls(names) {
  return names.flatMap((name) => [
    ["workflow", "run", name],
    ["run", "list", "--workflow", name],
    ["run", "watch", "123"],
  ]);
}

function callSummary(calls) {
  return calls.map((args) => args.slice(0, args[1] === "list" ? 4 : 3));
}

test("dry-run plans Desktop, Web, and Worker in that order and skips an already-applied bump", (t) => {
  const repo = setup(t);
  const head = repo.git("rev-parse", "HEAD");
  const result = repo.run("--dry-run");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(plannedWorkflows(result.stdout), workflows);
  assert.match(result.stdout, /Already at 2\.0\.0; skipping version bump commit/);
  const warning = result.stdout.indexOf("old-client matches have ended");
  assert.ok(warning > result.stdout.indexOf(`gh workflow run "${workflows[1]}"`));
  assert.ok(warning < result.stdout.indexOf(`gh workflow run "${workflows[2]}"`));
  assert.deepEqual(result.calls, []);
  assert.equal(repo.git("rev-parse", "HEAD"), head);
  assert.equal(repo.git("status", "--short"), "");
});

test("already-applied bump advances through the workflows and release notes without committing", (t) => {
  const repo = setup(t);
  const head = repo.git("rev-parse", "HEAD");
  const result = repo.run("--update-release-notes");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(callSummary(result.calls), [
    ...workflowCalls(workflows), ["release", "view", "v2.0.0"], ["release", "edit", "v2.0.0"],
  ]);
  assert.ok(repo.readReleaseNotes().includes(`- Windows (windows-x86_64): ${downloadUrl}`));
  assert.match(result.stdout, /Already at 2\.0\.0; skipping version bump commit/);
  assert.equal(repo.git("rev-parse", "HEAD"), head);
  assert.equal(repo.git("status", "--short"), "");
});

test("dry-run renders the GitHub asset URL even with the legacy R2 option", (t) => {
  const repo = setup(t);
  const plan = repo.run(
    "--dry-run", "--update-release-notes", "--public-r2-base-url", "https://legacy.example",
    "--download-url", downloadUrl, "--fix", "Example fix",
  );
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(plan.stdout.includes(`- Windows (windows-x86_64): ${downloadUrl}`));
  assert.match(plan.stdout, /- Example fix/);
  assert.doesNotMatch(plan.stdout, /legacy\.example/);
  assert.deepEqual(plan.calls, []);
});

test("an installer URL for a different version fails before any workflow dispatch", (t) => {
  const repo = setup(t);
  const result = repo.run("--update-release-notes", "--download-url", downloadUrl.replace("v2.0.0", "v2.0.1"));
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /--download-url must match the versioned GitHub Release asset/);
  assert.deepEqual(result.calls, []);
});

test("release notes cannot create or edit a missing, draft, or incomplete release", (t) => {
  const repo = setup(t);
  for (const release of [
    null,
    { isDraft: true, isPrerelease: false, assets: ["app.msi", "app.msi.sig", "latest.json"].map((name) => ({ name })) },
    { isDraft: false, isPrerelease: false, assets: [{ name: "app.msi" }] },
  ]) {
    repo.write(".git/mock-release.json", JSON.stringify(release));
    const result = repo.run(
      "--skip-desktop-release", "--skip-web-deploy", "--skip-worker-deploy",
      "--update-release-notes", "--create-release-if-missing",
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /release not found|Wait for Release Desktop to publish/);
    assert.deepEqual(callSummary(result.calls), [["release", "view", "v2.0.0"]]);
  }
});

test("a staged release can publish Desktop and Web first and dispatch only Worker later", (t) => {
  const repo = setup(t);
  const first = ["--skip-worker-deploy"];
  const later = ["--skip-desktop-release", "--skip-web-deploy", "--force-worker-deploy"];
  for (const [flags, expected, deploysWorker] of [
    [first, workflows.slice(0, 2), false],
    [later, workflows.slice(2), true],
  ]) {
    const plan = repo.run(...flags, "--dry-run");
    assert.equal(plan.status, 0, plan.stderr);
    assert.deepEqual(plannedWorkflows(plan.stdout), expected);
    assert.deepEqual(plan.calls, []);
    const execution = repo.run(...flags);
    assert.equal(execution.status, 0, execution.stderr);
    assert.deepEqual(callSummary(execution.calls), workflowCalls(expected));
    assert.equal(execution.stdout.includes("old-client matches have ended"), deploysWorker);
  }
});

test("a mixed-version release plans and commits only the outdated manifest", (t) => {
  const repo = setup(t, { mixed: true });
  const head = repo.git("rev-parse", "HEAD");
  const cargo = "apps/client/src-tauri/Cargo.toml";
  const plan = repo.run("--dry-run");
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /\[dry-run\] 1 file\(s\) would be updated/);
  assert.deepEqual([...plan.stdout.matchAll(/^\[update\] ([^:]+):/gm)].map(([, file]) => file), [cargo]);
  assert.equal(repo.git("rev-parse", "HEAD"), head);
  assert.equal(repo.git("status", "--short"), "");

  const execution = repo.run();
  assert.equal(execution.status, 0, execution.stderr);
  assert.equal(repo.git("rev-parse", "HEAD^"), head);
  assert.equal(repo.git("diff", "--name-only", "HEAD^", "HEAD"), cargo);
  assert.match(repo.git("show", `HEAD:${cargo}`), /version = "2\.0\.0"/);
  assert.equal(repo.git("status", "--short"), "");
});

test("dirty working trees are rejected before bumping or dispatching", (t) => {
  const repo = setup(t, { mixed: true });
  const head = repo.git("rev-parse", "HEAD");
  repo.write("apps/web/index.html", "dirty\n");
  for (const flags of [["--dry-run"], []]) {
    const result = repo.run(...flags);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Working tree is not clean/);
    assert.deepEqual(result.calls, []);
    assert.equal(repo.git("rev-parse", "HEAD"), head);
    assert.equal(repo.git("status", "--short"), "M apps/web/index.html");
  }
});

test("an explicit dirty-tree override keeps unrelated staged files out of the bump commit", (t) => {
  const repo = setup(t, { mixed: true });
  repo.write("apps/web/index.html", "staged\n");
  repo.git("add", "apps/web/index.html");
  const result = repo.run("--allow-dirty");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(repo.git("diff", "--name-only", "HEAD^", "HEAD"), "apps/client/src-tauri/Cargo.toml");
  assert.equal(repo.git("diff", "--cached", "--name-only"), "apps/web/index.html");
});
