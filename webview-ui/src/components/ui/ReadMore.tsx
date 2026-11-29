import type { ReactNode } from 'react';

import { Modal } from './Modal.js';

/**
 * "Read more": the link-looking button that opens a setting's full terms, and
 * the modal that shows them. The Intro's choice cards and the Settings
 * window's switch rows use the same pair, so the terms read alike wherever
 * they are offered. The terms are the server's (paragraphs on blank lines),
 * shown to read and close: nothing is accepted here.
 */
export function ReadMoreButton({
  onClick,
  className = '',
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`p-0 bg-transparent border-0 text-sm text-accent hover:text-accent-bright cursor-pointer underline ${className}`}
      onClick={onClick}
    >
      Read more
    </button>
  );
}

export function TermsModal({
  isOpen,
  onClose,
  title,
  disclosure,
  zIndex,
  testId,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Paragraphs separated by a blank line. */
  disclosure: string;
  zIndex?: number;
  testId?: string;
}) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      zIndex={zIndex}
      className="max-w-[560px]!"
    >
      <div data-testid={testId} className="px-10 pb-8">
        {disclosure.split('\n\n').map((paragraph, i) => (
          <p key={i} className="text-sm m-0 mt-8 leading-[1.4] text-text-muted">
            {paragraph}
          </p>
        ))}
      </div>
    </Modal>
  );
}
