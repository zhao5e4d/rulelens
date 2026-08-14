import { relative, resolve } from "node:path";

export function normalizePath(value) {
  return value.replaceAll("\\", "/").replace(/^\.\//, "");
}

export function isInside(root, candidate) {
  const rel = normalizePath(relative(resolve(root), resolve(candidate)));
  return rel !== ".." && !rel.startsWith("../") && rel !== "";
}

export function splitPatterns(value) {
  if (!value) return [];
  const source = (Array.isArray(value) ? value.join(",") : String(value)).replace(/^\[|\]$/g, "");
  const patterns = [];
  let current = "";
  let braceDepth = 0;
  for (const char of source) {
    if (char === "{") braceDepth += 1;
    if (char === "}") braceDepth = Math.max(0, braceDepth - 1);
    if (char === "," && braceDepth === 0) {
      patterns.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  patterns.push(current);
  return patterns.map((part) => part.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
}

export function matchesAnyGlob(targetPath, patterns) {
  const target = normalizePath(targetPath);
  return splitPatterns(patterns).some((pattern) => globToRegExp(pattern).test(target));
}

export function globToRegExp(pattern) {
  const normalized = normalizePath(pattern);
  let source = "";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    const next = normalized[index + 1];
    if (char === "*" && next === "*") {
      if (normalized[index + 2] === "/") {
        source += "(?:.*/)?";
        index += 2;
      } else {
        source += ".*";
        index += 1;
      }
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else if (char === "{") {
      const end = normalized.indexOf("}", index + 1);
      if (end > index) {
        const choices = normalized.slice(index + 1, end).split(",").map(escapeRegex);
        source += `(?:${choices.join("|")})`;
        index = end;
      } else {
        source += "\\{";
      }
    } else if ("\\.^$+()[]{}|".includes(char)) {
      source += `\\${char}`;
    } else {
      source += char;
    }
  }
  return new RegExp(`^${source}$`, "i");
}

function escapeRegex(value) {
  return value.replace(/[\\.^$+()\[\]{}|]/g, "\\$&");
}
