import { untrack } from 'svelte';
import { text } from '@/desktop/i18n';
import { identityOf, useYtAuth, ytAuthSnapshot } from '@/extension/useYtAuth';
import { queryClient } from '@/lib/queryClient';
import { effect, state } from '@/lib/reactivity.svelte';
import { navigate } from '@/routes';
import { trackLog } from '@/playback/trackLog';
import {
  fetchArtistLanding,
  fetchBrowse,
  fetchCategories,
  fetchMixedForYou,
  fetchPlaylist,
  fetchPlaylistAsAudio,
  fetchRadio,
  fetchSearch,
  fetchWatchQueue,
} from './api';
import { libraryQuery, useYouTubeReady } from './queries';
import type { ArtistPage, MusicItem, Shelf, Track, WatchTarget } from './types';

export type TopPickKind =
  | 'LATEST_RELEASE'
  | 'PERSONAL_STATION'
  | 'MOOD'
  | 'ARTIST_AND_SIMILAR'
  | 'FEATURED_ARTIST'
  | 'NEW_RELEASE_MIX'
  | 'DISCOVERY_STATION';

export type TopPickMoodId =
  | 'ENERGY'
  | 'RELAX'
  | 'FEELING_BLUE'
  | 'FEEL_GOOD'
  | 'FOCUS'
  | 'HEARTBREAK'
  | 'LOVE'
  | 'AFTER_HOURS'
  | 'ALONE_TIME'
  | 'CHILL'
  | 'COMMUTING'
  | 'EATING_COOKING'
  | 'EVENING'
  | 'FITNESS'
  | 'GAMING'
  | 'HOME'
  | 'MORNING'
  | 'MOTIVATION'
  | 'OUTDOORS'
  | 'PARTY'
  | 'SLEEP'
  | 'SOCIAL'
  | 'SPORTS'
  | 'SUMMERTIME'
  | 'HOLIDAY'
  | 'WEEKEND'
  | 'WELLBEING'
  | 'WORK';

export type MoodCategoryKey =
  | 'chill'
  | 'commute'
  | 'energize'
  | 'feel good'
  | 'focus'
  | 'gaming'
  | 'party'
  | 'romance'
  | 'sad'
  | 'sleep'
  | 'workout';

export interface TopPickMood {
  id: TopPickMoodId;
  category: MoodCategoryKey;
  params: string;
  shelfWords: readonly string[];
  isCoreMood: boolean;
  titleKey: string;
  titleFallback: string;
  lineKey: string;
  lineFallback: string;
  background: string;
  eyebrow: string;
}

// YouTube Music's live global mood categories, with regional fallbacks from TopPicks.kt.
const CHILL_CATEGORY = 'ggMPOg1uX1JOQWZFeDByc2Jm';
const COMMUTE = 'ggMPOg1uX044Z2o5WERLckpU';
const ENERGIZE = 'ggMPOg1uX2lRZUZiMnNrQnJW';
const FEEL_GOOD_CATEGORY = 'ggMPOg1uXzZQbDB5eThLRTQ3';
const FOCUS_CATEGORY = 'ggMPOg1uX0NvNGNhWThMYWRh';
const GAMING_CATEGORY = 'ggMPOg1uX3NmUVV4Vzl3WGQ0';
const PARTY_CATEGORY = 'ggMPOg1uX2w1aW1CRDFTSUNo';
const ROMANCE = 'ggMPOg1uX1JCQnB2QXVYVEIz';
const SAD = 'ggMPOg1uX3NISTh4UmtWcFgz';
const SLEEP_CATEGORY = 'ggMPOg1uX1MxaFQ3Z0JMZkN4';
const WORKOUT = 'ggMPOg1uXzIxYkNac21YZ2Z0';

export const MOOD_CATEGORY_PARAMS: Record<MoodCategoryKey, readonly string[]> = {
  chill: [CHILL_CATEGORY],
  commute: [COMMUTE],
  energize: [ENERGIZE],
  'feel good': [FEEL_GOOD_CATEGORY],
  focus: [FOCUS_CATEGORY],
  gaming: [GAMING_CATEGORY],
  party: [PARTY_CATEGORY, 'ggMPOg1uX0pmQ0s2V0JRclZs'],
  romance: [ROMANCE, 'ggMPOg1uX0FzQ2FhZWtUY211'],
  sad: [SAD, 'ggMPOg1uX0JLQ0gySWZKZVY1'],
  sleep: [SLEEP_CATEGORY],
  workout: [WORKOUT, 'ggMPOg1uX09LWkhnTjRGRUJh'],
};

