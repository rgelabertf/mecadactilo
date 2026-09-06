/**
 * Genera el informe semanal: dashboard grupal + un informe por estudiante en Markdown.
 *
 * Uso:
 *   node scripts/generate-weekly-report.mjs             # semana ISO actual
 *   node scripts/generate-weekly-report.mjs --week 2026-W32
 *
 * Requisitos:
 *   1. scripts/serviceAccountKey.json
 *   2. Salida: exports/reportes/YYYY-WW/
 *        - dashboard-semanal.md   (resumen de todo el grupo)
 *        - informe-<alumno>.md    (uno por estudiante, editable antes de enviar)
 */

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, mkdirSync, writeFileSync, readdirSync, unlinkSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(__dirname, '..');
const REPORTS_DIR = join(PROJECT_ROOT, 'exports', 'reportes');

// ── Config editable por el docente ──────────────────────────────────────────
const REPORT_CONFIG = {
  courseTitle: 'Tecnologías y Manejo de la Información',
  teacherName: 'Profesor(a)',
  reportTitle: 'Informe semanal de práctica de mecanografía',
};

// ── Semana ISO ──────────────────────────────────────────────────────────────
let weekArg = 'NOW';
for (let i = 0; i < process.argv.length; i++) {
  if (process.argv[i] === '--week' && process.argv[i + 1]) weekArg = process.argv[i + 1];
}

function isoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function weekRange(weekKey) {
  const m = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  if (!m) throw new Error('Formato inválido. Usa YYYY-WW, p. ej. 2026-W32');
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4.getTime() + (week - 1) * 7 * 86400000);
  monday.setUTCDate(monday.getUTCDate() + 1 - day);
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  return { start: monday, end: sunday, label: `${fmtDate(monday)} al ${fmtDate(sunday)}` };
}

