import { describe, expect, it } from 'vitest';

import { OfficeState } from '../src/office/engine/officeState.js';
import type { OfficeLayout } from '../src/office/types.js';
import { TileType } from '../src/office/types.js';

function office(): OfficeState {
  const layout: OfficeLayout = {
    version: 1,
    cols: 4,
    rows: 4,
    tiles: new Array(16).fill(TileType.FLOOR_1),
    furniture: [],
  };
  return new OfficeState(layout);
}

describe('"Waiting for input"', () => {
  it('stays until the agent works again, unlike the done checkmark', () => {
    const os = office();
    os.addAgent(1, undefined, undefined, undefined, true);
    os.addAgent(2, undefined, undefined, undefined, true);
    os.showWaitingBubble(1, true);
    os.showWaitingBubble(2, false);
    os.update(10);
    expect(os.characters.get(1)?.bubbleType).toBe('waiting');
    expect(os.characters.get(1)?.waitingAwaitingInput).toBe(true);
    expect(os.characters.get(2)?.bubbleType).toBeNull();

    os.setAgentActive(1, true);
    expect(os.characters.get(1)?.bubbleType).toBeNull();
  });

  it('reaches a character created after the status arrived (a late client)', () => {
    const os = office();
    os.showWaitingBubble(1, true);
    os.addAgent(1, undefined, undefined, undefined, true);
    expect(os.characters.get(1)?.waitingAwaitingInput).toBe(true);
    expect(os.characters.get(1)?.bubbleType).toBe('waiting');
  });

  it('forgets a pending wait once the agent is active again', () => {
    const os = office();
    os.showWaitingBubble(1, true);
    os.setAgentActive(1, true);
    os.addAgent(1, undefined, undefined, undefined, true);
    expect(os.characters.get(1)?.bubbleType).toBeNull();
  });
});