export const TOP_PICK_MOODS: Record<TopPickMoodId, TopPickMood> = {
  ENERGY: {
    id: 'ENERGY',
    category: 'energize',
    params: ENERGIZE,
    shelfWords: ['energy', 'workout', 'upbeat', 'boost', 'power', 'pump', 'high', 'hype', 'amped'],
    isCoreMood: true,
    titleKey: 'mood_energy',
    titleFallback: 'Energy',
    lineKey: 'mood_energy_line',
    lineFallback: 'High-voltage tracks to keep you moving.',
    background: '#7828C8',
    eyebrow: '#D8C7FF',
  },
  RELAX: {
    id: 'RELAX',
    category: 'chill',
    params: CHILL_CATEGORY,
    shelfWords: [
      'unwind',
      'peaceful',
      'relaxing',
      'laidback',
      'relax',
      'chill',
      'calm',
      'easy',
      'soft',
      'mellow',
      'ambient',
      'acoustic',
    ],
    isCoreMood: true,
    titleKey: 'mood_relax',
    titleFallback: 'Relax',
    lineKey: 'mood_relax_line',
    lineFallback: 'Easy, soothing sounds to slow things down.',
    background: '#5B5FEF',
    eyebrow: '#D8DAFF',
  },
  FEELING_BLUE: {
    id: 'FEELING_BLUE',
    category: 'sad',
    params: SAD,
    shelfWords: [
      'sad',
      'melanchol',
      'lonely',
      'blue',
      'cry',
      'down',
      'rainy',
      'emotional',
      'ballad',
      'slow',
    ],
    isCoreMood: true,
    titleKey: 'mood_feeling_blue',
    titleFallback: 'Feeling Blue',
    lineKey: 'mood_feeling_blue_line',
    lineFallback: 'Sad songs for when you need them.',
    background: '#1565C0',
    eyebrow: '#C4DEFF',
  },
  FEEL_GOOD: {
    id: 'FEEL_GOOD',
    category: 'feel good',
    params: FEEL_GOOD_CATEGORY,
    shelfWords: [
      'feel good',
      'happy',
      'good vibes',
      'sunshine',
      'bright',
      'uplifting',
      'joy',
      'smile',
      'positive',
    ],
    isCoreMood: true,
    titleKey: 'mood_feel_good',
    titleFallback: 'Feel Good',
    lineKey: 'mood_feel_good_line',
    lineFallback: 'Bright, upbeat songs to lift the day.',
    background: '#159947',
    eyebrow: '#C6F5D7',
  },
  FOCUS: {
    id: 'FOCUS',
    category: 'focus',
    params: FOCUS_CATEGORY,
    shelfWords: [
      'focus',
      'study',
      'concentrat',
      'work',
      'deep',
      'flow',
      'instrumental',
      'lo-fi',
      'lofi',
      'ambient',
      'piano',
    ],
    isCoreMood: true,
    titleKey: 'mood_focus',
    titleFallback: 'Focus',
    lineKey: 'mood_focus_line',
    lineFallback: 'Steady music to keep you in the zone.',
    background: '#D96B16',
    eyebrow: '#FFE1C4',
  },
  HEARTBREAK: {
    id: 'HEARTBREAK',
    category: 'sad',
    params: SAD,
    shelfWords: [
      'heartbreak',
      'breakup',
      'break-up',
      'broken',
      'heartache',
      'broken heart',
      'moving on',
      'ex',
      'tears',
      'cry',
      'ballad',
    ],
    isCoreMood: true,
    titleKey: 'mood_heartbreak',
    titleFallback: 'Heartbreak',
    lineKey: 'mood_heartbreak_line',
    lineFallback: 'Breakup anthems, one tear at a time.',
    background: '#C62828',
    eyebrow: '#FFD0D0',
  },
  LOVE: {
    id: 'LOVE',
    category: 'romance',
    params: ROMANCE,
    shelfWords: [
      'love',
      'romance',
      'romantic',
      'heart',
      'sweet',
      'slow jam',
      'ballad',
      'date',
      'couple',
      'affection',
    ],
    isCoreMood: true,
    titleKey: 'mood_love',
    titleFallback: 'Love',
    lineKey: 'mood_love_line',
    lineFallback: 'Romantic songs for the moment.',
    background: '#D81B60',
    eyebrow: '#FFC8DC',
  },
  AFTER_HOURS: {
    id: 'AFTER_HOURS',
    category: 'chill',
    params: CHILL_CATEGORY,
    shelfWords: [
      'deep grooves',
      'electronic',
      'jazz',
      'r&b',
      'after hours',
      'late night',
      'midnight',
      'night',
      'dark',
      'afterparty',
      'groove',
      'club',
      'nocturn',
    ],
    isCoreMood: false,
    titleKey: 'mood_after_hours',
    titleFallback: 'After Hours',
    lineKey: 'mood_after_hours_line',
    lineFallback: 'Late-night grooves for when the city goes quiet.',
    background: '#3949AB',
    eyebrow: '#CFD5FF',
  },
  ALONE_TIME: {
    id: 'ALONE_TIME',
    category: 'chill',
    params: CHILL_CATEGORY,
    shelfWords: [
      'mellow',
      'acoustic',
      'laidback',
      'alone',
      'solitude',
      'solo',
      'quiet',
      'introspect',
      'soft',
      'indie',
      'calm',
    ],
    isCoreMood: false,
    titleKey: 'mood_alone_time',
    titleFallback: 'Alone Time',
    lineKey: 'mood_alone_time_line',
    lineFallback: 'Mellow songs for time to yourself.',
    background: '#5E35B1',
    eyebrow: '#DDD0FF',
  },
  CHILL: {
    id: 'CHILL',
    category: 'chill',
    params: CHILL_CATEGORY,
    shelfWords: [
      'chill',
      'chilled',
      'laid back',
      'laid-back',
      'easy',
      'mellow',
      'lofi',
      'lo-fi',
      'downtempo',
      'vibes',
      'smooth',
    ],
    isCoreMood: false,
    titleKey: 'mood_chill',
    titleFallback: 'Chill',
    lineKey: 'mood_chill_line',
    lineFallback: 'Laid-back sounds to take it easy.',
    background: '#00838F',
    eyebrow: '#C2EFF5',
  },
  COMMUTING: {
    id: 'COMMUTING',
    category: 'commute',
    params: COMMUTE,
    shelfWords: [
      'commut',
      'drive',
      'driving',
      'road',
      'car',
      'morning',
      'rush hour',
      'sing-along',
      'sing along',
      'on the go',
    ],
    isCoreMood: false,
    titleKey: 'mood_commuting',
    titleFallback: 'Commuting',
    lineKey: 'mood_commuting_line',
    lineFallback: 'The right soundtrack for the road.',
    background: '#0277BD',
    eyebrow: '#C4E7FF',
  },
  EATING_COOKING: {
    id: 'EATING_COOKING',
    category: 'chill',
    params: CHILL_CATEGORY,
    shelfWords: [
      'coffee',
      'soul',
      'jazz',
      'r&b',
      'dinner',
      'cooking',
      'kitchen',
      'cafe',
      'brunch',
      'bossa',
      'acoustic',
      'warm',
      'table',
    ],
    isCoreMood: false,
    titleKey: 'mood_eating_cooking',
    titleFallback: 'Eating & Cooking',
    lineKey: 'mood_eating_cooking_line',
    lineFallback: 'Warm, easy music for the kitchen and the table.',
    background: '#D84315',
    eyebrow: '#FFD4C4',
  },
  EVENING: {
    id: 'EVENING',
    category: 'chill',
    params: CHILL_CATEGORY,
    shelfWords: [
      'unwind',
      'acoustic',
      'laidback',
      'jazz',
      'evening',
      'sunset',
      'dusk',
      'golden hour',
      'wind down',
      'night',
      'mellow',
      'warm',
    ],
    isCoreMood: false,
    titleKey: 'mood_evening',
    titleFallback: 'Evening',
    lineKey: 'mood_evening_line',
    lineFallback: 'Gentle songs to wind the day down.',
    background: '#4527A0',
    eyebrow: '#D6CBFF',
  },
  FITNESS: {
    id: 'FITNESS',
    category: 'workout',
    params: WORKOUT,
    shelfWords: [
      'gym',
      'cardio',
      'essentials',
      'workout',
      'fitness',
      'run',
      'running',
      'training',
      'beast',
      'power',
      'hype',
      'sweat',
    ],
    isCoreMood: false,
    titleKey: 'mood_fitness',
    titleFallback: 'Fitness',
    lineKey: 'mood_fitness_line',
    lineFallback: 'Hard-hitting tracks to push you further.',
    background: '#E65100',
    eyebrow: '#FFD8BE',
  },
  GAMING: {
    id: 'GAMING',
    category: 'gaming',
    params: GAMING_CATEGORY,
    shelfWords: [
      'gaming',
      'game',
      'gamer',
      'electronic',
      'trap',
      'bass',
      'phonk',
      'synth',
      'cyber',
      'hype',
      'dubstep',
    ],
    isCoreMood: false,
    titleKey: 'mood_gaming',
    titleFallback: 'Gaming',
    lineKey: 'mood_gaming_line',
    lineFallback: 'Soundtracks to level up to.',
    background: '#6A1B9A',
    eyebrow: '#E6C8FF',
  },
  HOME: {
    id: 'HOME',
    category: 'chill',
    params: CHILL_CATEGORY,
    shelfWords: [
      'coffee shop',
      'chill pop',
      'laidback',
      'home',
      'cozy',
      'cosy',
      'living room',
      'sunday',
      'easy',
      'acoustic',
      'warm',
      'chill',
      'coffee',
    ],
    isCoreMood: false,
    titleKey: 'mood_home',
    titleFallback: 'Home',
    lineKey: 'mood_home_line',
    lineFallback: 'Easy listening for a slow day in.',
    background: '#6D4C41',
    eyebrow: '#E8D6CE',
  },
  MORNING: {
    id: 'MORNING',
    category: 'feel good',
    params: FEEL_GOOD_CATEGORY,
    shelfWords: [
      'happy',
      'confident',
      'pop',
      'morning',
      'wake up',
      'waking',
      'sunrise',
      'coffee',
      'fresh',
      'bright',
      'start',
      'good morning',
      'upbeat',
    ],
    isCoreMood: false,
    titleKey: 'mood_morning',
    titleFallback: 'Morning',
    lineKey: 'mood_morning_line',
    lineFallback: 'Bright songs to start the day right.',
    background: '#F57F17',
    eyebrow: '#FFE8B8',
  },
  MOTIVATION: {
    id: 'MOTIVATION',
    category: 'energize',
    params: ENERGIZE,
    shelfWords: [
      'motivation',
      'power',
      'beast',
      'motivat',
      'inspire',
      'inspiring',
      'hustle',
      'grind',
      'confident',
      'confidence',
      'anthem',
      'unstoppable',
      'win',
    ],
    isCoreMood: false,
    titleKey: 'mood_motivation',
    titleFallback: 'Motivation',
    lineKey: 'mood_motivation_line',
    lineFallback: 'Anthems to get you up and going.',
    background: '#C62828',
    eyebrow: '#FFD0D0',
  },
  OUTDOORS: {
    id: 'OUTDOORS',
    category: 'workout',
    params: WORKOUT,
    shelfWords: [
      'outdoor',
      'running',
      'road trip',
      'adventure',
      'folk',
      'indie',
      'camp',
      'hike',
      'nature',
      'open road',
      'country',
      'sunshine',
    ],
    isCoreMood: false,
    titleKey: 'mood_outdoors',
    titleFallback: 'Outdoors',
    lineKey: 'mood_outdoors_line',
    lineFallback: 'Music for fresh air and open roads.',
    background: '#2E7D32',
    eyebrow: '#C8F0CA',
  },
  PARTY: {
    id: 'PARTY',
    category: 'party',
    params: PARTY_CATEGORY,
    shelfWords: [
      'party',
      'dance',
      'club',
      'turn up',
      'pregame',
      'friday',
      'saturday',
      'hits',
      'banger',
      'celebrat',
      'dj',
    ],
    isCoreMood: false,
    titleKey: 'mood_party',
    titleFallback: 'Party',
    lineKey: 'mood_party_line',
    lineFallback: 'Crowd-pleasers to keep the night going.',
    background: '#AD1457',
    eyebrow: '#FFC8E0',
  },
  SLEEP: {
    id: 'SLEEP',
    category: 'sleep',
    params: SLEEP_CATEGORY,
    shelfWords: [
      'sleep',
      'bedtime',
      'night',
      'dream',
      'lullaby',
      'ambient',
      'calm',
      'piano',
      'peaceful',
      'soft',
      'rest',
    ],
    isCoreMood: false,
    titleKey: 'mood_sleep',
    titleFallback: 'Sleep',
    lineKey: 'mood_sleep_line',
    lineFallback: 'Soft, calming sounds to drift off to.',
    background: '#283593',
    eyebrow: '#C8D0FF',
  },
  SOCIAL: {
    id: 'SOCIAL',
    category: 'party',
    params: PARTY_CATEGORY,
    shelfWords: [
      'party today',
      'chill party',
      'throwback',
      'hangout',
      'friends',
      'together',
      'crowd',
      'sing-along',
      'sing along',
      'feel good',
      'hits',
      'party',
      'vibes',
      'gathering',
    ],
    isCoreMood: false,
    titleKey: 'mood_social',
    titleFallback: 'Social',
    lineKey: 'mood_social_line',
    lineFallback: 'Songs everyone in the room will know.',
    background: '#00897B',
    eyebrow: '#C2F2EC',
  },
  SPORTS: {
    id: 'SPORTS',
    category: 'energize',
    params: ENERGIZE,
    shelfWords: [
      'beast',
      'power',
      'hip-hop',
      'sport',
      'game day',
      'stadium',
      'arena',
      'hype',
      'pump',
      'anthem',
      'warm up',
      'warmup',
      'locker room',
      'champion',
    ],
    isCoreMood: false,
    titleKey: 'mood_sports',
    titleFallback: 'Sports',
    lineKey: 'mood_sports_line',
    lineFallback: 'Game-day energy, start to finish.',
    background: '#1976D2',
    eyebrow: '#C6E2FF',
  },
  SUMMERTIME: {
    id: 'SUMMERTIME',
    category: 'feel good',
    params: FEEL_GOOD_CATEGORY,
    shelfWords: [
      'dance',
      'kicking back',
      'feel-good pop',
      'summer',
      'sunny',
      'beach',
      'pool',
      'tropical',
      'warm',
      'island',
      'sunshine',
      'vacation',
      'heat',
      'vibes',
    ],
    isCoreMood: false,
    titleKey: 'mood_summertime',
    titleFallback: 'Summertime Sounds',
    lineKey: 'mood_summertime_line',
    lineFallback: 'Sunny songs for long, warm days.',
    background: '#EF6C00',
    eyebrow: '#FFDCBE',
  },
  HOLIDAY: {
    id: 'HOLIDAY',
    category: 'feel good',
    params: FEEL_GOOD_CATEGORY,
    shelfWords: [
      'throwback',
      'happy',
      'holiday',
      'christmas',
      'festive',
      'season',
      'xmas',
      'winter',
      'jolly',
      'carol',
      'celebrat',
      'family',
      'classic',
    ],
    isCoreMood: false,
    titleKey: 'mood_holiday',
    titleFallback: 'Holiday',
    lineKey: 'mood_holiday_line',
    lineFallback: 'Festive favourites for the season.',
    background: '#B71C1C',
    eyebrow: '#FFCDD2',
  },
  WEEKEND: {
    id: 'WEEKEND',
    category: 'party',
    params: PARTY_CATEGORY,
    shelfWords: [
      'party today',
      'dance',
      'weekend',
      'saturday',
      'sunday',
      'friday',
      'off',
      'feel good',
      'chill',
      'easy',
      'vibes',
      'good times',
    ],
    isCoreMood: false,
    titleKey: 'mood_weekend',
    titleFallback: 'Weekend',
    lineKey: 'mood_weekend_line',
    lineFallback: 'Feel-good music for your days off.',
    background: '#7B1FA2',
    eyebrow: '#E6C8F8',
  },
  WELLBEING: {
    id: 'WELLBEING',
    category: 'chill',
    params: CHILL_CATEGORY,
    shelfWords: [
      'mindfulness',
      'meditation',
      'yoga',
      'wellbeing',
      'wellness',
      'mindful',
      'meditat',
      'breath',
      'zen',
      'spa',
      'calm',
      'peace',
      'heal',
    ],
    isCoreMood: false,
    titleKey: 'mood_wellbeing',
    titleFallback: 'Wellbeing',
    lineKey: 'mood_wellbeing_line',
    lineFallback: 'Calm music for mindfulness and yoga.',
    background: '#00695C',
    eyebrow: '#C0EDE6',
  },
  WORK: {
    id: 'WORK',
    category: 'focus',
    params: FOCUS_CATEGORY,
    shelfWords: [
      'flow',
      'instrumental',
      'reading',
      'work',
      'office',
      'productiv',
      'desk',
      'focus',
      'deep work',
      'lo-fi',
      'lofi',
      'background',
    ],
    isCoreMood: false,
    titleKey: 'mood_work',
    titleFallback: 'Work',
    lineKey: 'mood_work_line',
    lineFallback: 'Steady instrumentals to get things done.',
    background: '#37474F',
    eyebrow: '#CFD8DC',
  },
};

