import { constants } from "node:fs";
import { dirname, resolve } from "node:path";
import { MAX_RULE_FILE_BYTES, resolveIo } from "./catalog.js";
import { isInside, isValidGlob, splitPatterns } from "./matcher.js";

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

const MAX_SIMILARITY_CHARS = 100_000;

export function analyzeRules(root, files, options = {}) {
  const findings = [];
  const problems = options.problems ?? [];
  const io = resolveIo(options.io);

  for (const problem of problems) {
    findings.push(finding(
      "RL403",
      "warn",
      problem.path,
      1,
      `Cannot read directory (${problem.code || "access error"}).`,
      "Check permissions so RuleLens can list instruction files without executing them.",
    ));
  }

  const readable = [];
  for (const file of files) {
    if (file.issue?.code === "too-large") {
      const size = file.issue.size ?? "unknown";
      findings.push(finding(
        "RL402",
        "warn",
        file.relativePath,
        1,
        `Rule file is ${size} bytes and exceeds the ${MAX_RULE_FILE_BYTES} byte analysis limit.`,
        "Split the file or move generated content out of instruction files.",
      ));
      continue;
    }
    if (file.issue) {
      findings.push(finding(
        "RL403",
        "warn",
        file.relativePath,
        1,
        `Cannot read instruction file (${file.issue.errorCode || "access error"}).`,
        "Check file permissions so RuleLens can read the instruction file without executing it.",
      ));
      continue;
    }
    readable.push(file);
  }

  if (readable.length === 0 && files.length === 0) {
    findings.push(finding("RL000", "warn", ".", 1, "No supported AI instruction files found.", "Add AGENTS.md or a supported tool-specific rules file."));
    return summarize(findings);
  }

  for (const file of readable) {
    checkScope(file, findings);
    checkImports(root, file, findings, io);
    checkPatterns(file, findings);
    if (file.lineCount > 400) {
      findings.push(finding("RL401", "warn", file.relativePath, 1, `${file.lineCount} lines may crowd useful task context.`, "Split narrowly scoped rules into path-specific files."));
    }
  }

  checkDuplicates(readable, findings);
  checkConflicts(readable, findings);
  return summarize(findings);
}

function checkScope(file, findings) {
  const raw = file.frontmatter.applyTo || file.frontmatter.globs;
  const patterns = splitPatterns(raw);
  const always = String(file.frontmatter.alwaysApply).toLowerCase() === "true";

  if (file.scope === "path" && patterns.length === 0 && !always) {
    findings.push(finding("RL101", "warn", file.relativePath, 1, "Path-specific rule has no applyTo/globs selector.", "Add frontmatter such as applyTo: \"src/**/*.ts\"."));
  }

  for (const pattern of patterns) {
    if (!isValidGlob(pattern)) {
      findings.push(finding(
        "RL102",
        "warn",
        file.relativePath,
        1,
        `Invalid glob selector: ${pattern}`,
        "Use a balanced glob such as src/**/*.{ts,tsx} and avoid control characters.",
      ));
    }
  }
}

function checkImports(root, file, findings, io) {
  for (const imported of file.imports) {
    const candidate = resolve(dirname(file.absolutePath), imported.path);
    const status = inspectImport(root, candidate, io);
    if (status === "ok") continue;
    const detail = status === "permission"
      ? "unreadable"
      : status === "outside"
        ? "out-of-repository"
        : status === "not-file"
          ? "not a file"
          : "broken";
    findings.push(finding(
      "RL201",
      "error",
      file.relativePath,
      imported.line,
      `Broken or out-of-repository import: @${imported.path} (${detail})`,
      "Point the import at an existing rule file inside the repository.",
    ));
  }
}

function inspectImport(root, candidate, io) {
  if (!isInside(root, candidate)) return "outside";

  let stats;
  try {
    stats = io.lstatSync(candidate);
  } catch (error) {
    return error?.code === "EACCES" ? "permission" : "broken";
  }

  if (stats.isSymbolicLink()) {
    let real;
    try {
      real = io.realpathSync(candidate);
    } catch (error) {
      return error?.code === "EACCES" ? "permission" : "broken";
    }
    if (!isInside(root, real)) return "outside";
    try {
      const realStats = io.statSync(real);
      if (!realStats.isFile()) return "not-file";
    } catch (error) {
      return error?.code === "EACCES" ? "permission" : "broken";
    }
    return probeReadable(io, real);
  }

  if (!stats.isFile()) return "not-file";
  return probeReadable(io, candidate);
}

function probeReadable(io, path) {
  try {
    io.accessSync(path, io.constants?.R_OK ?? constants.R_OK);
    return "ok";
  } catch (error) {
    return error?.code === "EACCES" ? "permission" : "broken";
  }
}

function checkPatterns(file, findings) {
  try {
    const lines = String(file.content ?? "").split(/\r?\n/);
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
  } catch {
    findings.push(finding(
      "RL403",
      "warn",
      file.relativePath,
      1,
      "Failed to analyze file content.",
      "Check that the instruction file is readable text. RuleLens will not execute it.",
    ));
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
    const lines = String(file.body ?? "").split(/\r?\n/);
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
  const text = String(body ?? "");
  const slice = text.length > MAX_SIMILARITY_CHARS ? text.slice(0, MAX_SIMILARITY_CHARS) : text;
  return slice.toLowerCase().replace(/<!--[^]*?-->/g, " ").replace(/\s+/g, " ").trim();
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
