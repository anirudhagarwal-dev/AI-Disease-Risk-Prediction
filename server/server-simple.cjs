// Simple JavaScript Backend Server (CommonJS - No TypeScript, No ESM required)
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
const DB_PATH = process.env.DATABASE_URL || './data.db';
const JSON_FALLBACK_PATH = path.resolve(__dirname, 'data.json');
const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_API_KEY;
const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
const GROK_API_KEY = process.env.GROK_API_KEY || process.env.XAI_API_KEY;
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';
const crypto = require('crypto');

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Init DB (better-sqlite3 if available, otherwise JSON-persisted in-memory fallback)
let db;
let usingMemoryDb = false;
let memory = null; // Make memory accessible outside catch block

function loadMemoryStore() {
  const empty = {
    chat_history: [],
    sms_subscriptions: [],
    sms_logs: [],
    users: [],
    disease_predictions: [],
  };
  try {
    if (fs.existsSync(JSON_FALLBACK_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(JSON_FALLBACK_PATH, 'utf8'));
      return { ...empty, ...parsed };
    }
  } catch (e) {
    console.warn('⚠️ Failed to read fallback JSON store, starting fresh:', e?.message || e);
  }
  return empty;
}

function saveMemoryStore() {
  if (!memory) return;
  try {
    fs.writeFileSync(JSON_FALLBACK_PATH, JSON.stringify(memory, null, 2), 'utf8');
  } catch (e) {
    console.warn('⚠️ Failed to persist fallback JSON store:', e?.message || e);
  }
}

try {
  const Database = require('better-sqlite3');
  db = new Database.default ? new Database.default(DB_PATH) : new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  console.log('✅ Database initialized (better-sqlite3)');
} catch (err) {
  usingMemoryDb = true;
  console.warn('⚠️ better-sqlite3 not available, using JSON-backed in-memory storage. Error:', err?.message || err);
  memory = loadMemoryStore();
  db = {
    exec: () => {},
    pragma: () => {},
    prepare: (sql) => {
      const lower = String(sql).replace(/\s+/g, ' ').trim().toLowerCase();
      return {
        run: (...args) => {
          if (lower.startsWith('insert into chat_history')) {
            const [id, user_id, bot_type, message, response] = args;
            memory.chat_history.push({ id, user_id, bot_type, message, response, created_at: new Date().toISOString() });
            saveMemoryStore();
            return { changes: 1 };
          }
          if (lower.startsWith('insert into sms_subscriptions')) {
            const [id, phone_number, language, subscribed_services] = args;
            const existingIdx = memory.sms_subscriptions.findIndex(s => s.phone_number === phone_number);
            if (existingIdx >= 0) memory.sms_subscriptions.splice(existingIdx, 1);
            memory.sms_subscriptions.push({ id, phone_number, language, subscribed_services, is_active: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
            saveMemoryStore();
            return { changes: 1 };
          }
          if (lower.startsWith('update sms_subscriptions')) {
            const [language, subscribed_services, phone_number] = args;
            const sub = memory.sms_subscriptions.find(s => s.phone_number === phone_number);
            if (sub) {
              sub.language = language;
              sub.subscribed_services = subscribed_services;
              sub.is_active = 1;
              sub.updated_at = new Date().toISOString();
              saveMemoryStore();
            }
            return { changes: sub ? 1 : 0 };
          }
          if (lower.startsWith('insert into sms_logs')) {
            const [id, phone_number, message, status, twilio_sid = null, error_message = null] = args;
            memory.sms_logs.push({ id, phone_number, message, status, sent_at: new Date().toISOString(), twilio_sid, error_message });
            saveMemoryStore();
            return { changes: 1 };
          }
          if (lower.startsWith('insert into users')) {
            const [id, email, password_hash, name = null] = args;
            const existing = memory.users.find(u => u.email === email);
            if (existing) {
              const e = new Error('UNIQUE constraint failed: users.email');
              e.code = 'SQLITE_CONSTRAINT';
              throw e;
            }
            memory.users.push({ id, email, password_hash, name: name || email.split('@')[0], created_at: new Date().toISOString() });
            saveMemoryStore();
            return { changes: 1 };
          }
          if (lower.startsWith('insert into disease_predictions')) {
            const [id, user_id, indicators, predictions, overall_risk_score, alert_level, preventive_plan] = args;
            memory.disease_predictions.push({
              id, user_id, indicators, predictions, overall_risk_score, alert_level, preventive_plan,
              created_at: new Date().toISOString()
            });
            saveMemoryStore();
            return { changes: 1 };
          }
          return { changes: 0 };
        },
        get: (param) => {
          if (lower.startsWith('select * from sms_subscriptions where phone_number')) {
            return memory.sms_subscriptions.find(s => s.phone_number === param) || undefined;
          }
          if (lower.includes('from users') && lower.includes('where email')) {
            return memory.users.find(u => u.email === param) || undefined;
          }
          return undefined;
        },
        all: (...params) => {
          if (lower.includes('from chat_history') && lower.includes('where user_id = ?')) {
            const userId = params[0];
            const limit = Number(params[1]) || 50;
            return memory.chat_history
              .filter(c => c.user_id === userId)
              .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
              .slice(0, limit);
          }
          if (lower.includes('from sms_subscriptions')) {
            const rows = memory.sms_subscriptions
              .filter(s => s.is_active)
              .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
            return params[0] ? rows.slice(0, Number(params[0])) : rows;
          }
          if (lower.includes('from sms_logs')) {
            const rows = [...memory.sms_logs].sort((a, b) => (b.sent_at || '').localeCompare(a.sent_at || ''));
            return params[0] ? rows.slice(0, Number(params[0])) : rows;
          }
          if (lower.includes('from disease_predictions')) {
            if (lower.includes('where alert_level in')) {
              return memory.disease_predictions
                .filter(p => p.alert_level === 'high' || p.alert_level === 'critical')
                .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
                .slice(0, 50);
            }
            if (lower.includes('where user_id = ?') && lower.includes('order by created_at asc')) {
              const userId = params[0];
              return memory.disease_predictions
                .filter(p => p.user_id === userId)
                .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
            }
            if (lower.includes('where user_id = ?')) {
              const userId = params[0];
              const limit = Number(params[1]) || 10;
              return memory.disease_predictions
                .filter(p => p.user_id === userId)
                .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
                .slice(0, limit);
            }
          }
          return [];
        }
      };
    }
  };
  console.log(`✅ JSON-backed in-memory database initialized (${JSON_FALLBACK_PATH})`);
}

// Chat History Table
db.exec(`
  create table if not exists chat_history (
    id text primary key,
    user_id text not null,
    bot_type text not null,
    message text not null,
    response text not null,
    created_at text default (datetime('now'))
  );
`);

// Users Table
db.exec(`
  create table if not exists users (
    id text primary key,
    email text unique not null,
    password_hash text not null,
    name text,
    created_at text default (datetime('now'))
  );
`);

// Ensure name column exists on pre-existing sqlite databases
if (!usingMemoryDb) {
  try {
    db.exec('alter table users add column name text');
  } catch {
    // Column already exists
  }
}

// SMS Subscriptions Table
db.exec(`
  create table if not exists sms_subscriptions (
    id text primary key,
    phone_number text unique not null,
    language text default 'en',
    subscribed_services text,
    is_active integer default 1,
    created_at text default (datetime('now')),
    updated_at text default (datetime('now'))
  );
`);

// SMS Logs Table
db.exec(`
  create table if not exists sms_logs (
    id text primary key,
    phone_number text not null,
    message text not null,
    status text,
    sent_at text default (datetime('now')),
    twilio_sid text,
    error_message text
  );
`);

// For real DB this message already printed above

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// Simple password hashing using scrypt
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  const check = crypto.scryptSync(password, salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(check, 'hex'));
}

function generateToken(user) {
  // Minimal JWT using HMAC-SHA256 (no external deps)
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: user.id, email: user.email, iat: Math.floor(Date.now()/1000) })).toString('base64url');
  const data = `${header}.${payload}`;
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  return `${data}.${signature}`;
}

function verifyToken(token) {
  const [header, payload, signature] = String(token || '').split('.');
  if (!header || !payload || !signature) return null;
  const data = `${header}.${payload}`;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
}

