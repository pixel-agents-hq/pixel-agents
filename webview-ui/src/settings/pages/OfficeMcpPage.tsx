import type { OfficeMcpToolLevel } from '../../../../core/src/messages.js';
import { useOfficeMcp } from '../../officeMcp/useOfficeMcp.js';
import { type ChoiceOption, ChoiceRow, SwitchRow } from '../rows.js';

/** A tool group's three levels (docs/adr/0010). */
const LEVELS: ReadonlyArray<ChoiceOption<OfficeMcpToolLevel>> = [
  { value: 'off', label: 'Off' },
  { value: 'readOnly', label: 'Read-only' },
  { value: 'full', label: 'Full' },
];

/** Set all offers the two levels that leave agents something to do. */
const SET_ALL_LEVELS: ReadonlyArray<ChoiceOption<OfficeMcpToolLevel>> = LEVELS.filter(
  (option) => option.value !== 'off',
);

/**
 * The Pixel Office MCP: whether agents launched here get it, and, while they
 * do, each tool group's level (the groups and their lines are the server's,
 * only those this adapter offers). The category exists only where the server
 * offers the MCP (its status arrived). Its switch applies at once, on and off
 * alike, to running agents too; the server's disclosure (the Intro step's
 * terms) is behind its Read more. Every level applies at once as well.
 * No optimistic flip: the rows follow the officeMcpStatus every privileged
 * office gets.
 */
export function OfficeMcpPage() {
  const officeMcp = useOfficeMcp();
  const status = officeMcp.status;
  if (!status) return null;
  const on = status.consent === 'granted';
  const groups = status.toolGroups;
  const common = groups.every((group) => group.level === groups[0]?.level)
    ? (groups[0]?.level ?? null)
    : null;
  return (
    <>
      <SwitchRow
        name="Pixel Office MCP"
        description="Let agents launched here see and act on the office: its agents, layout, characters and Directories."
        checked={on}
        terms={{ title: status.headline, disclosure: status.disclosure }}
        onChange={officeMcp.setEnabled}
      />
      {on && (
        <>
          <ChoiceRow
            name="Set all"
            description="Put every tool group at read-only (agents look, change nothing) or full."
            value={common}
            options={SET_ALL_LEVELS}
            onChange={officeMcp.setAllToolGroups}
          />
          {groups.map((group) => (
            <ChoiceRow
              key={group.id}
              name={group.title}
              description={group.description}
              value={group.level}
              options={LEVELS}
              onChange={(level) => officeMcp.setToolGroup(group.id, level)}
            />
          ))}
        </>
      )}
    </>
  );
}
