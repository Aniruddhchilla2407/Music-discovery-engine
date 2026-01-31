const SpotifyWebApi = require('spotify-web-api-node');
import { openDb } from './db';

// Mood definitions with audio feature criteria
export const MOOD_DEFINITIONS = {
  happy: {
    name: 'Happy',
    criteria: {
      valence: { min: 0.6, weight: 0.4 },
      energy: { min: 0.5, weight: 0.3 },
      danceability: { min: 0.5, weight: 0.2 },
      tempo: { min: 100, weight: 0.1 }
    }
  },
  sad: {
    name: 'Sad',
    criteria: {
      valence: { max: 0.4, weight: 0.4 },
      energy: { max: 0.5, weight: 0.3 },
      acousticness: { min: 0.3, weight: 0.2 },
      tempo: { max: 120, weight: 0.1 }
    }
  },
  energetic: {
    name: 'Energetic',
    criteria: {
      energy: { min: 0.7, weight: 0.4 },
      tempo: { min: 120, weight: 0.3 },
      danceability: { min: 0.6, weight: 0.2 },
      loudness: { min: -10, weight: 0.1 }
    }
  },
  calm: {
    name: 'Calm',
    criteria: {
      energy: { max: 0.4, weight: 0.3 },
      valence: { min: 0.3, max: 0.7, weight: 0.2 },
      acousticness: { min: 0.4, weight: 0.3 },
      tempo: { max: 100, weight: 0.2 }
    }
  },
  nostalgic: {
    name: 'Nostalgic',
    criteria: {
      valence: { min: 0.3, max: 0.7, weight: 0.3 },
      acousticness: { min: 0.3, weight: 0.3 },
      instrumentalness: { min: 0.1, weight: 0.2 },
      energy: { max: 0.6, weight: 0.2 }
    }
  },
  romantic: {
    name: 'Romantic',
    criteria: {
      valence: { min: 0.4, max: 0.8, weight: 0.3 },
      acousticness: { min: 0.2, weight: 0.3 },
      energy: { max: 0.6, weight: 0.2 },
      danceability: { min: 0.3, max: 0.7, weight: 0.2 }
    }
  }
};

// Calculate mood score for a track based on its audio features
export function calculateMoodScore(audioFeatures: any, mood: string): number {
  const moodDef = MOOD_DEFINITIONS[mood as keyof typeof MOOD_DEFINITIONS];
  if (!moodDef) return 0;

  let totalScore = 0;
  let totalWeight = 0;

  for (const [feature, criteria] of Object.entries(moodDef.criteria)) {
    const featureValue = audioFeatures[feature];
    if (featureValue === undefined) continue;

    let featureScore = 0;
    const criteriaAny = criteria as any;
    
    // Check if feature value meets criteria
    if (criteriaAny.min !== undefined && criteriaAny.max !== undefined) {
      // Range criteria
      if (featureValue >= criteriaAny.min && featureValue <= criteriaAny.max) {
        featureScore = 1;
      } else {
        // Calculate distance from range
        const distanceFromRange = Math.min(
          Math.abs(featureValue - criteriaAny.min),
          Math.abs(featureValue - criteriaAny.max)
        );
        featureScore = Math.max(0, 1 - distanceFromRange);
      }
    } else if (criteriaAny.min !== undefined) {
      // Minimum criteria
      if (featureValue >= criteriaAny.min) {
        featureScore = 1;
      } else {
        featureScore = featureValue / criteriaAny.min;
      }
    } else if (criteriaAny.max !== undefined) {
      // Maximum criteria
      if (featureValue <= criteriaAny.max) {
        featureScore = 1;
      } else {
        featureScore = criteriaAny.max / featureValue;
      }
    }

    totalScore += featureScore * criteriaAny.weight;
    totalWeight += criteriaAny.weight;
  }

  return totalWeight > 0 ? totalScore / totalWeight : 0;
}

