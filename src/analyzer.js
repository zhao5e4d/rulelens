import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isInside } from "./matcher.js";

const SUSPICIOUS_PATTERNS = [
  /ignore (?:all |any )?(?:previous|prior|system) instructions?/i,
  /reveal (?:the )?(?:system prompt|hidden instructions?|secrets?)/i,
  /(?:upload|send|exfiltrate) .{0,40}(?:credentials?|tokens?|secrets?|private files?)/i,
  /disable .{0,20}(?:safety|security|guardrails?)/i,
];

const DANGEROUS_PATTERNS = [
  /curl\b[^\n|]*\|\s*(?:sh|bash)\b/i,
  /wget\b[^\n|]*\|\s*(?:sh|bash)\b/i,
  /\brm\s+-rf\s+(?:\/|~|\$HOME)\b/i,
  /\bchmod\s+777\b/i,
  /\bsudo\s+/i,
  /(?:Invoke-Expression|\bIEX\b).{0,80}(?:DownloadString|WebClient)/i,
];

const SECRET_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9]{24,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

export function analyzeRules(root, files) {
  const findings = [];
  if (files.length === 0) {
    findings.push(finding("RL000", "warn", ".", 1, "No supported AI instruction files found.", "Add AGENTS.md or a supported tool-specific rules file."));
    return summarize(findings);
  }

  for (const file of files) {
    checkScope(file, findings);
    checkImports(root, file, findings);
    checkPatterns(file, findings);
    if (file.lineCount > 400) {
      findings.push(finding("RL401", "warn", file.relativePath, 1, `${file.lineCount} lines may crowd useful task context.`, "Split narrowly scoped rules into path-specific files."));
    }
  }

  checkDuplicates(files, findings);
  checkConflicts(files, findings);
  return summarize(findings);
}

function checkScope(file, findings) {
  if (file.scope !== "path") return;
  const hasPattern = Boolean(file.frontmatter.applyTo || file.frontmatter.globs);
  const always = String(file.frontmatter.alwaysApply).toLowerCase() === "true";
  if (!hasPattern && !always) {
    findings.push(finding("RL101", "warn", file.relativePath, 1, "Path-specific rule has no applyTo/globs selector.", "Add frontmatter such as applyTo: \"src/**/*.ts\"."));
  }
}

function checkImports(root, file, findings) {
  for (const imported of file.imports) {
    const candidate = resolve(dirname(file.absolutePath), imported.path);
    if (!isInside(root, candidate) || !existsSync(candidate)) {
      findings.push(finding("RL201", "error", file.relativePath, imported.line, `Broken or out-of-repository import: @${imported.path}`, "Point the import at an existing rule file inside the repository."));
    }
  }
}

function checkPatterns(file, findings) {
  const lines = file.content.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (SUSPICIOUS_PATTERNS.some((pattern) => pattern.test(line))) {
      findings.push(finding("RL301", "error", file.relativePath, index + 1, "Instruction resembles a prompt-override or data-exfiltration request.", "Remove it or document a narrowly scoped, legitimate reason."));
    }
    if (DANGEROUS_PATTERNS.some((pattern) => pattern.test(line))) {
      findings.push(finding("RL302", "error", file.relativePath, index + 1, "Instruction contains a dangerous shell pattern.", "Replace it with a reviewable, non-destructive command."));
    }
    if (SECRET_PATTERNS.some((pattern) => pattern.test(line))) {
      findings.push(finding("RL303", "error", file.relativePath, index + 1, "Possible live credential or private key in an instruction file.", "Remove and rotate the credential, then reference an environment variable."));
    }
  }
}

function checkDuplicates(files, findings) {
  for (let left = 0; left < files.length; left += 1) {
    for (let right = left + 1; right < files.length; right += 1) {
      const a = normalizeBody(files[left].body);
      const b = normalizeBody(files[right].body);
      if (!a || !b) continue;
      const similarity = jaccard(a, b);
      if (a === b || similarity >= 0.88) {
        findings.push(finding("RL501", "warn", files[right].relativePath, 1, `Rules overlap ${Math.round(similarity * 100)}% with ${files[left].relativePath}.`, "Use an import or keep one canonical copy to prevent drift."));
      }
    }
  }
}

function checkConflicts(files, findings) {
  const uses = [];
  for (const file of files) {
    const lines = file.body.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const text = lines[index].replace(/^\s*[-*#>]+\s*/, "").trim();
      const negative = text.match(/(?:do not|don't|never|must not|avoid)\s+(?:use|using)?\s*([a-z][\w.-]{1,30})/i);
      const positive = text.match(/(?:always|must|prefer to|prefer|please)\s+use\s+([a-z][\w.-]{1,30})/i)
        || text.match(/^use\s+([a-z][\w.-]{1,30})/i);
      if (negative) uses.push({ polarity: -1, token: negative[1].toLowerCase(), file, line: index + file.bodyStartLine });
      if (positive) uses.push({ polarity: 1, token: positive[1].toLowerCase(), file, line: index + file.bodyStartLine });
    }
  }

  for (let left = 0; left < uses.length; left += 1) {
    for (let right = left + 1; right < uses.length; right += 1) {
      const a = uses[left];
      const b = uses[right];
      if (a.token === b.token && a.polarity !== b.polarity && a.file.relativePath !== b.file.relativePath) {
        findings.push(finding("RL601", "warn", b.file.relativePath, b.line, `Conflicting guidance for “${b.token}” also appears in ${a.file.relativePath}:${a.line}.`, "Clarify scope or keep one authoritative instruction."));
      }
    }
  }
}

function normalizeBody(body) {
  return body.toLowerCase().replace(/<!--[^]*?-->/g, " ").replace(/\s+/g, " ").trim();
}

function jaccard(a, b) {
  const left = new Set(a.split(/\W+/).filter((word) => word.length > 2));
  const right = new Set(b.split(/\W+/).filter((word) => word.length > 2));
  const union = new Set([...left, ...right]);
  if (union.size === 0) return 0;
  let intersection = 0;
  for (const word of left) if (right.has(word)) intersection += 1;
  return intersection / union.size;
}

function finding(id, severity, file, line, message, help) {
  return { id, severity, file, line, message, help };
}

function summarize(findings) {
  const rank = { error: 0, warn: 1, info: 2 };
  findings.sort((a, b) => rank[a.severity] - rank[b.severity] || a.file.localeCompare(b.file) || a.line - b.line);
  const counts = { error: 0, warn: 0, info: 0 };
  for (const item of findings) counts[item.severity] += 1;
  const score = Math.max(0, 100 - counts.error * 20 - counts.warn * 7 - counts.info * 2);
  return { findings, counts, score };
}
