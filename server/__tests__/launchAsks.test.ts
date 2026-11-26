/**
 * checkLaunchAsks's permission rule, pure: a launch that names its own
 * permission mode (the Pixel Office MCP's launch_agent) may ask only for a mode
 * at or below the office's Permission mode (ask < auto < skip), as the
 * provider ranks its modes; a mode it does not rank needs skip. The office's
 * own launches (the tutorial's Guide) are not an agent's request and are not
 * held to it.
 */

import { describe, expect, it } from 'vitest';

import type { PermissionMode } from '../../core/src/permissionMode.js';
import { claudeProvider } from '../src/providers/index.js';
import { checkLaunchAsks } from '../src/terminal/launchAsks.js';

const OFFICE_MODES: readonly PermissionMode[] = ['ask', 'auto', 'skip'];

/** Claude Code's modes, by the least office mode each needs (claude.ts). */
const CLAUDE_NEEDS: Record<string, PermissionMode> = {
  default: 'ask',
  dontAsk: 'ask',
  acceptEdits: 'auto',
  plan: 'ask',
  auto: 'auto',
  bypassPermissions: 'skip',
};

const rank = (mode: PermissionMode) => OFFICE_MODES.indexOf(mode);

describe('checkLaunchAsks: an asked permission mode against the office’s', () => {
  it('Claude ranks every mode it lists', () => {
    expect(Object.keys(claudeProvider.permissionModeNeeds ?? {}).sort()).toEqual(
      [...(claudeProvider.permissionModes ?? [])].sort(),
    );
    expect(claudeProvider.permissionModeNeeds).toEqual(CLAUDE_NEEDS);
  });

  for (const office of OFFICE_MODES) {
    for (const [mode, needs] of Object.entries(CLAUDE_NEEDS)) {
      const allowed = rank(needs) <= rank(office);
      it(`office ${office}: ${mode} is ${allowed ? 'allowed' : 'refused'}`, () => {
        const result = checkLaunchAsks(claudeProvider, office, { permissionMode: mode });
        if (!allowed) {
          expect(result.ok).toBe(false);
          return;
        }
        expect(result.ok).toBe(true);
        const { bypassPermissions, permissionMode } = (
          result as unknown as { asks: Record<string, unknown> }
        ).asks;
        expect({ bypassPermissions, permissionMode }).toEqual(
          mode === 'bypassPermissions'
            ? { bypassPermissions: true, permissionMode: undefined }
            : { bypassPermissions: false, permissionMode: mode },
        );
      });
    }
  }

  it('plan needs only ask (the user’s decision, 2026-11-26); acceptEdits and auto still need auto, bypassPermissions skip', () => {
    expect(checkLaunchAsks(claudeProvider, 'ask', { permissionMode: 'plan' })).toMatchObject({
      ok: true,
      asks: { bypassPermissions: false, permissionMode: 'plan' },
    });
    expect(checkLaunchAsks(claudeProvider, 'ask', { permissionMode: 'acceptEdits' }).ok).toBe(
      false,
    );
    expect(checkLaunchAsks(claudeProvider, 'ask', { permissionMode: 'auto' }).ok).toBe(false);
    expect(
      checkLaunchAsks(claudeProvider, 'auto', { permissionMode: 'bypassPermissions' }).ok,
    ).toBe(false);
  });

  it('a refusal names the mode asked, the office’s mode, and where the user changes it', () => {
    const result = checkLaunchAsks(claudeProvider, 'ask', { permissionMode: 'acceptEdits' });
    expect(result.ok).toBe(false);
    const { reason } = result as { reason: string };
    expect(reason).toContain('acceptEdits');
    expect(reason).toMatch(/needs .*auto/);
    expect(reason).toMatch(/office's Permission mode is ask/);
    expect(reason).toContain('Settings → Agents → Permission Mode');
  });

  it('a provider that ranks nothing needs skip for every mode', () => {
    const unranked = { ...claudeProvider, permissionModeNeeds: undefined };
    expect(checkLaunchAsks(unranked, 'auto', { permissionMode: 'default' }).ok).toBe(false);
    expect(checkLaunchAsks(unranked, 'skip', { permissionMode: 'default' })).toMatchObject({
      ok: true,
      asks: { permissionMode: 'default' },
    });
  });

  it('a mode the provider lists but does not rank needs skip', () => {
    const partial = { ...claudeProvider, permissionModeNeeds: { default: 'ask' as const } };
    expect(checkLaunchAsks(partial, 'ask', { permissionMode: 'default' }).ok).toBe(true);
    expect(checkLaunchAsks(partial, 'auto', { permissionMode: 'dontAsk' }).ok).toBe(false);
    expect(checkLaunchAsks(partial, 'skip', { permissionMode: 'dontAsk' }).ok).toBe(true);
  });

  it('an office at auto with a CLI that has no auto mode launches as ask, and is held as ask', () => {
    const noAuto = { ...claudeProvider, autoPermissionMode: undefined };
    expect(checkLaunchAsks(noAuto, 'auto', { permissionMode: 'acceptEdits' }).ok).toBe(false);
    expect(checkLaunchAsks(noAuto, 'auto', { permissionMode: 'default' }).ok).toBe(true);
  });

  it('a mode the provider does not have is still refused as such', () => {
    const result = checkLaunchAsks(claudeProvider, 'skip', { permissionMode: 'yolo' });
    expect(result).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/not a permission mode/),
    });
  });

  it('no mode asked: the office’s own', () => {
    const ask = checkLaunchAsks(claudeProvider, 'ask', {});
    expect(ask).toMatchObject({ ok: true, asks: { bypassPermissions: false } });
    expect(
      (ask as unknown as { asks: Record<string, unknown> }).asks.permissionMode,
    ).toBeUndefined();
    expect(checkLaunchAsks(claudeProvider, 'auto', {})).toMatchObject({
      asks: { permissionMode: 'auto' },
    });
    expect(checkLaunchAsks(claudeProvider, 'skip', {})).toMatchObject({
      asks: { bypassPermissions: true },
    });
  });

  for (const office of OFFICE_MODES) {
    it(`the Guide's launch (the office's own auto, never skipping) at office ${office}: auto`, () => {
      const result = checkLaunchAsks(claudeProvider, office, {
        officePermissionMode: 'auto',
        neverSkipPermissions: true,
      });
      expect(result).toMatchObject({
        ok: true,
        asks: { bypassPermissions: false, permissionMode: 'auto' },
      });
    });
  }

  it('neverSkipPermissions still refuses the bypass mode at skip', () => {
    const result = checkLaunchAsks(claudeProvider, 'skip', {
      permissionMode: 'bypassPermissions',
      neverSkipPermissions: true,
    });
    expect(result.ok).toBe(false);
  });
});
