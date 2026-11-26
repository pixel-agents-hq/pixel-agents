import { useSyncExternalStore } from 'react';

import type {
  OfficeMcpChoice,
  OfficeMcpToolGroupId,
  OfficeMcpToolLevel,
} from '../../../core/src/messages.js';
import { transport } from '../transport/index.js';
import {
  dismissOfficeMcpAsk,
  markOfficeMcpAnswered,
  type OfficeMcpEntry,
  officeMcpEntry,
  subscribeOfficeMcp,
} from './officeMcpStore.js';

export interface OfficeMcpControls extends OfficeMcpEntry {
  /** The Intro step's answer: sent at once (Back sends a revised one). */
  answer: (choice: OfficeMcpChoice) => void;
  /** The tour closed. Sends nothing. */
  dismiss: () => void;
  /** Settings: on (the switch is the consent) or off (revokes every agent's access). */
  setEnabled: (enabled: boolean) => void;
  /** Settings: one tool group's level; applies at once to running agents. */
  setToolGroup: (group: OfficeMcpToolGroupId, level: OfficeMcpToolLevel) => void;
  /** Settings → Set all: every tool group at one level. */
  setAllToolGroups: (level: OfficeMcpToolLevel) => void;
  /** Settings: one tool on or off by hand, inside its group. */
  setTool: (tool: string, on: boolean) => void;
}

/** The Pixel Office MCP's state and the messages that change it (officeMcpStore.ts). */
export function useOfficeMcp(): OfficeMcpControls {
  const entry = useSyncExternalStore(subscribeOfficeMcp, officeMcpEntry);
  return {
    ...entry,
    answer: (choice) => {
      markOfficeMcpAnswered();
      transport.send({ type: 'officeMcpConsentResponse', choice });
    },
    dismiss: dismissOfficeMcpAsk,
    setEnabled: (enabled) => transport.send({ type: 'setOfficeMcpEnabled', enabled }),
    setToolGroup: (group, level) => transport.send({ type: 'setOfficeMcpToolGroup', group, level }),
    setAllToolGroups: (level) => transport.send({ type: 'setAllOfficeMcpToolGroups', level }),
    setTool: (tool, on) => transport.send({ type: 'setOfficeMcpTool', tool, on }),
  };
}
