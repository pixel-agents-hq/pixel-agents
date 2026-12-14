import { z } from 'zod';

import { areaLabelsText, cropBox, findArea } from '../layoutView.js';
import { defineTool, ok, refuse } from '../tool.js';
import { tileRectInput } from './tileRectInput.js';

/** Tiles kept around an Area's bounding box, so the room's walls are in the picture. */
const AREA_MARGIN_TILES = 1;

export const pictureLayout = defineTool({
  name: 'picture_layout',
  title: 'Picture the office layout',
  description:
    'A PNG of the Pixel Agents office as the user sees it now (after the JSON): floors, walls, ' +
    'carpets, furniture in its colour and on/off state, the characters (agents at their desks), ' +
    'pets. Use it to see what you built and iterate: after edit_layout, look at the room, fix what ' +
    'is off, look again. Before you finish any layout work, picture what you changed at least ' +
    'once and check it against what was asked: furniture where you meant it, facing the right ' +
    'way, chairs right against their desks, nothing floating over a wall or into a gap. `area`: ' +
    'crop to an Area (its bounding box plus one tile, so its walls show); `rect`: crop to tiles ' +
    '(both: where they overlap); neither: the whole office. `grid`: tile lines plus column and ' +
    "row numbers along the top and left, to match the picture to get_layout's coordinates. " +
    'An open office draws it, so it is refused when none is open (or none answers).',
  input: {
    area: z.string().optional().describe('An Area label (case-insensitive): crops to its room.'),
    rect: tileRectInput.optional(),
    grid: z
      .boolean()
      .optional()
      .describe('Tile lines and column / row numbers over the picture (default false).'),
  },
  group: 'layout',
  changes: false,
  uses: ['layout'],
  run: async ({ area, rect, grid = false }, { office }) => {
    const snapshot = office.layout.getLayout();
    if (!snapshot) return refuse('The office has no layout yet. Open the office once, then retry.');
    const { layout } = snapshot;
    let areaLabel: string | undefined;
    if (area !== undefined) {
      const found = findArea(layout, area);
      if (!found) {
        const known = areaLabelsText(layout);
        return refuse(
          `No Area "${area}". ${known ? `Areas: ${known}.` : 'The layout has no Areas.'}`,
        );
      }
      areaLabel = found;
    }
    const box = cropBox(layout, { area: areaLabel, rect }, AREA_MARGIN_TILES);
    if (!box) {
      return refuse(
        `Nothing to picture: the crop lies outside the ${layout.cols}×${layout.rows} grid` +
          (areaLabel ? ` or Area "${areaLabel}" has no tiles there` : '') +
          '.',
      );
    }
    const whole =
      box.col === 0 && box.row === 0 && box.width === layout.cols && box.height === layout.rows;
    const picture = await office.layout.picture(
      whole ? undefined : { col: box.col, row: box.row, cols: box.width, rows: box.height },
      grid,
    );
    if (!picture.ok) return refuse(picture.reason);
    return ok(
      {
        shows: whole
          ? 'the whole office'
          : { col: box.col, row: box.row, width: box.width, height: box.height },
        grid: { cols: layout.cols, rows: layout.rows },
        ...(picture.editing
          ? {
              notes: [
                'The user has unsaved changes in the layout editor: the picture shows them, and ' +
                  'edit_layout waits until they save or discard them.',
              ],
            }
          : {}),
      },
      [{ data: picture.png, mimeType: 'image/png' }],
    );
  },
});