export const ALL_MOODS: TopPickMood[] = Object.values(TOP_PICK_MOODS);
export const CORE_MOODS: TopPickMood[] = ALL_MOODS.filter((mood) => mood.isCoreMood);

export function moodTitle(mood: TopPickMood): string {
  return text(mood.titleKey, mood.titleFallback);
}

export function moodLine(mood: TopPickMood): string {
  return text(mood.lineKey, mood.lineFallback);
}

/** One card in the "Top Picks for You" row on Home (TopPicks.kt). */
export interface TopPick {
  id: string;
  kind: TopPickKind;
  eyebrow: string;
  title: string;
  subtitle: string;
  artworkUrl: string | null;
  secondaryArtUrls: string[];
  browseId: string | null;
  watch: WatchTarget | null;
  mood: TopPickMoodId | null;
  seedArtist: string | null;
}

/** The mood that fits the hour on the listener's clock (TopPicks.moodFor). */
export function moodForHour(hour = new Date().getHours()): TopPickMood {
  if (hour >= 5 && hour <= 10) return TOP_PICK_MOODS.FEEL_GOOD;
  if (hour >= 11 && hour <= 13) return TOP_PICK_MOODS.ENERGY;
  if (hour >= 14 && hour <= 17) return TOP_PICK_MOODS.FOCUS;
  if (hour >= 18 && hour <= 21) return TOP_PICK_MOODS.RELAX;
  return TOP_PICK_MOODS.FEELING_BLUE;
}