// Auth routes
app.post('/api/auth/signup', (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });
  const id = `usr_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const password_hash = hashPassword(password);
  const displayName = (name && String(name).trim()) || String(email).split('@')[0];
  try {
    if (!usingMemoryDb) {
      db.prepare('insert into users (id, email, password_hash, name) values (?, ?, ?, ?)').run(id, email, password_hash, displayName);
    } else {
      const existing = db.prepare('select * from users where email = ?').get?.(email);
      if (existing) return res.status(409).json({ error: 'email already exists' });
      db.prepare('insert into users (id, email, password_hash, name) values (?, ?, ?, ?)').run(id, email, password_hash, displayName);
    }
    const token = generateToken({ id, email });
    return res.json({ token, user: { id, email, name: displayName } });
  } catch (e) {
    const msg = (e && e.message || '').toLowerCase();
    if (msg.includes('unique') || msg.includes('constraint')) return res.status(409).json({ error: 'email already exists' });
    return res.status(500).json({ error: 'signup failed' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });
  try {
    const row = db.prepare('select id, email, password_hash, name from users where email = ?').get(email);
    if (!row) return res.status(401).json({ error: 'invalid credentials' });
    const ok = verifyPassword(password, row.password_hash);
    if (!ok) return res.status(401).json({ error: 'invalid credentials' });
    const token = generateToken({ id: row.id, email: row.email });
    return res.json({ token, user: { id: row.id, email: row.email, name: row.name || row.email.split('@')[0] } });
  } catch (e) {
    return res.status(500).json({ error: 'login failed' });
  }
});

// Google OAuth endpoint
app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential, email, name, access_token } = req.body || {};
    
    // Method 1: Google ID Token (credential)
    if (credential) {
      try {
        const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${credential}`);
        if (!verifyRes.ok) throw new Error('Invalid Google token');
        const userInfo = await verifyRes.json();
        const verifiedEmail = userInfo.email;
        const displayName = userInfo.name || verifiedEmail?.split('@')[0];
        if (!verifiedEmail) return res.status(400).json({ error: 'Email not found in Google token' });
        
        let user = db.prepare('select id, email, name from users where email = ?').get(verifiedEmail);
        if (!user) {
          const id = `usr_${Date.now()}_${Math.random().toString(36).slice(2)}`;
          const password_hash = hashPassword(crypto.randomBytes(16).toString('hex'));
          try {
            db.prepare('insert into users (id, email, password_hash, name) values (?, ?, ?, ?)').run(id, verifiedEmail, password_hash, displayName);
            user = db.prepare('select id, email, name from users where email = ?').get(verifiedEmail) || { id, email: verifiedEmail, name: displayName };
          } catch (e) {
            user = db.prepare('select id, email, name from users where email = ?').get(verifiedEmail);
            if (!user) throw e;
          }
        }
        
        const token = generateToken({ id: user.id, email: user.email });
        return res.json({ token, user: { id: user.id, email: user.email, name: user.name || displayName } });
      } catch (e) {
        console.error('Google token verification error:', e);
        return res.status(401).json({ error: 'Invalid Google token' });
      }
    }
    
    // Method 2: Access token (for OAuth2 flow)
    if (access_token && email) {
      try {
        const userRes = await fetch(`https://www.googleapis.com/oauth2/v2/userinfo?access_token=${access_token}`);
        if (!userRes.ok) throw new Error('Invalid access token');
        const googleUser = await userRes.json();
        
        if (googleUser.email !== email) {
          return res.status(400).json({ error: 'Email mismatch' });
        }
        const displayName = name || googleUser.name || email.split('@')[0];
        
        let user = db.prepare('select id, email, name from users where email = ?').get(email);
        if (!user) {
          const id = `usr_${Date.now()}_${Math.random().toString(36).slice(2)}`;
          const password_hash = hashPassword(crypto.randomBytes(16).toString('hex'));
          try {
            db.prepare('insert into users (id, email, password_hash, name) values (?, ?, ?, ?)').run(id, email, password_hash, displayName);
            user = db.prepare('select id, email, name from users where email = ?').get(email) || { id, email, name: displayName };
          } catch (e) {
            user = db.prepare('select id, email, name from users where email = ?').get(email);
            if (!user) throw e;
          }
        }
        
        const token = generateToken({ id: user.id, email: user.email });
        return res.json({ token, user: { id: user.id, email: user.email, name: user.name || displayName } });
      } catch (e) {
        console.error('Google OAuth verification error:', e);
        return res.status(401).json({ error: 'Invalid Google access token' });
      }
    }
    
    return res.status(400).json({ error: 'Missing credential or email' });
  } catch (e) {
    console.error('Google auth error:', e);
    return res.status(500).json({ error: 'Google authentication failed' });
  }
});

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: 'unauthorized' });
  req.user = payload;
  next();
}