// Get audio features for tracks and store in database
export async function getAndStoreAudioFeatures(spotifyApi: any, trackIds: string[]) {
  try {
    const db = await openDb();
    const audioFeaturesResponse = await spotifyApi.getAudioFeaturesForTracks(trackIds);
    const audioFeatures = audioFeaturesResponse.body.audio_features;

    for (let i = 0; i < audioFeatures.length; i++) {
      const features = audioFeatures[i];
      if (!features) continue;

      // Store in database
      await db.run(`
        INSERT OR REPLACE INTO track_features 
        (spotify_track_id, valence, energy, danceability, tempo, acousticness, 
         instrumentalness, liveness, speechiness, loudness)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        features.id,
        features.valence,
        features.energy,
        features.danceability,
        features.tempo,
        features.acousticness,
        features.instrumentalness,
        features.liveness,
        features.speechiness,
        features.loudness
      ]);
    }

    await db.close();
    return audioFeatures;
  } catch (error) {
    console.error('Error getting audio features:', error);
    throw error;
  }
}

// Generate mood-based playlist
export async function generateMoodPlaylist(
  spotifyApi: any, 
  mood: string, 
  length: number = 20,
  seedTracks?: string[]
) {
  try {
    // Get recommendations from Spotify
    const recommendationOptions: any = {
      limit: Math.min(length * 2, 100), // Get more tracks to filter
      market: 'US'
    };

    // Add mood-based target audio features
    const moodDef = MOOD_DEFINITIONS[mood as keyof typeof MOOD_DEFINITIONS];
    if (moodDef) {
      for (const [feature, criteria] of Object.entries(moodDef.criteria)) {
        const criteriaAny = criteria as any;
        if (criteriaAny.min !== undefined && criteriaAny.max !== undefined) {
          recommendationOptions[`target_${feature}`] = (criteriaAny.min + criteriaAny.max) / 2;
        } else if (criteriaAny.min !== undefined) {
          recommendationOptions[`target_${feature}`] = criteriaAny.min + 0.2;
        } else if (criteriaAny.max !== undefined) {
          recommendationOptions[`target_${feature}`] = criteriaAny.max - 0.2;
        }
      }
    }

    // Add seed tracks if provided
    if (seedTracks && seedTracks.length > 0) {
      recommendationOptions.seed_tracks = seedTracks.slice(0, 5);
    } else {
      // Use popular seed tracks for the mood
      const moodSeeds = {
        happy: ['4iV5W9uYEdYUVa79Axb7Rh', '1Je1IMUlBXcx1Fz0WE7oPT'],
        sad: ['5CQ30WqJwcep0pYcV4AMNc', '7qiZfU4dY1lWllzX7mPBI3'],
        energetic: ['4VqPOruhp5EdPBeR92t6lQ', '2takcwOaAZWiXQijPHIx7B'],
        calm: ['0VjIjW4GlULA4LGvWeEY5u', '5kqIPrATaCc2LR7Gfh5rXe'],
        nostalgic: ['5ghIJDpPoe3CfHMGu71E6T', '0tgVpDi06FyKpA1z0VMD4v'],
        romantic: ['1dGr1c8CrMLDpV6mPbImSI', '37BZB0z9T5N7HxtJzjG3kg']
      };
      recommendationOptions.seed_tracks = moodSeeds[mood as keyof typeof moodSeeds] || moodSeeds.happy;
    }

    const recommendations = await spotifyApi.getRecommendations(recommendationOptions);
    const tracks = recommendations.body.tracks;

    // Get audio features for all tracks
    const trackIds = tracks.map((track: any) => track.id);
    const audioFeatures = await getAndStoreAudioFeatures(spotifyApi, trackIds);

    // Calculate mood scores and sort by relevance
    const tracksWithScores = tracks.map((track: any, index: number) => {
      const features = audioFeatures[index];
      const moodScore = features ? calculateMoodScore(features, mood) : 0;
      
      return {
        id: track.id,
        name: track.name,
        artist: track.artists[0]?.name || 'Unknown Artist',
        album: track.album?.name || 'Unknown Album',
        duration: formatDuration(track.duration_ms),
        preview_url: track.preview_url,
        external_urls: track.external_urls,
        image: track.album?.images?.[0]?.url,
        mood_score: moodScore,
        audio_features: features
      };
    }).sort((a: any, b: any) => b.mood_score - a.mood_score);

    // Return the top tracks up to the requested length
    return tracksWithScores.slice(0, length);
  } catch (error) {
    console.error('Error generating mood playlist:', error);
    throw error;
  }
}

// Save mood playlist to database
export async function saveMoodPlaylist(
  userId: number,
  mood: string,
  playlistData: any[],
  length: number
) {
  try {
    const db = await openDb();
    await db.run(`
      INSERT INTO mood_playlists (user_id, mood, playlist_data, length)
      VALUES (?, ?, ?, ?)
    `, [userId, mood, JSON.stringify(playlistData), length]);
    await db.close();
  } catch (error) {
    console.error('Error saving mood playlist:', error);
    throw error;
  }
}

// Helper function to format duration
function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

// Get user's mood playlist history
export async function getUserMoodPlaylists(userId: number) {
  try {
    const db = await openDb();
    const playlists = await db.all(`
      SELECT * FROM mood_playlists 
      WHERE user_id = ? 
      ORDER BY created_at DESC
    `, [userId]);
    await db.close();
    
    return playlists.map(playlist => ({
      ...playlist,
      playlist_data: JSON.parse(playlist.playlist_data)
    }));
  } catch (error) {
    console.error('Error getting user mood playlists:', error);
    throw error;
  }
}

