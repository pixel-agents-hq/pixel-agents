# Codex CLI and Desktop

Build this branch with Node.js 22. Have a signed-in `codex` on the host's PATH.

```sh
git clone --branch codex/codex-cli https://github.com/LuckyE1120/pixel-agents.git
cd pixel-agents
npm ci
npm run build
node dist/cli.js --host 127.0.0.1
```

Open the **full local URL** from the terminal. Keep its token private.
In VS Code, open this checkout after building and press F5 to run the extension.

1. If the Intro asks for Claude installation or login, choose **Use Codex CLI instead**. Leave Claude integrations unchecked for Codex. Decline the Claude tutorial.
2. Open **+**, select **Codex**, then choose a Directory. Add one with **+ Directory** if needed. New pages default to Claude Code.
3. In the new terminal, ask Codex to inspect a file. Each launch has its own terminal and character. Codex handles login, folder trust, sandboxing and approvals itself. The office's Claude permission mode and automatic folder trust do not apply.
4. Close the agent card or terminal when finished.

## Follow existing Codex sessions

From the project folder you want to watch, run the built standalone CLI using its absolute path.

```sh
PIXEL_AGENTS_WATCH_CODEX=1 node /path/to/pixel-agents/dist/cli.js --host 127.0.0.1
```

This opt-in adds characters for local Codex Desktop and CLI sessions whose recorded working directory matches that folder exactly. They have no attached terminal. Discovery checks today and yesterday's files modified in the last five minutes. Existing characters stay connected across midnight. Closing an external card leaves its process alone.

## How tracking works

The host checks the headers of local rollout files under `$CODEX_HOME/sessions` (default `~/.codex/sessions`). It pairs each launch with its own `CODEX_INTERNAL_ORIGINATOR_OVERRIDE` in the session metadata. This is an internal Codex convention tested with CLI 0.142.x and may change. Sessions without local history cannot animate. Activity messages contain tool labels and counts. The embedded terminal still shows its normal output.

The integration handles turns, tool calls and results, questions, interruptions and context counts when reported. Short actions can finish between polls. Current limitations include resuming older threads, separate subagent characters, permission bubbles, account limits and Pixel Office MCP for Codex. The recent conversations sidebar and tutorial still use Claude.
