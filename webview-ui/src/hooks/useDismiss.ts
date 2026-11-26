import { useEffect } from 'react';

/**
 * Closes a popover on a press outside `ref` or on Escape, while `open`.
 * `claimEscape`: the Escape that closes it is this popover's alone — heard
 * first (capture) and stopped there, so no other Escape handler (the layout
 * editor's multi-stage Escape) also acts on that press.
 */
export function useDismiss(
  open: boolean,
  ref: React.RefObject<HTMLElement | null>,
  close: () => void,
  { claimEscape = false }: { claimEscape?: boolean } = {},
) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (claimEscape) e.stopPropagation();
      close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, claimEscape);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, claimEscape);
    };
  }, [open, ref, close, claimEscape]);
}