// Chat logs
app.post('/api/chatlogs', (req, res) => {
  try {
    const { user_id, bot_type, message, response } = req.body || {};
    if (!user_id || !bot_type || !message || !response) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const id = `log_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const stmt = db.prepare(
      'insert into chat_history (id, user_id, bot_type, message, response) values (?, ?, ?, ?, ?)'
    );
    stmt.run(id, user_id, bot_type, message, response);
    return res.json({ id });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Failed to save log' });
  }
});

app.get('/api/chatlogs/:userId', (req, res) => {
  try {
    const { userId } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    const rows = db.prepare(
      'select id, user_id, bot_type, message, response, created_at from chat_history where user_id = ? order by created_at desc limit ?'
    ).all(userId, limit);
    return res.json({ success: true, count: rows.length, logs: rows });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Failed to fetch chat logs' });
  }
});

// Helper: OpenStreetMap Overpass + Nominatim fallback for /api/places/nearby
async function fetchNearbyFromOSM(latNum, lngNum, radiusNum, type, keyword) {
  const amenityMap = {
    doctor: 'doctors|clinic|hospital',
    hospital: 'hospital',
    clinic: 'clinic|doctors',
    pharmacy: 'pharmacy',
  };
  const amenityFilter = amenityMap[String(type).toLowerCase()] || 'hospital|clinic|doctors|pharmacy';
  const clampedRadius = Math.min(Math.max(radiusNum, 500), 25000);

  // 1) Try Overpass (overpass.private.coffee)
  try {
    const query = `[out:json][timeout:10];(node["amenity"~"${amenityFilter}"](around:${clampedRadius},${latNum},${lngNum});way["amenity"~"${amenityFilter}"](around:${clampedRadius},${latNum},${lngNum}););out center 25;`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const r = await fetch('https://overpass.private.coffee/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: query }).toString(),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (r.ok) {
      const osm = await r.json();
      const elements = Array.isArray(osm?.elements) ? osm.elements : [];
      const results = elements
        .map((el) => {
          const elLat = el.lat ?? el.center?.lat;
          const elLng = el.lon ?? el.center?.lon;
          const tags = el.tags || {};
          const name = tags.name || tags['name:en'] || `${(tags.amenity || type || 'Medical').replace('_', ' ')} Facility`;
          if (!elLat || !elLng) return null;
          if (keyword && !`${name} ${tags.amenity || ''} ${tags.healthcare || ''}`.toLowerCase().includes(String(keyword).toLowerCase())) {
            return null;
          }
          const addrParts = [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'] || tags['addr:city'], tags['addr:state']].filter(Boolean);
          return {
            place_id: `osm_${el.type}_${el.id}`,
            name,
            vicinity: addrParts.length > 0 ? addrParts.join(', ') : (tags['addr:full'] || `${Number(elLat).toFixed(4)}, ${Number(elLng).toFixed(4)}`),
            geometry: { location: { lat: Number(elLat), lng: Number(elLng) } },
            types: [tags.amenity || type],
            formatted_phone_number: tags.phone || tags['contact:phone'] || undefined,
            rating: undefined,
          };
        })
        .filter(Boolean);
      if (results.length > 0) {
        return { status: 'OK', source: 'openstreetmap-overpass', results: results.slice(0, 20) };
      }
    }
  } catch (err) {
    console.warn('Overpass fallback error, trying Nominatim:', err?.message || err);
  }

  // 2) Fallback to Nominatim bounded search
  const searchTerm = keyword || (type === 'doctor' ? 'clinic' : String(type || 'hospital'));
  const deltaLat = clampedRadius / 111320;
  const deltaLng = clampedRadius / (111320 * Math.max(0.2, Math.cos((latNum * Math.PI) / 180)));
  const viewbox = `${(lngNum - deltaLng).toFixed(5)},${(latNum + deltaLat).toFixed(5)},${(lngNum + deltaLng).toFixed(5)},${(latNum - deltaLat).toFixed(5)}`;
  const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(searchTerm)}&format=json&limit=20&viewbox=${encodeURIComponent(viewbox)}&bounded=1`;
  const nomRes = await fetch(nomUrl, {
    headers: { 'User-Agent': 'HealthPredictAI/1.0 (hackathon-project)' },
  });
  if (!nomRes.ok) {
    throw new Error(`OpenStreetMap Nominatim failed: ${nomRes.status}`);
  }
  const nomData = await nomRes.json();
  const results = (Array.isArray(nomData) ? nomData : []).map((item) => ({
    place_id: `nom_${item.place_id}`,
    name: item.name || String(item.display_name || '').split(',')[0] || 'Healthcare Center',
    vicinity: item.display_name || '',
    geometry: { location: { lat: Number(item.lat), lng: Number(item.lon) } },
    types: [item.type || type],
  }));
  return { status: results.length > 0 ? 'OK' : 'ZERO_RESULTS', source: 'openstreetmap-nominatim', results };
}

// Places API proxy (uses Google Places if configured, otherwise OpenStreetMap Overpass/Nominatim)
app.get('/api/places/nearby', async (req, res) => {
  try {
    const { lat, lng, radius = '5000', type = 'doctor', keyword } = req.query;
    if (!lat || !lng) return res.status(400).json({ error: 'lat,lng required' });
    const latNum = Number(lat);
    const lngNum = Number(lng);
    const radiusNum = Number(radius) || 5000;
    if (Number.isNaN(latNum) || Number.isNaN(lngNum)) {
      return res.status(400).json({ error: 'lat and lng must be valid numbers' });
    }

    if (GOOGLE_MAPS_API_KEY) {
      try {
        const qs = new URLSearchParams({
          location: `${latNum},${lngNum}`,
          radius: String(radiusNum),
          type: String(type),
          key: GOOGLE_MAPS_API_KEY,
        });
        if (keyword) qs.set('keyword', String(keyword));
        const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?${qs.toString()}`;
        const r = await fetch(url);
        const data = await r.json();
        if (data?.status === 'OK' || data?.status === 'ZERO_RESULTS') {
          return res.json({ ...data, source: 'google-places' });
        }
        console.warn('Google Places API status:', data?.status, data?.error_message, '— falling back to OSM');
      } catch (googleErr) {
        console.warn('Google Places request failed, falling back to OSM:', googleErr?.message || googleErr);
      }
    }

    const osmData = await fetchNearbyFromOSM(latNum, lngNum, radiusNum, type, keyword);
    return res.json(osmData);
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Places lookup failed' });
  }
});

// AI Assistant Helpers & Endpoints
function extractUserMessage(rawMessage) {
  const text = String(rawMessage || '').trim();
  const markerMatch = text.match(/(?:User question:|User message:|User:)\s*([\s\S]+)$/i);
  return markerMatch ? markerMatch[1].trim() : text;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function cleanMedlineHtml(rawHtml) {
  const decoded = decodeHtmlEntities(rawHtml);
  return decoded
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/li>/gi, '')
    .replace(/<\/p>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractMedicalSearchQuery(userMessage) {
  const stopWords = new Set([
    'i', 'me', 'my', 'mine', 'we', 'you', 'your', 'is', 'am', 'are', 'was', 'were',
    'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'can', 'could',
    'should', 'would', 'will', 'may', 'might', 'a', 'an', 'the', 'and', 'or', 'but',
    'in', 'on', 'at', 'to', 'for', 'of', 'with', 'about', 'from', 'by', 'as',
    'what', 'which', 'who', 'whom', 'when', 'where', 'why', 'how', 'please', 'tell',
    'explain', 'give', 'help', 'know', 'want', 'need', 'feel', 'feeling', 'having',
    'get', 'getting', 'some', 'any', 'very', 'much', 'many', 'more', 'there', 'this',
    'that', 'these', 'those', 'it', 'its', 'manage', 'management', 'treat', 'treatment',
    'cure', 'remedy', 'remedies', 'cause', 'causes', 'symptoms', 'symptom', 'sign',
    'signs', 'meaning', 'means', 'suffering', 'problem', 'issue', 'doctor', 'health',
    'bad', 'severe', 'mild', 'little', 'lot', 'constant', 'sudden', 'terrible',
    'horrible', 'high', 'low', 'much', 'really',
  ]);
  const tokens = String(userMessage || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));
  return tokens.slice(0, 4).join(' ');
}

async function fetchMedicalKnowledge(userMessage) {
  const query = extractMedicalSearchQuery(userMessage);
  if (!query) return null;
  const queryTerms = query.split(/\s+/).filter(Boolean);

  // 1) Try NIH MedlinePlus Health Topics (free, official NLM medical encyclopedia)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://wsearch.nlm.nih.gov/ws/query?db=healthTopics&term=${encodeURIComponent(query)}&retmax=5`;
    const r = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (r.ok) {
      const xml = await r.text();
      const docs = xml.match(/<document[\s\S]*?<\/document>/gi) || [];
      let chosen = null;
      for (const doc of docs) {
        const titleMatch = doc.match(/<content name="title">([\s\S]*?)<\/content>/i);
        const titleText = cleanMedlineHtml(titleMatch?.[1] || '').toLowerCase();
        if (queryTerms.some((t) => titleText.includes(t))) {
          chosen = doc;
          break;
        }
      }
      if (chosen) {
        const titleMatch = chosen.match(/<content name="title">([\s\S]*?)<\/content>/i);
        const summaryMatch = chosen.match(/<content name="FullSummary">([\s\S]*?)<\/content>/i)
          || chosen.match(/<content name="snippet">([\s\S]*?)<\/content>/i);
        const urlMatch = chosen.match(/url="([^"]+)"/i);

        const title = cleanMedlineHtml(titleMatch?.[1] || query);
        let summary = cleanMedlineHtml(summaryMatch?.[1] || '');
        if (summary.length > 100) {
          if (summary.length > 1100) {
            summary = summary.slice(0, 1100).replace(/\s+\S*$/, '') + '...';
          }
          const sourceUrl = urlMatch?.[1] || 'https://medlineplus.gov';
          return {
            text: `**${title}** (NIH MedlinePlus):\n\n${summary}\n\n⚠️ This medical summary is for informational purposes only. Please consult a qualified doctor for diagnosis and personalized treatment.`,
            source: `NIH MedlinePlus (${sourceUrl})`,
          };
        }
      }
    }
  } catch (err) {
    console.warn('MedlinePlus lookup failed:', err?.message || err);
  }

  // 2) Try Wikipedia REST summary for specific conditions/terms
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const searchRes = await fetch(
      `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=1&format=json`,
      { headers: { 'User-Agent': 'HealthPredictAI/1.0' }, signal: controller.signal }
    );
    clearTimeout(timer);
    if (searchRes.ok) {
      const searchJson = await searchRes.json();
      const pageTitle = searchJson?.[1]?.[0];
      if (pageTitle) {
        const summaryRes = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle)}`,
          { headers: { 'User-Agent': 'HealthPredictAI/1.0' } }
        );
        if (summaryRes.ok) {
          const data = await summaryRes.json();
          if (data?.extract && data.type !== 'disambiguation') {
            return {
              text: `**${data.title}**:\n\n${data.extract}\n\n⚠️ This information is for educational purposes only and is not a substitute for professional medical advice.`,
              source: 'Wikipedia Medical Reference',
            };
          }
        }
      }
    }
  } catch (err) {
    console.warn('Wikipedia lookup failed:', err?.message || err);
  }

  return null;
}

function generateOfflineHealthReply(userMessage, botType = 'general', hasImage = false) {
  const lower = String(userMessage || '').toLowerCase().trim();

  if (/\b(suicide|kill myself|end my life|want to die|hurt myself|self-harm|not worth living)\b/i.test(lower)) {
    return [
      '🚨 I am very concerned about you and want you to be safe. You are not alone.',
      '',
      '**Immediate Crisis Helplines (India):**',
      '• KIRAN Mental Health Helpline: **1800-599-0019** (24/7, Toll-free)',
      '• National Suicide Prevention / iCall: **9152987821**',
      '• Vandrevala Foundation: **9999666555**',
      '• Emergency Services: **112 / 108**',
      '',
      'Please reach out to someone you trust or go to the nearest hospital emergency department right now.',
    ].join('\n');
  }

  if (/\b(chest pain|difficulty breathing|shortness of breath|unconscious|stroke|paralysis|severe bleeding)\b/i.test(lower)) {
    return [
      '🚨 **Potential Medical Emergency Detected**',
      '',
      'Symptoms like chest pain, trouble breathing, sudden weakness, or severe bleeding require **immediate emergency care**:',
      '• Call **108** or **112** (or your local emergency number) right away',
      '• Do not drive yourself; ask someone nearby for help',
      '• Sit upright and stay calm while waiting for medical help',
    ].join('\n');
  }

  if (hasImage || botType === 'image_voice') {
    return [
      '📋 **General Visual & Wound/Skin Care Guidance**:',
      '',
      '• **Keep the area clean & dry:** Gently wash minor cuts or rashes with clean lukewarm water and mild soap.',
      '• **Watch for warning signs:** Increasing redness, warmth, swelling, pus, red streaks, or fever warrant prompt medical evaluation.',
      '• **Avoid unprescribed creams:** Do not apply strong steroid or unknown topical creams on undiagnosed rashes or open wounds.',
      '• **When to see a doctor:** Any spreading rash, deep cut, persistent lesion, or severe pain should be examined in person by a clinician.',
      '',
      '⚠️ Note: Please consult a dermatologist or physician for an accurate visual diagnosis.',
    ].join('\n');
  }

  if (/^(hi|hello|hey|namaste|good morning|good evening|good afternoon|how are you)[!.\s]*$/i.test(lower)) {
    return botType === 'mental'
      ? 'Hello! 💚 I am here to listen and support you. How are you feeling today? You can share anything on your mind—stress, sleep, anxiety, or emotional wellbeing.'
      : 'Hello! 🩺 I am your HealthPredict AI assistant. Ask me about symptoms (e.g., fever, headache, stomach pain, cough), chronic conditions (diabetes, blood pressure), nutrition, or preventive care.';
  }

  if (botType === 'mental' || /\b(anxious|anxiety|stress|depress|sad|panic|sleep|insomnia|lonely|overwhelmed|tired|burnout|worried)\b/i.test(lower)) {
    return [
      '💚 **Mental Health & Emotional Support**:',
      '',
      'Thank you for sharing what you are going through. Your feelings are valid, and taking a moment to pause is a positive step.',
      '',
      '**Practical Grounding & Coping Steps:**',
      '• **4-7-8 Breathing:** Inhale for 4 seconds, hold for 7 seconds, exhale slowly for 8 seconds (repeat 4 times).',
      '• **5-4-3-2-1 Grounding:** Name 5 things you see, 4 you feel, 3 you hear, 2 you smell, and 1 you taste.',
      '• **Sleep & Routine:** Limit screens 45 minutes before bed, stay hydrated, and get 10–15 minutes of morning sunlight.',
      '• **Talk to someone:** Consider sharing how you feel with a trusted friend, family member, or counselor.',
      '',
      '📞 Free Support (India): **KIRAN 1800-599-0019** | **Tele-MANAS 14416**',
      '⚠️ This is general emotional support and not a substitute for professional mental health care.',
    ].join('\n');
  }

  if (/\b(fever|temperature|cold|cough|flu|sore throat|runny nose|congestion)\b/i.test(lower)) {
    return [
      '🩺 **Fever & Respiratory Care**:',
      '',
      '• **Hydration & Rest:** Drink plenty of water, ORS, clear soups, or coconut water and get adequate rest.',
      '• **Monitor Temperature:** Check your temperature every 4–6 hours. Lukewarm sponging helps ease discomfort.',
      '• **Soothing Measures:** Warm saline gargles and steam inhalation relieve sore throat and nasal congestion.',
      '• **Consult a Doctor Immediately If:** Fever exceeds **103°F (39.4°C)**, lasts more than 3 days, or is accompanied by breathing difficulty, stiff neck, rash, or confusion.',
      '',
      '⚠️ For emergencies in India, call **108 / 102**. Always consult a qualified physician before taking medications.',
    ].join('\n');
  }

  if (/\b(headache|migraine|head pain|dizzy|dizziness)\b/i.test(lower)) {
    return [
      '🩺 **Headache & Migraine Care**:',
      '',
      '• **Rest & Hydrate:** Drink water (dehydration is a common trigger) and rest in a quiet, dimly lit room.',
      '• **Compress:** Apply a cool cloth on your forehead or a warm compress on tight neck/shoulder muscles.',
      '• **Check Triggers:** Track screen glare, skipped meals, caffeine changes, or poor sleep.',
      '• **Seek Urgent Care If:** Headache is sudden and severe ("thunderclap"), follows a head injury, or comes with fever, stiff neck, vision changes, or weakness.',
    ].join('\n');
  }

  if (/\b(stomach|abdomen|abdominal|acidity|gas|nausea|vomit|diarrhea|constipation|indigestion)\b/i.test(lower)) {
    return [
      '🩺 **Digestive & Stomach Symptom Care**:',
      '',
      '• **Hydrate Slowly:** Take small sips of water or Oral Rehydration Solution (ORS), especially after vomiting or diarrhea.',
      '• **Gentle Diet:** Prefer bland, easy-to-digest foods (rice, bananas, toast, khichdi, yogurt) and avoid spicy, oily, or caffeinated items.',
      '• **Acidity Relief:** Stay upright for at least 45 minutes after meals and eat smaller, frequent portions.',
      '• **See a Doctor Immediately If:** Pain is severe or localized (e.g., lower right abdomen), there is persistent vomiting, blood in stool/vomit, or high fever.',
    ].join('\n');
  }

  if (/\b(diabetes|sugar|glucose|blood pressure|hypertension|bp|heart|cholesterol)\b/i.test(lower)) {
    return [
      '🩺 **Cardiometabolic & Preventive Health Guidance**:',
      '',
      '• **Blood Sugar Reference (Adults):** Fasting <100 mg/dL (normal), 100–125 mg/dL (prediabetes), ≥126 mg/dL (consult physician).',
      '• **Blood Pressure Reference:** Normal <120/80 mmHg; consistently ≥140/90 mmHg requires medical evaluation.',
      '• **Daily Habits:** Aim for 150 minutes/week of brisk walking, high-fiber whole foods, reduced added sugar and sodium (<5g salt/day), and 7–9 hours of sleep.',
      '• **Track Your Risk:** Use the **Disease Risk Prediction** tool in this app to evaluate your diabetes, heart, and cancer risk profile.',
    ].join('\n');
  }

  return [
    '🩺 **HealthPredict AI Assistant**:',
    '',
    'To give you the most accurate guidance, could you share a bit more detail—such as your specific symptoms, how long they have lasted, or the health condition you want to learn about?',
    '',
    '• **General Prevention:** Stay hydrated (2–3L water/day), eat balanced whole foods, aim for 30 minutes of movement daily, and sleep 7–9 hours.',
    '• **When to See a Doctor:** Consult a licensed clinician if symptoms persist beyond 2–3 days, worsen, or cause severe pain.',
    '',
    '🚑 Emergency Helplines (India): **108 / 112** (Medical Emergency) | **104** (Health Helpline)',
  ].join('\n');
}

app.post('/api/ai/chat', async (req, res) => {
  try {
    const {
      message,
      systemPrompt,
      history = [],
      botType = 'general',
      language = 'English',
    } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'message is required' });
    }

    const userMessage = extractUserMessage(message);
    const defaultSystem =
      botType === 'mental'
        ? 'You are a warm, empathetic mental health support assistant. Validate feelings, offer practical evidence-based coping strategies, and encourage professional help when needed. Never diagnose or prescribe.'
        : botType === 'image_voice'
          ? 'You are a medical voice and visual health assistant. Provide clear, practical, evidence-based health guidance and remind users to consult a clinician for diagnosis.'
          : 'You are a helpful medical assistant providing accurate, evidence-based preventive health information. Keep responses clear, practical, and concise, and advise consulting a doctor for serious or persistent symptoms.';

    const effectiveSystem = systemPrompt || defaultSystem;
    const langInstruction =
      language && language !== 'English' ? ` Please respond in ${language} language.` : '';
    const fullSystemPrompt = `${effectiveSystem}${langInstruction}`;

    // Always prioritize immediate safety checks on the raw user message
    const lowerUser = userMessage.toLowerCase();
    if (
      /\b(suicide|kill myself|end my life|want to die|hurt myself|self-harm|not worth living)\b/i.test(lowerUser) ||
      /\b(chest pain|difficulty breathing|shortness of breath|unconscious|stroke|paralysis|severe bleeding)\b/i.test(lowerUser)
    ) {
      const urgentReply = generateOfflineHealthReply(userMessage, botType, false);
      return res.json({ text: urgentReply, source: 'emergency-triage', fallback: false });
    }

    // 1) Try Google Gemini if configured
    if (GOOGLE_API_KEY) {
      const models = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
      for (const model of models) {
        try {
          const r = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GOOGLE_API_KEY}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: fullSystemPrompt }] },
                contents: [
                  ...history,
                  { role: 'user', parts: [{ text: userMessage }] },
                ],
                generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
              }),
            }
          );
          if (r.ok) {
            const data = await r.json();
            const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text) return res.json({ text, source: `gemini:${model}`, fallback: false });
          }
        } catch (err) {
          console.warn(`Gemini ${model} failed:`, err?.message || err);
        }
      }
    }

    // 2) Try xAI Grok if configured
    if (GROK_API_KEY) {
      try {
        const mappedHistory = (Array.isArray(history) ? history : []).map((h) => ({
          role: h.role === 'model' ? 'assistant' : 'user',
          content: h.parts?.[0]?.text || '',
        })).filter((h) => h.content);
        const r = await fetch('https://api.x.ai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${GROK_API_KEY}`,
          },
          body: JSON.stringify({
            model: 'grok-2-latest',
            messages: [
              { role: 'system', content: fullSystemPrompt },
              ...mappedHistory,
              { role: 'user', content: userMessage },
            ],
            max_tokens: 1000,
          }),
        });
        if (r.ok) {
          const data = await r.json();
          const text = data?.choices?.[0]?.message?.content;
          if (text) return res.json({ text, source: 'grok-2-latest', fallback: false });
        }
      } catch (err) {
        console.warn('Grok API failed:', err?.message || err);
      }
    }

    // 3) Try Pollinations free OpenAI-compatible AI endpoint (no key required, subject to rate limit)
    try {
      const mappedHistory = (Array.isArray(history) ? history.slice(-6) : []).map((h) => ({
        role: h.role === 'model' ? 'assistant' : 'user',
        content: h.parts?.[0]?.text || '',
      })).filter((h) => h.content);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const r = await fetch('https://text.pollinations.ai/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai',
          messages: [
            { role: 'system', content: fullSystemPrompt },
            ...mappedHistory,
            { role: 'user', content: userMessage },
          ],
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (r.ok) {
        const text = (await r.text()).trim();
        if (text && !text.startsWith('<!DOCTYPE') && !text.includes('Free limit reached')) {
          return res.json({ text, source: 'pollinations-ai', fallback: false });
        }
      }
    } catch (err) {
      console.warn('Pollinations AI unavailable, trying medical knowledge lookup:', err?.message || err);
    }

    // 4) Try NIH MedlinePlus / Wikipedia Medical Lookup (unlimited, free, topic-specific)
    if (botType !== 'mental') {
      const medResult = await fetchMedicalKnowledge(userMessage);
      if (medResult) {
        return res.json({ text: medResult.text, source: medResult.source, fallback: false });
      }
    }

    // 5) Final fallback: local clinical knowledge base
    const text = generateOfflineHealthReply(userMessage, botType, false);
    return res.json({ text, source: 'clinical-knowledge-base', fallback: true });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'AI chat failed' });
  }
});

