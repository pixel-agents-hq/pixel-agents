import { type PermissionMode, permissionModeAmong } from '../../../../core/src/permissionMode.js';
import { type ChoiceOption, ChoiceRow } from '../rows.js';
import { changePermissionMode, useSettings } from '../useSettings.js';

/** Each mode's option, as Settings names it. */
const MODE_LABELS: Record<PermissionMode, string> = { ask: 'Ask', auto: 'Auto', skip: 'Skip' };

/**
 * Settings → Agents → Permission Mode: how much the agents launched from the
 * office ask before they act. Set once instead of per launch; the host maps
 * the mode onto its CLI for every launch and resume (the Tutorial's Guide
 * always launches in auto). A mode the CLI cannot run is not offered, and a
 * stored (or default) mode it cannot run shows as the one launches run: ask;
 * until the settings snapshot says which are offered, the row waits.
 */
export function PermissionModeRow() {
  const { permissionMode, offeredPermissionModes: offered } = useSettings();
  if (offered.length === 0) return null;
  const options: ChoiceOption<PermissionMode>[] = offered.map((mode) => ({
    value: mode,
    label: MODE_LABELS[mode],
  }));
  return (
    <ChoiceRow
      name="Permission Mode"
      description="How much the agents launched from the office ask before they act."
      value={permissionModeAmong(offered, permissionMode)}
      options={options}
      onChange={changePermissionMode}
    />
  );
}
