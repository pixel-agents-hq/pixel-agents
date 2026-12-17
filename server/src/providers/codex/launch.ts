import * as os from 'os';
import * as path from 'path';

export function codexSessions(): string {
  return path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
}

// Codex assigns its own thread UUID after launch. Match the rollout's
// session_meta.originator, never the "latest file" in a shared workspace.
export function originator(id: string): string {
  return 'pixel-agents-' + id;
}

export function codexLaunch(id: string) {
  return {
    command: 'codex',
    args: [],
    env: { CODEX_INTERNAL_ORIGINATOR_OVERRIDE: originator(id) },
  };
}

export function isCodexMarker(name: string): boolean {
  return name === 'CODEX_THREAD_ID' || name === 'CODEX_INTERNAL_ORIGINATOR_OVERRIDE';
}
