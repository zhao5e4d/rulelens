import { dirname } from "node:path";
import { matchesAnyGlob, normalizePath } from "./matcher.js";

export function effectiveRules(files, targetPath) {
  if (!targetPath) return [];
  const target = normalizePath(targetPath);
  return files
    .filter((file) => !file.issue && appliesTo(file, target))
    .sort((a, b) => specificity(a) - specificity(b) || a.relativePath.localeCompare(b.relativePath));
}

export function appliesTo(file, targetPath) {
  const target = normalizePath(targetPath);
  if (file.scope === "repository") return true;
  if (file.scope === "hierarchical") {
    const directory = normalizePath(dirname(file.relativePath));
    return directory === "." || target === directory || target.startsWith(`${directory}/`);
  }
  if (file.kind === "cursor-rule" && String(file.frontmatter.alwaysApply).toLowerCase() === "true") {
    return true;
  }
  const patterns = file.frontmatter.applyTo || file.frontmatter.globs;
  return matchesAnyGlob(target, patterns);
}

function specificity(file) {
  if (file.scope === "repository") return 0;
  if (file.scope === "path") return 100 + file.relativePath.split("/").length;
  return 10 + file.relativePath.split("/").length;
}
