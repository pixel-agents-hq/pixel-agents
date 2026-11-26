import type { ReactNode } from 'react';
import { useId, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { Modal } from '../components/ui/Modal.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';
import { Switch } from '../components/ui/Switch.js';

/**
 * The Settings window's rows. Every page is built from three primitives — a
 * switch row, a choice row and an action row — on one frame, `SettingRow`,
 * which a page's bespoke body (a path field, the asset list) uses directly.
 *
 * Every row is found the same way: `data-testid="settings-row"` with
 * `data-name` set to its name (the e2e helpers' `settingsRow`). Its control
 * is named by the row's name too: a switch is `role="switch"`, a choice a
 * `radiogroup`, an action a button, each with that accessible name.
 *
 * A description is visible text under the name, never a hover title, so it
 * reads on a phone.
 */
export function SettingRow({
  name,
  description,
  control,
  controlId,
  descriptionId,
  warning = false,
  below,
}: {
  name: string;
  description?: ReactNode;
  /** The row's control, right of its text (a switch, a button). */
  control?: ReactNode;
  /** The control's id: the name becomes its `<label>`, so a click on the name
   *  works the control and the control is named by it. */
  controlId?: string;
  descriptionId?: string;
  /** A warning sign after the name (a setting that loosens a safeguard). */
  warning?: boolean;
  /** Under the text, the row's full width: an error, a field. */
  below?: ReactNode;
}) {
  const nameText = (
    <span className="flex items-center gap-6 text-base leading-tight">
      {name}
      {warning && <PixelIcon name="warning" className="text-warning" />}
    </span>
  );
  return (
    <div
      data-testid="settings-row"
      data-name={name}
      className="flex flex-col gap-4 py-8 px-12 border-b-2 border-bg-dark last:border-b-0"
    >
      <div className="flex items-center justify-between gap-12">
        <div className="flex flex-col gap-2 min-w-0">
          {controlId ? (
            <label htmlFor={controlId} className="cursor-pointer">
              {nameText}
            </label>
          ) : (
            nameText
          )}
          {description !== undefined && (
            <span id={descriptionId} className="text-sm text-text-muted leading-tight">
              {description}
            </span>
          )}
        </div>
        {control}
      </div>
      {below}
    </div>
  );
}

/** A server-owned disclosure shown before a switch turns on. */
export interface SwitchConfirm {
  title: ReactNode;
  /** Paragraphs separated by a blank line. */
  disclosure: string;
  /** The button that turns it on ("Allow", "Connect"). */
  accept: string;
}

/**
 * An on/off setting. A change applies at once. `confirm`: turning it on
 * shows that disclosure first, and only its accept button asks for the
 * change; off never asks. `pending`: the change was asked for and its answer
 * has not come yet — the switch stays where it is until the state it is
 * given moves (no optimistic flip). `error`: why the last change failed,
 * under the row. `disabled`: a setting that does nothing now (another switch
 * above it is off); shown where it is, dimmed, and ignoring clicks.
 */
export function SwitchRow({
  name,
  description,
  checked,
  onChange,
  pending = false,
  error,
  warning = false,
  confirm,
  disabled = false,
}: {
  name: string;
  description: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  pending?: boolean;
  error?: string | null;
  warning?: boolean;
  confirm?: SwitchConfirm;
  disabled?: boolean;
}) {
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <SettingRow
        name={name}
        description={description}
        warning={warning}
        controlId={`${id}-switch`}
        descriptionId={`${id}-description`}
        control={
          <Switch
            id={`${id}-switch`}
            checked={checked}
            pending={pending}
            disabled={disabled}
            ariaDescribedBy={`${id}-description`}
            onChange={(next) => {
              if (next && confirm) setConfirming(true);
              else onChange(next);
            }}
          />
        }
        below={
          error ? <span className="text-sm text-status-error leading-snug">{error}</span> : null
        }
      />
      {confirm && (
        <Modal
          isOpen={confirming}
          onClose={() => setConfirming(false)}
          title={confirm.title}
          zIndex={60}
        >
          <div className="flex flex-col gap-8 px-10 pb-8 text-sm leading-snug max-w-md">
            {confirm.disclosure.split('\n\n').map((paragraph) => (
              <p key={paragraph} className="m-0">
                {paragraph}
              </p>
            ))}
            <div className="flex justify-end gap-8 pt-4">
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                variant="accent"
                onClick={() => {
                  setConfirming(false);
                  onChange(true);
                }}
              >
                {confirm.accept}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** One option of a choice row. */
export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

/**
 * One of a small set of options, shown side by side, the chosen one lit. A
 * `radiogroup` named by the row; each option a `radio` named by its label.
 */
export function ChoiceRow<T extends string>({
  name,
  description,
  value,
  options,
  onChange,
}: {
  name: string;
  description: ReactNode;
  value: T;
  options: ReadonlyArray<ChoiceOption<T>>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <SettingRow
      name={name}
      description={description}
      descriptionId={`${id}-description`}
      below={
        <div
          role="radiogroup"
          aria-label={name}
          aria-describedby={`${id}-description`}
          className="flex flex-wrap gap-4"
        >
          {options.map((option) => (
            <Button
              key={option.value}
              role="radio"
              aria-checked={option.value === value}
              variant={option.value === value ? 'active' : 'default'}
              size="sm"
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      }
    />
  );
}

/**
 * Something to do rather than a state to set (open a folder, start the
 * tutorial). The button shows a short verb (`action`) and is named by the
 * row's name, so "Play" reads as "Play the Tutorial".
 */
export function ActionRow({
  name,
  description,
  action,
  onAction,
}: {
  name: string;
  description: ReactNode;
  action: string;
  onAction: () => void;
}) {
  const id = useId();
  return (
    <SettingRow
      name={name}
      description={description}
      descriptionId={`${id}-description`}
      control={
        <Button
          size="sm"
          aria-label={name}
          aria-describedby={`${id}-description`}
          onClick={onAction}
          className="shrink-0"
        >
          {action}
        </Button>
      }
    />
  );
}