export interface RankedArtist {
  id: string;
  name: string;
  weight: number;
}

const RECENT_CUTOFF_MS = 14 * 86_400_000;
const RECENT_WEIGHT = 3.0;
const ARTIST_POOL = 10;
const ARTIST_SAMPLE = 3;

export interface LocalArtistPlay {
  artistId: string | null;
  artistName: string;
  playCount: number;
  lastPlayedAt: number;
}

/**
 * The listener's top artists, combining YT history and local play counts with
 * a recency multiplier (TopPicks.rankArtists).
 */
export function rankArtists(
  history: readonly Track[],
  localPlays: readonly LocalArtistPlay[] = [],
  now = Date.now(),
): RankedArtist[] {
  const weights = new Map<string, number>();
  const names = new Map<string, string>();
  const cutoff = now - RECENT_CUTOFF_MS;

  for (const song of history) {
    const lead = song.artists[0];
    const id = lead?.id;
    const name = (lead?.name ?? '').trim();
    if (!id || !name) continue;
    weights.set(id, (weights.get(id) ?? 0) + RECENT_WEIGHT);
    if (!names.has(id)) names.set(id, name);
  }

  for (const row of localPlays) {
    const id = row.artistId;
    const name = row.artistName.trim();
    if (!id || !name || row.playCount <= 0) continue;
    const multiplier = row.lastPlayedAt >= cutoff ? RECENT_WEIGHT : 1.0;
    weights.set(id, (weights.get(id) ?? 0) + row.playCount * multiplier);
    if (!names.has(id)) names.set(id, name);
  }

  return [...weights.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, ARTIST_POOL)
    .map(([id, weight]) => ({ id, name: names.get(id) ?? '', weight }))
    .filter((a) => a.name.length > 0);
}

/** Picks up to [count] distinct artists without replacement, weighted by score. */
export function weightedSample(
  ranked: readonly RankedArtist[],
  count = ARTIST_SAMPLE,
  rng: () => number = Math.random,
): RankedArtist[] {
  if (ranked.length <= count) return [...ranked];
  const pool = [...ranked];
  const out: RankedArtist[] = [];
  const target = Math.min(count, pool.length);
  for (let n = 0; n < target; n++) {
    const total = pool.reduce((sum, item) => sum + item.weight, 0);
    if (total <= 0) break;
    let roll = rng() * total;
    let pick = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      roll -= pool[i]!.weight;
      if (roll <= 0) {
        pick = i;
        break;
      }
    }
    out.push(pool.splice(pick, 1)[0]!);
  }
  return out;
}

// ---- Hourly cache (TopPicks.Stored) -----------------------------------------------

interface StoredTopPicks {
  owner: string;
  hour: string;
  picks: TopPick[];
}

const STORAGE_KEY = 'bitchord:top-picks-v1';

export function currentHourSlot(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  return `${y}-${m}-${d}T${h}`;
}

export function readStoredTopPicks(owner = identityOf(ytAuthSnapshot())): StoredTopPicks | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredTopPicks;
    if (!parsed || parsed.owner !== owner || !Array.isArray(parsed.picks) || !parsed.picks.length) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredTopPicks(stored: StoredTopPicks): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    /* Ignore quota errors */
  }
}

// ---- Building Top Picks (TopPicks.build) ------------------------------------------

const RELEASE_SHELVES = new Set(['albums', 'singles & eps', 'singles']);
const RELATED_SHELVES = new Set(['fans might also like', 'similar']);

function isReleaseShelf(title: string): boolean {
  const lower = title.toLowerCase();
  for (const w of RELEASE_SHELVES) {
    if (lower.includes(w)) return true;
  }
  return false;
}

function isRelatedShelf(title: string): boolean {
  const lower = title.toLowerCase();
  for (const w of RELATED_SHELVES) {
    if (lower.includes(w)) return true;
  }
  return false;
}

function releasePick(artistName: string, page: ArtistPage): TopPick | null {
  const release = page.shelves
    .filter((s) => isReleaseShelf(s.title))
    .flatMap((s) => s.items)
    .find((item) => item.id.startsWith('MPREb') && item.thumbnail);
  if (!release) return null;
  return {
    id: `release:${release.id}`,
    kind: 'LATEST_RELEASE',
    eyebrow: text('top_pick_new_from', 'New from %1$s').replace('%1$s', artistName),
    title: release.title,
    subtitle: release.subtitle,
    artworkUrl: release.thumbnail,
    secondaryArtUrls: [],
    browseId: release.id,
    watch: null,
    mood: null,
    seedArtist: null,
  };
}

