/**
 * Exporta la base de Firestore (users + attempts) a CSV listos para Power BI.
 *
 * Uso:
 *   node scripts/export-firestore.mjs
 *
 * Requisitos:
 *   1. scripts/serviceAccountKey.json (ver set-teacher-claim.mjs)
 *   2. Salida: exports/attempts.csv y exports/users.csv (UTF-8 con BOM)
 */

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(__dirname, '..');
const OUT_DIR = join(PROJECT_ROOT, 'exports');

const serviceAccount = JSON.parse(
  readFileSync(join(__dirname, 'serviceAccountKey.json'), 'utf-8')
);

initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

function num(value) {
  if (value === undefined || value === null || isNaN(Number(value))) return '';
  return Math.round(Number(value) * 100) / 100;
}

function iso(ts) {
  if (!ts) return '';
  return new Date(Number(ts)).toISOString();
}

function toCSV(headers, rows) {
  const esc = (v) => {
    if (v === undefined || v === null) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => esc(row[h])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

async function exportUsers() {
  const usersSnap = await db.collection('users').get();
  const headers = ['userId', 'email', 'displayName', 'createdAtISO', 'lastActiveAtISO', 'xp', 'streak', 'maxStreak', 'currentLevel', 'wpm', 'accuracy'];
  const rows = usersSnap.docs.map((d) => {
    const u = d.data() || {};
    const st = u.stats || {};
    return {
      userId: d.id,
      email: u.email || '',
      displayName: u.displayName || '',
      createdAtISO: iso(u.createdAt),
      lastActiveAtISO: iso(u.lastActiveAt),
      xp: num(st.xp),
      streak: num(st.streak),
      maxStreak: num(st.maxStreak),
      currentLevel: num(st.currentLevel ?? st.level),
      wpm: num(st.wpm),
      accuracy: num(st.accuracy),
    };
  });
  writeFileSync(join(OUT_DIR, 'users.csv'), toCSV(headers, rows));
  return rows.length;
}

async function exportAttempts() {
  const userRefs = await db.collection('users').listDocuments();
  const headers = ['userId', 'email', 'studentName', 'lessonTitle', 'date', 'timestampISO', 'netWpm', 'grossWpm', 'wpm', 'kpm', 'accuracy', 'timeSpent', 'xpEarned', 'streakAtTime', 'levelAtTime', 'suspicious'];
  const rows = [];

  for (const userRef of userRefs) {
    const userId = userRef.id;
    const userDoc = await userRef.get();
    const userData = (userDoc.exists && userDoc.data()) || {};
    const email = userData.email || '';

    const attemptsSnap = await userRef.collection('attempts').get();
    for (const a of attemptsSnap.docs) {
      const at = a.data() || {};
      rows.push({
        userId,
        email,
        studentName: at.studentName || userData.displayName || '',
        lessonTitle: at.lessonTitle || '',
        date: at.date || '',
        timestampISO: iso(at.timestamp) || (at.date ? new Date(at.date).toISOString() : ''),
        netWpm: num(at.netWpm),
        grossWpm: num(at.grossWpm),
        wpm: num(at.wpm),
        kpm: num(at.kpm),
        accuracy: num(at.accuracy),
        timeSpent: num(at.timeSpent ?? at.duration),
        xpEarned: num(at.xpEarned),
        streakAtTime: num(at.streakAtTime),
        levelAtTime: num(at.levelAtTime),
        suspicious: at.suspicious ? '1' : '0',
      });
    }
  }

  writeFileSync(join(OUT_DIR, 'attempts.csv'), toCSV(headers, rows));
  return rows.length;
}

mkdirSync(OUT_DIR, { recursive: true });

const nUsers = await exportUsers();
const nAttempts = await exportAttempts();
console.log(`✅ ${nUsers} usuarios → exports/users.csv`);
console.log(`✅ ${nAttempts} intentos → exports/attempts.csv`);