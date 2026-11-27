import type { AboutEnv } from './pages/AboutPage.js';
import type { AgentsEnv } from './pages/AgentsPage.js';
import type { ExternalAssetsEnv } from './pages/ExternalAssetsPage.js';
import type { GeneralEnv } from './pages/GeneralPage.js';
import type { HelpEnv } from './pages/HelpPage.js';
import type { ProviderEnv } from './pages/ProviderPage.js';

/**
 * What the Settings pages need from the office that the office (App) holds:
 * one part per page, each typed beside its page. A setting a page can read
 * and change on its own (the radio, the usage bridge, the Pixel Office MCP,
 * sound) is not here: its page uses its hook or module directly. Settings
 * stay where they are stored; this is only how a page reaches them.
 */
export interface SettingsEnv {
  general: GeneralEnv;
  agents: AgentsEnv;
  provider: ProviderEnv;
  externalAssets: ExternalAssetsEnv;
  help: HelpEnv;
  about: AboutEnv;
}

/** Every page's props: the office's part and a way to close Settings (the
 *  tour actions close it before they start). */
export interface SettingsPageProps {
  env: SettingsEnv;
  close: () => void;
}