app.post('/api/ai/analyze-image', async (req, res) => {
  try {
    const { imageBase64, mimeType = 'image/jpeg', prompt = 'Analyze this medical image.' } = req.body || {};
    if (!imageBase64) {
      return res.status(400).json({ error: 'imageBase64 is required' });
    }

    const userPrompt = extractUserMessage(prompt);

    if (GOOGLE_API_KEY) {
      const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
      for (const model of models) {
        try {
          const r = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GOOGLE_API_KEY}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [
                  {
                    role: 'user',
                    parts: [
                      { text: userPrompt },
                      { inlineData: { mimeType, data: imageBase64 } },
                    ],
                  },
                ],
                generationConfig: { temperature: 0.4, maxOutputTokens: 2048 },
              }),
            }
          );
          if (r.ok) {
            const data = await r.json();
            const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text) return res.json({ text, source: `gemini-vision:${model}`, fallback: false });
          }
        } catch (err) {
          console.warn(`Gemini vision ${model} failed:`, err?.message || err);
        }
      }
    }

    // Try Pollinations Vision if available
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const r = await fetch('https://text.pollinations.ai/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai',
          messages: [
            {
              role: 'system',
              content: 'You are a helpful medical visual assistant. Describe general observations carefully, provide safe first-aid/care guidance, never make a definitive diagnosis, and advise consulting a doctor.',
            },
            {
              role: 'user',
              content: [
                { type: 'text', text: userPrompt },
                { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
              ],
            },
          ],
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (r.ok) {
        const text = (await r.text()).trim();
        if (text && !text.startsWith('<!DOCTYPE') && !text.includes('Free limit reached')) {
          return res.json({ text, source: 'pollinations-vision', fallback: false });
        }
      }
    } catch (err) {
      console.warn('Pollinations vision failed:', err?.message || err);
    }

    const medResult = await fetchMedicalKnowledge(userPrompt);
    if (medResult) {
      return res.json({ text: medResult.text, source: medResult.source, fallback: false });
    }

    const text = generateOfflineHealthReply(userPrompt, 'image_voice', true);
    return res.json({ text, source: 'clinical-vision-kb', fallback: true });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Image analysis failed' });
  }
});

