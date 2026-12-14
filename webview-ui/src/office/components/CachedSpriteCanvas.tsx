import { useEffect, useRef } from 'react';

/**
 * A cached sprite canvas (`getCachedSprite`, already at device pixels) copied
 * into a DOM canvas and shown at its CSS size, `dpr` device pixels to one.
 * The speech bubbles (ToolOverlay's and the label preview's) use it so they can stack above the DOM label panels
 * (the office canvas can never out-paint the DOM overlay).
 */
export function CachedSpriteCanvas({ source, dpr }: { source: HTMLCanvasElement; dpr: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    // Setting the size clears the canvas.
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.getContext('2d')?.drawImage(source, 0, 0);
  }, [source]);
  return (
    <canvas
      ref={ref}
      className="block"
      style={{ width: source.width / dpr, height: source.height / dpr }}
    />
  );
}
