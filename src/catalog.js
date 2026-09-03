import {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { normalizePath } from "./matcher.js";

export const MAX_RULE_FILE_BYTES = 512 * 1024;

const IGNORED_DIRECTORIES = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "vendor",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
]);

const defaultIo = {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
};

export function resolveIo(io) {
  return io ? { ...defaultIo, ...io } : defaultIo;
}

export function discoverRuleFiles(root, options = {}) {
  const problems = options.problems ?? [];
  const io = resolveIo(options.io);
  assertScanRoot(root, io);

  const found = [];
  walk(root, root, found, problems, io);
  return found.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

function assertScanRoot(root, io) {
  let stats;
  try {
    stats = io.statSync(root);
  } catch (error) {
    throw scanAccessError(root, error);
  }
  if (!stats.isDirectory()) {
    const error = new Error(`Repository path is not a directory: ${root}`);
    error.code = "ENOTDIR";
    throw error;
  }
}

function scanAccessError(root, error) {
  if (error?.code === "ENOENT") {
    return Object.assign(new Error(`Repository path does not exist: ${root}`), { code: "ENOENT" });
  }
  if (error?.code === "EACCES") {
    return Object.assign(new Error(`Permission denied reading repository path: ${root}`), { code: "EACCES" });
  }
  return Object.assign(
    new Error(`Cannot access repository path: ${root}`),
    { code: error?.code || "UNKNOWN" },
  );
}

function walk(root, directory, found, problems, io) {
  let entries;
  try {
    entries = io.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    const relativeDirectory = normalizePath(relative(root, directory)) || ".";
    if (directory === root) {
      throw scanAccessError(root, error);
    }
    problems.push({
      type: "unreadable-directory",
      path: relativeDirectory,
      code: error?.code || "UNKNOWN",
    });
    return;
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) walk(root, join(directory, entry.name), found, problems, io);
      continue;
    }
    if (!entry.isFile()) continue;

    const absolutePath = join(directory, entry.name);
    const relativePath = normalizePath(relative(root, absolutePath));
    const classification = classifyRuleFile(relativePath);
    if (!classification) continue;

    const record = readRuleRecord(absolutePath, relativePath, classification, io);
    found.push(record);
  }
}

function readRuleRecord(absolutePath, relativePath, classification, io) {
  let stats;
  try {
    stats = io.statSync(absolutePath);
  } catch (error) {
    return makeRuleRecord(relativePath, absolutePath, classification, "", {
      code: "unreadable",
      errorCode: error?.code || "UNKNOWN",
    });
  }

  if (!stats.isFile()) {
    return makeRuleRecord(relativePath, absolutePath, classification, "", {
      code: "unreadable",
      errorCode: "ENOTDIR",
    });
  }

  if (stats.size > MAX_RULE_FILE_BYTES) {
    return makeRuleRecord(relativePath, absolutePath, classification, "", {
      code: "too-large",
      size: stats.size,
    });
  }

  let content;
  try {
    content = io.readFileSync(absolutePath, { encoding: "utf8", flag: "r" });
  } catch (error) {
    return makeRuleRecord(relativePath, absolutePath, classification, "", {
      code: "unreadable",
      errorCode: error?.code || "UNKNOWN",
    });
  }

  let parsed;
  try {
    parsed = parseRuleContent(content);
  } catch {
    parsed = emptyParse();
  }

  return makeRuleRecord(relativePath, absolutePath, classification, content, null, parsed);
}

function makeRuleRecord(relativePath, absolutePath, classification, content, issue = null, parsed = emptyParse()) {
  return {
    absolutePath,
    relativePath,
    directory: normalizePath(dirname(relativePath)),
    ...classification,
    ...parsed,
    content,
    lineCount: content ? content.split(/\r?\n/).length : 0,
    ...(issue ? { issue } : {}),
  };
}

function emptyParse() {
  return { body: "", bodyStartLine: 1, frontmatter: {}, imports: [] };
}

export function classifyRuleFile(relativePath) {
  const normalized = normalizePath(relativePath);
  const name = basename(normalized).toLowerCase();
  if (["agents.md", "claude.md", "gemini.md"].includes(name)) {
    return { tool: name.slice(0, -3).toUpperCase(), scope: "hierarchical", kind: name };
  }
  if (normalized === ".github/copilot-instructions.md") {
    return { tool: "GitHub Copilot", scope: "repository", kind: "copilot-instructions" };
  }
  if (/^\.github\/instructions\/.+\.instructions\.md$/i.test(normalized)) {
    return { tool: "GitHub Copilot", scope: "path", kind: "copilot-path-instructions" };
  }
  if (/^\.cursor\/rules\/.+\.mdc$/i.test(normalized)) {
    return { tool: "Cursor", scope: "path", kind: "cursor-rule" };
  }
  if (normalized === ".cursorrules") {
    return { tool: "Cursor", scope: "repository", kind: "cursorrules" };
  }
  if (/^\.windsurf\/rules\/.+\.md$/i.test(normalized)) {
    return { tool: "Windsurf", scope: "path", kind: "windsurf-rule" };
  }
  if (normalized === ".windsurfrules") {
    return { tool: "Windsurf", scope: "repository", kind: "windsurfrules" };
  }
  if (/^\.clinerules\/.+\.md$/i.test(normalized) || normalized === ".clinerules") {
    return { tool: "Cline", scope: "repository", kind: "cline-rule" };
  }
  if (/^\.roo\/rules\/.+\.md$/i.test(normalized)) {
    return { tool: "Roo Code", scope: "repository", kind: "roo-rule" };
  }
  return null;
}

export function parseRuleContent(content) {
  const lines = String(content ?? "").split(/\r?\n/);
  const frontmatter = {};
  let bodyStart = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.slice(1).findIndex((line) => line.trim() === "---");
    if (end >= 0) {
      for (const line of lines.slice(1, end + 1)) {
        const match = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
        if (match) frontmatter[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
      }
      bodyStart = end + 2;
    }
  }
  const body = lines.slice(bodyStart).join("\n");
  const imports = [];
  for (let index = bodyStart; index < lines.length; index += 1) {
    const line = lines[index];
    for (const match of line.matchAll(/(?:^|\s)@([\w./-]+\.(?:md|mdc))(?:\s|$)/gi)) {
      imports.push({ path: match[1], line: index + 1 });
    }
  }
  return { body, bodyStartLine: bodyStart + 1, frontmatter, imports };
}
