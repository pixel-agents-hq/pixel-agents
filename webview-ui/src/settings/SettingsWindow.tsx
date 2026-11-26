import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';

import { Button } from '../components/ui/Button.js';
import { PixelIcon } from '../components/ui/PixelIcon.js';
import { useEscapeCloses } from '../components/ui/useEscapeCloses.js';
import {
  DEFAULT_PROVIDER_NAME,
  SETTINGS_NAV_WIDTH_PX,
  SETTINGS_SIDE_PANEL_MIN_WIDTH_PX,
  SETTINGS_WINDOW_HEIGHT_PX,
  SETTINGS_WINDOW_WIDTH_PX,
} from '../constants.js';
import { usePresence } from '../hooks/usePresence.js';
import { useOfficeMcp } from '../officeMcp/useOfficeMcp.js';
import { isBrowserRuntime } from '../runtime.js';
import { useUsageBridge } from '../usage/useUsageBridge.js';
import { categoriesFor, type SettingsCategory, type SettingsFacts } from './settingsCategories.js';
import type { SettingsEnv } from './settingsEnv.js';

/** Whether the window is wide enough for the side panel, followed as it
 *  changes (a VS Code panel resized). In every runtime, unlike useIsMobile. */
function useWideEnough(): boolean {
  const media = `(min-width: ${SETTINGS_SIDE_PANEL_MIN_WIDTH_PX}px)`;
  const [wide, setWide] = useState(() => window.matchMedia(media).matches);
  useEffect(() => {
    const query = window.matchMedia(media);
    const onChange = (e: MediaQueryListEvent) => setWide(e.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [media]);
  return wide;
}

/**
 * The Settings window: the categories (settingsCategories.ts) and the chosen
 * one's page. Where the side panel fits it is a window over the office, the
 * list beside the page; where it does not (a phone, a narrow VS Code panel —
 * decided by the width, never the adapter) it fills the screen with the list,
 * a tap opening a page with Back to the list. A change applies at once;
 * Escape and a click outside close it.
 *
 * Handles for tests: `settings-window`, each entry `settings-category-<id>`
 * (named by its title; a sub-category's, indented under its parent, carries
 * `data-parent` = the parent's id), each page `settings-page-<id>`, each row
 * `settings-row` (rows.tsx).
 */
export function SettingsWindow({
  isOpen,
  onClose,
  env,
}: {
  isOpen: boolean;
  onClose: () => void;
  env: SettingsEnv;
}) {
  const { mounted, closing } = usePresence(isOpen);
  useEscapeCloses(isOpen, onClose);
  const officeMcp = useOfficeMcp();
  const usage = useUsageBridge();
  const facts: SettingsFacts = {
    browser: isBrowserRuntime,
    officeMcpOffered: officeMcp.status !== undefined,
    providerName: usage.status?.providerName ?? DEFAULT_PROVIDER_NAME,
  };
  const categories = categoriesFor(facts);
  // The category open last, kept while the window is shut (App keeps it
  // mounted): it reopens there, on General the first time. Memory only.
  const [selectedId, setSelectedId] = useState('general');
  // The narrow form's step: the list, or the chosen page. Back to the list
  // once shut, so it reopens on the list.
  const [onList, setOnList] = useState(true);
  useEffect(() => {
    if (!isOpen) setOnList(true);
  }, [isOpen]);
  const wide = useWideEnough();

  if (!mounted) return null;
  // A remembered category that is gone here (the MCP no longer offered) falls back to the first.
  const selected = categories.find((c) => c.id === selectedId) ?? categories[0];
  const choose = (id: string) => {
    setSelectedId(id);
    setOnList(false);
  };
  const page = <CategoryPage category={selected} facts={facts} env={env} close={onClose} />;
  const closeButton = (
    <Button variant="ghost" size="icon" onClick={onClose} title="Close" aria-label="Close">
      <PixelIcon name="close" />
    </Button>
  );

  if (!wide) {
    return (
      <div
        data-testid="settings-window"
        data-form="list"
        className="fixed inset-0 z-50 flex flex-col bg-bg"
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        {onList ? (
          <>
            <WindowHeader title="Settings" closeButton={closeButton} />
            <nav aria-label="Settings categories" className="flex-1 min-h-0 overflow-y-auto">
              {categories.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  data-testid={`settings-category-${category.id}`}
                  data-parent={category.parent}
                  onClick={() => choose(category.id)}
                  className={`flex items-center justify-between w-full py-12 pr-16 bg-transparent border-0 border-b-2 border-bg-dark rounded-none cursor-pointer text-left text-lg text-text hover:bg-btn-bg ${category.parent ? 'pl-36' : 'pl-16'}`}
                >
                  {category.title(facts)}
                  <PixelIcon name="next" />
                </button>
              ))}
            </nav>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-8 py-4 px-8 border-b-2 border-border">
              <Button variant="ghost" size="md" icon="prev" onClick={() => setOnList(true)}>
                Back
              </Button>
              {closeButton}
            </div>
            {page}
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        className={`fixed inset-0 z-50 bg-black/50 ${closing ? 'backdrop-out' : 'backdrop-in'}`}
        onClick={onClose}
      />
      <div className="fixed inset-0 z-51 flex items-center justify-center p-8 pointer-events-none">
        <div
          data-testid="settings-window"
          data-form="side-panel"
          className={`pointer-events-auto pixel-panel flex flex-col max-w-full max-h-full ${closing ? 'modal-pop-out' : 'modal-pop-in'}`}
          style={{ width: SETTINGS_WINDOW_WIDTH_PX, height: SETTINGS_WINDOW_HEIGHT_PX }}
        >
          <WindowHeader title="Settings" closeButton={closeButton} />
          <div className="flex flex-1 min-h-0">
            <nav
              aria-label="Settings categories"
              className="flex flex-col gap-2 py-6 px-6 shrink-0 border-r-2 border-border overflow-y-auto"
              style={{ width: SETTINGS_NAV_WIDTH_PX }}
            >
              {categories.map((category) => (
                <Button
                  key={category.id}
                  data-testid={`settings-category-${category.id}`}
                  data-parent={category.parent}
                  aria-current={category === selected ? 'page' : undefined}
                  variant={category === selected ? 'active' : 'ghost'}
                  size="md"
                  onClick={() => choose(category.id)}
                  className={`text-left ${category.parent ? 'ml-16 w-auto' : 'w-full'} ${category === selected ? '' : 'text-text! hover:bg-btn-hover'}`}
                >
                  {category.title(facts)}
                </Button>
              ))}
            </nav>
            {page}
          </div>
        </div>
      </div>
    </>
  );
}

function WindowHeader({ title, closeButton }: { title: string; closeButton: ReactNode }) {
  return (
    <div className="flex items-center justify-between py-4 px-10 border-b-2 border-border shrink-0">
      <span className="text-accent-bright text-2xl">{title}</span>
      {closeButton}
    </div>
  );
}

function CategoryPage({
  category,
  facts,
  env,
  close,
}: {
  category: SettingsCategory;
  facts: SettingsFacts;
  env: SettingsEnv;
  close: () => void;
}) {
  const { Page } = category;
  const title = (category.pageTitle ?? category.title)(facts);
  return (
    <section
      data-testid={`settings-page-${category.id}`}
      aria-label={title}
      className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden"
    >
      {!category.ownHeading && (
        <h2 className="m-0 pt-8 pb-4 px-12 text-xl font-normal text-accent-bright">{title}</h2>
      )}
      <Page env={env} close={close} />
    </section>
  );
}
