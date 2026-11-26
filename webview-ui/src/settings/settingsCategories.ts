import type { ComponentType } from 'react';

import { AboutPage } from './pages/AboutPage.js';
import { AgentLabelsPage } from './pages/AgentLabelsPage.js';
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
 * `settings-page-<id>`. A sub-category names its `parent`: it is listed right
 * after it, indented, and exists only where its parent does; otherwise it is
 * a category like any other.
 */
export interface SettingsCategory {
  id: string;
  /** The entry's name in the category list (and the page's title, unless `pageTitle` says otherwise). */
  title: (facts: SettingsFacts) => string;
  /** The page draws its own heading (About's wordmark): the window adds no
   *  title above it. The page is still named by the category's title. */
  ownHeading?: boolean;
  /** The page's own title where the entry's is too short out of its list
   *  ("Labels" under Agents is the "Agent Labels" page). */
  pageTitle?: (facts: SettingsFacts) => string;
  /** The id of the category this one belongs to. */
  parent?: string;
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
  {
    id: 'agent-labels',
    parent: 'agents',
    title: () => 'Labels',
    pageTitle: () => 'Agent Labels',
    Page: AgentLabelsPage,
  },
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

/**
 * The categories that exist for these facts, in list order: each top-level
 * category followed by its sub-categories. A sub-category exists only where
 * its parent does.
 */
export function categoriesFor(
  facts: SettingsFacts,
  all: readonly SettingsCategory[] = SETTINGS_CATEGORIES,
): SettingsCategory[] {
  const exists = (category: SettingsCategory): boolean => {
    if (!(category.exists?.(facts) ?? true)) return false;
    if (category.parent === undefined) return true;
    const parent = all.find((c) => c.id === category.parent);
    return parent !== undefined && exists(parent);
  };
  const present = all.filter(exists);
  return present
    .filter((category) => category.parent === undefined)
    .flatMap((top) => [top, ...present.filter((category) => category.parent === top.id)]);
}
