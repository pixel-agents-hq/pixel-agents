import { useCallback, useRef, useState } from 'react';

import { Button } from '../../components/ui/Button.js';
import { Dropdown, DropdownItem } from '../../components/ui/Dropdown.js';
import { PixelIcon } from '../../components/ui/PixelIcon.js';
import { useDismiss } from '../../hooks/useDismiss.js';
import { isBrowserRuntime } from '../../runtime.js';
import { transport } from '../../transport/index.js';
import { exportLayoutToFile } from '../layout/exportLayout.js';
import type { OfficeLayout } from '../types.js';

/**
 * The layout editor's More button, last in the tool row after Erase, and the
 * menu it opens upward: Export Layout and Import Layout. Export writes the
 * layout on screen, unsaved changes included: the browser downloads it, VS
 * Code's save dialog writes the layout the message carries. Import is a file
 * picker in the browser (applied by `onImportFile`), the host's open dialog
 * in VS Code. Choosing an item closes the menu; so do Escape (that press is
 * the menu's alone, never also the editor's Escape) and a press outside it.
 */
export function LayoutFileMenu({
  getLayout,
  onImportFile,
}: {
  /** The layout on screen, read at the click. */
  getLayout: () => OfficeLayout;
  /** Applies a layout file the browser's picker chose. */
  onImportFile: (file: File) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Outside the menu: the picker answers after the menu has closed.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, rootRef, close, { claimEscape: true });

  const exportLayout = () => {
    close();
    const layout = getLayout();
    if (isBrowserRuntime) exportLayoutToFile(layout);
    else
      transport.send({
        type: 'exportLayout',
        layout: layout as unknown as Record<string, unknown>,
      });
  };
  const importLayout = () => {
    close();
    if (isBrowserRuntime) fileInputRef.current?.click();
    else transport.send({ type: 'importLayout' });
  };

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant={open ? 'active' : 'default'}
        size="md"
        icon="more"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        title="More: Export Layout, Import Layout"
        onClick={() => setOpen((o) => !o)}
      />
      <Dropdown isOpen={open} keepInViewX role="menu" className="w-max">
        <DropdownItem role="menuitem" onClick={exportLayout} className="text-base">
          <span className="inline-flex items-center gap-8 align-middle">
            <PixelIcon name="export" />
            Export Layout
          </span>
        </DropdownItem>
        <DropdownItem role="menuitem" onClick={importLayout} className="text-base">
          <span className="inline-flex items-center gap-8 align-middle">
            <PixelIcon name="import" />
            Import Layout
          </span>
        </DropdownItem>
      </Dropdown>
      {isBrowserRuntime && (
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Reset the value so re-selecting the same file fires change again.
            e.target.value = '';
            if (file) onImportFile(file);
          }}
        />
      )}
    </div>
  );
}
