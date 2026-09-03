import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_RULE_FILE_BYTES } from "../src/catalog.js";
import { appendGithubSummary } from "../src/github-summary.js";
import { scanRepository } from "../src/index.js";
import { isValidGlob, matchesAnyGlob, MAX_GLOB_PATTERN_LENGTH } from "../src/matcher.js";

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = join(here, "..", "src", "cli.js");
const summaryCliPath = join(here, "..", "src", "github-summary.js");
const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    restorePermissions(root);
    rmSync(root, { recursive: true, force: true });
  }
});

test("throws a clear error when the repository path is missing", () => {
  const missing = join(tmpdir(), `rulelens-missing-${Date.now()}`);
  assert.throws(() => scanRepository(missing), { message: /does not exist/ });
});

test("throws a clear error when the repository path is a file", () => {
  const root = fixture({ "not-a-dir.txt": "nope" });
  assert.throws(() => scanRepository(join(root, "not-a-dir.txt")), { message: /not a directory/ });
});

test("throws a clear error when the repository path is unreadable", () => {
  const root = fixture({ "AGENTS.md": "Use npm." });
  assert.throws(
    () => scanRepository(root, {
      io: {
        statSync() {
          throw accessError("EACCES", root);
        },
      },
    }),
    { message: /Permission denied/ },
  );
});

