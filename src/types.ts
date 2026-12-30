export type EngineType = 'simply' | 'scratch' | 'penguinmod' | 'html';
export type HostingMode = 'chunked' | 'external';
export type GameStatus = 'active' | 'inactive' | 'pending';
export type GenreType = 'Action' | 'Platformer' | 'Sandbox' | 'Puzzle' | 'Arcade' | 'Other';

export interface GameRecord {
  id: string;
  title: string;
  description: string;
  genre: GenreType;
  creator: string;
  engine: EngineType;
  hostingMode: HostingMode;
  status: GameStatus;
  externalUrl?: string;
  fileBlob?: Blob;
  thumbnailUrl?: string;
  isOpenSource: boolean;
  createdAt: number;
}
