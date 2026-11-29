import { type RefObject, useEffect, useState } from 'react';

import {
  INTRO_DIALOG_BOTTOM_PX,
  INTRO_DIALOG_CAMERA_BOX_PX,
  INTRO_SPEAKER_HEIGHT_PX,
} from '../constants.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { introCameraTarget } from './introDialogRules.js';

/**
 * The Intro's camera, run by IntroDialog while it is up: every frame it aims
 * the camera at the greeter's spot (introCameraTarget) and reads the office's
 * width and whether the greeter has finished appearing.
 */
export function useIntroCamera(
  officeState: OfficeState,
  containerRef: RefObject<HTMLDivElement | null>,
  zoom: number,
  panRef: RefObject<{ x: number; y: number }>,
): { officeWidth: number; greeterReady: boolean } {
  const [officeWidth, setOfficeWidth] = useState(0);
  const [greeterReady, setGreeterReady] = useState(false);

  // Per-frame tick: feed the camera target. It is one fixed point (the spot
  // the greeter appears on, over the dialog box at its plain height), so the
  // camera is there before the greeter shows and never moves with a menu or
  // with the greeter's walk to a seat; ignored after a manual pan
  // (cancelGreeterCamera).
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const ch = officeState.greeterAnchor();
      const container = containerRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        setOfficeWidth(rect.width);
        const home = officeState.greeterHome;
        if (ch && home) {
          officeState.setGreeterCameraTarget(
            introCameraTarget({
              layout: officeState.getLayout(),
              containerRect: rect,
              zoom,
              pan: panRef.current,
              dpr: window.devicePixelRatio || 1,
              greeter: home,
              coveredHeight:
                INTRO_DIALOG_BOTTOM_PX + INTRO_DIALOG_CAMERA_BOX_PX + INTRO_SPEAKER_HEIGHT_PX,
            }),
          );
        }
      }
      // Let the materialization effect finish before the greeter "speaks".
      setGreeterReady(!ch || ch.matrixEffect !== 'spawn');
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [officeState, zoom, containerRef, panRef]);

  return { officeWidth, greeterReady };
}
