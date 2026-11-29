<p align="center">
  <img src="public/favicon.png" alt="CodeEye" width="148" />
</p>

<h1 align="center">CodeEye</h1>

<p align="center">
  可视化、可扩展的本地代码审查工作台。<br />
  GitHub 风格 diff、评论线程、审阅快照，以及可插拔的 Review Agent / Fix Agent / Summary Agent。
</p>

> [!IMPORTANT]
> CodeEye 借鉴并演进自 [difit](https://github.com/yoshiko-pg/difit)。感谢 difit 作者和贡献者提供优秀的本地 diff 审查基础。CodeEye 保留 MIT License，并在独立开源前持续维护来源说明与许可证文件。

## 为什么做 CodeEye

本地代码审查工具通常有两个极端：

- 只负责展示 diff，AI 能力需要团队自行拼接；
- 深度绑定某一个模型、Agent CLI、代码托管平台或内部服务，难以作为独立开源项目复用。

CodeEye 希望提供中间层：核心只负责 Git diff、评论、导航、状态与安全边界；AI 能力通过进程协议和适配器接入。团队可以使用 Codex、Claude Code、OpenCodeReview、自研 CRAgent、修复 Agent，或任何符合协议的 CLI，而无需修改 CodeEye 核心。

## 功能特点

### 代码审查体验

- GitHub 风格统一/左右 diff。
- 文件树、文件审阅状态、键盘导航与评论快速跳转。
- 行级与范围评论、Markdown、代码建议和评论线程续聊。
- 图片、Markdown、Notebook 等差异预览。
- 多仓库、多 worktree 与分支/提交组合切换。
- 审阅基线与增量快照：标记“已看”后，高亮后续新变化。
- 多套浅色/深色语法高亮主题。

### Agent 能力

- **Review Agent**：主动评审当前 diff，并把结构化问题定位到真实修改行。
- **Fix Agent**：把任意评论线程交给代码修改 Agent，展示过程终端并回写最终结果。
- **Summary Agent**：只读梳理改动目标、影响范围、风险和测试建议。
- Agent 角色可独立启停、独立配置命令和展示名称。
- CLI 参数与 JSON 配置文件两种接入方式。
- Fix/Summary Agent 支持命令参数模板、stdin Prompt、最终结果文件和可选会话续聊。
- Review Agent 使用稳定 JSON 输出协议，适配器可对接任意审查引擎。

### 开源与部署

- 本地优先，默认监听 `127.0.0.1`。
- CLI、Web UI、VS Code 扩展和静态介绍站点同仓维护。
- `pnpm run build:site` 直接生成可部署到 GitHub Pages 的 `dist/site`。
- 保留 `difit` CLI 别名和旧浏览器存储 key，便于已有用户渐进迁移。

## 快速试用

### 环境

- Node.js >= 21
- pnpm 11.6.0
- Git

### 本地开发版

```bash
git clone <your-codeeye-repository>
cd codeeye
pnpm install
pnpm build
node dist/cli/index.js . HEAD --merge-base --no-open
```

浏览器打开命令行输出的地址，默认类似：

```text
http://127.0.0.1:4966
```

### 发布 npm 后

项目独立发布到 npm 后，可直接使用：

```bash
npx codeeye
npx codeeye . origin/main --merge-base
```

当前源码同时保留兼容命令：

```bash
npx difit
```

## 常用命令

```bash
codeeye                         # 查看最新提交
codeeye .                       # 查看全部未提交更改
codeeye staged                  # 只看暂存区
codeeye working                 # 只看未暂存更改
codeeye feature main            # 比较两个分支/提交
codeeye . origin/main --merge-base
codeeye --pr https://github.com/owner/repo/pull/123
cat changes.patch | codeeye -
```

更多参数：

```bash
codeeye --help
```

## 只审查自己的提交

两条功能分支互相 merge 后，普通分支 Diff 会混入对方提交。CodeEye 顶部版本菜单中的“只审查我的提交”会按本地 `git config user.email` 默认勾选当前用户的非 merge 提交，也支持手动增删提交。应用后，CodeEye 使用临时 Git index 重放选定提交并生成合成 Diff；真实工作区、真实 index 和分支不会被修改。

merge commit 默认不选。如果 merge commit 中包含你手工解决冲突的代码，需要在弹窗里手动勾选。需要退出个人提交模式时，在同一菜单点击“恢复完整分支 Diff”，CodeEye 会保留当前 Base/Target 并清除提交筛选。若无法安全隔离选定提交，CodeEye 会提示调整提交选择或退回普通分支 Diff。

## 常驻服务的上限与回收

`--keep-alive` / `--background` 启动的服务会登记在 `~/.codeeye/instances`（可用 `CODEEYE_STATE_DIR` 改）：

- 同一目录、同一组 diff 参数再次以 `--background` 启动时，直接返回已有服务（JSON 带 `"reused": true`）。
- 最多同时保留 3 个（`--max-servers <n>` 或 `CODEEYE_MAX_SERVERS`，0 为不限）；满了先停最久未使用的一个（浏览器开着的页面算作在用），空出的端口给新服务循环使用。
- 无浏览器连接、无请求、无运行中的 Agent 超过 24 小时自动退出（`--idle-timeout <分钟>` 或 `CODEEYE_IDLE_TIMEOUT_MINUTES`，0 为不退出）；仓库目录被删除时也会退出。
- 收到 SIGTERM/SIGHUP 时清理登记；回收前校验 pid 仍是 CodeEye 进程，避免误杀复用了 pid 的其他进程。
- 退出时（信号、闲置、被回收、浏览器断开）先停止 Agent 及其整个进程组，不留孤儿进程；后台服务不持有启动进程的输出管道，启动进程退出后不受影响。
- 临时快照、提交范围 index 在出错时立即删除，进程异常退出留下的残留在下次启动时清理；Agent 运行产物保留 7 天。

## 配置 Agent

Agent 可以完全关闭；不配置 Agent 时，CodeEye 仍是完整的本地代码审查工具。

### 方式一：JSON 配置文件

复制示例：

```bash
cp codeeye.agent.example.json codeeye.agent.json
```

启动：

```bash
codeeye . origin/main --merge-base \
  --agent-config ./codeeye.agent.json \
  --agent-runs-dir ./runs/codeeye-agent-runs
```

配置结构：

```json
{
  "fixAgent": {
    "enabled": true,
    "name": "MyFixAgent",
    "command": "/absolute/path/to/fix-agent",
    "args": ["run", "--cwd", "{repositoryPath}", "--output", "{finalOutputPath}", "-"]
  },
  "summaryAgent": {
    "enabled": true,
    "name": "MySummaryAgent",
    "command": "/absolute/path/to/summary-agent"
  },
  "reviewAgent": {
    "enabled": true,
    "name": "MyReviewAgent",
    "author": "MyReviewAgent",
    "command": "/absolute/path/to/review-agent-adapter"
  }
}
```

### 方式二：CLI 参数

只启用 Review Agent：

```bash
codeeye . origin/main --merge-base \
  --enable-review-agent \
  --review-agent-command /absolute/path/to/review-agent-adapter \
  --review-agent-name "Team Review Agent"
```

只启用 Fix Agent：

```bash
codeeye . origin/main --merge-base \
  --enable-fix-agent \
  --fix-agent-command /absolute/path/to/fix-agent \
  --fix-agent-name "Team Fix Agent"
```

兼容旧启动方式：

```bash
codeeye . origin/main --merge-base --enable-agent --agent-command codex
```

`--enable-agent` 等价于同时启用 Review Agent 与 Fix Agent；新接入推荐使用两个独立开关。

完整适配协议、占位符和 Review Agent JSON Schema 见 [docs/agent-adapters.md](docs/agent-adapters.md)。

## 架构与扩展点

```text
Git repository / worktree
        |
        v
GitDiffParser ---- RepositoryRegistry
        |                   |
        v                   v
Express API -------- React review UI
        |
        +-- Review Agent adapter (read-only, structured findings)
        +-- Summary Agent adapter (read-only, markdown summary)
        +-- Fix Agent adapter (write-capable, comment-driven)
```

核心边界：

1. **Git 层**只负责仓库、diff、blob 和变更行。
2. **评论层**只维护线程、作者、定位和状态，不依赖具体 Agent。
3. **Agent 层**只通过命令、stdin/stdout、结果文件与 JSON 交互。
4. **UI 层**展示能力状态，不读取厂商凭证。
5. **适配器层**负责把具体 Agent 的命令或 SDK 转成 CodeEye 协议。

推荐把新厂商支持做成独立 wrapper/adapter；不要在 `src/server` 中直接引入某个模型 SDK。

## 快速试用介绍网页

开发预览：

```bash
pnpm dev:site
```

构建静态站点：

```bash
pnpm build:site
```

产物目录：

```text
dist/site/
```

仓库已经包含 `.github/workflows/pages.yml`。独立迁移到 GitHub 后：

1. 将 `package.json`、站点元数据中的 `lukecc00` 替换为真实组织或用户名。
2. 在 GitHub 仓库 Settings -> Pages 中选择 GitHub Actions。
3. 推送到 `main`，工作流会构建并发布 `dist/site`。
4. 如果仓库名不是 `codeeye`，设置 `SITE_BASE_PATH=/<repository-name>/` 或调整 `vite.config.site.ts`。

## 开发与验证

```bash
pnpm install
pnpm dev
pnpm test
pnpm format
pnpm check
pnpm build
pnpm build:site
pnpm -C packages/vscode run typecheck
```

## 安全说明

- 默认不要把 CodeEye 直接暴露到公网。
- Review Agent 和 Summary Agent 应优先使用只读权限。
- Fix Agent 会修改代码，只应在可信仓库和可信评论来源下开启。
- Agent 配置中不要写 token、Cookie、AK/SK；凭证交给各 Agent 自己的安全配置管理。
- `agent-runs-dir` 会保存终端日志、metadata 和最终结果，应加入 `.gitignore` 并限制权限。
- CodeEye 会校验评论文件路径、仓库/worktree、分支与 diff 行号，但适配器仍需自行执行最小权限原则。

## 从 difit 迁移

- CLI 主命令改为 `codeeye`，暂时保留 `difit` 别名。
- Web 标题、图标、VS Code 扩展显示名改为 CodeEye。
- 浏览器已有评论、审阅状态和设置继续使用原存储前缀，避免升级后丢失本地数据。
- 原有 `--enable-agent`、`--agent-command`、`--ocr-command` 仍可使用；新项目建议迁移到角色化参数和 `--agent-config`。

## 致谢与许可证

CodeEye 借鉴了 [difit](https://github.com/yoshiko-pg/difit) 的产品思路、GitHub 风格 diff 审查体验和部分基础实现。感谢上游作者及贡献者。

本项目使用 MIT License。发布独立开源仓库时，请保留：

- `LICENSE`
- 本 README 的“致谢与许可证”章节
- 对 difit 原始项目的链接和来源说明
