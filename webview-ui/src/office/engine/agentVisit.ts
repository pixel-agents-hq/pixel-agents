import { facingDirection } from '../../../../core/src/layout/visitSpot.js';
import type { AgentVisit } from '../../../../core/src/messages.js';
import type { OfficeState } from './officeState.js';

/**
 * Apply an `agentVisit` to the office: the character sets off for the tile
 * the server resolved, faces the given way there, and lingers before
 * wandering — or, with `stay`, holds there; `cleared` ends the visit (the
 * agent's next turn started, so a working agent heads for its seat).
 */
export function applyAgentVisit(os: OfficeState, msg: AgentVisit): void {
  if (msg.cleared || !msg.to || !msg.facing) {
    os.visits.end(msg.id);
    return;
  }
  os.visits.start(
    msg.id,
    [{ col: msg.to.col, row: msg.to.row, dir: facingDirection(msg.facing) }],
    msg.stay ? 'stay' : 'wander',
  );
}