// POST /api/twilio/send-sms (supports real Twilio REST API if configured, otherwise mock mode)
app.post('/api/twilio/send-sms', async (req, res) => {
  try {
    const { to, message } = req.body || {};
    if (!to || !message) {
      return res.status(400).json({ error: 'to and message are required' });
    }
    const formattedPhone = formatPhoneNumber(String(to));
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_PHONE_NUMBER;
    const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    if (sid && token && from) {
      const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`;
      const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');
      const r = await fetch(twilioUrl, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: formattedPhone, From: from, Body: String(message) }).toString(),
      });
      const data = await r.json();
      if (!r.ok) {
        db.prepare('insert into sms_logs (id, phone_number, message, status, twilio_sid, error_message) values (?, ?, ?, ?, ?, ?)')
          .run(logId, formattedPhone, String(message), 'failed', null, data?.message || 'Twilio error');
        return res.status(r.status).json({ success: false, error: data?.message || 'Twilio send failed' });
      }
      db.prepare('insert into sms_logs (id, phone_number, message, status, twilio_sid, error_message) values (?, ?, ?, ?, ?, ?)')
        .run(logId, formattedPhone, String(message), 'sent', data.sid || null, null);
      return res.json({ success: true, sid: data.sid, phoneNumber: formattedPhone, mock: false });
    }

    console.log(`📱 MOCK SMS to ${formattedPhone}: ${message}`);
    db.prepare('insert into sms_logs (id, phone_number, message, status) values (?, ?, ?, ?)')
      .run(logId, formattedPhone, String(message), 'mock_sent');
    return res.json({
      success: true,
      message: 'SMS logged (MOCK MODE)',
      phoneNumber: formattedPhone,
      mock: true,
    });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Failed to send SMS' });
  }
});

// Helper: Format phone number
const formatPhoneNumber = (phone) => {
  const cleaned = phone.replace(/\D/g, '');
  if (cleaned.startsWith('91') && cleaned.length === 12) {
    return `+${cleaned}`;
  }
  if (cleaned.length === 10) {
    return `+91${cleaned}`;
  }
  if (cleaned.startsWith('1') && cleaned.length === 11) {
    return `+${cleaned}`;
  }
  return phone.startsWith('+') ? phone : `+${phone}`;
};

// SMS MOCK ROUTES
console.log('📱 Using MOCK SMS routes (Twilio packages not installed)');

// POST /api/sms/subscribe
app.post('/api/sms/subscribe', (req, res) => {
  try {
    const { phoneNumber, language = 'en', services = [] } = req.body;

    if (!phoneNumber) {
      return res.status(400).json({ error: 'Phone number is required' });
    }

    const formattedPhone = formatPhoneNumber(phoneNumber);
    const id = `sub_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const servicesJson = JSON.stringify(services);

    // Check if already subscribed
    const existing = db.prepare('select * from sms_subscriptions where phone_number = ?').get(formattedPhone);

    if (existing) {
      // Update existing subscription
      db.prepare(`
        update sms_subscriptions 
        set language = ?, subscribed_services = ?, is_active = 1, updated_at = datetime('now')
        where phone_number = ?
      `).run(language, servicesJson, formattedPhone);

      console.log(`✅ Updated subscription for ${formattedPhone}`);
      
      return res.json({ 
        success: true, 
        message: 'Subscription updated successfully (MOCK MODE)',
        phoneNumber: formattedPhone,
        mock: true
      });
    }

    // Create new subscription
    db.prepare(`
      insert into sms_subscriptions (id, phone_number, language, subscribed_services)
      values (?, ?, ?, ?)
    `).run(id, formattedPhone, language, servicesJson);

    // Mock SMS sending (log instead)
    const welcomeMessage = language === 'hi' 
      ? `🩺 FalconBoys में आपका स्वागत है! आपने सफलतापूर्वक स्वास्थ्य अलर्ट के लिए सदस्यता ले ली है।`
      : `🩺 Welcome to FalconBoys! You've successfully subscribed to health alerts.`;

    console.log(`📱 MOCK SMS to ${formattedPhone}:`);
    console.log(`   ${welcomeMessage}`);

    // Log to database
    const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    db.prepare(`
      insert into sms_logs (id, phone_number, message, status)
      values (?, ?, ?, ?)
    `).run(logId, formattedPhone, welcomeMessage, 'mock_sent');

    return res.json({ 
      success: true, 
      message: 'Successfully subscribed! (MOCK MODE - Install twilio for real SMS)',
      phoneNumber: formattedPhone,
      mock: true
    });
  } catch (error) {
    console.error('Subscribe error:', error);
    return res.status(500).json({ error: error.message || 'Failed to subscribe' });
  }
});

// GET /api/sms/subscribers
app.get('/api/sms/subscribers', (req, res) => {
  try {
    const subscribers = db.prepare(`
      select id, phone_number, language, subscribed_services, created_at
      from sms_subscriptions
      where is_active = 1
      order by created_at desc
    `).all();

    return res.json({ 
      success: true, 
      count: subscribers.length,
      subscribers,
      mock: true
    });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to fetch subscribers' });
  }
});

// GET /api/sms/logs
app.get('/api/sms/logs', (req, res) => {
  try {
    const { limit = '50' } = req.query;
    const logs = db.prepare(`
      select * from sms_logs
      order by sent_at desc
      limit ?
    `).all(Number(limit));

    return res.json({ 
      success: true, 
      count: logs.length,
      logs,
      mock: true
    });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Failed to fetch logs' });
  }
});

// GET /api/whatsapp/qr - Generate QR Code (SVG)
app.get('/api/whatsapp/qr', (req, res) => {
  try {
    const { phone = '+918527870864' } = req.query;
    const message = encodeURIComponent('Hello FalconBoys! I want to start using your health services.');
    const whatsappUrl = `https://wa.me/${String(phone).replace(/\D/g, '')}?text=${message}`;

    // Create a simple SVG QR code placeholder
    const svgQR = `
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="480" viewBox="0 0 400 480">
  <rect width="400" height="480" fill="#f0f0f0"/>
  <rect x="50" y="50" width="300" height="300" fill="white" stroke="#333" stroke-width="2"/>
  
  <!-- QR Code Pattern Simulation -->
  <g fill="#000">
    <!-- Top-left finder pattern -->
    <rect x="70" y="70" width="70" height="70"/>
    <rect x="85" y="85" width="40" height="40" fill="white"/>
    <rect x="95" y="95" width="20" height="20"/>
    
    <!-- Top-right finder pattern -->
    <rect x="260" y="70" width="70" height="70"/>
    <rect x="275" y="85" width="40" height="40" fill="white"/>
    <rect x="285" y="95" width="20" height="20"/>
    
    <!-- Bottom-left finder pattern -->
    <rect x="70" y="260" width="70" height="70"/>
    <rect x="85" y="275" width="40" height="40" fill="white"/>
    <rect x="95" y="285" width="20" height="20"/>
    
    <!-- Data modules (simulated pattern) -->
    <rect x="160" y="80" width="15" height="15"/>
    <rect x="180" y="80" width="15" height="15"/>
    <rect x="160" y="100" width="15" height="15"/>
    <rect x="200" y="100" width="15" height="15"/>
    <rect x="220" y="100" width="15" height="15"/>
    <rect x="160" y="120" width="15" height="15"/>
    <rect x="180" y="140" width="15" height="15"/>
    <rect x="200" y="140" width="15" height="15"/>
    <rect x="160" y="160" width="15" height="15"/>
    <rect x="200" y="160" width="15" height="15"/>
    <rect x="220" y="160" width="15" height="15"/>
    <rect x="180" y="180" width="15" height="15"/>
    <rect x="160" y="200" width="15" height="15"/>
    <rect x="200" y="200" width="15" height="15"/>
    <rect x="180" y="220" width="15" height="15"/>
    <rect x="220" y="220" width="15" height="15"/>
  </g>
  
  <text x="200" y="380" text-anchor="middle" font-family="Arial" font-size="16" fill="#25D366" font-weight="bold">
    WhatsApp QR Code
  </text>
  <text x="200" y="405" text-anchor="middle" font-family="Arial" font-size="14" fill="#666">
    Scan to chat on WhatsApp
  </text>
  <text x="200" y="430" text-anchor="middle" font-family="Arial" font-size="12" fill="#25D366">
      +91 852 787 0864
  </text>
  <text x="200" y="450" text-anchor="middle" font-family="Arial" font-size="10" fill="#666">
    Or click "Start WhatsApp Chat" button
  </text>
</svg>`;

    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'no-cache');
    return res.send(svgQR);
  } catch (error) {
    console.error('QR Code generation error:', error);
    return res.status(500).json({ error: error.message || 'Failed to generate QR code' });
  }
});

