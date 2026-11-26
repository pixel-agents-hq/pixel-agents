import type { ReactNode } from 'react';
import { useId, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';
import { ReadMoreButton, TermsModal } from '../components/ui/ReadMore.js';
import { Switch } from '../components/ui/Switch.js';

/**
 * The Settings window's rows. Every page is built from three primitives — a
 * switch row, a choice row and an action row — on one frame, `SettingRow`,
 * which a page's bespoke body (a path field, the asset list) uses directly.
 * `SubRows` sets the rows under a switch in from the page's edge.
 *
 * Every row is found the same way: `data-testid="settings-row"` with
 * `data-name` set to its name (the e2e helpers' `settingsRow`). Its control
 * is named by the row's name too: a switch is `role="switch"`, a choice a
 * `radiogroup`, an action a button, each with that accessible name.
 *
 * A description is visible text under the name, never a hover title, so it
 * reads on a phone. `descriptionEnd` follows it on its line (a switch's
 * Read more), outside the text a control is described by.
 */
export function SettingRow({
  name,
  description,
  control,
  controlId,
  descriptionId,
  descriptionEnd,
  warning = false,
  below,
}: {
  name: string;
  description?: ReactNode;
  descriptionEnd?: ReactNode;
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
            <span className="text-sm text-text-muted leading-tight">
              <span id={descriptionId}>{description}</span>
              {descriptionEnd && <> {descriptionEnd}</>}
            </span>
          )}
        </div>
        {control}
      </div>
      {below}
    </div>
  );
}

/**
 * Rows that belong together under one line, set in from the page's edge: the
 * ones a switch brings onto the page while it is on (under that switch's
 * row), or the cases of one question (`title`, which names the group).
 */
export function SubRows({ title, children }: { title?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div
      data-testid="settings-subrows"
      role={title ? 'group' : undefined}
      aria-labelledby={title ? id : undefined}
      className="border-b-2 border-bg-dark last:border-b-0"
    >
      {title && (
        <div id={id} className="pt-8 px-12 text-base leading-tight">
          {title}
        </div>
      )}
      <div className="pl-16">{children}</div>
    </div>
  );
}

/** A server-owned disclosure behind a switch's Read more. */
export interface SwitchTerms {
  title: ReactNode;
  /** Paragraphs separated by a blank line. */
  disclosure: string;
}

/**
 * An on/off setting. A change applies at once, on and off alike. `terms`:
 * what turning it on grants, in the server's words, behind a Read more at
 * the description's end (to read and close; the switch itself is the
 * consent). `pending`: the change was asked for and its answer has not come
 * yet — the switch stays where it is until the state it is given moves (no
 * optimistic flip). `error`: why the last change failed, under the row.
 */
export function SwitchRow({
  name,
  description,
  checked,
  onChange,
  pending = false,
  error,
  warning = false,
  terms,
}: {
  name: string;
  /** Left out where the name says it all (a case under a `SubRows` title). */
  description?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  pending?: boolean;
  error?: string | null;
  warning?: boolean;
  terms?: SwitchTerms;
}) {
  const id = useId();
  const [reading, setReading] = useState(false);
  return (
    <>
      <SettingRow
        name={name}
        description={description}
        descriptionEnd={terms && <ReadMoreButton onClick={() => setReading(true)} />}
        warning={warning}
        controlId={`${id}-switch`}
        descriptionId={`${id}-description`}
        control={
          <Switch
            id={`${id}-switch`}
            checked={checked}
            pending={pending}
            ariaDescribedBy={description === undefined ? undefined : `${id}-description`}
            onChange={onChange}
          />
        }
        below={
          error ? <span className="text-sm text-status-error leading-snug">{error}</span> : null
        }
      />
      {terms && (
        <TermsModal
          isOpen={reading}
          onClose={() => setReading(false)}
          title={terms.title}
          disclosure={terms.disclosure}
          zIndex={60}
          testId="settings-terms"
        />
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
 * One of a small set of options, shown side by side, the chosen one lit
 * (none lit when `value` is null: a setting none of the options describes). A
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
  value: T | null;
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
 * row's name, so "Replay" reads as "Replay the Tutorial". `disabled`: it
 * cannot be done now (the description says why, or it is under way).
 * `error`: why the last press did nothing, under the row.
 */
export function ActionRow({
  name,
  description,
  action,
  onAction,
  disabled = false,
  error,
  below,
}: {
  name: string;
  description: ReactNode;
  action: string;
  onAction: () => void;
  disabled?: boolean;
  error?: string | null;
  /** Under the row, full width (what the action answered, when it failed). */
  below?: ReactNode;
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
          variant={disabled ? 'disabled' : 'default'}
          disabled={disabled}
          aria-label={name}
          aria-describedby={`${id}-description`}
          onClick={onAction}
          className="shrink-0"
        >
          {action}
        </Button>
      }
      below={
        error || below ? (
          <>
            {error ? <span className="text-sm text-status-error leading-snug">{error}</span> : null}
            {below}
          </>
        ) : null
      }
    />
  );
}