function findMix(
  items: readonly MusicItem[],
  opts: { title: string; prefix?: string },
): MusicItem | null {
  return (
    items.find((item) => item.title.trim().toLowerCase() === opts.title.toLowerCase()) ??
    (opts.prefix
      ? items.find((item) => item.id.replace(/^VL/, '').startsWith(opts.prefix!))
      : undefined) ??
    null
  );
}

function localArtistPlaysFromHistory(
  history: readonly { track: Track; playedAt: number }[],
): LocalArtistPlay[] {
  const byArtist = new Map<string, { name: string; count: number; lastAt: number }>();
  for (const entry of history) {
    const lead = entry.track.artists[0];
    const id = lead?.id;
    const name = (lead?.name ?? '').trim();
    if (!id || !name) continue;
    const prev = byArtist.get(id);
    if (prev) {
      prev.count += 1;
      if (entry.playedAt > prev.lastAt) prev.lastAt = entry.playedAt;
    } else {
      byArtist.set(id, { name, count: 1, lastAt: entry.playedAt });
    }
  }
  return [...byArtist.entries()].map(([artistId, v]) => ({
    artistId,
    artistName: v.name,
    playCount: v.count,
    lastPlayedAt: v.lastAt,
  }));
}

export async function buildTopPicks(homeShelves: readonly Shelf[]): Promise<TopPick[]> {
  const [{ fetchAppleArtistArt }, { useDeviceLibrary }] = await Promise.all([
    import('@/data/apple/artistArt'),
    import('@/desktop/deviceLibrary'),
  ]);
  const auth = ytAuthSnapshot();
  const signedIn = auth.signedIn;
  let history: Track[] = [];
  if (signedIn) {
    try {
      const recent = await queryClient.fetchInfiniteQuery(libraryQuery('recent'));
      history = recent.pages[0]?.data.tracks ?? [];
    } catch {
      history = [];
    }
  }

  const deviceHistory = useDeviceLibrary.getState().history;
  const localPlays = localArtistPlaysFromHistory(deviceHistory);
  const ranked = rankArtists(history, localPlays);
  const sampled = weightedSample(ranked, ARTIST_SAMPLE);
  const topArtist = sampled[0] ?? null;
  const topTrackId = history[0]?.videoId ?? deviceHistory[0]?.track.videoId ?? null;

  const homeItems = homeShelves.flatMap((s) => s.items);
  let supermix = findMix(homeItems, { title: 'My Supermix', prefix: 'RDTMAK' });
  let discoverMix = findMix(homeItems, { title: 'Discover Mix' });
  let newReleaseMix = findMix(homeItems, { title: 'New Release Mix', prefix: 'RDCLAK5uy_' });

  const [sampledData, fallbackMixes] = await Promise.all([
    Promise.all(
      sampled.map(async (artist) => {
        const [page, photo] = await Promise.all([
          fetchArtistLanding(artist.id).catch(() => null),
          fetchAppleArtistArt(artist.name).catch(() => null),
        ]);
        return { artist, page, photo };
      }),
    ),
    signedIn && (!supermix || !discoverMix || !newReleaseMix)
      ? fetchMixedForYou().catch(() => [] as MusicItem[])
      : Promise.resolve([] as MusicItem[]),
  ]);

  if (!supermix) supermix = findMix(fallbackMixes, { title: 'My Supermix', prefix: 'RDTMAK' });
  if (!discoverMix) discoverMix = findMix(fallbackMixes, { title: 'Discover Mix' });
  if (!newReleaseMix)
    newReleaseMix = findMix(fallbackMixes, { title: 'New Release Mix', prefix: 'RDCLAK5uy_' });

  let releaseSourceId: string | null = null;
  let releaseCard: TopPick | null = null;
  for (const entry of sampledData) {
    if (!entry.page) continue;
    const pick = releasePick(entry.artist.name, entry.page);
    if (pick) {
      releaseSourceId = entry.artist.id;
      releaseCard = pick;
      break;
    }
  }

  const remaining = sampledData.filter((e) => e.artist.id !== releaseSourceId);
  const similarSource = remaining[0] ?? sampledData[0] ?? null;
  const featuredSource =
    remaining[1] ?? (remaining[0] && remaining[0] !== similarSource ? remaining[0] : null);

  let similarCard: TopPick | null = null;
  if (similarSource?.page?.radio) {
    const relatedShelf = similarSource.page.shelves.find((s) => isRelatedShelf(s.title));
    const relatedItems = (relatedShelf?.items ?? []).slice(0, 2);
    const relatedPhotos = (
      await Promise.all(
        relatedItems.map(async (item) => {
          const apple = await fetchAppleArtistArt(item.title).catch(() => null);
          return apple?.heroUrl ?? item.thumbnail;
        }),
      )
    ).filter((url): url is string => !!url);
    const mainArt =
      similarSource.photo?.heroUrl ??
      similarSource.page.heroImage ??
      history.find((s) => s.artists[0]?.id === similarSource.artist.id)?.thumbnail ??
      null;
    similarCard = {
      id: `similar:${similarSource.artist.id}`,
      kind: 'ARTIST_AND_SIMILAR',
      eyebrow: text('top_pick_featuring', 'Featuring %1$s').replace(
        '%1$s',
        similarSource.artist.name,
      ),
      title: text('top_pick_and_similar', '%1$s & Similar Artists').replace(
        '%1$s',
        similarSource.artist.name,
      ),
      subtitle: relatedItems.map((i) => i.title).join(', '),
      artworkUrl: mainArt,
      secondaryArtUrls: relatedPhotos,
      browseId: null,
      watch: similarSource.page.radio,
      mood: null,
      seedArtist: null,
    };
  }

  let featuredCard: TopPick | null = null;
  if (featuredSource?.page) {
    const watch = featuredSource.page.shuffle ?? featuredSource.page.radio ?? null;
    const art =
      featuredSource.photo?.heroUrl ??
      featuredSource.page.heroImage ??
      history.find((s) => s.artists[0]?.id === featuredSource.artist.id)?.thumbnail ??
      null;
    if (watch && art) {
      featuredCard = {
        id: `artist:${featuredSource.artist.id}`,
        kind: 'FEATURED_ARTIST',
        eyebrow: text('top_pick_featuring', 'Featuring %1$s').replace(
          '%1$s',
          featuredSource.artist.name,
        ),
        title: featuredSource.artist.name,
        subtitle:
          featuredSource.page.monthlyListenerCount ??
          featuredSource.page.subscriberCountText ??
          featuredSource.page.audience ??
          '',
        artworkUrl: art,
        secondaryArtUrls: [],
        browseId: featuredSource.artist.id,
        watch,
        mood: null,
        seedArtist: null,
      };
    }
  }

  const madeForYou = text('top_pick_made_for_you', 'Made for You');
  const firstName = auth.active?.name?.trim().split(/\s+/)[0] ?? '';
  const stationTitle =
    signedIn && firstName
      ? text('top_pick_named_station', '%1$s’s Station').replace('%1$s', firstName)
      : text('top_pick_your_station', 'Your Station');
  const personalWatch: WatchTarget = supermix
    ? { playlistId: supermix.id.replace(/^VL/, '') }
    : topTrackId
      ? { playlistId: `RDAMVM${topTrackId}`, videoId: topTrackId }
      : { playlistId: 'RDTMAK5uy_kset8DisdE7LSD4TNjEVvrKRTmG7a56sY' };
  const personalStationCard: TopPick = {
    id: 'station:personal',
    kind: 'PERSONAL_STATION',
    eyebrow: madeForYou,
    title: stationTitle,
    subtitle: '',
    artworkUrl: null,
    secondaryArtUrls: [],
    browseId: null,
    watch: personalWatch,
    mood: null,
    seedArtist: null,
  };

  let discoveryStationCard: TopPick | null = null;
  const discoveryWatch: WatchTarget | null = discoverMix
    ? { playlistId: discoverMix.id.replace(/^VL/, '') }
    : (sampledData[0]?.page?.radio ??
      (signedIn ? { playlistId: 'RDTMAK5uy_n_5IN6hzAOwdCnM8D8rzrs3vDl12UcZpA' } : null));
  if (discoveryWatch) {
    discoveryStationCard = {
      id: 'station:discovery',
      kind: 'DISCOVERY_STATION',
      eyebrow: madeForYou,
      title: text('top_pick_discovery_station', 'Discovery Station'),
      subtitle: '',
      artworkUrl: null,
      secondaryArtUrls: [],
      browseId: null,
      watch: discoveryWatch,
      mood: null,
      seedArtist: discoverMix ? null : (topArtist?.name ?? null),
    };
  }

  const mood = moodForHour();
  const moodCard: TopPick = {
    id: `mood:${mood.id}`,
    kind: 'MOOD',
    eyebrow: text('top_pick_mood_for_you', 'Mood for You'),
    title: moodTitle(mood),
    subtitle: moodLine(mood),
    artworkUrl: null,
    secondaryArtUrls: [],
    browseId: null,
    watch: null,
    mood: mood.id,
    seedArtist: null,
  };

  let newReleaseMixCard: TopPick | null = null;
  if (newReleaseMix?.thumbnail) {
    newReleaseMixCard = {
      id: 'mix:new_releases',
      kind: 'NEW_RELEASE_MIX',
      eyebrow: madeForYou,
      title: newReleaseMix.title,
      subtitle: newReleaseMix.subtitle,
      artworkUrl: newReleaseMix.thumbnail,
      secondaryArtUrls: [],
      browseId: null,
      watch: { playlistId: newReleaseMix.id.replace(/^VL/, '') },
      mood: null,
      seedArtist: null,
    };
  }

  return [
    releaseCard,
    personalStationCard,
    moodCard,
    similarCard,
    featuredCard,
    newReleaseMixCard,
    discoveryStationCard,
  ].filter((pick): pick is TopPick => pick !== null);
}

