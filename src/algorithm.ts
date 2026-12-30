import type { CloudGameEntry, CloudProfile } from './supabaseClient';

const GENRE_KEYWORDS: Record<string, string[]> = {
  Action: ['fight', 'battle', 'shooter', 'combat', 'enemy', 'boss', 'weapon', 'fast', 'arena'],
  Platformer: ['jump', 'platform', 'obby', 'parkour', 'levels', 'run', 'climb', 'spike', 'stage'],
  Sandbox: ['build', 'create', 'craft', 'physics', 'open world', 'explore', 'freedom', 'blocks'],
  Puzzle: ['solve', 'brain', 'logic', 'maze', 'riddle', 'escape', 'mystery', 'clue', 'pattern'],
  Arcade: ['score', 'high score', 'endless', 'retro', 'waves', 'survive', 'dodge', 'classic'],
  Other: ['story', 'chill', 'experiment', 'art', 'music', 'sim'],
};

function computeGenreRelevance(game: CloudGameEntry): number {
  const keywords = GENRE_KEYWORDS[game.genre] || [];
  const haystack = `${game.title} ${game.sub_genre || ''} ${game.description}`.toLowerCase();

  let matches = 0;
  for (const word of keywords) {
    if (haystack.includes(word)) matches++;
  }
  return Math.min(matches * 5, 15);
}

/** Anti-YouTube "Fair Shot" Ranking: Equal baseline for all creators + Underdog Boost for <15 plays */
export function rankGamesByFairDiscovery(
  games: CloudGameEntry[],
  profilesById: Map<string, CloudProfile>
): CloudGameEntry[] {
  const now = Date.now();

  const scored = games.map((game) => {
    const creatorProf = game.owner_id ? profilesById.get(game.owner_id) : undefined;
    if (creatorProf?.account_status === 'banned') {
      return { game, score: -1 };
    }

    const createdMs = new Date(game.created_at).getTime();
    const ageHours = Math.max((now - createdMs) / (1000 * 60 * 60), 0);
    const plays = game.plays || 0;

    // 1. Guaranteed 24-Hour New Release Spotlight
    const freshBoost = ageHours <= 24 ? 50 : 0;

    // 2. Underdog Boost: Helps small games (<15 plays) get discovered before big games take over
    const underdogBoost = plays < 15 ? 30 : 0;

    // 3. Genre & Sub-Genre Fit (0 to 15)
    const genreMatch = computeGenreRelevance(game);

    // 4. Logarithmic Community Traction (prevents viral games from hogging every slot)
    const communityBoost = Math.log10(plays + 1) * 18;

    // 5. Equal 1.0x Trust Multiplier (only lowered if suspended or has an active slop strike)
    const hasPenalty =
      creatorProf?.account_status === 'suspended' || (creatorProf?.trust_penalty || 0) > 0;
    const trustMultiplier = hasPenalty ? 0.35 : 1.0;

    // 6. Gentle time decay
    const gravity = Math.pow(ageHours + 4, 1.15);

    const score =
      ((freshBoost + underdogBoost + genreMatch + communityBoost) * trustMultiplier) / gravity;

    return { game, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.game);
}
