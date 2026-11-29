import type { ComponentType } from 'react';

import { AboutPage } from './pages/AboutPage.js';
import { AgentsPage } from './pages/AgentsPage.js';
import { ExternalAssetsPage } from './pages/ExternalAssetsPage.js';
import { GeneralPage } from './pages/GeneralPage.js';
import { HelpPage } from './pages/HelpPage.js';
import { OfficeMcpPage } from './pages/OfficeMcpPage.js';
import { ProviderPage } from './pages/ProviderPage.js';
import { SoundPage } from './pages/SoundPage.js';
import type { SettingsPageProps } from './settingsEnv.js';

/**
 * What a category's existence and title may depend on: the adapter and what
 * the server offers this office. (A read-only office has no Settings at
 * all, so access is decided before any category is.)
 */
export interface SettingsFacts {
  /** The standalone browser office (false: the VS Code panel). */
  browser: boolean;
  /** The server offers the Pixel Office MCP here (its status arrived). */
  officeMcpOffered: boolean;
  /** The hook provider's display name ("Claude Code"). */
  providerName: string;
}

/**
 * One category of the Settings window. `id` is its handle: the e2e helpers
 * find its entry as `settings-category-<id>` and its page as
 * `settings-page-<id>`.
 */
export interface SettingsCategory {
  id: string;
  title: (facts: SettingsFacts) => string;
  /** The page draws its own heading (About's wordmark): the window adds no
   *  title above it. The page is still named by the category's title. */
  ownHeading?: boolean;
  /** Absent: it exists everywhere. A category with nothing to show on this
   *  adapter must say so here, so it is never an empty page. */
  exists?: (facts: SettingsFacts) => boolean;
  Page: ComponentType<SettingsPageProps>;
}

/** The Settings window's categories, in the order the side panel lists them. */
export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  { id: 'general', title: () => 'General', Page: GeneralPage },
  { id: 'sound', title: () => 'Sound', Page: SoundPage },
  { id: 'agents', title: () => 'Agents', Page: AgentsPage },
  // One per hook provider with something to configure; Claude Code is the only one.
  { id: 'claude-code', title: (facts) => facts.providerName, Page: ProviderPage },
  {
    id: 'pixel-office-mcp',
    title: () => 'Pixel Office MCP',
    exists: (facts) => facts.officeMcpOffered,
    Page: OfficeMcpPage,
  },
  { id: 'external-assets', title: () => 'External assets', Page: ExternalAssetsPage },
  { id: 'help', title: () => 'Help', Page: HelpPage },
  { id: 'about', title: () => 'About', ownHeading: true, Page: AboutPage },
];

/** The categories that exist for these facts. */
export function categoriesFor(facts: SettingsFacts): SettingsCategory[] {
  return SETTINGS_CATEGORIES.filter((category) => category.exists?.(facts) ?? true);
}
