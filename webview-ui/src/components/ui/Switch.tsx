/**
 * An on/off switch drawn as pixel art: a square-cornered track with a 2px
 * border and a square knob that sits left (off) or right (on), the track
 * filled with the accent while on. A `button` with `role="switch"` and
 * `aria-checked`, so it is found and read by its name like any switch.
 *
 * `pending`: a change was asked for and its answer has not come yet (a
 * setting the server confirms). The switch shows where it is, dimmed, and
 * ignores clicks until the answer moves it — it never flips ahead of the
 * answer.
 */
export function Switch({
  checked,
  onChange,
  id,
  pending = false,
  disabled = false,
  ariaLabel,
  ariaDescribedBy,
}: {
  checked: boolean;
  /** Called with the state asked for (the opposite of `checked`). */
  onChange: (next: boolean) => void;
  id?: string;
  pending?: boolean;
  disabled?: boolean;
  /** Its name, where no `<label for>` names it. */
  ariaLabel?: string;
  ariaDescribedBy?: string;
}) {
  const inert = pending || disabled;
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-busy={pending || undefined}
      aria-disabled={inert || undefined}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      onClick={() => {
        if (!inert) onChange(!checked);
      }}
      className={`relative shrink-0 w-36 h-20 p-0 border-2 rounded-none ${
        checked ? 'bg-accent border-accent-bright' : 'bg-bg-dark border-border'
      } ${inert ? 'cursor-default opacity-[var(--btn-disabled-opacity)]' : 'cursor-pointer'}`}
    >
      <span
        aria-hidden
        className={`absolute top-2 w-12 h-12 rounded-none ${
          checked ? 'left-18 bg-text' : 'left-2 bg-text-muted'
        }`}
      />
    </button>
  );
}
