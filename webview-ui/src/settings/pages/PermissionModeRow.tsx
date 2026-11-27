import { type PermissionMode, permissionModeAmong } from '../../../../core/src/permissionMode.js';
import { type ChoiceOption, ChoiceRow } from '../rows.js';

/** The host's Permission mode, the modes its CLI can launch in, and the
 *  change of it (applied at once, to every launch from here). */
export interface PermissionModeChoice {
  mode: PermissionMode;
  /** Empty until the settings snapshot arrives: the row waits for it. */
  offered: readonly PermissionMode[];
  choose: (mode: PermissionMode) => void;
}

/** Each mode's option, as Settings names it. */
const MODE_LABELS: Record<PermissionMode, string> = { ask: 'Ask', auto: 'Auto', skip: 'Skip' };

/**
 * Settings → Agents → Permission Mode: how much the agents launched from the
 * office ask before they act. Set once instead of per launch; the host maps
 * the mode onto its CLI for every launch and resume (the Tutorial's Guide
 * always launches in auto). A mode the CLI cannot run is not offered, and a
 * stored (or default) mode it cannot run shows as the one launches run: ask.
 */
export function PermissionModeRow({ choice }: { choice: PermissionModeChoice }) {
  if (choice.offered.length === 0) return null;
  const options: ChoiceOption<PermissionMode>[] = choice.offered.map((mode) => ({
    value: mode,
    label: MODE_LABELS[mode],
  }));
  return (
    <ChoiceRow
      name="Permission Mode"
      description="How much the agents launched from the office ask before they act."
      value={permissionModeAmong(choice.offered, choice.mode)}
      options={options}
      onChange={choice.choose}
    />
  );
}
