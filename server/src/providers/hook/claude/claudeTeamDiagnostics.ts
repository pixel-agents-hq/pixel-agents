import { TEAM_DIAGNOSTIC_LIMIT } from './constants.js';

export type TeamDiagnosticReason =
  | 'agent-result-missing-id'
  | 'agent-result-multiple-ids'
  | 'identity-conflict'
  | 'sidecar-rejected'
  | 'registry-rejected'
  | 'unexpected-agent-type'
  | 'oversized-line-skipped'
  | 'corrupt-line-skipped';

/** Fixed vocabulary only. Never accept transcript text, error messages or paths.
 * Once the lifetime cap is reached, suppress new keys rather than evicting and
 * repeatedly logging old ones. Reset with the runtime's evidence index. */
export class ClaudeTeamDiagnostics {
  private seen = new Set<string>();
  warn(reason: TeamDiagnosticReason, team?: string): void {
    const safeTeam = team && /^[A-Za-z0-9_-]{1,128}$/.test(team) ? team : undefined;
    const key = `${reason}:${safeTeam ?? ''}`;
    if (this.seen.has(key) || this.seen.size >= TEAM_DIAGNOSTIC_LIMIT) return;
    this.seen.add(key);
    console.warn(`[Pixel Agents] Claude teams: ${reason}${safeTeam ? ` team=${safeTeam}` : ''}`);
  }
  clear(): void {
    this.seen.clear();
  }
}