// POST /api/whatsapp/send
app.post('/api/whatsapp/send', (req, res) => {
  const { phoneNumber, message } = req.body;
  console.log(`💬 MOCK WhatsApp to ${phoneNumber}: ${message}`);
  return res.json({ 
    success: true, 
    message: 'WhatsApp message logged (MOCK MODE)',
    mock: true
  });
});

// Disease Risk Predictions Table
db.exec(`
  create table if not exists disease_predictions (
    id text primary key,
    user_id text not null,
    indicators text not null,
    predictions text not null,
    overall_risk_score real not null,
    alert_level text not null,
    preventive_plan text,
    created_at text default (datetime('now'))
  );
  create index if not exists idx_user_predictions on disease_predictions(user_id, created_at desc);
  create index if not exists idx_alert_level on disease_predictions(alert_level, created_at desc);
`);

// ML Prediction Logic (aligned with frontend clinical scoring)
const predictDiseaseRisk = (indicators) => {
  const risks = [];

  // Diabetes Risk
  let diabetesScore = 0;
  const diabetesFactors = [];
  const diabetesRecs = [];
  if (indicators.age >= 65) { diabetesScore += 25; diabetesFactors.push('Advanced age (65+)'); }
  else if (indicators.age >= 45) { diabetesScore += 15; diabetesFactors.push('Age (45-64)'); }
  if (indicators.bmi >= 30) { diabetesScore += 20; diabetesFactors.push('Obesity (BMI ≥30)'); diabetesRecs.push('Work with a nutritionist to develop a weight loss plan'); }
  else if (indicators.bmi >= 25) { diabetesScore += 10; diabetesFactors.push('Overweight (BMI 25-29.9)'); diabetesRecs.push('Consider moderate exercise and dietary improvements'); }
  if (indicators.glucose >= 126) { diabetesScore += 30; diabetesFactors.push('Elevated blood glucose (≥126 mg/dL)'); diabetesRecs.push('Immediate medical consultation required for glucose levels'); }
  else if (indicators.glucose >= 100) { diabetesScore += 15; diabetesFactors.push('Pre-diabetic glucose levels (100-125 mg/dL)'); diabetesRecs.push('Monitor glucose levels monthly'); }
  if (indicators.familyHistory?.diabetes) { diabetesScore += 15; diabetesFactors.push('Family history of diabetes'); }
  if (indicators.lifestyle?.exercise === 'none') { diabetesScore += 10; diabetesFactors.push('Sedentary lifestyle'); diabetesRecs.push('Start with 150 minutes of moderate exercise per week'); }
  if (indicators.lifestyle?.diet === 'poor') { diabetesScore += 10; diabetesFactors.push('Poor diet quality'); diabetesRecs.push('Reduce processed foods and increase fiber intake'); }
  if (indicators.lifestyle?.sleepQuality === 'poor') { diabetesScore += 8; diabetesFactors.push('Poor sleep quality'); diabetesRecs.push('Improve sleep hygiene and aim for 7-9 hours per night'); }
  if (indicators.lifestyle?.sleepHours && (indicators.lifestyle.sleepHours < 6 || indicators.lifestyle.sleepHours > 9)) { diabetesScore += 5; diabetesFactors.push(`Inadequate sleep (${indicators.lifestyle.sleepHours} hours)`); diabetesRecs.push('Maintain consistent 7-9 hours of sleep per night'); }
  if (indicators.lifestyle?.stressLevel === 'high') { diabetesScore += 8; diabetesFactors.push('High stress levels'); diabetesRecs.push('Implement stress management techniques'); }
  if (indicators.lifestyle?.dailySteps && indicators.lifestyle.dailySteps < 5000) { diabetesScore += 5; diabetesFactors.push(`Low daily activity (${indicators.lifestyle.dailySteps} steps)`); diabetesRecs.push('Increase daily steps to 7,000-10,000 steps'); }
  if (indicators.lifestyle?.waterIntake && indicators.lifestyle.waterIntake < 1.5) { diabetesScore += 3; diabetesFactors.push(`Inadequate hydration (${indicators.lifestyle.waterIntake}L)`); diabetesRecs.push('Increase water intake to 2-3 liters daily'); }
  if (indicators.lifestyle?.workSchedule === 'night' || indicators.lifestyle?.workSchedule === 'shift') { diabetesScore += 5; diabetesFactors.push('Irregular work schedule'); diabetesRecs.push('Maintain regular meal times despite shift work'); }
  if (indicators.insulin > 20) { diabetesScore += 10; diabetesFactors.push('Elevated insulin levels'); }

  const cappedDiabetes = Math.min(100, Math.round(diabetesScore));
  let diabetesLevel = 'low';
  if (cappedDiabetes >= 70) diabetesLevel = 'critical';
  else if (cappedDiabetes >= 50) diabetesLevel = 'high';
  else if (cappedDiabetes >= 30) diabetesLevel = 'moderate';
  if (diabetesLevel !== 'low') {
    diabetesRecs.push('Schedule annual diabetes screening', 'Maintain healthy weight through diet and exercise');
  }
  risks.push({
    disease: 'diabetes',
    riskScore: cappedDiabetes,
    riskLevel: diabetesLevel,
    probability: Number((cappedDiabetes / 100).toFixed(2)),
    factors: diabetesFactors.length > 0 ? diabetesFactors : ['No major diabetes risk factors detected'],
    recommendations: diabetesRecs.length > 0 ? diabetesRecs : ['Continue regular checkups']
  });

  // Heart Failure Risk
  let heartScore = 0;
  const heartFactors = [];
  const heartRecs = [];
  if (indicators.bloodPressureSystolic >= 140 || indicators.bloodPressureDiastolic >= 90) {
    heartScore += 25; heartFactors.push('High blood pressure (≥140/90)');
    heartRecs.push('Monitor blood pressure daily', 'Consult cardiologist for hypertension management');
  } else if (indicators.bloodPressureSystolic >= 120 || indicators.bloodPressureDiastolic >= 80) {
    heartScore += 10; heartFactors.push('Elevated blood pressure (pre-hypertension)');
  }
  if (indicators.cholesterol >= 240) { heartScore += 20; heartFactors.push('High cholesterol (≥240 mg/dL)'); heartRecs.push('Implement heart-healthy diet (Mediterranean or DASH)'); }
  else if (indicators.cholesterol >= 200) { heartScore += 10; heartFactors.push('Borderline high cholesterol (200-239 mg/dL)'); }
  if (indicators.age >= 65) { heartScore += 15; heartFactors.push('Age-related cardiovascular risk'); }
  if (indicators.familyHistory?.heartDisease) { heartScore += 15; heartFactors.push('Family history of heart disease'); }
  if (indicators.lifestyle?.smoking) { heartScore += 20; heartFactors.push('Smoking'); heartRecs.push('Quit smoking immediately - seek support programs'); }
  if (indicators.lifestyle?.alcohol === 'heavy') { heartScore += 10; heartFactors.push('Heavy alcohol consumption'); heartRecs.push('Reduce alcohol intake to moderate levels'); }
  if (indicators.lifestyle?.exercise === 'none') { heartScore += 10; heartFactors.push('Lack of physical activity'); heartRecs.push('Start cardiovascular exercise program'); }
  if (indicators.lifestyle?.sleepQuality === 'poor') { heartScore += 8; heartFactors.push('Poor sleep quality'); heartRecs.push('Improve sleep hygiene and check for sleep apnea'); }
  if (indicators.lifestyle?.sleepHours && (indicators.lifestyle.sleepHours < 6 || indicators.lifestyle.sleepHours > 9)) { heartScore += 5; heartFactors.push(`Inadequate sleep (${indicators.lifestyle.sleepHours} hours)`); }
  if (indicators.lifestyle?.stressLevel === 'high') { heartScore += 10; heartFactors.push('High chronic stress'); heartRecs.push('Manage stress through relaxation techniques'); }
  if (indicators.lifestyle?.dailySteps && indicators.lifestyle.dailySteps < 5000) { heartScore += 7; heartFactors.push(`Low daily activity (${indicators.lifestyle.dailySteps} steps)`); }
  if (indicators.bmi >= 30) { heartScore += 10; heartFactors.push('Obesity increases cardiac workload'); }

  const cappedHeart = Math.min(100, Math.round(heartScore));
  let heartLevel = 'low';
  if (cappedHeart >= 70) heartLevel = 'critical';
  else if (cappedHeart >= 50) heartLevel = 'high';
  else if (cappedHeart >= 30) heartLevel = 'moderate';
  if (heartLevel !== 'low') {
    heartRecs.push('Annual cardiovascular screening recommended', 'ECG and stress test consultation');
  }
  risks.push({
    disease: 'heart_failure',
    riskScore: cappedHeart,
    riskLevel: heartLevel,
    probability: Number((cappedHeart / 100).toFixed(2)),
    factors: heartFactors.length > 0 ? heartFactors : ['No major cardiac risk factors detected'],
    recommendations: heartRecs.length > 0 ? heartRecs : ['Maintain healthy lifestyle']
  });

  // Cancer Risk
  let cancerScore = 0;
  const cancerFactors = [];
  const cancerRecs = [];
  if (indicators.age >= 65) { cancerScore += 20; cancerFactors.push('Age-related cancer risk (65+)'); }
  else if (indicators.age >= 50) { cancerScore += 10; cancerFactors.push('Age-related cancer risk (50-64)'); }
  if (indicators.lifestyle?.smoking) { cancerScore += 25; cancerFactors.push('Smoking (lung, throat, and multiple cancers)'); cancerRecs.push('Quit smoking - consult smoking cessation programs'); }
  if (indicators.lifestyle?.alcohol === 'heavy') { cancerScore += 15; cancerFactors.push('Heavy alcohol use'); cancerRecs.push('Limit alcohol to recommended levels'); }
  if (indicators.familyHistory?.cancer) { cancerScore += 15; cancerFactors.push('Family history of cancer'); cancerRecs.push('Consider genetic counseling and screening'); }
  if (indicators.bmi >= 30) { cancerScore += 15; cancerFactors.push('Obesity (linked to multiple cancer types)'); cancerRecs.push('Weight management and healthy diet'); }
  if (indicators.lifestyle?.exercise === 'none') { cancerScore += 10; cancerFactors.push('Sedentary lifestyle'); cancerRecs.push('Regular physical activity reduces cancer risk'); }
  if (indicators.lifestyle?.diet === 'poor') { cancerScore += 10; cancerFactors.push('Poor diet quality'); cancerRecs.push('Increase fruits, vegetables, and whole grains'); }
  if (indicators.lifestyle?.sleepQuality === 'poor') { cancerScore += 6; cancerFactors.push('Poor sleep quality (affects immune system)'); }
  if (indicators.lifestyle?.sleepHours && (indicators.lifestyle.sleepHours < 6 || indicators.lifestyle.sleepHours > 9)) { cancerScore += 4; cancerFactors.push(`Inadequate sleep (${indicators.lifestyle.sleepHours} hours)`); }
  if (indicators.lifestyle?.stressLevel === 'high') { cancerScore += 7; cancerFactors.push('Chronic high stress'); }
  if (indicators.lifestyle?.dailySteps && indicators.lifestyle.dailySteps < 5000) { cancerScore += 5; cancerFactors.push(`Low daily activity (${indicators.lifestyle.dailySteps} steps)`); }
  if (indicators.lifestyle?.workSchedule === 'night') { cancerScore += 5; cancerFactors.push('Night shift work'); }
  if (indicators.genetics?.hasGeneticTesting && indicators.genetics?.geneticRiskFactors?.length) {
    cancerScore += 20;
    cancerFactors.push(`Genetic risk factors: ${indicators.genetics.geneticRiskFactors.join(', ')}`);
    cancerRecs.push('Enhanced screening protocol recommended');
  }

  const cappedCancer = Math.min(100, Math.round(cancerScore));
  let cancerLevel = 'low';
  if (cappedCancer >= 70) cancerLevel = 'critical';
  else if (cappedCancer >= 50) cancerLevel = 'high';
  else if (cappedCancer >= 30) cancerLevel = 'moderate';
  if (cancerLevel !== 'low') {
    cancerRecs.push('Schedule annual cancer screening appropriate for age and risk factors');
  } else if (cancerRecs.length === 0) {
    cancerRecs.push('Maintain regular age-appropriate screenings');
  }
  risks.push({
    disease: 'cancer',
    riskScore: cappedCancer,
    riskLevel: cancerLevel,
    probability: Number((cappedCancer / 100).toFixed(2)),
    factors: cancerFactors.length > 0 ? cancerFactors : ['No major cancer risk factors detected'],
    recommendations: cancerRecs
  });

  const overallRiskScore = Math.round((risks.reduce((sum, r) => sum + r.riskScore, 0) / risks.length) * 10) / 10;
  let alertLevel = 'none';
  const maxRisk = Math.max(...risks.map(r => r.riskScore));
  if (maxRisk >= 80) alertLevel = 'critical';
  else if (maxRisk >= 60) alertLevel = 'high';
  else if (maxRisk >= 40) alertLevel = 'medium';

  return { risks, overallRiskScore, alertLevel };
};

