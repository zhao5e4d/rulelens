import { resolve } from "node:path";
import { analyzeRules } from "./analyzer.js";
import { discoverRuleFiles } from "./catalog.js";
import { effectiveRules } from "./effective.js";

export function scanRepository(root = ".", options = {}) {
  const absoluteRoot = resolve(root);
  const files = discoverRuleFiles(absoluteRoot);
  const analysis = analyzeRules(absoluteRoot, files);
  const effective = options.target ? effectiveRules(files, options.target) : [];
  return {
    root: absoluteRoot,
    target: options.target ?? null,
    files: files.map(publicFile),
    effective: effective.map(publicFile),
    ...analysis,
  };
}

function publicFile(file) {
  return {
    path: file.relativePath,
    tool: file.tool,
    scope: file.scope,
    kind: file.kind,
    selectors: file.frontmatter.applyTo || file.frontmatter.globs || null,
    lines: file.lineCount,
  };
}

export { discoverRuleFiles } from "./catalog.js";
export { effectiveRules } from "./effective.js";