function fmtDate(d) {
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

function num(v, decimals = 1) {
  if (v === undefined || v === null || isNaN(Number(v))) return '';
  return Number(Number(v).toFixed(decimals));
}

function avg(arr) {
  const vals = arr.map((a) => Number(a) || 0);
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
}

function sum(arr) { return arr.reduce((s, v) => s + Number(v || 0), 0); }

function slug(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'alumno';
}

// ── Firebase ────────────────────────────────────────────────────────────────
const serviceAccount = JSON.parse(
  readFileSync(join(__dirname, 'serviceAccountKey.json'), 'utf-8')
);

initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

async function loadAllStudents() {
  const userRefs = await db.collection('users').listDocuments();
  const students = [];
  for (const userRef of userRefs) {
    const userDoc = await userRef.get();
    const userData = (userDoc.exists && userDoc.data()) || {};
    const attemptsSnap = await userRef.collection('attempts').get();
    const attempts = attemptsSnap.docs.map((a) => {
      const d = a.data() || {};
      const ts = Number(d.timestamp) || (d.date ? Date.parse(d.date) : 0) || 0;
      return {
        ...d,
        timestampMs: ts,
        durationSec: Number(d.timeSpent ?? d.duration ?? 0),
      };
    });
    const firstAttemptName = attempts.find((a) => a.studentName)?.studentName;
    students.push({
      userId: userRef.id,
      name: userData.displayName || firstAttemptName || userData.email || userRef.id,
      email: userData.email || '',
      attempts,
    });
  }
  return students;
}

function inRange(a, range) {
  return a.timestampMs >= range.start.getTime() && a.timestampMs < range.end.getTime() + 86400000;
}

// ── Informes ────────────────────────────────────────────────────────────────
function buildDashboard(students, weekKey, range) {
  const tableRows = [];
  for (const s of students) {
    const week = s.attempts.filter((a) => inRange(a, range));
    const n = week.length;
    if (n === 0) continue;
    tableRows.push({
      name: s.name,
      n,
      wpmAvg: num(avg(week.map((a) => a.netWpm))),
      wpmMax: num(Math.max(...week.map((a) => Number(a.netWpm) || 0))),
      accAvg: num(avg(week.map((a) => a.accuracy))),
      minutes: num(sum(week.map((a) => a.durationSec)) / 60, 0),
      xp: Math.round(sum(week.map((a) => Number(a.xpEarned) || 0))),
      suspicious: week.filter((a) => a.suspicious).length,
    });
  }
  tableRows.sort((a, b) => b.n - a.n);

  const activeNames = tableRows.map((r) => r.name);
  const inactive = students.map((s) => s.name).filter((n) => !activeNames.includes(n));

  return [
    `# 📊 ${REPORT_CONFIG.reportTitle} — ${weekKey}`,
    '',
    `**Semana:** ${range.label}`,
    '',
    `${REPORT_CONFIG.courseTitle} · ${REPORT_CONFIG.teacherName}`,
    '',
    `Con **${tableRows.length}** de **${students.length}** estudiantes con actividad esta semana.`,
    '',
    '| Alumno | Intentos | PPM promedio | PPM máximo | Precisión | Minutos | XP | Sospechosos |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...rowsWrap(tableRows),
    '',
    '### Estudiantes sin actividad esta semana',
    ...(inactive.length ? inactive.map((n) => `- ${n}`) : ['- (ninguno)']),
    '',
  ].join('\n');
}

function rowsWrap(rows) {
  return rows.map((r) =>
    `| ${r.name} | ${r.n} | ${r.wpmAvg} | ${r.wpmMax} | ${r.accAvg}% | ${r.minutes} | ${r.xp} | ${r.suspicious} |`
  );
}

function studentReport(student, weekKey, range) {
  const week = student.attempts.filter((a) => inRange(a, range));
  if (week.length === 0) return null;

  const wpmAvg = num(avg(week.map((a) => a.netWpm)));
  const wpmMax = num(Math.max(...week.map((a) => Number(a.netWpm) || 0)));
  const accAvg = num(avg(week.map((a) => a.accuracy)));
  const minutes = num(sum(week.map((a) => a.durationSec)) / 60, 0);
  const xp = Math.round(sum(week.map((a) => Number(a.xpEarned) || 0)));
  const lessons = [...new Set(week.map((a) => a.lessonTitle).filter(Boolean))];

  return [
    `# 🖥️ Informe semanal de práctica — ${student.name}`,
    '',
    `**Semana:** ${weekKey} (${range.label})`,
    '',
    `¡Hola ${student.name}! Este es tu desempeño de la semana en ${REPORT_CONFIG.courseTitle}. ¡Sigue así! 🚀`,
    '',
    '## Resultados de la semana',
    '',
    '| Métrica | Valor |',
    '| --- | --- |',
    `| Ejercicios completados | ${week.length} |`,
    `| PPM promedio (neto) | ${wpmAvg} |`,
    `| Mejor PPM | ${wpmMax} |`,
    `| Precisión promedio | ${accAvg}% |`,
    `| Minutos de práctica | ${minutes} |`,
    `| Puntos de experiencia | ${xp} |`,
    '',
    '## Lecciones practicadas',
    '',
    ...(lessons.length ? lessons.map((l) => `- ${l}`) : ['- (sin lecciones registradas)']),
    '',
    `— Generado por Mecadactilo · ${REPORT_CONFIG.teacherName}`,
    '',
  ].join('\n');
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const weekKey = weekArg === 'NOW' ? isoWeekKey() : weekArg;
  const range = weekRange(weekKey);
  console.log(`📅 Semana ${weekKey}: ${range.label}`);

  const students = await loadAllStudents();
  console.log(`👥 ${students.length} estudiantes encontrados`);

  const outDir = join(REPORTS_DIR, weekKey);
  mkdirSync(outDir, { recursive: true });
  for (const f of readdirSync(outDir)) {
    if (f.endsWith('.md')) unlinkSync(join(outDir, f));
  }

  const dashboard = buildDashboard(students, weekKey, range);
  writeFileSync(join(outDir, 'dashboard-semanal.md'), dashboard);

  let count = 0;
  for (const s of students) {
    const md = studentReport(s, weekKey, range);
    if (!md) continue;
    writeFileSync(join(outDir, `informe-${slug(s.name)}.md`), md);
    count++;
  }

  console.log(`✅ Dashboard → exports/reportes/${weekKey}/dashboard-semanal.md`);
  console.log(`✅ ${count} informes individuales generados`);
}

main().catch((err) => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});