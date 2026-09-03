import { relative, resolve } from "node:path";

export const MAX_GLOB_PATTERN_LENGTH = 512;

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

export function isValidGlob(pattern) {
  try {
    globToRegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

export function matchesAnyGlob(targetPath, patterns) {
  const target = normalizePath(targetPath);
  return splitPatterns(patterns).some((pattern) => {
    try {
      return globToRegExp(pattern).test(target);
    } catch {
      return false;
    }
  });
}

export function globToRegExp(pattern) {
  if (typeof pattern !== "string" || pattern.length === 0 || pattern.length > MAX_GLOB_PATTERN_LENGTH) {
    throw new Error("Invalid glob pattern");
  }
  if (/[\0\r\n]/.test(pattern)) {
    throw new Error("Invalid glob pattern");
  }
  const normalized = normalizePath(pattern);
  if (!bracesAreBalanced(normalized)) {
    throw new Error("Invalid glob pattern");
  }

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
        throw new Error("Invalid glob pattern");
      }
    } else if ("\\.^$+()[]{}|".includes(char)) {
      source += `\\${char}`;
    } else {
      source += char;
    }
  }
  return new RegExp(`^${source}$`, "i");
}

function bracesAreBalanced(value) {
  let depth = 0;
  for (const char of value) {
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function escapeRegex(value) {
  return value.replace(/[\\.^$+()\[\]{}|]/g, "\\$&");
}
