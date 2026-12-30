import express from 'express'
import 'dotenv/config'
import cors from 'cors'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import Database from 'better-sqlite3'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import multer from 'multer'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const db = new Database(path.join(__dirname, 'sonafix.sqlite'))
const PORT = Number(process.env.PORT || 3001)
const JWT_SECRET =
  process.env.SONAFIX_JWT_SECRET ||
  (() => {
    console.warn('[SonaFix] Warning: SONAFIX_JWT_SECRET is not set. Using development fallback secret.')
    return 'development-only-change-this-secret'
  })()

app.use(cors())
app.use(express.json({ limit: '2mb' }))
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))

const uploadsDir = path.join(__dirname, 'uploads')
fs.mkdirSync(uploadsDir, { recursive: true })

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename: (_req, file, cb) =>
      cb(null, `${randomUUID()}-${file.originalname.replace(/[^a-zA-Z0-9_.-]/g, '_')}`),
  }),
  limits: { fileSize: 20 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('audio/')) cb(null, true)
    else cb(new Error('Only image and audio files are allowed'))
  },
})

const aiRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI requests. Please wait a minute and try again.' },
})

db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS diagnosis_reports (
    id TEXT PRIMARY KEY,
    user_id INTEGER,
    appliance TEXT NOT NULL,
    title TEXT NOT NULL,
    confidence REAL,
    status TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS chat_conversations (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    title TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS appliances (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    category TEXT NOT NULL,
    brand TEXT,
    model TEXT,
    age TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS diagnosis_files (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    report_id TEXT,
    kind TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_name TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS maintenance_schedules (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    appliance_id TEXT NOT NULL,
    title TEXT NOT NULL,
    due_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'upcoming',
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (appliance_id) REFERENCES appliances(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    unread INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    user_id INTEGER,
    target_type TEXT NOT NULL,
    target_id TEXT,
    helpful INTEGER NOT NULL,
    comment TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`)

const reportConfidenceColumn = db
  .prepare('PRAGMA table_info(diagnosis_reports)')
  .all()
  .find((column) => column.name === 'confidence')

if (reportConfidenceColumn?.notnull) {
  db.pragma('foreign_keys = OFF')
  try {
    db.transaction(() => {
      db.exec(`
        DROP TABLE IF EXISTS diagnosis_reports_nullable;
        CREATE TABLE diagnosis_reports_nullable (
          id TEXT PRIMARY KEY,
          user_id INTEGER,
          appliance TEXT NOT NULL,
          title TEXT NOT NULL,
          confidence REAL,
          status TEXT NOT NULL,
          details TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        INSERT INTO diagnosis_reports_nullable
          (id, user_id, appliance, title, confidence, status, details, created_at)
        SELECT id, user_id, appliance, title, NULLIF(confidence, 0), status, details, created_at
        FROM diagnosis_reports;
        DROP TABLE diagnosis_reports;
        ALTER TABLE diagnosis_reports_nullable RENAME TO diagnosis_reports;
      `)
    })()
  } finally {
    db.pragma('foreign_keys = ON')
  }
}

const auth = (req, res, next) => {
  const token = req.headers.authorization?.replace('Bearer ', '')
  if (!token) return res.status(401).json({ error: 'Authentication required' })
  try {
    req.user = jwt.verify(token, JWT_SECRET)
    next()
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' })
  }
}

const getAiProviderConfig = () => {
  const explicitProvider = String(process.env.SONAFIX_AI_PROVIDER || '').trim().toLowerCase()
  const apiKey = String(process.env.SONAFIX_AI_API_KEY || '').trim()
  const apiUrl = String(
    process.env.SONAFIX_AI_API_URL || 'https://api.openai.com/v1/chat/completions'
  ).trim()
  const ollamaUrl = String(process.env.SONAFIX_OLLAMA_URL || 'http://127.0.0.1:11434')
    .trim()
    .replace(/\/$/, '')

  if (explicitProvider === 'ollama') {
    return {
      provider: 'ollama',
      ollamaUrl,
      model: String(process.env.SONAFIX_AI_MODEL || 'llama3.2').trim(),
      configured: Boolean(ollamaUrl),
      isGemini: false,
    }
  }

  if (apiKey) {
    const isGemini = apiUrl.includes('generativelanguage.googleapis.com')
    return {
      provider: isGemini ? 'gemini' : explicitProvider || 'openai-compatible',
      apiKey,
      apiUrl,
      model: String(process.env.SONAFIX_AI_MODEL || (isGemini ? 'gemini-3.5-flash-lite' : 'gpt-4o-mini')).trim(),
      configured: true,
      isGemini,
    }
  }

  return { provider: null, configured: false, isGemini: false }
}

const cleanDiagnosisText = (value) =>
  String(value)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .trim()

const parseDiagnosisResponse = (rawResponse) => {
  const json = String(rawResponse)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  const parsed = JSON.parse(json)

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof parsed.enoughEvidence !== 'boolean' ||
    !Array.isArray(parsed.causes) ||
    !Array.isArray(parsed.safeChecks)
  ) {
    throw new Error('AI response did not match the required diagnosis format.')
  }

  if (typeof parsed.summary !== 'string') {
    throw new Error('AI response did not include a diagnosis summary.')
  }
  const summary = cleanDiagnosisText(parsed.summary)
  if (!summary) throw new Error('AI response did not include a diagnosis summary.')

  const causes = parsed.causes.map((cause) => {
    const name = typeof cause?.name === 'string' ? cleanDiagnosisText(cause.name) : ''
    const check = typeof cause?.check === 'string' ? cleanDiagnosisText(cause.check) : ''
    if (
      !name ||
      !check ||
      typeof cause?.confidence !== 'number' ||
      !Number.isFinite(cause.confidence) ||
      cause.confidence < 0 ||
      cause.confidence > 100
    ) {
      throw new Error('AI response included an invalid possible cause.')
    }
    return { name, confidence: cause.confidence, check }
  })

  if (parsed.enoughEvidence && causes.length === 0) {
    throw new Error('AI response marked the assessment conclusive without a possible cause.')
  }

  const safeChecks = parsed.safeChecks.map((check) => {
    const text = typeof check === 'string' ? cleanDiagnosisText(check) : ''
    if (!text) throw new Error('AI response included an invalid safe check.')
    return text
  })

  return {
    summary,
    causes: causes.sort((a, b) => b.confidence - a.confidence),
    safeChecks,
    enoughEvidence: parsed.enoughEvidence,
  }
}

app.use(
  '/uploads',
  auth,
  (req, res, next) => {
    let decodedPath = ''
    try {
      decodedPath = decodeURIComponent(req.path).replace(/^\/+/, '')
    } catch {
      return res.status(400).end()
    }
    const resolved = path.resolve(uploadsDir, decodedPath)
    const relative = path.relative(uploadsDir, resolved)
    if (!decodedPath || relative.startsWith('..') || path.isAbsolute(relative)) {
      return res.status(403).end()
    }
    const owned = db
      .prepare('SELECT id FROM diagnosis_files WHERE file_name = ? AND user_id = ?')
      .get(decodedPath, req.user.id)
    if (!owned) return res.status(404).end()
    next()
  },
  express.static(uploadsDir)
)

app.post('/api/auth/register', (req, res) => {
  const { name, email, password } = req.body || {}
  if (
    !name?.trim() ||
    !/^\S+@\S+\.\S+$/.test(email || '') ||
    !/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(password || '')
  ) {
    return res.status(400).json({
      error:
        'Enter a name, valid email, and a password of at least 8 characters containing a letter and number.',
    })
  }
  const normalizedEmail = email.toLowerCase().trim()
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail)) {
    return res.status(409).json({ error: 'An account already exists for this email.' })
  }
  const result = db
    .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
    .run(name.trim(), normalizedEmail, bcrypt.hashSync(password, 12))

  db.prepare(
    'INSERT INTO notifications (id, user_id, title, message) VALUES (?, ?, ?, ?)'
  ).run(
    randomUUID(),
    result.lastInsertRowid,
    'Welcome to SonaFix',
    'Your account is ready. Record a 10s sample or open HomeBot for troubleshooting.'
  )

  const user = { id: result.lastInsertRowid, name: name.trim(), email: normalizedEmail }
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' })
  res.status(201).json({ token, user })
})

app.post('/api/auth/login', (req, res) => {
  const body = req.body || {}
  const email = body.email?.toLowerCase().trim()
  const user = email ? db.prepare('SELECT * FROM users WHERE email = ?').get(email) : null
  if (!user || !bcrypt.compareSync(body.password || '', user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' })
  }
  const safeUser = { id: user.id, name: user.name, email: user.email }
  const token = jwt.sign(safeUser, JWT_SECRET, { expiresIn: '7d' })
  res.json({ token, user: safeUser })
})

app.post('/api/auth/forgot-password', (_req, res) => {
  res.status(501).json({ error: 'Password recovery requires backend email configuration.' })
})

app.get('/api/auth/me', auth, (req, res) => {
  res.json({ user: { id: req.user.id, name: req.user.name, email: req.user.email } })
})

app.get('/api/reports', auth, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM diagnosis_reports WHERE user_id = ? ORDER BY created_at DESC, rowid DESC')
    .all(req.user.id)
  res.json(rows.map((row) => ({ ...row, details: JSON.parse(row.details) })))
})

app.post('/api/reports', auth, (req, res) => {
  const report = req.body || {}
  if (!report.appliance || !report.title || !report.status) {
    return res.status(400).json({ error: 'Invalid diagnosis report payload.' })
  }
  const reportId = String(report.id || randomUUID())
  const existing = db.prepare('SELECT user_id FROM diagnosis_reports WHERE id = ?').get(reportId)
  if (existing && existing.user_id !== req.user.id) {
    return res.status(403).json({ error: 'You do not have permission to modify this report.' })
  }

  const confidence =
    typeof report.confidence === 'number' &&
    Number.isFinite(report.confidence) &&
    report.confidence >= 0 &&
    report.confidence <= 100
      ? report.confidence
      : null
  const normalized = { ...report, id: reportId, confidence }
  db.prepare(
    `INSERT INTO diagnosis_reports (id, user_id, appliance, title, confidence, status, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       appliance = excluded.appliance,
       title = excluded.title,
       confidence = excluded.confidence,
       status = excluded.status,
       details = excluded.details`
  ).run(
    reportId,
    req.user.id,
    normalized.appliance,
    normalized.title,
    confidence,
    normalized.status,
    JSON.stringify(normalized)
  )
  res.status(201).json(normalized)
})

app.delete('/api/reports/:id', auth, (req, res) => {
  const files = db
    .prepare('SELECT file_name FROM diagnosis_files WHERE report_id = ? AND user_id = ?')
    .all(req.params.id, req.user.id)
  for (const file of files) {
    const filePath = path.join(uploadsDir, path.basename(file.file_name))
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
  }
  db.prepare('DELETE FROM diagnosis_files WHERE report_id = ? AND user_id = ?').run(
    req.params.id,
    req.user.id
  )
  db.prepare('DELETE FROM diagnosis_reports WHERE id = ? AND user_id = ?').run(
    req.params.id,
    req.user.id
  )
  res.status(204).end()
})

app.get('/api/appliances', auth, (req, res) => {
  res.json(
    db.prepare('SELECT * FROM appliances WHERE user_id = ? ORDER BY created_at DESC, rowid DESC').all(req.user.id)
  )
})

app.post('/api/appliances', auth, (req, res) => {
  const { category, brand = '', model = '', age = '', notes = '' } = req.body || {}
  if (!String(category || '').trim()) {
    return res.status(400).json({ error: 'Appliance category is required.' })
  }
  const id = randomUUID()
  db.prepare(
    'INSERT INTO appliances (id, user_id, category, brand, model, age, notes) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    req.user.id,
    category.trim(),
    String(brand).trim(),
    String(model).trim(),
    String(age).trim(),
    String(notes).trim()
  )
  res.status(201).json(db.prepare('SELECT * FROM appliances WHERE id = ?').get(id))
})

app.put('/api/appliances/:id', auth, (req, res) => {
  const existing = db
    .prepare('SELECT id FROM appliances WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id)
  if (!existing) return res.status(404).json({ error: 'Appliance not found.' })
  const { category, brand = '', model = '', age = '', notes = '' } = req.body || {}
  if (!String(category || '').trim()) {
    return res.status(400).json({ error: 'Appliance category is required.' })
  }
  db.prepare(
    'UPDATE appliances SET category = ?, brand = ?, model = ?, age = ?, notes = ? WHERE id = ? AND user_id = ?'
  ).run(
    String(category).trim(),
    String(brand).trim(),
    String(model).trim(),
    String(age).trim(),
    String(notes).trim(),
    req.params.id,
    req.user.id
  )
  res.json(db.prepare('SELECT * FROM appliances WHERE id = ?').get(req.params.id))
})

app.delete('/api/appliances/:id', auth, (req, res) => {
  db.prepare('DELETE FROM appliances WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id)
  res.status(204).end()
})

app.get('/api/maintenance', auth, (req, res) => {
  res.json(
    db
      .prepare(
        'SELECT m.*, a.category FROM maintenance_schedules m JOIN appliances a ON a.id = m.appliance_id WHERE m.user_id = ? ORDER BY m.due_date ASC'
      )
      .all(req.user.id)
  )
})

app.post('/api/maintenance', auth, (req, res) => {
  const { applianceId, title, dueDate, notes = '' } = req.body || {}
  const appliance = db
    .prepare('SELECT id, category FROM appliances WHERE id = ? AND user_id = ?')
    .get(applianceId, req.user.id)
  if (!appliance) return res.status(400).json({ error: 'Choose a valid appliance.' })
  if (!title?.trim() || !dueDate) {
    return res.status(400).json({ error: 'Title and due date are required.' })
  }
  const id = randomUUID()
  db.prepare(
    'INSERT INTO maintenance_schedules (id, user_id, appliance_id, title, due_date, notes) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, req.user.id, applianceId, title.trim(), dueDate, String(notes).trim())

  db.prepare(
    'INSERT INTO notifications (id, user_id, title, message) VALUES (?, ?, ?, ?)'
  ).run(
    randomUUID(),
    req.user.id,
    `Maintenance Scheduled: ${appliance.category}`,
    `${title.trim()} is due on ${dueDate}.`
  )

  res.status(201).json(db.prepare('SELECT * FROM maintenance_schedules WHERE id = ?').get(id))
})

app.patch('/api/maintenance/:id', auth, (req, res) => {
  const existing = db
    .prepare('SELECT id FROM maintenance_schedules WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id)
  if (!existing) return res.status(404).json({ error: 'Reminder not found.' })
  db.prepare('UPDATE maintenance_schedules SET status = ? WHERE id = ? AND user_id = ?').run(
    String(req.body?.status || 'upcoming'),
    req.params.id,
    req.user.id
  )
  res.json(db.prepare('SELECT * FROM maintenance_schedules WHERE id = ?').get(req.params.id))
})

app.get('/api/notifications', auth, (req, res) => {
  res.json(
    db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC')
      .all(req.user.id)
  )
})

app.patch('/api/notifications/:id/read', auth, (req, res) => {
  db.prepare('UPDATE notifications SET unread = 0 WHERE id = ? AND user_id = ?').run(
    req.params.id,
    req.user.id
  )
  res.status(204).end()
})

app.post('/api/feedback', auth, (req, res) => {
  const { targetType, targetId = null, helpful, comment = '' } = req.body || {}
  if (!targetType || typeof helpful !== 'boolean') {
    return res.status(400).json({ error: 'Invalid feedback.' })
  }
  const id = randomUUID()
  db.prepare(
    'INSERT INTO feedback (id, user_id, target_type, target_id, helpful, comment) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, req.user.id, targetType, targetId, helpful ? 1 : 0, String(comment).slice(0, 2000))
  res.status(201).json({ id })
})

app.post(
  '/api/diagnosis/upload',
  auth,
  upload.fields([
    { name: 'audio', maxCount: 1 },
    { name: 'images', maxCount: 4 },
  ]),
  (req, res) => {
    const files = req.files || {}
    const saved = []
    for (const kind of ['audio', 'images']) {
      for (const file of files[kind] || []) {
        const id = randomUUID()
        db.prepare(
          `INSERT INTO diagnosis_files (id, user_id, report_id, kind, original_name, mime_type, file_name, size_bytes)
           VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`
        ).run(
          id,
          req.user.id,
          kind === 'audio' ? 'audio' : 'image',
          file.originalname,
          file.mimetype,
          file.filename,
          file.size
        )
        saved.push({
          id,
          kind: kind === 'audio' ? 'audio' : 'image',
          name: file.originalname,
          url: `/uploads/${file.filename}`,
          mimeType: file.mimetype,
          size: file.size,
        })
      }
    }
    res.status(201).json({ files: saved })
  }
)

app.post('/api/diagnosis/analyse', auth, aiRateLimit, async (req, res) => {
  const body = req.body || {}
  const appliance = String(body.appliance || 'Other household appliance')
  const brand = String(body.brand || '')
  const model = String(body.model || '')
  const age = String(body.age || '')
  const description = String(body.description || '')
  const started = String(body.started || '')
  const intermittent = String(body.intermittent || '')
  const audioFileIds = Array.isArray(body.audioFileIds) ? body.audioFileIds.map(String) : []
  const imageFileIds = Array.isArray(body.imageFileIds) ? body.imageFileIds.map(String) : []

  const reportId = randomUUID()
  const audio = audioFileIds.length
    ? db
        .prepare(
          `SELECT * FROM diagnosis_files WHERE user_id = ? AND kind = 'audio' AND id IN (${audioFileIds
            .map(() => '?')
            .join(',')})`
        )
        .all(req.user.id, ...audioFileIds)
    : []
  const images = imageFileIds.length
    ? db
        .prepare(
          `SELECT * FROM diagnosis_files WHERE user_id = ? AND kind = 'image' AND id IN (${imageFileIds
            .map(() => '?')
            .join(',')})`
        )
        .all(req.user.id, ...imageFileIds)
    : []

  const retryMessage =
    'Inconclusive. Please record again closer to the appliance, with the microphone unobstructed while the appliance is running.'
  let audioObservations = audio.length ? retryMessage : 'No audio recording supplied.'
  let imageObservations = images.length ? 'Image upload stored.' : 'No image supplied.'
  let status = 'Inconclusive'
  let diagnosisAnalysis = null
  let rawAiFindings = null
  let aiError = null

  const aiCfg = getAiProviderConfig()

  if (aiCfg.configured && (images.length > 0 || (aiCfg.isGemini && audio.length > 0))) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 35000)

    try {
      const prompt = [
        `Analyse this household-appliance submission for SonaFix.`,
        `Appliance: ${appliance} (brand: ${brand || 'unknown'}, model: ${model || 'unknown'}, age: ${age || 'unknown'}).`,
        `Reported symptoms: ${description || 'none provided'}.`,
        `Audio attached: ${audio.length} file(s). Images attached: ${images.length} file(s).`,
        'Return only a JSON object with this shape: {"summary": string, "causes": [{"name": string, "confidence": number, "check": string}], "safeChecks": [string], "enoughEvidence": boolean}.',
        'Give each possible cause its own numeric confidence from 0 to 100. Use low confidence when audio is noisy, short, or ambiguous.',
        'When audio is attached, distinguish a recognizable appliance operating sound from proof of a malfunction. Do not require an unmistakable fault sound: if a sound attributable to the selected appliance is audible, enoughEvidence may be true for cautious preliminary causes even when the fault is uncertain. Set enoughEvidence to false only when the audio is unusable, mostly silence or background noise, or no appliance-generated sound can be distinguished. The selected appliance is context, not proof; do not infer a sound from it. If no cause is supportable, do not invent one.',
        'Suggest only safe external checks. Never tell the user to open electrical panels or attempt internal repairs. Keep the summary concise and do not include Markdown.',
      ].join(' ')

      if (aiCfg.isGemini) {
        const parts = [{ text: prompt }]

        for (const file of images.slice(0, 2)) {
          const data = fs.readFileSync(path.join(uploadsDir, path.basename(file.file_name)))
          parts.push({
            inlineData: {
              mimeType: file.mime_type.split(';')[0].trim(),
              data: data.toString('base64'),
            },
          })
        }

        for (const file of audio.slice(0, 1)) {
          const data = fs.readFileSync(path.join(uploadsDir, path.basename(file.file_name)))
          const mimeType = file.mime_type.split(';')[0].trim().toLowerCase()
          parts.push({
            inlineData: {
              mimeType,
              data: data.toString('base64'),
            },
          })
        }

        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          aiCfg.model
        )}:generateContent`

        const response = await fetch(geminiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': aiCfg.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [
                {
                  text: 'You are a careful household appliance triage assistant. Give clear, practical preliminary observations from the provided audio/images and always emphasize safety and technician verification.',
                },
              ],
            },
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
          }),
          signal: controller.signal,
        })

        const data = await response.json().catch(() => ({}))
        if (!response.ok) {
          throw new Error(data?.error?.message || `Gemini HTTP ${response.status}`)
        }
        rawAiFindings =
          data?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text)
            .filter(Boolean)
            .join('\n')
            .trim() || null
      } else if (aiCfg.provider === 'ollama' && images.length > 0) {
        const base64Images = images.slice(0, 2).map((file) =>
          fs.readFileSync(path.join(uploadsDir, path.basename(file.file_name))).toString('base64')
        )
        const response = await fetch(`${aiCfg.ollamaUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: aiCfg.model,
            messages: [
              {
                role: 'system',
                content:
                  'You are a cautious appliance-inspection assistant. Return visible observations, possible issues, and safe next steps.',
              },
              { role: 'user', content: prompt, images: base64Images },
            ],
            stream: false,
            format: 'json',
          }),
          signal: controller.signal,
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data?.error || `Ollama HTTP ${response.status}`)
        rawAiFindings = data.message?.content?.trim() || null
      } else if (images.length > 0) {
        const imageData = images.slice(0, 2).map((file) => {
          const data = fs.readFileSync(path.join(uploadsDir, path.basename(file.file_name)))
          return `data:${file.mime_type.split(';')[0]};base64,${data.toString('base64')}`
        })
        const content = [{ type: 'text', text: prompt }]
        for (const image of imageData) content.push({ type: 'image_url', image_url: { url: image } })
        const response = await fetch(aiCfg.apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aiCfg.apiKey}`,
          },
          body: JSON.stringify({
            model: aiCfg.model,
            messages: [
              {
                role: 'system',
                content:
                  'You are a cautious appliance-inspection assistant. Return visible observations, possible issues, and safe next steps.',
              },
              { role: 'user', content },
            ],
            temperature: 0.2,
            response_format: { type: 'json_object' },
          }),
          signal: controller.signal,
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) {
          throw new Error(data?.error?.message || `AI HTTP ${response.status}`)
        }
        rawAiFindings = data.choices?.[0]?.message?.content?.trim() || null
      }

      if (!rawAiFindings) throw new Error('AI provider returned an empty diagnosis response.')
      diagnosisAnalysis = parseDiagnosisResponse(rawAiFindings)
    } catch (err) {
      aiError = err instanceof Error ? err.message : 'AI analysis failed'
      console.error('[SonaFix Diagnosis AI Error]', aiError)
    } finally {
      clearTimeout(timeout)
    }
  }

  const enoughEvidence = diagnosisAnalysis?.enoughEvidence === true
  const causes = enoughEvidence ? diagnosisAnalysis.causes : []
  const safeChecks = enoughEvidence ? diagnosisAnalysis.safeChecks : []
  const summary = enoughEvidence ? diagnosisAnalysis.summary : retryMessage
  const confidence = enoughEvidence ? causes[0]?.confidence ?? null : null
  status = enoughEvidence ? 'Preliminary AI Observations Ready' : 'Inconclusive'
  audioObservations = audio.length ? summary : 'No audio recording supplied.'
  imageObservations = images.length
    ? enoughEvidence
      ? summary
      : retryMessage
    : 'No image supplied.'

  const details = {
    id: reportId,
    appliance,
    brand,
    model,
    age,
    description,
    started,
    intermittent,
    title: status,
    confidence,
    status: 'attention',
    date: new Date().toISOString(),
    audioUrl: audio[0] ? `/uploads/${audio[0].file_name}` : undefined,
    imageUrls: images.map((img) => `/uploads/${img.file_name}`),
    summary,
    causes,
    safeChecks,
    enoughEvidence,
    audioObservations,
    imageObservations,
    aiFindings: enoughEvidence ? summary : null,
  }

  db.prepare(
    'INSERT INTO diagnosis_reports (id, user_id, appliance, title, confidence, status, details) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(reportId, req.user.id, appliance, status, confidence, 'attention', JSON.stringify(details))

  for (const fileId of [...audioFileIds, ...imageFileIds]) {
    db.prepare('UPDATE diagnosis_files SET report_id = ? WHERE id = ? AND user_id = ?').run(
      reportId,
      fileId,
      req.user.id
    )
  }

  db.prepare(
    'INSERT INTO notifications (id, user_id, title, message) VALUES (?, ?, ?, ?)'
  ).run(
    randomUUID(),
    req.user.id,
    `Report Ready: ${appliance}`,
    `${status}. Review observations or export PDF.`
  )

  res.status(201).json(details)
})

