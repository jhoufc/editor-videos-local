import type { MediaAsset } from '../src/domain/project';

/** Gerador determinístico de UUIDs v4 válidos para testes. */
export function sequentialIds(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  };
}

export function videoAsset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    path: 'C:\\midia\\clipe.mp4',
    kind: 'video',
    durationUs: 10_000_000,
    width: 1920,
    height: 1080,
    fps: { num: 30, den: 1 },
    audio: true,
    status: 'ready',
    ...overrides,
  };
}
