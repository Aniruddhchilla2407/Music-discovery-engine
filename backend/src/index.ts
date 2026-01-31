import express from 'express';
import cors from 'cors';
import session from 'express-session';
import dotenv from 'dotenv';
import { initDb, openDb } from './db';
import type { Request, Response } from 'express';
import { setupAuth } from './auth';
import adminRoutes from './admin';
const SpotifyWebApi = require('spotify-web-api-node');
import { generateMoodPlaylist, saveMoodPlaylist, getUserMoodPlaylists, MOOD_DEFINITIONS } from './mood';

// Load environment variables from .env file
dotenv.config();

const app = express();
const PORT = parseInt(process.env.PORT || '3001');

app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:3000', 'https://localhost:5173'],
  credentials: true
}));

// Session middleware for Passport
app.use(session({
  secret: process.env.SESSION_SECRET || 'your-secret-key-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false, // Set to true in production with HTTPS
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
}));

app.use(express.json());

app.get('/', (req: Request, res: Response) => {
  res.send('Music Discovery Engine MCP Server is running!');
});

// Debug endpoint to check users in database
app.get('/debug/users', async (req: Request, res: Response) => {
  try {
    const db = await openDb();
    const users = await db.all('SELECT * FROM users');
    await db.close();
    res.json({ users });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch users', details: err instanceof Error ? err.message : err });
  }
});

app.get('/api/me', async (req: Request, res: Response) => {
  const spotifyId = req.query.spotify_id as string;
  if (!spotifyId) {
    return res.status(400).json({ error: 'Missing spotify_id query parameter' });
  }
  try {
    const db = await openDb();
    const user = await db.get('SELECT access_token FROM users WHERE spotify_id = ?', [spotifyId]);
    await db.close();
    if (!user || !user.access_token) {
      return res.status(404).json({ error: 'User not found or not authenticated' });
    }
    const spotifyApi = new SpotifyWebApi();
    spotifyApi.setAccessToken(user.access_token);
    const me = await spotifyApi.getMe();
    return res.json(me.body);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch Spotify profile', details: err instanceof Error ? err.message : err });
  }
});

app.get('/api/search', async (req: Request, res: Response) => {
  const query = req.query.q as string;
  const spotifyId = req.query.spotify_id as string;
  
  if (!query) {
    return res.status(400).json({ error: 'Missing search query' });
  }

  try {
    if (spotifyId) {
      // Use real Spotify API if user is authenticated
      const db = await openDb();
      const user = await db.get('SELECT access_token FROM users WHERE spotify_id = ?', [spotifyId]);
      await db.close();
      
      if (user && user.access_token) {
        const spotifyApi = new SpotifyWebApi();
        spotifyApi.setAccessToken(user.access_token);
        
        const searchResults = await spotifyApi.searchTracks(query, { limit: 20 });
        const tracks = searchResults.body.tracks?.items || [];
        
        const results = tracks.map((track: any) => ({
          id: track.id,
          name: track.name,
          artist: track.artists[0]?.name || 'Unknown Artist',
          album: track.album?.name || 'Unknown Album',
          duration: formatDuration(track.duration_ms),
          preview_url: track.preview_url,
          image: track.album?.images?.[0]?.url,
          external_urls: track.external_urls
        }));
        
        return res.json({ results });
      }
    }
    
    // Fallback to mock results
    const mockResults = [
      {
        id: '1',
        name: 'Blinding Lights',
        artist: 'The Weeknd',
        album: 'After Hours',
        duration: '3:20',
        preview_url: null,
        image: 'https://i.scdn.co/image/ab67616d0000b273e5b8b7b7b7b7b7b7b7b7b7b7',
      },
      {
        id: '2',
        name: 'Levitating',
        artist: 'Dua Lipa',
        album: 'Future Nostalgia',
        duration: '3:23',
        preview_url: null,
        image: 'https://i.scdn.co/image/ab67616d0000b273e5b8b7b7b7b7b7b7b7b7b7b7',
      },
    ];
    res.json({ results: mockResults });
  } catch (error) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Search failed', details: error instanceof Error ? error.message : error });
  }
});

// Get available moods
app.get('/api/moods', (req: Request, res: Response) => {
  const moods = Object.entries(MOOD_DEFINITIONS).map(([id, definition]) => ({
    id,
    name: definition.name,
    criteria: definition.criteria
  }));
  res.json({ moods });
});