app.post('/api/chat/conversations', auth, (req, res) => {
  const id = randomUUID()
  const title = String(req.body?.title || 'New conversation').trim().slice(0, 80) || 'New conversation'
  db.prepare('INSERT INTO chat_conversations (id, user_id, title) VALUES (?, ?, ?)').run(
    id,
    req.user.id,
    title
  )
  res.status(201).json({ id, title })
})

app.post('/api/chat/messages', auth, (req, res) => {
  const { conversationId, role, content } = req.body || {}
  if (!conversationId || !['user', 'assistant'].includes(role) || !String(content || '').trim()) {
    return res.status(400).json({ error: 'Valid conversationId, role, and content are required.' })
  }
  const conv = db
    .prepare('SELECT id FROM chat_conversations WHERE id = ? AND user_id = ?')
    .get(conversationId, req.user.id)
  if (!conv) return res.status(404).json({ error: 'Conversation not found.' })
  const id = randomUUID()
  db.prepare('INSERT INTO chat_messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)').run(
    id,
    conversationId,
    role,
    String(content)
  )
  res.status(201).json({ id })
})

app.get('/api/chat/conversations', auth, (req, res) => {
  const conversations = db
    .prepare('SELECT * FROM chat_conversations WHERE user_id = ? ORDER BY created_at DESC, rowid DESC')
    .all(req.user.id)
  res.json(
    conversations.map((conversation) => ({
      ...conversation,
      messages: db
        .prepare(
          'SELECT role, content, created_at FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC'
        )
        .all(conversation.id),
    }))
  )
})

