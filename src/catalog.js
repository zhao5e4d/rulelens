import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { normalizePath } from "./matcher.js";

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

export function discoverRuleFiles(root) {
  const found = [];
  walk(root, root, found);
  return found.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

function walk(root, directory, found) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) walk(root, join(directory, entry.name), found);
      continue;
    }
    if (!entry.isFile()) continue;

    const absolutePath = join(directory, entry.name);
    const relativePath = normalizePath(relative(root, absolutePath));
    const classification = classifyRuleFile(relativePath);
    if (!classification) continue;

    const content = readFileSync(absolutePath, "utf8");
    const parsed = parseRuleContent(content);
    found.push({
      absolutePath,
      relativePath,
      directory: normalizePath(dirname(relativePath)),
      ...classification,
      ...parsed,
      content,
      lineCount: content.split(/\r?\n/).length,
    });
  }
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
  const lines = content.split(/\r?\n/);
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