// ---- Playing a Top Pick or Mood Station (TopPicks.queue / moodQueue) --------------

const STATION_TRACK_LIMIT = 60;
const MOOD_PLAYLIST_PICKS = 3;

function shuffleTracks<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

const REGION_HINTS: Record<string, string[]> = {
  IN: ['bollywood', 'hindi', 'punjabi', 'desi', 'tamil', 'telugu', 'indian', 'sufi', 'lollywood'],
  PK: ['urdu', 'punjabi', 'pakistani', 'coke studio', 'sufi', 'desi'],
  BD: ['bangla', 'bengali', 'desi'],
  KR: ['k-pop', 'kpop', 'korean', 'k-indie', 'k-r&b', 'ost'],
  JP: ['j-pop', 'jpop', 'japanese', 'anime', 'city pop', 'vocaloid'],
  BR: ['brasil', 'mpb', 'sertanejo', 'funk', 'pagode', 'samba', 'bossa'],
  MX: ['latin', 'mexican', 'regional mexicano', 'reggaeton', 'corridos', 'banda'],
  ES: ['spanish', 'latin', 'flamenco', 'reggaeton', 'pop español'],
  AR: ['latin', 'argentina', 'rock nacional', 'trap argentino', 'cumbia'],
  CO: ['latin', 'reggaeton', 'vallenato', 'colombian'],
  FR: ['french', 'chanson', 'variété', 'rap français'],
  DE: ['deutsch', 'german', 'deutschrap', 'schlager'],
  IT: ['italian', 'italiana', 'sanremo'],
  TR: ['turkish', 'türkçe', 'arabesk', 'anadolu'],
  NG: ['afrobeats', 'afropop', 'naija', 'amapiano'],
  ZA: ['amapiano', 'afropop', 'south african', 'gqom'],
  PH: ['opm', 'pinoy', 'tagalog', 'filipino'],
  ID: ['indonesian', 'indo', 'dangdut'],
  TH: ['thai', 't-pop', 'luk thung'],
  VN: ['v-pop', 'vietnamese', 'nhạc việt'],
};

export function regionHintsForLocale(
  locale = typeof navigator !== 'undefined' ? navigator.language : 'en-US',
): string[] {
  const country = locale.split('-')[1]?.toUpperCase() ?? '';
  return REGION_HINTS[country] ?? [];
}

function tasteHints(): string[] {
  return [...new Set(regionHintsForLocale())];
}

const LIVE_CATEGORIES_TTL_MS = 60 * 60_000;
const LIVE_CATEGORIES_RETRY_MS = 30_000;
let liveCategoryCache: { paramsByKey: Map<string, string>; fetchedAt: number } | null = null;
let liveCategoryFailedAt = 0;
let liveCategoryInflight: Promise<Map<string, string>> | null = null;

export function resetMoodCategoryCache(): void {
  liveCategoryCache = null;
  liveCategoryFailedAt = 0;
  liveCategoryInflight = null;
}

async function resolveLiveMoodCategoryParams(): Promise<Map<string, string>> {
  const now = Date.now();
  if (liveCategoryCache && now - liveCategoryCache.fetchedAt < LIVE_CATEGORIES_TTL_MS) {
    return liveCategoryCache.paramsByKey;
  }
  if (liveCategoryFailedAt && now - liveCategoryFailedAt < LIVE_CATEGORIES_RETRY_MS) {
    return liveCategoryCache?.paramsByKey ?? new Map();
  }
  liveCategoryInflight ??= Promise.resolve()
    .then(() => fetchCategories())
    .then((groups) => {
      const paramsByKey = new Map<string, string>();
      if (Array.isArray(groups)) {
        for (const group of groups) {
          for (const cat of group.categories ?? []) {
            if (cat.link.browseId !== 'FEmusic_moods_and_genres_category' || !cat.link.params) {
              continue;
            }
            const key = cat.title.trim().toLowerCase();
            if (key && !paramsByKey.has(key)) {
              paramsByKey.set(key, cat.link.params);
            }
          }
        }
      }
      if (paramsByKey.size > 0) {
        liveCategoryCache = { paramsByKey, fetchedAt: Date.now() };
        liveCategoryFailedAt = 0;
      } else {
        liveCategoryFailedAt = Date.now();
      }
      return paramsByKey;
    })
    .catch(() => {
      liveCategoryFailedAt = Date.now();
      return liveCategoryCache?.paramsByKey ?? new Map();
    })
    .finally(() => {
      liveCategoryInflight = null;
    });
  return liveCategoryInflight;
}

