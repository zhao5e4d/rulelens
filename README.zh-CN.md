# RuleLens

**看清任意源码文件最终会加载哪些 AI 编程规则。**

RuleLens 会发现并检查编码代理自动加载的规则文件：`AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、GitHub Copilot instructions、Cursor rules、Windsurf、Cline 和 Roo Code 规则。

它完全离线、零依赖，并坚持一个安全边界：**绝不执行扫描到的规则、Hook、MCP Server 或命令。**

[English](README.md)

![RuleLens 终端演示](docs/demo.svg)

## 为什么需要它

同一个仓库里可能同时存在根目录规则、嵌套 `AGENTS.md`、不同工具的规则、`@` 导入和 glob 路径覆盖。真正难回答的问题是：

> 修改 `packages/api/src/auth.ts` 时，到底有哪些规则生效、顺序如何、是否互相矛盾？

RuleLens 在本地直接回答，不会上传仓库内容。

## 快速使用

直接运行 GitHub 版本：

```bash
npx github:zhao5e4d/rulelens
```

解释指定文件的有效规则栈：

```bash
npx github:zhao5e4d/rulelens --target packages/api/src/auth.ts
```

需要 Node.js 18 或更新版本。

## 能检查什么

- 路径规则缺少 `applyTo` / `globs`
- 路径选择器是无效或无法解析的 glob
- `@file.md` 导入断开、不可读或指向仓库外部
- 类似提示词覆盖、泄露隐藏指令或数据外传的文字
- `curl | sh`、宽泛 `rm -rf`、`sudo` 等危险命令模式
- 疑似真实 Token 或私钥
- 过长、可能挤占任务上下文的规则文件
- 超过分析体积上限而未完整读取的规则文件
- 因权限或 I/O 错误无法读取的规则路径
- 重复或高度相似的规则文件
- 分散在不同文件中的 “use / do not use” 冲突

所有检查都是透明启发式规则，不是 AI 裁决；每个问题都会给出文件、行号、原因和修复建议。

## 支持的文件

- 任意层级的 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`
- `.github/copilot-instructions.md`
- `.github/instructions/**/*.instructions.md`
- `.cursor/rules/*.mdc` 与 `.cursorrules`
- `.windsurf/rules/*.md` 与 `.windsurfrules`
- `.clinerules` 与 `.clinerules/*.md`
- `.roo/rules/*.md`

## 常用命令

```bash
# 终端报告
rulelens

# 解释某个路径
rulelens --target src/api/auth.ts

# JSON
rulelens --format json > rulelens.json

# Markdown
rulelens --format md --out rulelens-report.md

# 警告也让 CI 失败
rulelens --strict
```

## GitHub Action

```yaml
- uses: actions/checkout@v4
- uses: zhao5e4d/rulelens@main
  with:
    fail-on: warn
    target: src/api/auth.ts
```

Action 会把报告写入任务摘要，不需要额外 Token，也不会执行扫描到的内容。

## 安全边界

RuleLens 是静态 linter，不是沙箱或恶意软件检测器。报告干净不等于规则绝对安全。它的优势是不会为了扫描而启动 MCP Server 或任意命令，因此适合对陌生仓库做第一轮检查。

## 参与贡献

欢迎增加规则格式和高信噪比检查。项目必须保持离线、零依赖、可解释。详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)
