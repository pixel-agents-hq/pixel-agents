import type { OfficeMcpToolLevel } from '../../../../core/src/messages.js';
import { useOfficeMcp } from '../../officeMcp/useOfficeMcp.js';
import { type ChoiceOption, ChoiceRow, SwitchRow } from '../rows.js';
import { OfficeMcpToolGroupRow } from './OfficeMcpToolGroupRow.js';

/** Set all offers the two levels that leave agents something to do (a
 *  group's own row offers Off too). */
const SET_ALL_LEVELS: ReadonlyArray<ChoiceOption<OfficeMcpToolLevel>> = [
  { value: 'readOnly', label: 'Read-only' },
  { value: 'full', label: 'Full' },
];

/**
 * The Pixel Office MCP: whether agents launched here get it, and, while they
 * do, each tool group's level and its tools, each switchable by hand (the
 * groups, their lines and their tools are the server's, only those this
 * adapter offers; a group's body is OfficeMcpToolGroupRow). The category
 * exists only where the server offers the MCP (its status arrived). Its
 * switch applies at once, on and off alike, to running agents too; the
 * server's disclosure (the Intro step's terms) is behind its Read more. Every
 * level applies at once as well. No optimistic flip: the rows follow the
 * officeMcpStatus every privileged office gets.
 */
export function OfficeMcpPage() {
  const officeMcp = useOfficeMcp();
  const status = officeMcp.status;
  if (!status) return null;
  const on = status.consent === 'granted';
  const groups = status.toolGroups;
  // Set all is lit only while every group is at one level (Custom is none).
  const first = groups[0]?.level;
  const common =
    first && first !== 'custom' && groups.every((group) => group.level === first) ? first : null;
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
            <OfficeMcpToolGroupRow
              key={group.id}
              group={group}
              onLevel={(level) => officeMcp.setToolGroup(group.id, level)}
              onTool={officeMcp.setTool}
            />
          ))}
        </>
      )}
    </>
  );
}