// Generate mood-based playlist
app.post('/api/generate-playlist', async (req: Request, res: Response) => {
  const { mood, length = 20, spotify_id, seed_tracks } = req.body;
  
  if (!mood) {
    return res.status(400).json({ error: 'Missing mood parameter' });
  }

  try {
    if (spotify_id) {
      // Use real Spotify API if user is authenticated
      const db = await openDb();
      const user = await db.get('SELECT id, access_token FROM users WHERE spotify_id = ?', [spotify_id]);
      await db.close();
      
      if (user && user.access_token) {
        const spotifyApi = new SpotifyWebApi();
        spotifyApi.setAccessToken(user.access_token);
        
        const playlist = await generateMoodPlaylist(spotifyApi, mood, length, seed_tracks);
        
        // Save playlist to database
        await saveMoodPlaylist(user.id, mood, playlist, length);
        
        return res.json({ 
          playlist,
          mood,
          length: playlist.length,
          generated_at: new Date().toISOString()
        });
      }
    }
    
    // Fallback to mock playlist generation
    const moodPlaylists = {
      happy: [
        { id: '1', name: 'Good 4 U', artist: 'Olivia Rodrigo', duration: '2:58', mood_score: 0.9 },
        { id: '2', name: 'Uptown Funk', artist: 'Mark Ronson ft. Bruno Mars', duration: '4:30', mood_score: 0.95 },
        { id: '3', name: 'Can\'t Stop the Feeling!', artist: 'Justin Timberlake', duration: '3:56', mood_score: 0.92 },
      ],
      sad: [
        { id: '4', name: 'Someone Like You', artist: 'Adele', duration: '4:45', mood_score: 0.85 },
        { id: '5', name: 'Hurt', artist: 'Johnny Cash', duration: '3:38', mood_score: 0.9 },
        { id: '6', name: 'Mad World', artist: 'Gary Jules', duration: '3:07', mood_score: 0.88 },
      ],
      energetic: [
        { id: '7', name: 'Thunder', artist: 'Imagine Dragons', duration: '3:07', mood_score: 0.93 },
        { id: '8', name: 'Pump It', artist: 'The Black Eyed Peas', duration: '3:33', mood_score: 0.91 },
        { id: '9', name: 'Eye of the Tiger', artist: 'Survivor', duration: '4:04', mood_score: 0.94 },
      ],
      calm: [
        { id: '10', name: 'Weightless', artist: 'Marconi Union', duration: '8:08', mood_score: 0.96 },
        { id: '11', name: 'Claire de Lune', artist: 'Claude Debussy', duration: '5:02', mood_score: 0.92 },
        { id: '12', name: 'Aqueous Transmission', artist: 'Incubus', duration: '7:49', mood_score: 0.89 },
      ],
      nostalgic: [
        { id: '13', name: 'Bohemian Rhapsody', artist: 'Queen', duration: '5:55', mood_score: 0.91 },
        { id: '14', name: 'Hotel California', artist: 'Eagles', duration: '6:30', mood_score: 0.88 },
        { id: '15', name: 'Stairway to Heaven', artist: 'Led Zeppelin', duration: '8:02', mood_score: 0.93 },
      ],
      romantic: [
        { id: '16', name: 'Perfect', artist: 'Ed Sheeran', duration: '4:23', mood_score: 0.94 },
        { id: '17', name: 'All of Me', artist: 'John Legend', duration: '4:29', mood_score: 0.92 },
        { id: '18', name: 'Thinking Out Loud', artist: 'Ed Sheeran', duration: '4:41', mood_score: 0.89 },
      ]
    };
    
    const playlist = moodPlaylists[mood as keyof typeof moodPlaylists] || moodPlaylists.happy;
    res.json({ 
      playlist: playlist.slice(0, length),
      mood,
      length: Math.min(playlist.length, length),
      generated_at: new Date().toISOString()
    });
  } catch (error) {
    console.error('Playlist generation error:', error);
    res.status(500).json({ error: 'Failed to generate playlist', details: error instanceof Error ? error.message : error });
  }
});

// Get user's mood playlist history
app.get('/api/mood-playlists', async (req: Request, res: Response) => {
  const spotifyId = req.query.spotify_id as string;
  
  if (!spotifyId) {
    return res.status(400).json({ error: 'Missing spotify_id parameter' });
  }

  try {
    const db = await openDb();
    const user = await db.get('SELECT id FROM users WHERE spotify_id = ?', [spotifyId]);
    await db.close();
    
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const playlists = await getUserMoodPlaylists(user.id);
    res.json({ playlists });
  } catch (error) {
    console.error('Error getting mood playlists:', error);
    res.status(500).json({ error: 'Failed to get mood playlists', details: error instanceof Error ? error.message : error });
  }
});

