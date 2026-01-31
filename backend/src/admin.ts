import { Router, Request, Response } from 'express';
import { Database } from 'sqlite3';
import path from 'path';
import fs from 'fs';

const router = Router();
const dbPath = path.join(__dirname, '../music_discovery.db');

// Admin authentication middleware
const adminAuth = (req: Request, res: Response, next: any) => {
  const authHeader = req.headers.authorization;
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
  
  if (!authHeader || authHeader !== `Bearer ${adminPassword}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  next();
};

// Get database statistics
router.get('/stats', adminAuth, (req: Request, res: Response) => {
  const db = new Database(dbPath);
  
  const stats = {
    users: 0,
    playlists: 0,
    mood_playlists: 0,
    track_features: 0,
    database_size: 0
  };
  
  // Get file size
  try {
    const dbStats = fs.statSync(dbPath);
    stats.database_size = dbStats.size;
  } catch (error) {
    console.error('Error getting database size:', error);
  }
  
  // Count records in each table
  const queries = [
    { table: 'users', key: 'users' },
    { table: 'playlists', key: 'playlists' },
    { table: 'mood_playlists', key: 'mood_playlists' },
    { table: 'track_features', key: 'track_features' }
  ];
  
  let completed = 0;
  
  queries.forEach(({ table, key }) => {
    db.get(`SELECT COUNT(*) as count FROM ${table}`, (err, row: any) => {
      if (!err && row) {
        stats[key as keyof typeof stats] = row.count;
      }
      completed++;
      
      if (completed === queries.length) {
        db.close();
        res.json(stats);
      }
    });
  });
});

// Get all users
router.get('/users', adminAuth, (req: Request, res: Response) => {
  const db = new Database(dbPath);
  
  db.all(`
    SELECT 
      id, 
      spotify_id, 
      display_name, 
      email, 
      created_at,
      (SELECT COUNT(*) FROM playlists WHERE user_id = users.id) as playlist_count
    FROM users 
    ORDER BY created_at DESC
  `, (err, rows) => {
    db.close();
    
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    
    res.json(rows);
  });
});

// Get all playlists
router.get('/playlists', adminAuth, (req: Request, res: Response) => {
  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 20;
  const offset = (page - 1) * limit;
  
  const db = new Database(dbPath);
  
  db.all(`
    SELECT 
      p.id,
      p.name,
      p.description,
      p.track_count,
      p.created_at,
      u.display_name as user_name,
      u.spotify_id as user_spotify_id
    FROM playlists p
    LEFT JOIN users u ON p.user_id = u.id
    ORDER BY p.created_at DESC
    LIMIT ? OFFSET ?
  `, [limit, offset], (err, rows) => {
    if (err) {
      db.close();
      return res.status(500).json({ error: err.message });
    }
    
    // Get total count
    db.get('SELECT COUNT(*) as total FROM playlists', (countErr, countRow: any) => {
      db.close();
      
      if (countErr) {
        return res.status(500).json({ error: countErr.message });
      }
      
      res.json({
        playlists: rows,
        total: countRow.total,
        page,
        limit,
        totalPages: Math.ceil(countRow.total / limit)
      });
    });
  });
});

// Get mood analytics
router.get('/mood-analytics', adminAuth, (req: Request, res: Response) => {
  const db = new Database(dbPath);
  
  db.all(`
    SELECT 
      mood,
      COUNT(*) as count,
      AVG(track_count) as avg_tracks
    FROM mood_playlists 
    GROUP BY mood 
    ORDER BY count DESC
  `, (err, rows) => {
    db.close();
    
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    
    res.json(rows);
  });
});

// Get recent activity
router.get('/recent-activity', adminAuth, (req: Request, res: Response) => {
  const db = new Database(dbPath);
  
  db.all(`
    SELECT 
      'playlist' as type,
      p.name as title,
      p.created_at,
      u.display_name as user_name
    FROM playlists p
    LEFT JOIN users u ON p.user_id = u.id
    
    UNION ALL
    
    SELECT 
      'mood_playlist' as type,
      'Generated ' || mood || ' playlist' as title,
      created_at,
      'System' as user_name
    FROM mood_playlists
    
    ORDER BY created_at DESC
    LIMIT 50
  `, (err, rows) => {
    db.close();
    
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    
    res.json(rows);
  });
});

// Export database
router.get('/export', adminAuth, (req: Request, res: Response) => {
  try {
    const dbBuffer = fs.readFileSync(dbPath);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="music_discovery_backup_${timestamp}.db"`);
    res.send(dbBuffer);
  } catch (error) {
    res.status(500).json({ error: 'Failed to export database' });
  }
});

// Get table schema
router.get('/schema', adminAuth, (req: Request, res: Response) => {
  const db = new Database(dbPath);
  
  db.all(`
    SELECT 
      name,
      sql
    FROM sqlite_master 
    WHERE type='table' 
    ORDER BY name
  `, (err, rows) => {
    db.close();
    
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    
    res.json(rows);
  });
});

// Execute custom query (dangerous - admin only)
router.post('/query', adminAuth, (req: Request, res: Response) => {
  const { query } = req.body;
  
  if (!query || typeof query !== 'string') {
    return res.status(400).json({ error: 'Query is required' });
  }
  
  // Only allow SELECT queries for safety
  if (!query.trim().toLowerCase().startsWith('select')) {
    return res.status(400).json({ error: 'Only SELECT queries are allowed' });
  }
  
  const db = new Database(dbPath);
  
  db.all(query, (err, rows) => {
    db.close();
    
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    
    res.json(rows);
  });
});

export default router;

