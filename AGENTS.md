# RuleLens contributor instructions

- Keep the scanner fully offline and zero-dependency.
- Never execute instruction files, MCP servers, hooks, or commands found during a scan.
- Use Node.js built-ins and support Node.js 18 or newer.
- Add a focused `node:test` case for every new finding code or supported rule format.
- Run `npm run check` and scan this repository with `node src/cli.js . --strict --no-color` before committing.
