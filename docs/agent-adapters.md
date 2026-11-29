# CodeEye Agent 适配协议

CodeEye 把 AI 能力划分为三个彼此独立的角色，避免把页面、评论模型或 Git 逻辑绑定到某个模型厂商。

## 角色

| 角色          | 职责                           | 是否允许写代码 |
| ------------- | ------------------------------ | -------------- |
| Review Agent  | 分析 diff，输出结构化行级问题  | 否             |
| Fix Agent     | 根据评论线程修改当前工作区     | 是             |
| Summary Agent | 生成改动摘要、影响面和测试建议 | 否             |

可以只启用其中一部分。例如只使用 Review Agent，不启用任何代码修改能力。

## 配置文件

复制项目根目录的 `codeeye.agent.example.json`，再通过以下方式启动：

```bash
codeeye . origin/main --merge-base \
  --agent-config ./codeeye.agent.json \
  --agent-runs-dir ./runs/codeeye-agent-runs
```

CLI 参数优先于配置文件。适合临时覆盖某个 Agent：

```bash
codeeye . origin/main --merge-base \
  --agent-config ./codeeye.agent.json \
  --fix-agent-command /opt/my-agent/bin/fix-agent
```

## Fix Agent / Summary Agent 进程协议

CodeEye 启动配置中的 `command`，把 `args` 或 `resumeArgs` 作为参数列表传入，并把完整 Prompt 写入进程标准输入。

支持的占位符：

- `{repositoryPath}`：当前评论所属 Git 仓库或 worktree 的规范绝对路径。
- `{finalOutputPath}`：Agent 必须写入最终 Markdown 结果的文件路径。
- `{resumeSessionId}`：续聊时使用的会话 ID；仅 `resumeArgs` 可用。
- `{accessMode}`：`full-access` 或 `read-only`。

进程约束：

1. 工作目录固定为 `{repositoryPath}`。
2. Prompt 从 stdin 读取。
3. 过程日志可以写 stdout/stderr，CodeEye 会展示在只读终端中。
4. 成功退出码必须为 `0`。
5. 最终用户可读结果必须写入 `{finalOutputPath}`，内容不能为空。
6. 如果工具能输出 `session id: <uuid>`，CodeEye 会保存会话并在评论续聊时使用 `resumeArgs`。

如果外部 Agent 不原生支持这些约定，建议提供一个很薄的 shell/Node/Python wrapper 做参数映射，不要把厂商 SDK 写进 CodeEye 核心。

## Review Agent 进程协议

Review Agent 通过一个可执行适配器接入。适配器需要支持三个子命令：

### 1. 预览评审上下文

```text
review-agent delegate preview --repo <repository> [--from <base> --to <target>]
```

stdout 返回文本，供 Summary Agent 了解文件筛选结果。

### 2. 获取评审规则

```text
review-agent delegate rule --repo <repository> <file...>
```

stdout 返回文本规则。可以为空，但退出码必须为 `0`。

### 3. 执行结构化评审

```text
review-agent review \
  --repo <repository> \
  --format json \
  --audience agent \
  --background <instruction> \
  [--from <base> --to <target>]
```

stdout 必须是 JSON：

```json
{
  "status": "completed",
  "message": "review completed",
  "project_summary": "本次改动主要调整了评论状态同步。",
  "session_id": "optional-session-id",
  "comments": [
    {
      "path": "src/example.ts",
      "start_line": 18,
      "end_line": 20,
      "severity": "high",
      "category": "bug",
      "content": "这里可能覆盖并发写入结果。",
      "existing_code": "optional original code",
      "suggestion_code": "optional replacement code"
    }
  ],
  "summary": {
    "files_reviewed": 3,
    "total_tokens": 1200,
    "elapsed": "8s"
  },
  "llm": {
    "model": "optional-model-name"
  }
}
```

允许的 `severity`：`critical`、`high`、`medium`、`low`。

允许的 `category`：`bug`、`security`、`performance`、`maintainability`、`test`、`style`、`documentation`、`other`。

CodeEye 会再次校验路径和行号：只有属于当前仓库、当前 diff 且命中新增行的问题才会被写成评论。

## 安全建议

- 默认只监听 `127.0.0.1`。
- Review Agent 与 Summary Agent 应使用只读权限。
- Fix Agent 只在可信评论来源下启用。
- 不要在配置文件中写 token、Cookie、AK/SK；凭证应由 Agent 自己的安全配置或进程环境管理。
- `agent-runs-dir` 可能包含代码片段和 Agent 输出，必须加入 `.gitignore` 并限制目录权限。
