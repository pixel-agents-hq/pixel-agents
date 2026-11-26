import { useSyncExternalStore } from 'react';

import type { AgentLabelSetting } from '../../../core/src/agentLabelSetting.js';
import type { SoundSetting } from '../../../core/src/messages.js';
import type { PermissionMode } from '../../../core/src/permissionMode.js';
import { transport } from '../transport/index.js';
import {
  type OfficeSettings,
  officeSettings,
  setOwnSettings,
  subscribeSettings,
} from './settingsStore.js';

/** The per-adapter settings (settingsStore.ts), re-rendering on every change. */
export function useSettings(): OfficeSettings {
  return useSyncExternalStore(subscribeSettings, officeSettings);
}

// Each change below is drawn at once and sent; the server's broadcast to every
// office of the adapter settles it.

/** The chime's master switch. */
export function changeSoundEnabled(enabled: boolean): void {
  setOwnSettings({ soundEnabled: enabled });
  transport.send({ type: 'setSoundEnabled', enabled });
}

/** The chime's volume and moments. */
export function changeSound(sound: SoundSetting): void {
  setOwnSettings({ sound });
  transport.send({ type: 'setSound', sound });
}

/** The volume slider while it moves: drawn, not sent (`changeSound` sends
 *  the value it settles on). */
export function showSound(sound: SoundSetting): void {
  setOwnSettings({ sound });
}

/** The whole agent label setting. */
export function changeAgentLabel(agentLabel: AgentLabelSetting): void {
  setOwnSettings({ agentLabel });
  transport.send({ type: 'setAgentLabel', agentLabel });
}

/** The host's Permission mode, for every launch from here. */
export function changePermissionMode(mode: PermissionMode): void {
  setOwnSettings({ permissionMode: mode });
  transport.send({ type: 'setPermissionMode', mode });
}