// Get user's Spotify playlists
app.get('/api/playlists', async (req: Request, res: Response) => {
  const spotifyId = req.query.spotify_id as string;
  
  if (!spotifyId) {
    return res.status(400).json({ error: 'Missing spotify_id parameter' });
  }

  try {
    const db = await openDb();
    const user = await db.get('SELECT access_token FROM users WHERE spotify_id = ?', [spotifyId]);
    await db.close();
    
    if (!user || !user.access_token) {
      return res.status(404).json({ error: 'User not found or not authenticated' });
    }

    const spotifyApi = new SpotifyWebApi();
    spotifyApi.setAccessToken(user.access_token);
    
    const playlists = await spotifyApi.getUserPlaylists();
    res.json({ playlists: playlists.body.items });
  } catch (error) {
    console.error('Error getting Spotify playlists:', error);
    res.status(500).json({ error: 'Failed to get Spotify playlists', details: error instanceof Error ? error.message : error });
  }
});

setupAuth(app);

// Admin routes
app.use('/api/admin', adminRoutes);

// Admin panel route
app.get('/admin', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Music Discovery Engine - Admin Panel</title>
        <script src="https://cdn.tailwindcss.com"></script>
        <script src="https://unpkg.com/chart.js"></script>
    </head>
    <body class="bg-gray-900 text-white">
        <div id="admin-app" class="min-h-screen">
            <nav class="bg-gray-800 p-4">
                <div class="container mx-auto flex justify-between items-center">
                    <h1 class="text-2xl font-bold text-purple-400">Music Discovery Admin</h1>
                    <button id="logout-btn" class="bg-red-600 hover:bg-red-700 px-4 py-2 rounded">Logout</button>
                </div>
            </nav>
            
            <div id="login-form" class="flex items-center justify-center min-h-screen bg-gray-900">
                <div class="bg-gray-800 p-8 rounded-lg shadow-lg w-96">
                    <h2 class="text-2xl font-bold mb-6 text-center text-purple-400">Admin Login</h2>
                    <input type="password" id="admin-password" placeholder="Admin Password" 
                           class="w-full p-3 mb-4 bg-gray-700 border border-gray-600 rounded text-white">
                    <button id="login-btn" class="w-full bg-purple-600 hover:bg-purple-700 p-3 rounded font-semibold">
                        Login
                    </button>
                    <div id="login-error" class="text-red-400 text-sm mt-2 hidden"></div>
                </div>
            </div>
            
            <div id="admin-content" class="hidden container mx-auto p-6">
                <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
                    <div class="bg-gray-800 p-6 rounded-lg">
                        <h3 class="text-lg font-semibold text-purple-400">Total Users</h3>
                        <p id="total-users" class="text-3xl font-bold">-</p>
                    </div>
                    <div class="bg-gray-800 p-6 rounded-lg">
                        <h3 class="text-lg font-semibold text-green-400">Total Playlists</h3>
                        <p id="total-playlists" class="text-3xl font-bold">-</p>
                    </div>
                    <div class="bg-gray-800 p-6 rounded-lg">
                        <h3 class="text-lg font-semibold text-blue-400">Mood Playlists</h3>
                        <p id="total-mood-playlists" class="text-3xl font-bold">-</p>
                    </div>
                    <div class="bg-gray-800 p-6 rounded-lg">
                        <h3 class="text-lg font-semibold text-yellow-400">Database Size</h3>
                        <p id="db-size" class="text-3xl font-bold">-</p>
                    </div>
                </div>
                
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div class="bg-gray-800 p-6 rounded-lg">
                        <h3 class="text-xl font-semibold mb-4 text-purple-400">Recent Users</h3>
                        <div id="recent-users" class="space-y-2"></div>
                    </div>
                    
                    <div class="bg-gray-800 p-6 rounded-lg">
                        <h3 class="text-xl font-semibold mb-4 text-green-400">Recent Playlists</h3>
                        <div id="recent-playlists" class="space-y-2"></div>
                    </div>
                </div>
                
                <div class="mt-8 bg-gray-800 p-6 rounded-lg">
                    <h3 class="text-xl font-semibold mb-4 text-blue-400">Mood Analytics</h3>
                    <canvas id="mood-chart" width="400" height="200"></canvas>
                </div>
                
                <div class="mt-8 bg-gray-800 p-6 rounded-lg">
                    <h3 class="text-xl font-semibold mb-4 text-yellow-400">Database Export</h3>
                    <button id="export-btn" class="bg-blue-600 hover:bg-blue-700 px-6 py-2 rounded">
                        Download Database Backup
                    </button>
                </div>
            </div>
        </div>
        
        <script>
            let authToken = localStorage.getItem('adminToken');
            
            const loginForm = document.getElementById('login-form');
            const adminContent = document.getElementById('admin-content');
            const loginBtn = document.getElementById('login-btn');
            const logoutBtn = document.getElementById('logout-btn');
            const passwordInput = document.getElementById('admin-password');
            const loginError = document.getElementById('login-error');
            
            function showLogin() {
                loginForm.classList.remove('hidden');
                adminContent.classList.add('hidden');
            }
            
            function showAdmin() {
                loginForm.classList.add('hidden');
                adminContent.classList.remove('hidden');
                loadDashboard();
            }
            
            function login() {
                const password = passwordInput.value;
                authToken = password;
                
                fetch('/api/admin/stats', {
                    headers: { 'Authorization': 'Bearer ' + authToken }
                })
                .then(response => {
                    if (response.ok) {
                        localStorage.setItem('adminToken', authToken);
                        showAdmin();
                    } else {
                        loginError.textContent = 'Invalid password';
                        loginError.classList.remove('hidden');
                    }
                })
                .catch(error => {
                    loginError.textContent = 'Login failed';
                    loginError.classList.remove('hidden');
                });
            }
            
            function logout() {
                localStorage.removeItem('adminToken');
                authToken = null;
                showLogin();
            }
            
            function formatBytes(bytes) {
                if (bytes === 0) return '0 Bytes';
                const k = 1024;
                const sizes = ['Bytes', 'KB', 'MB', 'GB'];
                const i = Math.floor(Math.log(bytes) / Math.log(k));
                return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
            }
            
            function loadDashboard() {
                // Load stats
                fetch('/api/admin/stats', {
                    headers: { 'Authorization': 'Bearer ' + authToken }
                })
                .then(response => response.json())
                .then(data => {
                    document.getElementById('total-users').textContent = data.users;
                    document.getElementById('total-playlists').textContent = data.playlists;
                    document.getElementById('total-mood-playlists').textContent = data.mood_playlists;
                    document.getElementById('db-size').textContent = formatBytes(data.database_size);
                });
                
                // Load users
                fetch('/api/admin/users', {
                    headers: { 'Authorization': 'Bearer ' + authToken }
                })
                .then(response => response.json())
                .then(users => {
                    const container = document.getElementById('recent-users');
                    container.innerHTML = users.slice(0, 5).map(user => 
                        '<div class="flex justify-between items-center py-2 border-b border-gray-700">' +
                        '<span>' + (user.display_name || 'Unknown') + '</span>' +
                        '<span class="text-sm text-gray-400">' + user.playlist_count + ' playlists</span>' +
                        '</div>'
                    ).join('');
                });
                
                // Load playlists
                fetch('/api/admin/playlists?limit=5', {
                    headers: { 'Authorization': 'Bearer ' + authToken }
                })
                .then(response => response.json())
                .then(data => {
                    const container = document.getElementById('recent-playlists');
                    container.innerHTML = data.playlists.map(playlist => 
                        '<div class="flex justify-between items-center py-2 border-b border-gray-700">' +
                        '<span>' + (playlist.name || 'Untitled') + '</span>' +
                        '<span class="text-sm text-gray-400">' + playlist.track_count + ' tracks</span>' +
                        '</div>'
                    ).join('');
                });
                
                // Load mood analytics
                fetch('/api/admin/mood-analytics', {
                    headers: { 'Authorization': 'Bearer ' + authToken }
                })
                .then(response => response.json())
                .then(data => {
                    const ctx = document.getElementById('mood-chart').getContext('2d');
                    new Chart(ctx, {
                        type: 'bar',
                        data: {
                            labels: data.map(item => item.mood),
                            datasets: [{
                                label: 'Playlist Count',
                                data: data.map(item => item.count),
                                backgroundColor: [
                                    '#8B5CF6', '#10B981', '#F59E0B', 
                                    '#EF4444', '#3B82F6', '#EC4899'
                                ]
                            }]
                        },
                        options: {
                            responsive: true,
                            plugins: {
                                legend: { display: false }
                            },
                            scales: {
                                y: { beginAtZero: true }
                            }
                        }
                    });
                });
            }
            
            // Event listeners
            loginBtn.addEventListener('click', login);
            logoutBtn.addEventListener('click', logout);
            passwordInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') login();
            });
            
            document.getElementById('export-btn').addEventListener('click', () => {
                window.open('/api/admin/export', '_blank');
            });
            
            // Initialize
            if (authToken) {
                showAdmin();
            } else {
                showLogin();
            }
        </script>
    </body>
    </html>
  `);
});

// Helper function to format duration
function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

(async () => {
  await initDb();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on port ${PORT}`);
  });
})();