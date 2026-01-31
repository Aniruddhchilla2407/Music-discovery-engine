import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';

// Open SQLite database connection
export async function openDb(): Promise<Database> {
  return open({
    filename: './music_discovery.db',
    driver: sqlite3.Database
  });
}

// Initialize tables if they don't exist
export async function initDb() {
  const db = await openDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      spotify_id TEXT UNIQUE,
      display_name TEXT,
      access_token TEXT,
      refresh_token TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      name TEXT,
      description TEXT,
      tracks TEXT,
      mood TEXT,
      mood_score REAL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      key TEXT,
      value TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS track_features (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      spotify_track_id TEXT UNIQUE,
      name TEXT,
      artist TEXT,
      valence REAL,
      energy REAL,
      danceability REAL,
      tempo REAL,
      acousticness REAL,
      instrumentalness REAL,
      liveness REAL,
      speechiness REAL,
      loudness REAL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS mood_playlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      mood TEXT,
      playlist_data TEXT,
      length INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
  `);
  await db.close();
} 