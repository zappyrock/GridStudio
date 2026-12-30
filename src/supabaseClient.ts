import { createClient } from '@supabase/supabase-js';
import type { EngineType, GameStatus, GenreType, HostingMode } from './types';

const rawUrl =
  (import.meta.env.VITE_SUPABASE_URL as string) ||
  'https://xieixkaxaehkhzqaanyk.supabase.co';
const supabaseUrl = rawUrl.replace(/\/+$/, '');
const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string) ||
  'sb_publishable_CgJC5Eo-QEVYAdsPVZUWhA_6PdlTEdb';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);


export interface CloudGameEntry {
  id: string;
  owner_id?: string;
  title: string;
  description: string;
  genre: GenreType;
  sub_genre?: string;
  creator: string;
  engine: EngineType;
  hosting_mode: HostingMode;
  status: GameStatus;
  mod_note?: string;
  external_url?: string;
  chunk_paths: string[];
  file_mime_type?: string;
  thumbnail_url?: string;
  is_open_source: boolean;
  plays: number;
  created_at: string;
}

export interface CloudProfile {
  id: string;
  username: string;
  bio: string;
  avatar_color: string;
  avatar_emoji: string;
  avatar_image_url?: string;
  banner_style: 'grid' | 'solid' | 'gradient';
  role: 'user' | 'mod' | 'admin';
  is_verified?: boolean;
  verify_status?: 'none' | 'pending' | 'verified';
  verify_pitch?: string;
  account_status?: 'active' | 'suspended' | 'banned';
  ban_reason?: string;
  trust_penalty?: number;
  appeal_text?: string;
  current_game_id?: string | null;
  current_game_title?: string | null;
  last_seen_at?: string | null;

}

export interface CloudReport {
  id: string;
  game_id: string;
  game_title: string;
  reporter_id?: string;
  reporter_username?: string;
  reason: string;
  details: string;
  status: string;
  created_at: string;
}

const CHUNK_SIZE = 20 * 1024 * 1024;
const BUCKET = 'game-builds';

export async function uploadFileInChunks(
  gameId: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<string[]> {
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
  const paths: string[] = [];

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, file.size);
    const chunkBlob = file.slice(start, end);
    const chunkPath = `${gameId}/part_${i}.bin`;

    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(chunkPath, chunkBlob, { upsert: true });

    if (error) {
      throw new Error(`Chunk ${i + 1}/${totalChunks} failed: ${error.message}`);
    }

    paths.push(chunkPath);
    onProgress?.(Math.round(((i + 1) / totalChunks) * 100));
  }

  return paths;
}

export async function downloadAndMergeChunks(
  chunkPaths: string[],
  mimeType = 'application/octet-stream',
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const buffers: ArrayBuffer[] = [];

  for (let i = 0; i < chunkPaths.length; i++) {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .download(chunkPaths[i]);

    if (error || !data) {
      throw new Error(`Failed to download chunk ${i + 1}: ${error?.message}`);
    }

    buffers.push(await data.arrayBuffer());
    onProgress?.(Math.round(((i + 1) / chunkPaths.length) * 100));
  }

  return new Blob(buffers, { type: mimeType });
}

export async function fetchAllCloudGames(): Promise<CloudGameEntry[]> {
  const { data, error } = await supabase
    .from('games')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching games:', error.message);
    return [];
  }
  return (data as CloudGameEntry[]) || [];
}

export async function fetchCloudGameById(id: string): Promise<CloudGameEntry | null> {
  const { data, error } = await supabase
    .from('games')
    .select('*')
    .eq('id', id)
    .single();

  if (error) {
    console.error('Error fetching game:', error.message);
    return null;
  }
  return data as CloudGameEntry;
}

export async function deleteCloudGame(game: CloudGameEntry): Promise<void> {
  if (game.chunk_paths?.length > 0) {
    await supabase.storage.from(BUCKET).remove(game.chunk_paths);
  }
  await supabase.from('games').delete().eq('id', game.id);
}

export async function fetchCloudProfile(userId: string): Promise<CloudProfile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();

  if (error) return null;
  return data as CloudProfile;
}

export async function fetchAllProfilesMap(): Promise<Map<string, CloudProfile>> {
  const { data, error } = await supabase.from('profiles').select('*');
  const map = new Map<string, CloudProfile>();
  if (!error && data) {
    (data as CloudProfile[]).forEach((p) => map.set(p.id, p));
  }
  return map;
}

