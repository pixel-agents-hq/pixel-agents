import { useEffect, useRef } from 'react';

/** The open modals, oldest first: Escape closes only the newest. */
const openModals: Array<{ current: () => void }> = [];

/** While a modal is open, Escape closes it. Caught on the way down (capture)
 *  and stopped there, so the office's own Escape handling (the layout
 *  editor's steps, the Intro) never also sees it. Shared with the Settings
 *  window, which draws its own frame but stacks with the modals. */
export function useEscapeCloses(isOpen: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!isOpen) return;
    const entry = { current: () => close.current() };
    openModals.push(entry);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || openModals[openModals.length - 1] !== entry) return;
      e.stopPropagation();
      entry.current();
    };
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('keydown', handleKey, true);
      openModals.splice(openModals.indexOf(entry), 1);
    };
  }, [isOpen]);
}
