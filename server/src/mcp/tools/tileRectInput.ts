import { z } from 'zod';

/** A crop of the grid, as get_layout and picture_layout take it. */
export const tileRectInput = z
  .object({
    col: z.number().int().describe('Left column of the rectangle.'),
    row: z.number().int().describe('Top row of the rectangle.'),
    width: z.number().int().min(1).describe('Columns it spans.'),
    height: z.number().int().min(1).describe('Rows it spans.'),
  })
  .describe('A rectangle of tiles: { col, row, width, height }.');