function isPlaylistItem(item: MusicItem): boolean {
  return (
    item.kind === 'playlist' ||
    item.id.startsWith('VL') ||
    item.id.startsWith('PL') ||
    item.id.startsWith('RDCLAK')
  );
}

function dedupeAndShuffleTracks(lists: readonly (readonly Track[])[]): Track[] {
  const seen = new Set<string>();
  const combined: Track[] = [];
  for (const track of lists.flat()) {
    if (!track.videoId || seen.has(track.videoId)) continue;
    seen.add(track.videoId);
    combined.push(track);
  }
  return shuffleTracks(combined).slice(0, STATION_TRACK_LIMIT);
}

function extractPlaylistShelves(page: {
  title: string;
  shelves: Shelf[];
  grid: MusicItem[];
}): Shelf[] {
  const shelves = page.shelves.filter((s) => s.items.some(isPlaylistItem));
  if (!shelves.length && page.grid.some(isPlaylistItem)) {
    shelves.push({
      title: page.title,
      strapline: null,
      layout: 'square',
      items: page.grid,
      seeAll: null,
    });
  }
  return shelves;
}

async function fetchMoodShelves(params: string): Promise<Shelf[]> {
  try {
    const shelves = extractPlaylistShelves(
      await fetchBrowse({ browseId: 'FEmusic_moods_and_genres_category', params }),
    );
    if (shelves.length > 0) return shelves;
  } catch {
    // Fall back to anonymous browse if signed-in browse fails for a public category.
  }
  if (!ytAuthSnapshot().signedIn) return [];
  try {
    return extractPlaylistShelves(
      await fetchBrowse(
        { browseId: 'FEmusic_moods_and_genres_category', params },
        { anonymous: true },
      ),
    );
  } catch {
    return [];
  }
}

async function fetchPlaylistTracksForMood(id: string): Promise<Track[]> {
  const rawId = id.replace(/^VL/, '');
  try {
    const audio = await fetchPlaylistAsAudio(rawId);
    if (audio.length > 0) return audio;
  } catch {
    // Fall back to anonymous /next or direct playlist browse.
  }
  if (ytAuthSnapshot().signedIn) {
    try {
      const audio = await fetchPlaylistAsAudio(rawId, { anonymous: true });
      if (audio.length > 0) return audio;
    } catch {
      // Fall back to browsing the playlist directly when /next returns nothing.
    }
  }
  try {
    const { page: pl } = await fetchPlaylist(rawId);
    const audioOnly = pl.tracks.filter((t) => !t.musicVideo);
    return audioOnly.length > 0 ? audioOnly : pl.tracks;
  } catch {
    return [];
  }
}

function rankMoodShelves(shelves: readonly Shelf[], mood: TopPickMood, hints: readonly string[]): Shelf[] {
  const scored = shelves.map((shelf) => {
    const lowerTitle = shelf.title.toLowerCase();
    const moodHits = mood.shelfWords.filter((w) => lowerTitle.includes(w)).length * 4;
    const titleHintHits = hints.filter((w) => lowerTitle.includes(w)).length * 2;
    const itemHits = shelf.items.filter((item) => {
      const textBlob = `${item.title} ${item.subtitle}`.toLowerCase();
      return (
        mood.shelfWords.some((w) => textBlob.includes(w)) || hints.some((w) => textBlob.includes(w))
      );
    }).length;
    return { shelf, score: moodHits + titleHintHits + itemHits };
  });

  // Group equal scores so ties pick randomly while preserving higher-scoring shelves first.
  const buckets = new Map<number, Shelf[]>();
  for (const entry of scored) {
    const group = buckets.get(entry.score);
    if (group) group.push(entry.shelf);
    else buckets.set(entry.score, [entry.shelf]);
  }
  return [...buckets.entries()]
    .sort((a, b) => b[0] - a[0])
    .flatMap(([, group]) => shuffleTracks(group));
}

async function buildTracksFromShelves(
  shelves: readonly Shelf[],
  mood: TopPickMood,
  hints: readonly string[],
): Promise<Track[]> {
  const orderedShelves = rankMoodShelves(shelves, mood, hints).slice(0, 3);
  for (const chosenShelf of orderedShelves) {
    const playlistItems = chosenShelf.items.filter(isPlaylistItem);
    const playlistIds = playlistItems.map((i) => i.id);
    if (!playlistIds.length) continue;

    const favored = playlistItems
      .filter((i) => {
        const blob = `${i.title} ${i.subtitle}`.toLowerCase();
        return hints.some((w) => blob.includes(w));
      })
      .map((i) => i.id);

    const orderedIds = [
      ...shuffleTracks(favored),
      ...shuffleTracks(playlistIds.filter((id) => !favored.includes(id))),
    ];

    for (let offset = 0; offset < Math.min(orderedIds.length, MOOD_PLAYLIST_PICKS * 2); offset += MOOD_PLAYLIST_PICKS) {
      const batch = orderedIds.slice(offset, offset + MOOD_PLAYLIST_PICKS);
      const lists = await Promise.all(batch.map(fetchPlaylistTracksForMood));
      const tracks = dedupeAndShuffleTracks(lists);
      if (tracks.length > 0) return tracks;
    }
  }
  return [];
}

async function searchFallbackMoodQueue(mood: TopPickMood): Promise<Track[]> {
  try {
    const search = await fetchSearch(`${mood.titleFallback} music`);
    if (!search) return [];
    const searchPlaylists = (search.playlists ?? []).slice(0, MOOD_PLAYLIST_PICKS);
    if (searchPlaylists.length > 0) {
      const lists = await Promise.all(
        searchPlaylists.map((pl) => fetchPlaylistTracksForMood(pl.id)),
      );
      const fromPlaylists = dedupeAndShuffleTracks(lists);
      if (fromPlaylists.length > 0) return fromPlaylists;
    }
    const songs = search.songs ?? [];
    if (songs.length > 0) {
      return dedupeAndShuffleTracks([
        songs.map((song): Track => ({
          videoId: song.id,
          title: song.title,
          artists: song.artists.length
            ? song.artists
            : song.subtitle
              ? [{ name: song.subtitle, id: null }]
              : [],
          album: song.album,
          durationSec: song.durationSec,
          explicit: song.explicit,
          thumbnail: song.thumbnail,
          index: null,
          plays: null,
          musicVideo: false,
        })),
      ]);
    }
  } catch {
    // Exhausted search fallback.
  }
  return [];
}