const generatePreventivePlan = (risks, alertLevel) => {
  const immediateActions = [];
  const lifestyleChanges = [];
  const medicalCheckups = [];
  
  risks.forEach(risk => {
    if (risk.riskLevel === 'critical' || risk.riskLevel === 'high') {
      immediateActions.push(`Urgent: Consult specialist for ${risk.disease} risk`);
      medicalCheckups.push(`${risk.disease} screening within 1 month`);
    } else if (risk.riskLevel === 'moderate') {
      medicalCheckups.push(`${risk.disease} screening within 3 months`);
    }
    lifestyleChanges.push(...risk.recommendations.filter(r => !r.toLowerCase().includes('screen') && !r.toLowerCase().includes('consult')));
  });
  
  let timeline = 'Ongoing preventive care';
  if (alertLevel === 'critical') timeline = 'Immediate action required - 1 week';
  else if (alertLevel === 'high') timeline = 'High priority - 1 month';
  else if (alertLevel === 'medium') timeline = 'Medium priority - 3 months';
  
  return {
    immediateActions: [...new Set(immediateActions)],
    lifestyleChanges: [...new Set(lifestyleChanges)],
    medicalCheckups: [...new Set(medicalCheckups)],
    timeline
  };
};

// POST /api/predictions/predict
app.post('/api/predictions/predict', (req, res) => {
  try {
    const { userId, indicators } = req.body || {};
    if (!userId || !indicators) {
      console.error('Missing required fields:', { userId: !!userId, indicators: !!indicators });
      return res.status(400).json({ error: 'userId and indicators are required' });
    }
    
    console.log('Processing prediction request for user:', userId);
    
    const { risks, overallRiskScore, alertLevel } = predictDiseaseRisk(indicators);
    const preventivePlan = generatePreventivePlan(risks, alertLevel);
    
    const predictionId = `pred_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const timestamp = new Date().toISOString();
    
    const predictionResponse = {
      userId,
      predictionId,
      timestamp,
      risks,
      overallRiskScore: Math.round(overallRiskScore * 10) / 10,
      alertLevel,
      preventivePlan
    };
    
    // Store in database
    const stmt = db.prepare(`
      insert into disease_predictions (
        id, user_id, indicators, predictions, overall_risk_score, alert_level, preventive_plan
      ) values (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      predictionId,
      userId,
      JSON.stringify(indicators),
      JSON.stringify(risks),
      overallRiskScore,
      alertLevel,
      JSON.stringify(preventivePlan)
    );
    
    return res.json(predictionResponse);
  } catch (e) {
    console.error('Prediction error:', e);
    return res.status(500).json({ error: e?.message || 'Failed to generate prediction' });
  }
});

