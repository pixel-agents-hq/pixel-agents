import { useOfficeMcp } from '../../officeMcp/useOfficeMcp.js';
import { SwitchRow } from '../rows.js';

/**
 * The Pixel Office MCP: whether agents launched here get it, and whether it
 * is read-only. The category exists only where the server offers the MCP
 * (its status arrived). Its switch applies at once, on and off alike, to
 * running agents too; the server's disclosure (the Intro step's terms) is
 * behind its Read more. Read-only applies at once as well.
 * No optimistic flip: the rows follow the officeMcpStatus every office gets.
 */
export function OfficeMcpPage() {
  const officeMcp = useOfficeMcp();
  const status = officeMcp.status;
  if (!status) return null;
  const on = status.consent === 'granted';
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
        <SwitchRow
          name="Read-only"
          description="Agents may list and read the office, but not change it, launch, close or message."
          checked={status.readOnly}
          onChange={officeMcp.setReadOnly}
        />
      )}
    </>
  );
}
