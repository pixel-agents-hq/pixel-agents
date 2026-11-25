import { useOfficeMcp } from '../../officeMcp/useOfficeMcp.js';
import { SwitchRow } from '../rows.js';

/**
 * The Pixel Office MCP: whether agents launched here get it, and whether it
 * is read-only. The category exists only where the server offers the MCP
 * (its status arrived). Turning it on confirms with the server's disclosure,
 * as the Intro step does; off and read-only apply at once to running agents.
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
        confirm={{ title: status.headline, disclosure: status.disclosure, accept: 'Allow' }}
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