// GET /api/predictions/history/:userId
app.get('/api/predictions/history/:userId', (req, res) => {
  try {
    const { userId } = req.params;
    const limit = parseInt(req.query.limit) || 10;
    
    const stmt = db.prepare(`
      select id, user_id, indicators, predictions, overall_risk_score, alert_level, preventive_plan, created_at as timestamp
      from disease_predictions
      where user_id = ?
      order by created_at desc
      limit ?
    `);
    const records = stmt.all(userId, limit);
    
    const predictions = records.map(record => ({
      userId: record.user_id,
      predictionId: record.id,
      timestamp: record.timestamp,
      risks: JSON.parse(record.predictions),
      overallRiskScore: record.overall_risk_score,
      alertLevel: record.alert_level,
      preventivePlan: JSON.parse(record.preventive_plan || '{}')
    }));
    
    return res.json(predictions);
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Failed to fetch history' });
  }
});

// GET /api/predictions/high-risk
app.get('/api/predictions/high-risk', (req, res) => {
  try {
    const stmt = db.prepare(`
      select distinct user_id, id, predictions, overall_risk_score, alert_level, preventive_plan, created_at as timestamp
      from disease_predictions
      where alert_level in ('high', 'critical')
      order by created_at desc
      limit 50
    `);
    const records = stmt.all();
    
    const highRiskPatients = records.map(record => ({
      userId: record.user_id,
      predictionId: record.id,
      timestamp: record.timestamp,
      risks: JSON.parse(record.predictions),
      overallRiskScore: record.overall_risk_score,
      alertLevel: record.alert_level,
      preventivePlan: JSON.parse(record.preventive_plan || '{}')
    }));
    
    return res.json(highRiskPatients);
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Failed to fetch high-risk patients' });
  }
});

// GET /api/predictions/trends/:userId
app.get('/api/predictions/trends/:userId', (req, res) => {
  try {
    const { userId } = req.params;
    const { disease } = req.query;
    
    const stmt = db.prepare(`
      select predictions, created_at
      from disease_predictions
      where user_id = ?
      order by created_at asc
    `);
    const records = stmt.all(userId);
    
    const dates = [];
    const scores = [];
    
    records.forEach(record => {
      const risks = JSON.parse(record.predictions);
      const diseaseRisk = risks.find(r => r.disease === disease);
      
      if (diseaseRisk) {
        dates.push(record.created_at);
        scores.push(diseaseRisk.riskScore);
      }
    });
    
    return res.json({ dates, scores });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Failed to fetch trends' });
  }
});

// Start server
app.listen(PORT, () => {
  console.log('========================================');
  console.log('🚀 Backend listening on http://localhost:' + PORT);
  console.log('📊 Database: ' + DB_PATH);
  console.log('📱 SMS/WhatsApp: MOCK MODE (Real Twilio not configured)');
  console.log('🤖 Disease Prediction API: Ready');
  console.log('✅ Server ready! Frontend: http://localhost:3000');
  console.log('========================================');
});

