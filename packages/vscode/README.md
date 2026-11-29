# CodeEye for VS Code

CodeEye provides a GitHub-style local diff review experience inside VS Code. The extension bundles the CodeEye server, so users can review uncommitted changes or the latest commit without separately managing a Node CLI.

## Usage

- Click the **CodeEye** status bar item or run **CodeEye: Open Review**.
- With tracked working-tree changes, CodeEye opens the equivalent of `codeeye .`.
- With a clean working tree, CodeEye reviews the latest commit (`codeeye HEAD`).
- Run **CodeEye: Stop Review** to stop all review servers started by the extension.

## Configuration

| Setting                  | Description                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `codeeye.executablePath` | Optional path to an external CodeEye executable. Leave empty to use the bundled build. |

The extension uses VS Code's built-in Simple Browser and starts one isolated review server per repository root.

## Agent adapters

The bundled extension focuses on review UI. For Review Agent / Fix Agent integration, run CodeEye through the CLI with the desired adapter flags and set `codeeye.executablePath` to that executable or wrapper.

CodeEye is inspired by [difit](https://github.com/yoshiko-pg/difit).
