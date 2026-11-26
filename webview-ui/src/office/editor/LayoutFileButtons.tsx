import { useRef } from 'react';

import { Button } from '../../components/ui/Button.js';
import { isBrowserRuntime } from '../../runtime.js';
import { transport } from '../../transport/index.js';
import { exportLayoutToFile } from '../layout/exportLayout.js';
import type { OfficeLayout } from '../types.js';

/**
 * The layout editor's Export Layout and Import Layout, icon buttons beside
 * Erase. Export writes the layout on screen, unsaved changes included: the
 * browser downloads it, VS Code's save dialog writes the layout the message
 * carries. Import is a file picker in the browser (applied by `onImportFile`),
 * the host's open dialog in VS Code.
 */
export function LayoutFileButtons({
  getLayout,
  onImportFile,
}: {
  /** The layout on screen, read at the click. */
  getLayout: () => OfficeLayout;
  /** Applies a layout file the browser's picker chose. */
  onImportFile: (file: File) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant="default"
        size="md"
        icon="export"
        aria-label="Export Layout"
        title="Export the layout on screen to a file, unsaved changes included"
        onClick={() => {
          const layout = getLayout();
          if (isBrowserRuntime) exportLayoutToFile(layout);
          else
            transport.send({
              type: 'exportLayout',
              layout: layout as unknown as Record<string, unknown>,
            });
        }}
      />
      <Button
        variant="default"
        size="md"
        icon="import"
        aria-label="Import Layout"
        title="Replace the office's layout with one from a file"
        onClick={() => {
          if (isBrowserRuntime) fileInputRef.current?.click();
          else transport.send({ type: 'importLayout' });
        }}
      />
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
    </>
  );
}
