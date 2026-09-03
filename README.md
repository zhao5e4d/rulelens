# RuleLens

**See exactly which AI coding instructions apply to any file.**

RuleLens maps and lints the instruction files your coding agents silently load: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, GitHub Copilot instructions, Cursor rules, Windsurf rules, Cline rules, and Roo Code rules.

It is offline, zero-dependency, and deliberately boring about safety: **RuleLens never executes instructions, hooks, MCP servers, or commands it discovers.**

[![CI](https://github.com/zhao5e4d/rulelens/actions/workflows/ci.yml/badge.svg)](https://github.com/zhao5e4d/rulelens/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/zhao5e4d/rulelens.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](package.json)

[简体中文](README.zh-CN.md)

![RuleLens terminal demo](docs/demo.svg)

## Why

One repository can now contain root instructions, nested `AGENTS.md` files, tool-specific rules, imports, and glob-scoped overrides. The hard question is no longer “do we have instructions?” It is:

> For `packages/api/src/auth.ts`, which instructions actually apply, in what order, and do they disagree?

RuleLens answers that question without sending repository content anywhere.

## Quick start

Run the GitHub version directly—no install and no build step:

```bash
npx github:zhao5e4d/rulelens
```

Explain the effective rule stack for one file:

```bash
npx github:zhao5e4d/rulelens --target packages/api/src/auth.ts
```

Local checkout:

```bash
git clone https://github.com/zhao5e4d/rulelens.git
cd rulelens
npm test
node src/cli.js . --target src/analyzer.js
```

Requires Node.js 18 or newer.

## What it detects

| Finding | What it means |
| --- | --- |
| `RL000` | No supported instruction file was found |
| `RL101` | A path-specific rule has no `applyTo` or `globs` selector |
| `RL102` | A path selector is an invalid or unparseable glob |
| `RL201` | An `@file.md` import is broken, unreadable, or escapes the repository |
| `RL301` | Prompt override, hidden-instruction, or exfiltration-like wording |
| `RL302` | Dangerous shell patterns such as `curl | sh`, broad `rm -rf`, or `sudo` |
| `RL303` | A possible live token or private key in an instruction file |
| `RL401` | A rule file is large enough to crowd task context |
| `RL402` | A rule file exceeds the size limit and was not fully analyzed |
| `RL403` | An instruction path could not be read (permissions or I/O) |
| `RL501` | Two rule files are duplicates or near-duplicates |
| `RL601` | Separate files contain conflicting “use / do not use” guidance |

These are transparent heuristics, not an AI verdict. Every finding includes the file, line, reason, and a suggested fix.

## Supported instruction files

- `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md` at the root or in nested directories
- `.github/copilot-instructions.md`
- `.github/instructions/**/*.instructions.md` with `applyTo`
- `.cursor/rules/*.mdc` with `globs` or `alwaysApply`
- `.cursorrules`
- `.windsurf/rules/*.md` and `.windsurfrules`
- `.clinerules` and `.clinerules/*.md`
- `.roo/rules/*.md`

Open an issue for another file format. Small adapters with a fixture and test are welcome.

## CLI

```text
rulelens [repository] [options]

      --target <file>          explain the effective rule stack for a path
  -f, --format <term|json|md> output format
  -o, --out <file>            write the report to a file
      --strict                fail on warnings and errors
      --fail-on <level>       error, warn, or never
      --no-fail               always exit successfully
      --no-color              disable ANSI colors
```

Examples:

```bash
# Human-readable terminal report
rulelens

# Machine-readable output
rulelens --format json > rulelens.json

# PR/job-summary Markdown
rulelens --format md --out rulelens-report.md

# Treat warnings as CI failures
rulelens --strict
```

Exit codes are `0` for a clean scan, `1` when the configured threshold is reached, and `2` for CLI/runtime errors.

## GitHub Action

```yaml
name: RuleLens
on: [pull_request]
permissions:
  contents: read
jobs:
  lint-agent-rules:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: zhao5e4d/rulelens@main
        with:
          fail-on: warn
          target: src/api/auth.ts
```

The Action writes a Markdown report to the job summary. It does not need a token and does not execute discovered content.

## Library API

```js
import { scanRepository } from "rulelens";

const result = scanRepository(".", {
  target: "packages/api/src/auth.ts",
});

console.log(result.score, result.findings, result.effective);
```

## Scope and security

RuleLens is a static linter, not a sandbox or malware detector. A clean report does not prove that an instruction file is safe. The project intentionally avoids executing MCP configurations or arbitrary commands, so it is suitable for a first pass over untrusted repositories.

For vulnerabilities in RuleLens itself, see [SECURITY.md](SECURITY.md).

## Contributing

New formats and high-signal checks are welcome. Keep the scanner offline, zero-dependency, and explainable. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
