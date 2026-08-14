# Contributing to RuleLens

Thanks for helping coding agents consume safer, clearer instructions.

## Development

```bash
npm install
npm run check
node src/cli.js . --strict --no-color
```

Node.js 18 or newer is required. The project has no runtime or development dependencies.

## Good first contributions

- Add one instruction-file format with a minimal fixture and test.
- Improve a finding to reduce a demonstrated false positive.
- Add a finding for a risky pattern seen in a real public repository.
- Improve English or Simplified Chinese documentation.

## Design rules

- Never execute discovered files, commands, hooks, or MCP configurations.
- Keep checks deterministic and explainable.
- Prefer Node.js built-ins; discuss any dependency before adding it.
- Include a finding ID, severity, location, reason, and actionable help.
- Add or update a focused `node:test` case.

Use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
