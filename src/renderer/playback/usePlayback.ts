import { useSyncExternalStore } from 'react';
import type { PlaybackController, PlaybackSnapshot } from './playback-controller';

export function usePlayback(controller: PlaybackController): PlaybackSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot);
}