export async function upsertCloudProfile(profile: CloudProfile): Promise<void> {
  const { error } = await supabase.from('profiles').upsert(profile);
  if (error) throw new Error(error.message);
}

export async function submitCloudReport(
  gameId: string,
  gameTitle: string,
  reason: string,
  details: string,
  reporterId?: string,
  reporterUsername?: string
): Promise<void> {
  const { error } = await supabase.from('reports').insert({
    game_id: gameId,
    game_title: gameTitle,
    reason,
    details,
    reporter_id: reporterId,
    reporter_username: reporterUsername,
  });
  if (error) throw new Error(error.message);
}

export async function fetchOpenReports(): Promise<CloudReport[]> {
  const { data, error } = await supabase
    .from('reports')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return [];
  return (data as CloudReport[]) || [];
}

export async function dismissCloudReport(reportId: string): Promise<void> {
  await supabase.from('reports').delete().eq('id', reportId);
}

export async function fetchPendingVerifications(): Promise<CloudProfile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('verify_status', 'pending');

  if (error) return [];
  return (data as CloudProfile[]) || [];
}

export async function setCreatorVerification(
  userId: string,
  approved: boolean
): Promise<void> {
  const updates: Record<string, unknown> = {
    is_verified: approved,
    verify_status: approved ? 'verified' : 'none',
  };
  if (approved) {
    updates.trust_penalty = 0;
    updates.appeal_text = null;
  }
  await supabase.from('profiles').update(updates).eq('id', userId);
}

export async function takeDownSlopGame(
  gameId: string,
  ownerId?: string,
  note = 'Removed for low effort / slop quality'
): Promise<void> {
  await supabase
    .from('games')
    .update({ status: 'inactive', mod_note: note })
    .eq('id', gameId);

  if (ownerId) {
    const prof = await fetchCloudProfile(ownerId);
    const nextPenalty = (prof?.trust_penalty || 0) + 1;
    await supabase
      .from('profiles')
      .update({ trust_penalty: nextPenalty })
      .eq('id', ownerId);
  }
}

export async function moderateUserAccount(
  userId: string,
  status: 'suspended' | 'banned',
  reason: string,
  resetUsername = false
): Promise<void> {
  const updates: Record<string, unknown> = {
    account_status: status,
    ban_reason: reason,
    trust_penalty: 1,
  };
  if (resetUsername) {
    updates.username = `user_${userId.slice(0, 6)}`;
  }
  await supabase.from('profiles').update(updates).eq('id', userId);
}

export async function findProfileByUsername(username: string): Promise<CloudProfile | null> {
  const clean = username.trim().replace(/^@+/, '');
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .ilike('username', clean)
    .single();

  if (error) return null;
  return data as CloudProfile;
}

export async function reinstateUserAccount(userId: string): Promise<void> {
  await supabase
    .from('profiles')
    .update({
      account_status: 'active',
      ban_reason: null,
      trust_penalty: 0,
      appeal_text: null,
    })
    .eq('id', userId);
}

export interface FriendshipRow {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: 'pending' | 'accepted';
  created_at: string;
}

export async function fetchMyFriendships(userId: string): Promise<FriendshipRow[]> {
  const { data, error } = await supabase
    .from('friendships')
    .select('*')
    .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`);

  if (error) return [];
  return (data as FriendshipRow[]) || [];
}

export async function sendFriendRequest(
  senderId: string,
  targetUsername: string
): Promise<void> {
  const target = await findProfileByUsername(targetUsername);
  if (!target) throw new Error('Player not found.');
  if (target.id === senderId) throw new Error('You cannot add yourself as a friend.');

  const { error } = await supabase.from('friendships').insert({
    sender_id: senderId,
    receiver_id: target.id,
    status: 'pending',
  });

  if (error) {
    if (error.code === '23505') throw new Error('Friend request already sent or accepted.');
    throw new Error(error.message);
  }
}

export async function acceptFriendRequest(friendshipId: string): Promise<void> {
  await supabase
    .from('friendships')
    .update({ status: 'accepted' })
    .eq('id', friendshipId);
}

export async function removeFriendship(friendshipId: string): Promise<void> {
  await supabase.from('friendships').delete().eq('id', friendshipId);
}