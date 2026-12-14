import type { ReactNode } from 'react';
import { useId, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';
import { ReadMoreButton, TermsModal } from '../components/ui/ReadMore.js';
import { Switch } from '../components/ui/Switch.js';

/**
 * The Settings window's rows. Every page is built from four primitives — a
 * switch row, a choice row, a text field row and an action row — on one
 * frame, `SettingRow`, which a page's bespoke body (the asset list, a tool
 * group) uses directly with the smaller parts here: `ChoiceButtons` (a
 * choice's options) and `ConfirmLine` (a question asked in place).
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

/** One option of a choice. */
export interface ChoiceOption<T extends string | number> {
  value: T;
  label: string;
  /** Shown, lit when it is the value, but no choice: it ignores clicks (a
   *  tool group's Custom, which only switching tools by hand reaches). */
  inert?: boolean;
}

/**
 * The options of a choice side by side, the chosen one lit (none lit when
 * `value` is null: a setting none of the options describes). A `radiogroup`
 * named `name`; each option a `radio` named by its label.
 */
export function ChoiceButtons<T extends string | number>({
  name,
  describedBy,
  value,
  options,
  onChange,
}: {
  name: string;
  /** The id of the text that describes the choice (its row's description). */
  describedBy?: string;
  value: T | null;
  options: ReadonlyArray<ChoiceOption<T>>;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={name}
      aria-describedby={describedBy}
      className="flex flex-wrap gap-4"
    >
      {options.map((option) => (
        <Button
          key={String(option.value)}
          role="radio"
          aria-checked={option.value === value}
          aria-disabled={option.inert || undefined}
          variant={option.value === value ? 'active' : 'default'}
          size="sm"
          onClick={option.inert ? undefined : () => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}

/** A choice of a small set of options (`ChoiceButtons`) under the row's text. */
export function ChoiceRow<T extends string | number>({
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
        <ChoiceButtons
          name={name}
          describedBy={`${id}-description`}
          value={value}
          options={options}
          onChange={onChange}
        />
      }
    />
  );
}

/**
 * A typed value (a path on the host, which the browser has no picker for)
 * with the button that submits it, under the row's text. The row's name is
 * the field's label; Enter submits as the button does. `below`: under the
 * field (what the last submit answered).
 */
export function TextFieldRow({
  name,
  description,
  value,
  onChange,
  onSubmit,
  action,
  actionDisabled = false,
  placeholder,
  below,
}: {
  name: string;
  description: ReactNode;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  /** The button's verb ("Save", "Add"). */
  action: string;
  /** The button is dimmed and ignores clicks (nothing to submit). */
  actionDisabled?: boolean;
  placeholder?: string;
  below?: ReactNode;
}) {
  const id = useId();
  const field = (
    <div className="flex items-center gap-4">
      <input
        id={`${id}-field`}
        type="text"
        value={value}
        placeholder={placeholder}
        aria-describedby={`${id}-description`}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmit();
        }}
        className="flex-1 min-w-0 text-sm py-2 px-4 bg-bg-dark border-2 border-border rounded-none text-text"
      />
      <Button
        variant="default"
        size="sm"
        onClick={onSubmit}
        disabled={actionDisabled}
        className="shrink-0"
      >
        {action}
      </Button>
    </div>
  );
  return (
    <SettingRow
      name={name}
      controlId={`${id}-field`}
      descriptionId={`${id}-description`}
      description={description}
      below={
        below ? (
          <div className="flex flex-col gap-4">
            {field}
            {below}
          </div>
        ) : (
          field
        )
      }
    />
  );
}

/**
 * A question asked in place under a row before something is done that cannot
 * be undone (deleting an import's copy, replacing one): the message, the
 * accent button that does it, and Cancel.
 */
export function ConfirmLine({
  testId,
  message,
  accept,
  onAccept,
  onCancel,
}: {
  testId: string;
  message: ReactNode;
  /** The button that does it ("Delete", "Replace"). */
  accept: string;
  onAccept: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="alert" data-testid={testId} className="flex flex-wrap items-center gap-6 text-sm">
      <span className="leading-snug">{message}</span>
      <span className="flex items-center gap-4">
        <Button size="sm" variant="accent" onClick={onAccept}>
          {accept}
        </Button>
        <Button size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </div>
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
