export type CanvasSource = 'apple' | 'spotify' | 'tidal' | 'community';

export interface CanvasArtwork {
  url: string;
  fallbackUrl: string | null;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  source: CanvasSource;
}