export async function buildMoodQueue(mood: TopPickMood): Promise<Track[]> {
  const hints = tasteHints();
  const liveParamsByKey = await resolveLiveMoodCategoryParams();
  const candidateParams = [
    ...new Set(
      [
        liveParamsByKey.get(mood.category),
        mood.params,
        ...(MOOD_CATEGORY_PARAMS[mood.category] ?? []),
      ].filter((p): p is string => Boolean(p)),
    ),
  ];

  for (const params of candidateParams) {
    const shelves = await fetchMoodShelves(params);
    if (!shelves.length) continue;
    const tracks = await buildTracksFromShelves(shelves, mood, hints);
    if (tracks.length > 0) return tracks;
  }

  return searchFallbackMoodQueue(mood);
}

async function buildFreshStation(
  watch: WatchTarget,
  opts: { discovery: boolean; seedArtist: string | null },
): Promise<Track[]> {
  let history: Track[] = [];
  if (ytAuthSnapshot().signedIn) {
    try {
      const recent = await queryClient.fetchInfiniteQuery(libraryQuery('recent'));
      history = recent.pages[0]?.data.tracks ?? [];
    } catch {
      history = [];
    }
  }
  if (!history.length) {
    const { useDeviceLibrary } = await import('@/desktop/deviceLibrary');
    history = useDeviceLibrary.getState().history.map((h) => h.track);
  }

  const seeds = opts.discovery
    ? []
    : shuffleTracks(history.slice(0, 15))
        .slice(0, 3)
        .map((song) => ({
          playlistId: `RDAMVM${song.videoId}`,
          videoId: song.videoId,
        }));

  const lists = await Promise.all([
    fetchWatchQueue(watch).catch(() => [] as Track[]),
    ...seeds.map((seed) => fetchWatchQueue(seed).catch(() => [] as Track[])),
  ]);

  const seen = new Set<string>();
  const combined: Track[] = [];
  for (const track of lists.flat()) {
    if (seen.has(track.videoId)) continue;
    seen.add(track.videoId);
    combined.push(track);
  }

  const heard = new Set(history.map((s) => s.videoId));
  let pool = combined;
  if (opts.discovery) {
    const unheard = combined.filter((song) => {
      if (heard.has(song.videoId)) return false;
      if (
        opts.seedArtist &&
        song.artists.some((a) => a.name.toLowerCase().includes(opts.seedArtist!.toLowerCase()))
      ) {
        return false;
      }
      return true;
    });
    if (unheard.length >= 10) pool = unheard;
  }

  if (!pool.length && watch.videoId) {
    const radio = await fetchRadio(watch.videoId).catch(() => null);
    pool = radio?.candidates.filter((c) => !c.isVideo).map((c) => c.track) ?? [];
  }

  return shuffleTracks(pool).slice(0, STATION_TRACK_LIMIT);
}

export async function queueForTopPick(pick: TopPick): Promise<Track[]> {
  if (pick.kind === 'PERSONAL_STATION' && pick.watch) {
    return buildFreshStation(pick.watch, { discovery: false, seedArtist: null });
  }
  if (pick.kind === 'DISCOVERY_STATION' && pick.watch) {
    return buildFreshStation(pick.watch, { discovery: true, seedArtist: pick.seedArtist });
  }
  if (pick.kind === 'MOOD' && pick.mood) {
    return buildMoodQueue(TOP_PICK_MOODS[pick.mood]);
  }
  const watch = pick.watch;
  if (!watch) return [];
  const songs = await fetchWatchQueue(watch);
  if (pick.kind === 'NEW_RELEASE_MIX') return songs;
  return shuffleTracks(songs);
}

export async function activateTopPick(pick: TopPick): Promise<void> {
  if (pick.kind === 'LATEST_RELEASE' && pick.browseId) {
    navigate(`/album/${encodeURIComponent(pick.browseId)}`);
    return;
  }
  if (pick.kind === 'MOOD' && pick.mood) {
    await activateMood(TOP_PICK_MOODS[pick.mood]);
    return;
  }
  const tracks = await queueForTopPick(pick);
  if (tracks.length > 0) {
    const { usePlayer } = await import('@/state/player');
    usePlayer.getState().playTracks(tracks, 0, {
      title: pick.title,
      type: 'home',
      ...(pick.watch?.playlistId && { id: pick.watch.playlistId }),
    });
  } else if (pick.browseId) {
    const routeKind = pick.browseId.startsWith('UC')
      ? 'artist'
      : pick.browseId.startsWith('MPREb')
        ? 'album'
        : 'playlist';
    navigate(`/${routeKind}/${encodeURIComponent(pick.browseId)}`);
  }
}

export async function activateMood(mood: TopPickMood): Promise<void> {
  const tracks = await buildMoodQueue(mood);
  if (tracks.length > 0) {
    const { usePlayer } = await import('@/state/player');
    usePlayer.getState().playTracks(tracks, 0, {
      title: moodTitle(mood),
      type: 'home',
    });
    return;
  }
  const label = moodTitle(mood);
  trackLog.w(`Mood station "${mood.id}" returned no playable tracks`);
  throw new Error(`Couldn’t load ${label} right now.`);
}

// ---- Reactive Top Picks hook for HomePage -----------------------------------------

export function useTopPicks(getHomeShelves: () => Shelf[], enabled = true) {
  const ytReady = useYouTubeReady();
  const auth = useYtAuth();
  const picks = state<TopPick[] | null>(null);
  const loading = state(false);
  let lastBuiltKey = '';
  let picksOwner = '';

  effect(() => {
    if (!enabled || !ytReady.ready || auth.current.state === 'checking') return;
    const owner = auth.current.state === 'ready' ? identityOf(auth.current.auth) : 'anonymous';
    const hour = currentHourSlot();
    const shelves = getHomeShelves();

    // Picks and loading are outputs. Reading them while restoring a stale cache
    // must not subscribe this effect to the new array it publishes on every run.
    return untrack(() => {
      if (picksOwner !== owner) {
        picks.current = null;
        loading.current = false;
        picksOwner = owner;
      }
      const stored = readStoredTopPicks(owner);
      if (stored) {
        picks.current = stored.picks;
        if (stored.hour === hour) {
          loading.current = false;
          lastBuiltKey = `${owner}@${hour}`;
          return;
        }
      }

      // Wait for initial Home shelves before building fresh Top Picks so we can find mixes and share history.
      if (!shelves.length) {
        if (!picks.current) loading.current = true;
        return;
      }

      const key = `${owner}@${hour}`;
      if (lastBuiltKey === key) return;
      lastBuiltKey = key;

      let cancelled = false;
      if (!picks.current) loading.current = true;

      void buildTopPicks(shelves)
        .then((built) => {
          if (cancelled) return;
          if (built.length > 0) {
            picks.current = built;
            writeStoredTopPicks({ owner, hour: currentHourSlot(), picks: built });
          }
        })
        .catch(() => {
          // Keep cached cards usable if this optional Home request fails.
          if (!cancelled && lastBuiltKey === key) lastBuiltKey = '';
        })
        .finally(() => {
          if (!cancelled) loading.current = false;
        });

      return () => {
        cancelled = true;
        // A feed/auth change can interrupt a build before it publishes its cards.
        if (lastBuiltKey === key) lastBuiltKey = '';
      };
    });
  });

  return {
    get data() {
      return picks.current;
    },
    get loading() {
      return loading.current;
    },
  };
}
