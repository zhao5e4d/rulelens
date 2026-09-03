#!/usr/bin/env node
import { appendFileSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_GITHUB_SUMMARY_BYTES = 1024 * 1024;

const FALLBACK_REPORT = "RuleLens did not produce a report.\n";
const TRUNCATION_NOTICE = "\n\n_Report truncated to fit the GitHub job summary._\n";

export function appendGithubSummary(reportPath, summaryPath = process.env.GITHUB_STEP_SUMMARY, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_GITHUB_SUMMARY_BYTES;
  const io = options.io ?? { appendFileSync, readFileSync, statSync };

  if (!summaryPath) {
    return { ok: false, reason: "missing-summary-path" };
  }

  let content;
  try {
    if (!reportPath) {
      const error = new Error("Report path is missing");
      error.code = "ENOENT";
      throw error;
    }
    content = io.readFileSync(reportPath, "utf8");
  } catch (error) {
    return appendText(io, summaryPath, FALLBACK_REPORT, error?.code === "ENOENT" ? "missing-report" : "report-unreadable", error);
  }

  let currentSize = 0;
  try {
    currentSize = io.statSync(summaryPath).size;
  } catch {
    currentSize = 0;
  }

  const available = maxBytes - currentSize;
  if (available <= 0) {
    return { ok: false, reason: "summary-full" };
  }

  const payload = fitUtf8(content, available);
  return appendText(io, summaryPath, payload, payload === content ? "ok" : "truncated");
}

function appendText(io, summaryPath, text, reason, error) {
  try {
    io.appendFileSync(summaryPath, text, "utf8");
  } catch (writeError) {
    return { ok: false, reason: "summary-write-failed", error: writeError };
  }
  if (reason === "ok") return { ok: true, reason: "ok" };
  if (reason === "truncated") return { ok: true, reason: "truncated" };
  return { ok: false, reason, error };
}

function fitUtf8(text, availableBytes) {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes <= availableBytes) return text;

  const noticeBytes = Buffer.byteLength(TRUNCATION_NOTICE, "utf8");
  const budget = Math.max(0, availableBytes - noticeBytes);
  if (budget <= 0) {
    return truncateUtf8(TRUNCATION_NOTICE.trimStart(), availableBytes);
  }
  return `${truncateUtf8(text, budget)}${TRUNCATION_NOTICE}`;
}

export function truncateUtf8(text, maxBytes) {
  const buffer = Buffer.from(text, "utf8");
  if (buffer.length <= maxBytes) return text;
  return buffer.subarray(0, maxBytes).toString("utf8").replace(/\uFFFD+$/g, "");
}

function ranAsCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(resolve(entry)).href;
  } catch {
    return false;
  }
}

if (ranAsCli()) {
  const result = appendGithubSummary(process.argv[2], process.argv[3] || process.env.GITHUB_STEP_SUMMARY);
  if (!result.ok) {
    const detail = result.error instanceof Error ? `: ${result.error.message}` : "";
    process.stderr.write(`rulelens: job summary not updated (${result.reason}${detail})\n`);
  }
}
