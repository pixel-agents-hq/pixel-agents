import { useId } from 'react';

import type {
  AgentLabelOpacity,
  AgentLabelPart,
  AgentLabelSize,
  AgentLabelStatus,
} from '../../../../core/src/agentLabelSetting.js';
import {
  AGENT_LABEL_OPACITIES,
  AGENT_LABEL_PARTS,
  AGENT_LABEL_SIZES,
  AGENT_LABEL_STATUSES,
  DEFAULT_AGENT_LABEL,
} from '../../../../core/src/agentLabelSetting.js';
import { Checkbox } from '../../components/ui/Checkbox.js';
import { ActionRow, ChoiceRow, SettingRow, SubRows, SwitchRow } from '../rows.js';
import { changeAgentLabel, useSettings } from '../useSettings.js';
import { AgentLabelPreview } from './AgentLabelPreview.js';

/** The line the statuses' switches sit under, each a case of it. */
const STATUS_ROWS_TITLE = 'Show agent labels when:';

/** Each status's switch, named as a case of `STATUS_ROWS_TITLE` (done is
 *  also an agent that has not had a turn yet). */
const STATUS_ROWS: Record<AgentLabelStatus, string> = {
  active: 'Agent Is Working',
  permissionRequest: 'Waiting for Permission',
  waitingForInput: 'Waiting for Input',
  done: 'Turn Is Done',
};

/** Each part's checkbox label, in `AGENT_LABEL_PARTS` order. */
const PART_LABELS: Record<AgentLabelPart, string> = {
  dot: 'Status Dot',
  name: 'Name',
  teamRole: 'Team Role',
  activity: 'Activity',
  directory: 'Directory',
  branch: 'Branch',
  gauge: 'Context Gauge',
};

const SIZE_OPTIONS = AGENT_LABEL_SIZES.map((size) => ({
  value: size,
  label: { small: 'Small', normal: 'Normal', large: 'Large' }[size],
}));

const OPACITY_OPTIONS = AGENT_LABEL_OPACITIES.map((opacity) => ({
  value: opacity,
  label: `${opacity}%`,
}));

/** `values` with `value` switched on or off, in `order`. */
function toggled<T>(order: readonly T[], values: readonly T[], value: T, on: boolean): T[] {
  return order.filter((v) => (v === value ? on : values.includes(v)));
}

/**
 * Agents → Labels, the Agent Labels page: in which statuses an agent's short
 * resting label stays over its character (the switches under "Show agent
 * labels when:"; all off: no label until the character is hovered or
 * selected), whether the permission request's speech bubble shows, the parts of each form, the size and how faint a resting
 * label is. A hovered or selected label is always opaque.
 */
export function AgentLabelsPage() {
  const setting = useSettings().agentLabel;
  const { statuses } = setting.resting;
  const setShown = (status: AgentLabelStatus, on: boolean) =>
    changeAgentLabel({
      ...setting,
      resting: {
        ...setting.resting,
        statuses: toggled(AGENT_LABEL_STATUSES, statuses, status, on),
      },
    });
  return (
    <>
      <AgentLabelPreview setting={setting} />
      <SubRows title={STATUS_ROWS_TITLE}>
        {AGENT_LABEL_STATUSES.map((status) => (
          <SwitchRow
            key={status}
            name={STATUS_ROWS[status]}
            checked={statuses.includes(status)}
            onChange={(on) => setShown(status, on)}
          />
        ))}
      </SubRows>
      <SwitchRow
        name="Show Permission Bubble"
        description="The “…” speech bubble over an agent that asks for permission."
        checked={setting.permissionBubble}
        onChange={(permissionBubble) => changeAgentLabel({ ...setting, permissionBubble })}
      />
      <PartsRow
        name="Resting Parts"
        description={
          setting.resting.parts.length === 0
            ? 'None chosen: an agent shows no label at rest.'
            : 'What a label shows at rest.'
        }
        parts={setting.resting.parts}
        onChange={(parts) =>
          changeAgentLabel({ ...setting, resting: { ...setting.resting, parts } })
        }
      />
      <PartsRow
        name="Hovered Parts"
        description="What a label shows while its character is hovered or selected."
        parts={setting.hovered.parts}
        onChange={(parts) => changeAgentLabel({ ...setting, hovered: { parts } })}
      />
      <ChoiceRow<AgentLabelSize>
        name="Label Size"
        description="The size of every label's text, sub-agents' included."
        value={setting.size}
        options={SIZE_OPTIONS}
        onChange={(size) => changeAgentLabel({ ...setting, size })}
      />
      <ChoiceRow<AgentLabelOpacity>
        name="Resting Opacity"
        description="How faint a label is at rest."
        value={setting.restingOpacity}
        options={OPACITY_OPTIONS}
        onChange={(restingOpacity) => changeAgentLabel({ ...setting, restingOpacity })}
      />
      <ActionRow
        name="Reset Agent Labels"
        description="Back to the defaults: no label at rest, every part, normal size, 75%, the permission bubble on."
        action="Reset"
        onAction={() => changeAgentLabel(DEFAULT_AGENT_LABEL)}
      />
    </>
  );
}

/** One form's parts: a checkbox per part, in the list's order. */
function PartsRow({
  name,
  description,
  parts,
  onChange,
}: {
  name: string;
  description: string;
  parts: readonly AgentLabelPart[];
  onChange: (parts: AgentLabelPart[]) => void;
}) {
  const id = useId();
  return (
    <SettingRow
      name={name}
      description={description}
      descriptionId={`${id}-description`}
      below={
        <div
          role="group"
          aria-label={name}
          aria-describedby={`${id}-description`}
          className="flex flex-wrap gap-x-12 gap-y-4 text-sm"
        >
          {AGENT_LABEL_PARTS.map((part) => (
            <Checkbox
              key={part}
              variant="inline"
              label={PART_LABELS[part]}
              checked={parts.includes(part)}
              onChange={() =>
                onChange(toggled(AGENT_LABEL_PARTS, parts, part, !parts.includes(part)))
              }
            />
          ))}
        </div>
      }
    />
  );
}
