#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scanRepository } from "./index.js";
import { renderJson, renderMarkdown, renderTerminal } from "./render.js";

function parseArgs(argv) {
  const options = {
    root: ".",
    target: null,
    format: "term",
    out: null,
    color: Boolean(process.stdout.isTTY && !process.env.NO_COLOR),
    failOn: "error",
    help: false,
    version: false,
  };
  let rootSet = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "-v" || arg === "--version") options.version = true;
    else if (arg === "--no-color") options.color = false;
    else if (arg === "--color") options.color = true;
    else if (arg === "--strict") options.failOn = "warn";
    else if (arg === "--no-fail") options.failOn = "never";
    else if (arg === "--target") options.target = requiredValue(argv, ++index, arg);
    else if (arg.startsWith("--target=")) options.target = arg.slice(9);
    else if (arg === "-f" || arg === "--format") options.format = parseFormat(requiredValue(argv, ++index, arg));
    else if (arg.startsWith("--format=")) options.format = parseFormat(arg.slice(9));
    else if (arg === "-o" || arg === "--out") options.out = requiredValue(argv, ++index, arg);
    else if (arg.startsWith("--out=")) options.out = arg.slice(6);
    else if (arg === "--fail-on") options.failOn = parseFailOn(requiredValue(argv, ++index, arg));
    else if (arg.startsWith("--fail-on=")) options.failOn = parseFailOn(arg.slice(10));
    else if (!arg.startsWith("-") && !rootSet) {
      options.root = arg;
      rootSet = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function requiredValue(argv, index, flag) {
  const value = argv[index];
  if (!value || value.startsWith("-")) throw new Error(`${flag} requires a value`);
  return value;
}

function parseFormat(value) {
  if (!["term", "json", "md"].includes(value)) throw new Error(`Unknown format: ${value}`);
  return value;
}

function parseFailOn(value) {
  if (!["error", "warn", "never"].includes(value)) throw new Error(`Unknown fail level: ${value}`);
  return value;
}

function helpText() {
  return `RuleLens — see which AI coding instructions apply to any file

Usage:
  rulelens [repository] [options]

Options:
      --target <file>          explain the effective rule stack for a path
  -f, --format <term|json|md> output format (default: term)
  -o, --out <file>            write the report to a file
      --strict                fail on warnings as well as errors
      --fail-on <level>       error, warn, or never
      --no-fail               always exit successfully
      --no-color              disable ANSI colors
  -h, --help                  show help
  -v, --version               show version

Examples:
  npx rulelens
  npx rulelens --target src/api/auth.ts
  npx rulelens --format md --out rulelens.md
  npx rulelens --strict
`;
}

function version() {
  const here = dirname(fileURLToPath(import.meta.url));
  return JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).version;
}

function shouldFail(result, failOn) {
  if (failOn === "never") return false;
  if (failOn === "warn") return result.counts.error > 0 || result.counts.warn > 0;
  return result.counts.error > 0;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return process.stdout.write(helpText());
  if (options.version) return process.stdout.write(`${version()}\n`);

  const result = scanRepository(resolve(options.root), { target: options.target });
  const output = options.format === "json"
    ? renderJson(result)
    : options.format === "md"
      ? renderMarkdown(result)
      : renderTerminal(result, { color: options.color });

  if (options.out) writeReport(options.out, output);
  else process.stdout.write(output);
  if (shouldFail(result, options.failOn)) process.exitCode = 1;
}

function writeReport(out, output) {
  const outPath = resolve(out);
  try {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, output, "utf8");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot write report to ${out}: ${detail}`);
  }
}

main().catch((error) => {
  process.stderr.write(`rulelens: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
});
