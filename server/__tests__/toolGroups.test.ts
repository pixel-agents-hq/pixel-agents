import { describe, expect, it } from 'vitest';

import { toolOn, type ToolSettings } from '../src/mcp/toolGroups.js';

/**
 * Whether a Pixel Office MCP tool is on (docs/adr/0010): the ONE rule the
 * tool list, the call gate, the status message and the Guide's pre-approved
 * tools all ask. Pinned here as a table; what agents see through it is pinned
 * over the composed server (officeMcpToolGroups.test.ts).
 */
const reading = { name: 'get_layout', group: 'layout', changes: false } as const;
const changing = { name: 'edit_layout', group: 'layout', changes: true } as const;
const ungrouped = { name: 'tutorial', group: null, changes: false } as const;

const at = (level: 'off' | 'readOnly' | 'full'): ToolSettings => ({
  levels: { layout: level },
  byHand: {},
});

describe('toolOn — a tool against its group', () => {
  it.each([
    ['off', false, false],
    ['readOnly', true, false],
    ['full', true, true],
  ] as const)('a group at %s: reading %s, changing %s', (level, readingOn, changingOn) => {
    expect(toolOn(reading, at(level))).toBe(readingOn);
    expect(toolOn(changing, at(level))).toBe(changingOn);
  });

  it('a group with no stored level is full', () => {
    const none: ToolSettings = { levels: {}, byHand: {} };
    expect(toolOn(reading, none)).toBe(true);
    expect(toolOn(changing, none)).toBe(true);
  });

  it("another group's level does not reach it", () => {
    const shellsOff: ToolSettings = { levels: { shells: 'off' }, byHand: {} };
    expect(toolOn(changing, shellsOff)).toBe(true);
  });

  it('a tool with no group is on at every setting', () => {
    for (const level of ['off', 'readOnly', 'full'] as const) {
      const everyGroup: ToolSettings = {
        levels: {
          layout: level,
          characters: level,
          agents: level,
          directories: level,
          shells: level,
          help: level,
        },
        byHand: {},
      };
      expect(toolOn(ungrouped, everyGroup)).toBe(true);
    }
  });
});

describe('toolOn — a tool switched by hand', () => {
  it('its hand switch wins over its group, either way', () => {
    expect(
      toolOn(changing, { levels: { layout: 'readOnly' }, byHand: { edit_layout: true } }),
    ).toBe(true);
    expect(toolOn(reading, { levels: { layout: 'full' }, byHand: { get_layout: false } })).toBe(
      false,
    );
  });

  it('a hand switch naming another tool leaves it to its group', () => {
    expect(toolOn(changing, { levels: { layout: 'readOnly' }, byHand: { gone_tool: true } })).toBe(
      false,
    );
  });
});