app.delete('/api/chat/conversations/:id', auth, (req, res) => {
  db.prepare('DELETE FROM chat_conversations WHERE id = ? AND user_id = ?').run(
    req.params.id,
    req.user.id
  )
  res.status(204).end()
})

const languageNames = {
  en: 'English',
  kn: 'Kannada',
  hi: 'Hindi',
  ta: 'Tamil',
  te: 'Telugu',
  ml: 'Malayalam',
  bn: 'Bengali',
  mr: 'Marathi',
}

app.get('/api/chat/status', async (_req, res) => {
  const cfg = getAiProviderConfig()
  if (!cfg.configured) {
    return res.json({ connected: false, mode: 'unconfigured', provider: null })
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)

  try {
    if (cfg.provider === 'ollama') {
      const probe = await fetch(`${cfg.ollamaUrl}/api/tags`, { signal: controller.signal })
      if (!probe.ok) {
        return res.json({ connected: false, mode: 'unavailable', provider: 'ollama' })
      }
      const tags = await probe.json().catch(() => ({}))
      const models = Array.isArray(tags?.models) ? tags.models.map((m) => m.name) : []
      return res.json({
        connected: true,
        mode: 'ai',
        provider: 'ollama',
        model: cfg.model,
        modelInstalled: models.some((m) => m === cfg.model || m.startsWith(`${cfg.model}:`)),
      })
    }

    if (cfg.isGemini) {
      const probe = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}`,
        {
          headers: { 'x-goog-api-key': cfg.apiKey },
          signal: controller.signal,
        }
      )
      if (probe.status === 400 || probe.status === 401 || probe.status === 403) {
        return res.json({ connected: false, mode: 'invalid-key', provider: 'gemini' })
      }
      if (probe.status === 429) {
        return res.json({ connected: false, mode: 'rate-limited', provider: 'gemini' })
      }
      if (probe.ok) {
        return res.json({ connected: true, mode: 'ai', provider: 'gemini', model: cfg.model })
      }
      return res.json({ connected: false, mode: 'unavailable', provider: 'gemini' })
    }

    const modelsUrl = cfg.apiUrl.replace(/\/chat\/completions\/?$/, '/models')
    const probe = await fetch(modelsUrl, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: controller.signal,
    })

    if (probe.status === 401 || probe.status === 403) {
      return res.json({ connected: false, mode: 'invalid-key', provider: cfg.provider })
    }
    if (probe.status === 429) {
      return res.json({ connected: false, mode: 'rate-limited', provider: cfg.provider })
    }
    if (probe.ok || probe.status === 404 || probe.status === 405) {
      return res.json({ connected: true, mode: 'ai', provider: cfg.provider, model: cfg.model })
    }
    return res.json({ connected: false, mode: 'unavailable', provider: cfg.provider })
  } catch {
    return res.json({ connected: false, mode: 'unavailable', provider: cfg.provider })
  } finally {
    clearTimeout(timeout)
  }
})

app.post('/api/chat', aiRateLimit, async (req, res) => {
  const { message, history = [], language = 'en', appliance = '', conversationId } = req.body || {}
  const trimmedMessage = String(message || '').trim()
  if (!trimmedMessage) return res.status(400).json({ error: 'Message is required.' })

  const cfg = getAiProviderConfig()
  if (!cfg.configured) {
    return res.status(503).json({
      mode: 'unconfigured',
      error:
        'No AI provider is configured. Add SONAFIX_AI_API_KEY or start Ollama and set SONAFIX_AI_PROVIDER=ollama.',
    })
  }

  let chatUser = null
  const chatToken = req.headers.authorization?.replace('Bearer ', '')
  if (chatToken) {
    try {
      chatUser = jwt.verify(chatToken, JWT_SECRET)
    } catch {
      chatUser = null
    }
  }

  if (chatUser && conversationId) {
    const existing = db
      .prepare('SELECT user_id FROM chat_conversations WHERE id = ?')
      .get(conversationId)
    if (existing && existing.user_id !== chatUser.id) {
      return res.status(403).json({ error: 'Conversation does not belong to this user.' })
    }
  }

  const systemPrompt = `You are HomeBot, a genuine general-purpose conversational AI assistant for SonaFix with specialised household-appliance knowledge.
Answer the actual user request accurately and naturally across all normal topics, including general knowledge, education, mathematics, science, programming, history, geography, writing, translation, technology, everyday conversation, and household appliances.
Always answer in ${languageNames[language] || 'English'}, even if the user asks in another language.
Use the full conversation history. Remember names and earlier topics. If the user returns to an earlier appliance issue, resume that context and do not restart the topic.
For appliance faults, ask progressive, relevant follow-up questions and provide safe, non-invasive guidance. Never claim confirmation from insufficient information. Avoid disassembly or unsafe electrical repair.
For medical, legal or financial topics, provide general information and suggest qualified professional help where appropriate.
Do not invent facts, current prices, references or diagnoses. State uncertainty when information is not known.
Appliance context: ${appliance || 'not specified'}.
Conversation ID: ${conversationId || 'new'}.`

  const safeHistory = Array.isArray(history) ? history : []
  const messages = [
    { role: 'system', content: systemPrompt },
    ...safeHistory.slice(-24).map((item) => ({
      role: item.role === 'assistant' ? 'assistant' : 'user',
      content: String(item.text || item.content || ''),
    })),
    { role: 'user', content: trimmedMessage },
  ]

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)

  try {
    let reply = ''
    if (cfg.provider === 'ollama') {
      const response = await fetch(`${cfg.ollamaUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, messages, stream: false }),
        signal: controller.signal,
      })
      if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`)
      const data = await response.json()
      reply = String(data.message?.content || '').trim()
      if (!reply) throw new Error('Ollama returned an empty response')
    } else if (cfg.isGemini) {
      const geminiContents = [
        ...safeHistory.slice(-24).map((item) => ({
          role: item.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(item.text || item.content || '') }],
        })),
        { role: 'user', parts: [{ text: trimmedMessage }] },
      ]
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cfg.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: geminiContents,
            generationConfig: { temperature: 0.3 },
          }),
          signal: controller.signal,
        }
      )
      const data = await response.json().catch(() => ({}))
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        return res.status(502).json({
          mode: 'invalid-key',
          error: data?.error?.message || 'The configured Gemini API key was rejected.',
        })
      }
      if (response.status === 429) {
        return res.status(429).json({
          mode: 'rate-limited',
          error: 'Gemini rate limit reached. Please wait and try again.',
        })
      }
      if (!response.ok) throw new Error(data?.error?.message || `Gemini returned HTTP ${response.status}`)
      reply =
        data?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text)
          .filter(Boolean)
          .join('\n')
          .trim() || ''
      if (!reply) throw new Error('Gemini returned an empty response')
    } else {
      const response = await fetch(cfg.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({ model: cfg.model, messages, temperature: 0.3 }),
        signal: controller.signal,
      })
      if (response.status === 401 || response.status === 403) {
        return res.status(502).json({
          mode: 'invalid-key',
          error: 'The configured API key was rejected by the AI provider.',
        })
      }
      if (response.status === 429) {
        return res.status(429).json({
          mode: 'rate-limited',
          error: 'The AI provider rate limit was reached. Please wait and try again.',
        })
      }
      if (!response.ok) throw new Error(`AI provider returned HTTP ${response.status}`)
      const data = await response.json()
      reply = String(data.choices?.[0]?.message?.content || '').trim()
      if (!reply) throw new Error('AI provider returned an empty response')
    }

    if (chatUser && conversationId) {
      const existing = db
        .prepare('SELECT id, title FROM chat_conversations WHERE id = ? AND user_id = ?')
        .get(conversationId, chatUser.id)
      const autoTitle =
        trimmedMessage.slice(0, 50) + (trimmedMessage.length > 50 ? '...' : '')
      if (!existing) {
        db.prepare('INSERT INTO chat_conversations (id, user_id, title) VALUES (?, ?, ?)').run(
          conversationId,
          chatUser.id,
          autoTitle
        )
      } else if (!existing.title || existing.title === 'New conversation' || existing.title === 'SonaFix conversation') {
        db.prepare('UPDATE chat_conversations SET title = ? WHERE id = ?').run(
          autoTitle,
          conversationId
        )
      }
      db.prepare(
        'INSERT INTO chat_messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)'
      ).run(randomUUID(), conversationId, 'user', trimmedMessage)
      db.prepare(
        'INSERT INTO chat_messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)'
      ).run(randomUUID(), conversationId, 'assistant', reply)
    }

    return res.json({ mode: 'ai', reply })
  } catch (error) {
    return res.status(502).json({
      mode: 'unavailable',
      error: error instanceof Error ? error.message : 'The configured AI provider is unavailable.',
    })
  } finally {
    clearTimeout(timeout)
  }
})

// Serve production Vite build when available
const distDir = path.join(__dirname, 'dist')
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir))
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next()
    res.sendFile(path.join(distDir, 'index.html'))
  })
}

// JSON error handler for Multer / malformed JSON / unexpected errors
app.use((err, _req, res, _next) => {
  console.error('[SonaFix API Error]', err)
  const status = err.status || (err.name === 'MulterError' ? 400 : 500)
  res.status(status).json({ error: err.message || 'Internal server error.' })
})

app.listen(PORT, () => console.log(`SonaFix API listening on port ${PORT}`))