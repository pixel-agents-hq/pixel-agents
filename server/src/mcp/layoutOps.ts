/**
 * The layout as the Pixel Office MCP reads and edits it: get_layout's
 * snapshot (seats with who holds each, Areas with their Directories),
 * list_catalog's assets, agents' edits through layoutEdits.ts, and pictures of it
 * drawn by an open office (layoutPictures.ts).
 */

import { catalogOf } from '../officeFacts.js';
import type { LayoutEdits } from './layoutEdits.js';
import type { LayoutPictures } from './layoutPictures.js';
import { type OfficeFacts, officeSnapshot } from './officeFacts.js';
import type { LayoutOps, OfficeAssets, OfficeLayoutSnapshot } from './officeOperations.js';

/** The office's loaded assets, as list_catalog describes them and edit_layout checks against. */
export function officeAssets(facts: OfficeFacts): OfficeAssets {
  return { catalog: catalogOf(facts.catalog()), ...facts.assets() };
}

export function createLayoutOps(
  facts: OfficeFacts,
  layoutEdits: LayoutEdits,
  pictures: LayoutPictures,
): LayoutOps {
  /** Area label → the Directories mapped to it. */
  function areaDirectories(): OfficeLayoutSnapshot['areaDirectories'] {
    const byArea = new Map<string, Array<{ name: string; path: string | null }>>();
    const directories = facts.directories();
    for (const [name, areas] of Object.entries(facts.readAreaMappings())) {
      const path = directories.find((d) => d.name === name)?.path ?? null;
      for (const area of areas) {
        const list = byArea.get(area) ?? [];
        if (!list.some((d) => d.name === name)) list.push({ name, path });
        byArea.set(area, list);
      }
    }
    return byArea;
  }

  return {
    getLayout() {
      const office = officeSnapshot(facts);
      if (!office.layout) return null;
      const seats = [...office.seats].map(([id, place]) => ({
        id,
        tile: place.tile,
        area: place.area,
        takenBy: office.holders.get(id) ?? null,
      }));
      return {
        layout: office.layout,
        catalog: office.catalog,
        seats,
        areaDirectories: areaDirectories(),
      };
    },

    getAssets: () => officeAssets(facts),

    editLayout: (agentId, ops) => layoutEdits.edit(agentId, ops),

    undoLayoutEdit: () => layoutEdits.undo(),

    picture: (area, grid) => pictures.picture(area, grid),
  };
}
