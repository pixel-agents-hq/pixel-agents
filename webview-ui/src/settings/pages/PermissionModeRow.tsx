import { type PermissionMode, permissionModeAmong } from '../../../../core/src/permissionMode.js';
import { PixelIcon } from '../../components/ui/PixelIcon.js';
import { type ChoiceOption, ChoiceRow } from '../rows.js';

/** The host's Permission mode, the modes its CLI can launch in, and the
 *  change of it (applied at once, to every launch from here). */
export interface PermissionModeChoice {
  mode: PermissionMode;
  /** Empty until the settings snapshot arrives: the row waits for it. */
  offered: readonly PermissionMode[];
  choose: (mode: PermissionMode) => void;
}

/** Each mode's option and its line, in the order they are offered. */
const MODES: Record<PermissionMode, { label: string; line: string; warning?: boolean }> = {
  ask: { label: 'Ask', line: 'The CLI asks before each action that needs your permission.' },
  auto: {
    label: 'Auto',
    line: 'The CLI decides: safe actions go through, risky ones still ask first.',
  },
  skip: {
    label: 'Skip',
    line: 'Never asks: agents run every tool without asking first. Only for work you trust.',
    warning: true,
  },
};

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
    label: MODES[mode].label,
  }));
  return (
    <ChoiceRow
      name="Permission Mode"
      description={
        <span className="flex flex-col gap-2">
          <span>How much the agents launched from the office ask before they act.</span>
          {choice.offered.map((mode) => (
            <span key={mode} className="flex items-center gap-4">
              {MODES[mode].warning && (
                <PixelIcon name="warning" className="text-warning shrink-0" />
              )}
              <span>
                {MODES[mode].label}: {MODES[mode].line}
              </span>
            </span>
          ))}
        </span>
      }
      value={permissionModeAmong(choice.offered, choice.mode)}
      options={options}
      onChange={choice.choose}
    />
  );
}
