import { useEffect, useRef } from 'react';

import type { ExternalAsset } from '../../../../core/src/messages.js';
import { useCast } from '../../characters/castStore.js';
import { CharacterMugShot } from '../../components/CharacterMugShot.js';
import { PixelText } from '../../components/ui/PixelText.js';
import {
  EXTERNAL_ASSET_CHARACTER_ZOOM,
  EXTERNAL_ASSET_THUMB_MARGIN,
  EXTERNAL_ASSET_THUMB_PX,
  EXTERNAL_ASSET_THUMB_ZOOM,
  EXTERNAL_ASSET_THUMBNAILS_SHOWN,
} from '../../constants.js';
import { activeCatalog } from '../../office/layout/furnitureCatalog.js';
import { getPetName, getPetSprites } from '../../office/sprites/petSpriteData.js';
import { getCachedSprite } from '../../office/sprites/spriteCache.js';
import type { SpriteData } from '../../office/types.js';

/** One thumbnail: a sprite the office already holds, or a character's mug shot. */
type Thumbnail =
  | { key: string; title: string; sprite: SpriteData }
  | { key: string; title: string; palette: number };

/**
 * What an entry loaded, drawn from the sprites the office already received
 * (the furniture catalogue, the external characters, the pets), matched by the
 * entry's loaded ids: one per furniture (its palette entry, front and off),
 * then its characters, then its pets. The list message carries no image data.
 */
function thumbnailsOf(asset: ExternalAsset, profileCount: number): Thumbnail[] {
  const furnitureIds = new Set(asset.loaded.furniture);
  const furniture = activeCatalog()
    .visible.filter((entry) => furnitureIds.has(entry.type))
    .map((entry) => ({ key: `f:${entry.type}`, title: entry.label, sprite: entry.sprite }));
  // An external character is worn by the palette after the profiles.
  const characters = asset.loaded.characters.map((index) => ({
    key: `c:${index}`,
    title: `Character ${index + 1}`,
    palette: profileCount + index,
  }));
  const pets = asset.loaded.pets.flatMap((index) => {
    const sprites = getPetSprites(index);
    return sprites
      ? [{ key: `p:${index}`, title: getPetName(index), sprite: sprites.idleDown[0] }]
      : [];
  });
  return [...furniture, ...characters, ...pets];
}

/** An entry's row of thumbnails, with "+N" for those past the first few. */
export function ExternalAssetThumbnails({ asset }: { asset: ExternalAsset }) {
  const profileCount = useCast().profiles.length;
  const all = thumbnailsOf(asset, profileCount);
  if (all.length === 0) return null;
  const shown = all.slice(0, EXTERNAL_ASSET_THUMBNAILS_SHOWN);
  const more = all.length - shown.length;
  return (
    <div className="flex flex-wrap items-center gap-4">
      {shown.map((thumb) => (
        <span
          key={thumb.key}
          data-testid="external-asset-thumbnail"
          title={thumb.title}
          className="box-content flex items-center justify-center bg-bg-dark border-2 border-border"
          style={{ width: EXTERNAL_ASSET_THUMB_PX, height: EXTERNAL_ASSET_THUMB_PX }}
        >
          {'palette' in thumb ? (
            <CharacterMugShot
              palette={thumb.palette}
              repeat={0}
              zoom={EXTERNAL_ASSET_CHARACTER_ZOOM}
            />
          ) : (
            <SpriteThumb sprite={thumb.sprite} />
          )}
        </span>
      ))}
      {more > 0 && <PixelText text={`+${more}`} className="text-text-muted" />}
    </div>
  );
}

/** A sprite fitted into the thumbnail's box, as the editor's palette draws one. */
function SpriteThumb({ sprite }: { sprite: SpriteData }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const inner = EXTERNAL_ASSET_THUMB_PX;
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, inner, inner);
    const cached = getCachedSprite(sprite, EXTERNAL_ASSET_THUMB_ZOOM);
    const scale =
      Math.min(inner / cached.width, inner / cached.height) * EXTERNAL_ASSET_THUMB_MARGIN;
    const w = cached.width * scale;
    const h = cached.height * scale;
    ctx.drawImage(cached, (inner - w) / 2, (inner - h) / 2, w, h);
  }, [sprite, inner]);
  return (
    <canvas
      ref={ref}
      width={inner}
      height={inner}
      style={{ width: inner, height: inner, imageRendering: 'pixelated' }}
    />
  );
}
