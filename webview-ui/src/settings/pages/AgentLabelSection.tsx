import type {
  AgentLabelSetting,
  AgentLabelStatus,
} from '../../../../core/src/agentLabelSetting.js';
import { AGENT_LABEL_STATUSES } from '../../../../core/src/agentLabelSetting.js';
import { SwitchRow } from '../rows.js';

/** The agent label setting, as the office holds it and changes it. */
export interface AgentLabelEnv {
  setting: AgentLabelSetting;
  /** The whole new setting: drawn at once, saved for this adapter. */
  change: (next: AgentLabelSetting) => void;
}

/** Each status's switch: its row name and what it means. */
const STATUS_ROWS: Record<AgentLabelStatus, { name: string; description: string }> = {
  active: { name: 'Active', description: 'While it works on its turn.' },
  permissionRequest: {
    name: 'Permission Request',
    description: 'While it waits for you to approve a tool.',
  },
  waitingForInput: { name: 'Waiting for Input', description: 'While it waits for your reply.' },
  done: { name: 'Done', description: 'Once its turn is over, and before its first one.' },
};

/**
 * The Agents page's label designer: in which statuses an agent's short
 * resting label stays over its character. All off: no label until the
 * character is hovered or selected. The hovered label is always the full one.
 */
export function AgentLabelSection({ label }: { label: AgentLabelEnv }) {
  const { statuses } = label.setting.resting;
  const setShown = (status: AgentLabelStatus, on: boolean) =>
    label.change({
      ...label.setting,
      resting: {
        ...label.setting.resting,
        statuses: AGENT_LABEL_STATUSES.filter((s) => (s === status ? on : statuses.includes(s))),
      },
    });
  return (
    <section aria-label="Agent Labels" className="pt-8">
      <h3 className="m-0 pt-4 px-12 text-lg font-normal text-accent-bright">Agent Labels</h3>
      <p className="m-0 px-12 pb-4 text-sm text-text-muted leading-tight">
        The statuses in which an agent keeps a faint label over its character. All off: none until
        you hover or select the character, which always shows its full label.
      </p>
      {AGENT_LABEL_STATUSES.map((status) => (
        <SwitchRow
          key={status}
          name={STATUS_ROWS[status].name}
          description={STATUS_ROWS[status].description}
          checked={statuses.includes(status)}
          onChange={(on) => setShown(status, on)}
        />
      ))}
    </section>
  );
}