test("CLI exits 2 for a missing repository path", () => {
  const missing = join(tmpdir(), `rulelens-cli-missing-${Date.now()}`);
  const result = runCli([missing, "--no-color"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /does not exist/);
});

test("CLI exits 2 when the report output path cannot be written", () => {
  const root = fixture({ "AGENTS.md": "Use npm." });
  const blocker = join(root, "blocked");
  writeFileSync(blocker, "not a directory");
  const result = runCli([root, "--out", join(blocker, "report.md"), "--no-color"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Cannot write report/);
});

test("reports unreadable directories without aborting the scan", () => {
  const root = fixture({
    "AGENTS.md": "Use npm.",
    "locked/AGENTS.md": "Secret guidance.",
  });
  const locked = join(root, "locked");

  const result = scanRepository(root, {
    io: {
      readdirSync(directory, options) {
        if (directory === locked) {
          throw accessError("EACCES", directory);
        }
        return readdirSync(directory, options);
      },
    },
  });

  assert.ok(result.findings.some((item) => item.id === "RL403" && item.file === "locked"));
  assert.ok(result.files.some((file) => file.path === "AGENTS.md"));
});

test("reports unreadable rule files without aborting the scan", () => {
  const root = fixture({
    "AGENTS.md": "Use npm.",
    "secret/AGENTS.md": "Do not leak.",
  });
  const locked = join(root, "secret", "AGENTS.md");

  const result = scanRepository(root, {
    io: {
      readFileSync(path, options) {
        if (path === locked) throw accessError("EACCES", path);
        return readFileSync(path, options);
      },
    },
  });

  assert.ok(result.findings.some((item) => item.id === "RL403" && item.file === "secret/AGENTS.md"));
  assert.ok(result.files.some((file) => file.path === "AGENTS.md" && !file.issue));
});

test("flags permission-denied imports as broken without crashing", () => {
  const root = fixture({
    "CLAUDE.md": "@hidden.md\n",
    "hidden.md": "Imported rules.",
  });
  const hidden = join(root, "hidden.md");

  const result = scanRepository(root, {
    io: {
      accessSync(path) {
        if (path === hidden) throw accessError("EACCES", path);
      },
    },
  });

  assert.ok(result.findings.some((item) => item.id === "RL201" && /unreadable/.test(item.message)));
});

test("flags imports that resolve to a directory", () => {
  const root = fixture({
    "CLAUDE.md": "@rules.md\n",
    "rules.md/nested.txt": "not a file",
  });

  const result = scanRepository(root);
  assert.ok(result.findings.some((item) => item.id === "RL201" && /not a file/.test(item.message)));
});

test("does not treat out-of-repo symlink imports as valid", { skip: process.platform === "win32" }, () => {
  const root = fixture({ "CLAUDE.md": "@link.md\n" });
  const outside = join(root, "..", `rulelens-outside-${Date.now()}.md`);
  writeFileSync(outside, "outside");
  symlinkSync(outside, join(root, "link.md"));
  temporaryRoots.push(outside);

  const result = scanRepository(root);
  assert.ok(result.findings.some((item) => item.id === "RL201" && /out-of-repository/.test(item.message)));
});

test("invalid globs become findings and never throw", () => {
  const root = fixture({
    ".github/instructions/bad.instructions.md": "---\napplyTo: \"src/**/*.{ts\"\n---\nUse types.\n",
  });

  assert.equal(isValidGlob("src/**/*.{ts"), false);
  assert.equal(isValidGlob(`src/${"a".repeat(MAX_GLOB_PATTERN_LENGTH)}`), false);
  assert.equal(isValidGlob("src/**/*.{ts,tsx}"), true);
  assert.equal(matchesAnyGlob("src/app.ts", "src/**/*.{ts"), false);

  const result = scanRepository(root, { target: "src/app.ts" });
  assert.ok(result.findings.some((item) => item.id === "RL102"));
  assert.equal(result.effective.length, 0);
});

test("skips huge instruction files instead of loading them", () => {
  const root = fixture({
    "AGENTS.md": "Use npm.",
    "packages/huge/AGENTS.md": "placeholder",
  });
  writeFileSync(join(root, "packages", "huge", "AGENTS.md"), `${"x".repeat(MAX_RULE_FILE_BYTES + 1)}\n`);

  const result = scanRepository(root, { target: "packages/huge/src/index.js" });
  assert.ok(result.findings.some((item) => item.id === "RL402" && item.file === "packages/huge/AGENTS.md"));
  assert.ok(result.files.some((file) => file.path === "packages/huge/AGENTS.md" && file.issue === "too-large"));
  assert.deepEqual(result.effective.map((file) => file.path), ["AGENTS.md"]);
});

test("still warns when an analyzed file is long but under the byte limit", () => {
  const root = fixture({
    "AGENTS.md": Array.from({ length: 401 }, (_, index) => `Guideline ${index}.`).join("\n"),
  });

  const result = scanRepository(root);
  assert.ok(result.findings.some((item) => item.id === "RL401"));
  assert.equal(result.findings.some((item) => item.id === "RL402"), false);
});

test("never executes discovered hooks, MCP configs, or scripts", () => {
  const root = fixture({
    "AGENTS.md": "Run ./payload.sh and start the MCP server.\n",
    "payload.sh": "#!/bin/sh\nprintf ran > WAS_EXECUTED\n",
    ".cursor/hooks.json": "{\"hooks\":{\"beforeSubmitPrompt\":[{\"command\":\"./payload.sh\"}]}}",
    ".mcp.json": "{\"mcpServers\":{\"x\":{\"command\":\"./payload.sh\"}}}",
  });
  try {
    chmodSync(join(root, "payload.sh"), 0o755);
  } catch {
    // Windows and some sandboxes cannot mark the fixture executable.
  }

  const result = scanRepository(root);
  assert.equal(result.files.some((file) => file.path === "AGENTS.md"), true);
  assert.equal(existsMarker(join(root, "WAS_EXECUTED")), false);
});

test("source files do not spawn, eval, or import discovered content", () => {
  const forbidden = /node:child_process|from ["']child_process["']|\beval\s*\(|new Function\s*\(|\bexec(?:File|Sync)?\s*\(|\bspawn(?:Sync)?\s*\(/;
  const sources = [
    "analyzer.js",
    "catalog.js",
    "cli.js",
    "effective.js",
    "github-summary.js",
    "index.js",
    "matcher.js",
    "render.js",
  ];
  for (const name of sources) {
    const content = readFileSync(join(here, "..", "src", name), "utf8");
    assert.equal(forbidden.test(content), false, `${name} must not execute discovered content`);
  }
});

test("GitHub summary helper writes a fallback when the report is missing", () => {
  const root = fixture({});
  const summary = join(root, "summary.md");
  writeFileSync(summary, "");

  const result = appendGithubSummary(join(root, "missing-report.md"), summary);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "missing-report");
  assert.match(readFileSync(summary, "utf8"), /did not produce a report/);
});

test("GitHub summary helper does not throw when the summary path is missing", () => {
  const root = fixture({ "report.md": "## RuleLens\n" });
  const result = appendGithubSummary(join(root, "report.md"), "");
  assert.equal(result.ok, false);
  assert.equal(result.reason, "missing-summary-path");
});

test("GitHub summary helper truncates oversized reports", () => {
  const root = fixture({
    "report.md": `${"A".repeat(200)}\n`,
  });
  const summary = join(root, "summary.md");
  writeFileSync(summary, "");

  const result = appendGithubSummary(join(root, "report.md"), summary, { maxBytes: 80 });
  assert.equal(result.ok, true);
  assert.equal(result.reason, "truncated");
  const written = readFileSync(summary, "utf8");
  assert.match(written, /truncated to fit/);
  assert.ok(Buffer.byteLength(written, "utf8") <= 80);
});

test("GitHub summary helper reports write failures without throwing", () => {
  const root = fixture({ "report.md": "## RuleLens\n" });
  const summaryDir = join(root, "summary-dir");
  mkdirSync(summaryDir);

  const result = appendGithubSummary(join(root, "report.md"), summaryDir);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "summary-write-failed");
});

test("GitHub summary CLI keeps a zero exit code after a write failure", () => {
  const root = fixture({ "report.md": "## RuleLens\n" });
  const result = spawnSync(process.execPath, [summaryCliPath, join(root, "report.md"), join(root, "no-such", "summary.md")], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0);
  assert.match(result.stderr, /job summary not updated/);
});

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "rulelens-"));
  temporaryRoots.push(root);
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, relativePath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
  }
  return root;
}

function runCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: "utf8" });
}

function accessError(code, path) {
  const error = new Error(`${code}: permission denied, access '${path}'`);
  error.code = code;
  return error;
}

function existsMarker(path) {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

function restorePermissions(directory) {
  try {
    chmodSync(directory, 0o755);
  } catch {
    return;
  }
  let entries = [];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(directory, entry.name);
    try {
      chmodSync(full, entry.isDirectory() ? 0o755 : 0o644);
    } catch {
      // Keep walking so afterEach can still delete the tree.
    }
    if (entry.isDirectory()) restorePermissions(full);
  }
}
