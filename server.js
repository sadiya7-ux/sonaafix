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
const JWT_SECRET = process.env.SONAFIX_JWT_SECRET || 'development-only-change-this-secret'

app.use(cors())
app.use(express.json({ limit: '2mb' }))
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))

const uploadsDir = path.join(__dirname, 'uploads')
fs.mkdirSync(uploadsDir, { recursive: true })

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename: (_req, file, cb) => cb(null, `${randomUUID()}-${file.originalname.replace(/[^a-zA-Z0-9_.-]/g, '_')}`),
  }),
  limits: { fileSize: 20 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('audio/')) cb(null, true)
    else cb(new Error('Only image and audio files are allowed'))
  },
})
const aiRateLimit = rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false })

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
    confidence INTEGER NOT NULL,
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

app.use('/uploads', auth, (req, res, next) => {
  const relative = path.relative(uploadsDir, path.resolve(uploadsDir, req.path.replace(/^\/+/, '')))
  if (relative.startsWith('..')) return res.status(403).end()
  const fileName = req.path.replace(/^\/+/, '')
  const owned = db.prepare('SELECT id FROM diagnosis_files WHERE file_name = ? AND user_id = ?').get(fileName, req.user.id)
  if (!owned) return res.status(404).end()
  next()
}, express.static(uploadsDir))

app.post('/api/auth/register', (req, res) => {
  const { name, email, password } = req.body
  if (!name?.trim() || !/^\S+@\S+\.\S+$/.test(email || '') || !/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(password || '')) {
    return res.status(400).json({ error: 'Enter a name, valid email, and a password of at least 8 characters containing a letter and number.' })
  }
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase().trim())) {
    return res.status(409).json({ error: 'An account already exists for this email.' })
  }
  const result = db.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)').run(
    name.trim(), email.toLowerCase().trim(), bcrypt.hashSync(password, 12),
  )
  const token = jwt.sign({ id: result.lastInsertRowid, name: name.trim(), email: email.toLowerCase().trim() }, JWT_SECRET, { expiresIn: '7d' })
  res.status(201).json({ token, user: { id: result.lastInsertRowid, name: name.trim(), email: email.toLowerCase().trim() } })
})

app.post('/api/auth/login', (req, res) => {
  const email = req.body.email?.toLowerCase().trim()
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email)
  if (!user || !bcrypt.compareSync(req.body.password || '', user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' })
  }
  const token = jwt.sign({ id: user.id, name: user.name, email: user.email }, JWT_SECRET, { expiresIn: '7d' })
  res.json({ token, user: { id: user.id, name: user.name, email: user.email } })
})

app.post('/api/auth/forgot-password', (req, res) => {
  res.status(501).json({ error: 'Password recovery requires backend email configuration.' })
})

app.get('/api/auth/me', auth, (req, res) => {
  res.json({ user: { id: req.user.id, name: req.user.name, email: req.user.email } })
})

app.get('/api/reports', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM diagnosis_reports WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id)
  res.json(rows.map((row) => ({ ...row, details: JSON.parse(row.details) })))
})

app.post('/api/reports', auth, (req, res) => {
  const report = req.body
  db.prepare('INSERT OR REPLACE INTO diagnosis_reports (id, user_id, appliance, title, confidence, status, details) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    report.id, req.user.id, report.appliance, report.title, typeof report.confidence === 'number' ? report.confidence : 0, report.status, JSON.stringify(report),
  )
  res.status(201).json(report)
})

app.delete('/api/reports/:id', auth, (req, res) => {
  db.prepare('DELETE FROM diagnosis_reports WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id)
  res.status(204).end()
})

app.get('/api/appliances', auth, (req, res) => {
  res.json(db.prepare('SELECT * FROM appliances WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id))
})

app.post('/api/appliances', auth, (req, res) => {
  const { category, brand = '', model = '', age = '', notes = '' } = req.body
  if (!String(category || '').trim()) return res.status(400).json({ error: 'Appliance category is required.' })
  const id = randomUUID()
  db.prepare('INSERT INTO appliances (id, user_id, category, brand, model, age, notes) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id, req.user.id, category.trim(), String(brand).trim(), String(model).trim(), String(age).trim(), String(notes).trim(),
  )
  res.status(201).json(db.prepare('SELECT * FROM appliances WHERE id = ?').get(id))
})

app.put('/api/appliances/:id', auth, (req, res) => {
  const existing = db.prepare('SELECT id FROM appliances WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id)
  if (!existing) return res.status(404).json({ error: 'Appliance not found.' })
  const { category, brand = '', model = '', age = '', notes = '' } = req.body
  db.prepare('UPDATE appliances SET category = ?, brand = ?, model = ?, age = ?, notes = ? WHERE id = ? AND user_id = ?').run(
    String(category).trim(), String(brand).trim(), String(model).trim(), String(age).trim(), String(notes).trim(), req.params.id, req.user.id,
  )
  res.json(db.prepare('SELECT * FROM appliances WHERE id = ?').get(req.params.id))
})

app.delete('/api/appliances/:id', auth, (req, res) => {
  db.prepare('DELETE FROM appliances WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id)
  res.status(204).end()
})

app.get('/api/maintenance', auth, (req, res) => {
  res.json(db.prepare('SELECT m.*, a.category FROM maintenance_schedules m JOIN appliances a ON a.id = m.appliance_id WHERE m.user_id = ? ORDER BY m.due_date ASC').all(req.user.id))
})

app.post('/api/maintenance', auth, (req, res) => {
  const { applianceId, title, dueDate, notes = '' } = req.body
  const appliance = db.prepare('SELECT id FROM appliances WHERE id = ? AND user_id = ?').get(applianceId, req.user.id)
  if (!appliance) return res.status(400).json({ error: 'Choose a valid appliance.' })
  if (!title?.trim() || !dueDate) return res.status(400).json({ error: 'Title and due date are required.' })
  const id = randomUUID()
  db.prepare('INSERT INTO maintenance_schedules (id, user_id, appliance_id, title, due_date, notes) VALUES (?, ?, ?, ?, ?, ?)').run(
    id, req.user.id, applianceId, title.trim(), dueDate, String(notes).trim(),
  )
  res.status(201).json(db.prepare('SELECT * FROM maintenance_schedules WHERE id = ?').get(id))
})

app.patch('/api/maintenance/:id', auth, (req, res) => {
  const existing = db.prepare('SELECT id FROM maintenance_schedules WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id)
  if (!existing) return res.status(404).json({ error: 'Reminder not found.' })
  db.prepare('UPDATE maintenance_schedules SET status = ? WHERE id = ? AND user_id = ?').run(String(req.body.status || 'upcoming'), req.params.id, req.user.id)
  res.json(db.prepare('SELECT * FROM maintenance_schedules WHERE id = ?').get(req.params.id))
})

app.get('/api/notifications', auth, (req, res) => {
  res.json(db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id))
})

app.patch('/api/notifications/:id/read', auth, (req, res) => {
  db.prepare('UPDATE notifications SET unread = 0 WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id)
  res.status(204).end()
})

app.post('/api/feedback', auth, (req, res) => {
  const { targetType, targetId = null, helpful, comment = '' } = req.body
  if (!targetType || typeof helpful !== 'boolean') return res.status(400).json({ error: 'Invalid feedback.' })
  const id = randomUUID()
  db.prepare('INSERT INTO feedback (id, user_id, target_type, target_id, helpful, comment) VALUES (?, ?, ?, ?, ?, ?)').run(
    id, req.user.id, targetType, targetId, helpful ? 1 : 0, String(comment).slice(0, 2000),
  )
  res.status(201).json({ id })
})

app.post('/api/diagnosis/upload', auth, upload.fields([
  { name: 'audio', maxCount: 1 },
  { name: 'images', maxCount: 4 },
]), (req, res) => {
  const files = req.files || {}
  const saved = []
  for (const kind of ['audio', 'images']) {
    for (const file of files[kind] || []) {
      const id = randomUUID()
      db.prepare(`
        INSERT INTO diagnosis_files (id, user_id, report_id, kind, original_name, mime_type, file_name, size_bytes)
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?)
      `).run(id, req.user.id, kind === 'audio' ? 'audio' : 'image', file.originalname, file.mimetype, file.filename, file.size)
      saved.push({ id, kind: kind === 'audio' ? 'audio' : 'image', name: file.originalname, url: `/uploads/${file.filename}`, mimeType: file.mimetype, size: file.size })
    }
  }
  res.status(201).json({ files: saved })
})

app.post('/api/diagnosis/analyse', auth, aiRateLimit, async (req, res) => {
  const { appliance = 'Other household appliance', brand = '', model = '', age = '', description = '', started = '', intermittent = '', audioFileIds = [], imageFileIds = [] } = req.body
  const reportId = randomUUID()
  const audio = audioFileIds.length
    ? db.prepare(`SELECT * FROM diagnosis_files WHERE user_id = ? AND kind = 'audio' AND id IN (${audioFileIds.map(() => '?').join(',')})`).all(req.user.id, ...audioFileIds)
    : []
  const images = imageFileIds.length
    ? db.prepare(`SELECT * FROM diagnosis_files WHERE user_id = ? AND kind = 'image' AND id IN (${imageFileIds.map(() => '?').join(',')})`).all(req.user.id, ...imageFileIds)
    : []

  const hasProvider = Boolean(process.env.SONAFIX_AI_API_KEY)
  let observations = 'No genuine audio model or analysis pipeline is currently connected.'
  let status = 'Unable to Determine'

  if (audio.length) {
    observations = `One valid audio file was uploaded (${audio[0].mime_type}, ${audio[0].size_bytes} bytes). No trained sound-classification or frequency-analysis model is currently connected, so this result is not based on verified sound measurements.`
  }

  let aiFindings = null
  if (hasProvider && (audio.length || images.length)) {
    try {
      const imageData = images.slice(0, 2).map((file) => {
        const filePath = path.join(uploadsDir, file.file_name)
        const data = fs.readFileSync(filePath)
        return `data:${file.mime_type};base64,${data.toString('base64')}`
      })
      const prompt = `Analyse this household-appliance diagnosis submission. Appliance: ${appliance}; brand: ${brand || 'unknown'}; model: ${model || 'unknown'}; age: ${age || 'unknown'}; problem: ${description || 'not supplied'}; started: ${started || 'unknown'}; intermittent: ${intermittent || 'unknown'}; audio files: ${audio.length}; image files: ${images.length}. Clearly distinguish confirmed observations from possibilities. Do not diagnose an internal fault from an external photograph. Audio observations may only be used if a sound measurement is supplied; none is supplied here.`
      const content = [{ type: 'text', text: prompt }]
      for (const image of imageData) content.push({ type: 'image_url', image_url: { url: image } })
      const aiUrl = process.env.SONAFIX_AI_API_URL || 'https://api.openai.com/v1/chat/completions'
      const response = await fetch(aiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.SONAFIX_AI_API_KEY}` },
        body: JSON.stringify({
          model: process.env.SONAFIX_AI_MODEL || 'gpt-4o-mini',
          messages: [{ role: 'system', content: 'You are a cautious appliance-inspection assistant. Return plain text with visible observations, possible issues, uncertainty and safe next steps.' }, { role: 'user', content }],
          temperature: 0.2,
        }),
      })
      if (response.ok) {
        const data = await response.json()
        aiFindings = data.choices?.[0]?.message?.content || null
        if (aiFindings) status = 'Further Observation Recommended'
      }
    } catch {
      aiFindings = null
    }
  }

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
    confidence: 0,
    status: 'attention',
    date: new Date().toISOString(),
    audioObservations: observations,
    imageObservations: aiFindings || (images.length ? 'Image upload stored, but a configured vision model did not return findings.' : 'No image supplied.'),
    aiFindings,
  }
  db.prepare('INSERT INTO diagnosis_reports (id, user_id, appliance, title, confidence, status, details) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    reportId, req.user.id, appliance, status, 0, 'attention', JSON.stringify(details),
  )
  for (const fileId of [...audioFileIds, ...imageFileIds]) {
    db.prepare('UPDATE diagnosis_files SET report_id = ? WHERE id = ? AND user_id = ?').run(reportId, fileId, req.user.id)
  }
  res.status(201).json(details)
})

app.post('/api/chat/conversations', auth, (req, res) => {
  const id = randomUUID()
  db.prepare('INSERT INTO chat_conversations (id, user_id, title) VALUES (?, ?, ?)').run(id, req.user.id, req.body.title || 'New conversation')
  res.status(201).json({ id })
})

app.post('/api/chat/messages', auth, (req, res) => {
  const { conversationId, role, content } = req.body
  const id = randomUUID()
  db.prepare('INSERT INTO chat_messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)').run(id, conversationId, role, content)
  res.status(201).json({ id })
})

app.get('/api/chat/conversations', auth, (req, res) => {
  const conversations = db.prepare('SELECT * FROM chat_conversations WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id)
  res.json(conversations.map((conversation) => ({
    ...conversation,
    messages: db.prepare('SELECT role, content, created_at FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC').all(conversation.id),
  })))
})

app.delete('/api/chat/conversations/:id', auth, (req, res) => {
  db.prepare('DELETE FROM chat_conversations WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id)
  res.status(204).end()
})

const languageNames = {
  en: 'English', kn: 'Kannada', hi: 'Hindi', ta: 'Tamil', te: 'Telugu',
  ml: 'Malayalam', bn: 'Bengali', mr: 'Marathi',
}

const demoChat = (message, language, history, appliance) => {
  const text = String(message || '').toLowerCase()
  const prior = history.map((item) => String(item.text || '').toLowerCase()).join(' ')
  const inLanguage = (answers) => answers[language] || answers.en
  if (/artificial intelligence|a\.i\./.test(text)) return inLanguage({
    en: 'Artificial intelligence is technology that enables computers to perform tasks associated with human reasoning, learning, perception or language. Results can be useful but may be wrong, so important decisions should be checked independently.',
    kn: 'ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ ಎನ್ನುವುದು reasoning, learning ಮತ್ತು language ಕೆಲಸಗಳನ್ನು ಕಂಪ್ಯೂಟರ್ ಮಾಡಲು ಸಾಧ್ಯವಾಗಿಸುವ ತಂತ್ರಜ್ಞಾನ.',
    hi: 'कृत्रिम बुद्धिमत्ता वह तकनीक है जिससे कंप्यूटर मानव-जैसे तर्क, सीखना और भाषा-संबंधी कार्य कर सकते हैं। महत्वपूर्ण निर्णयों की स्वतंत्र जांच करें।',
    ta: 'செயற்கை நுண்ணறிவு என்பது மனிதரின் பகுத்தறிவு, கற்றல் மற்றும் மொழி போன்ற செயல்களை கணினிகள் செய்யும் தொழில்நுட்பம்.',
    te: 'ఆర్టిఫిషియల్ ఇంటెలిజెన్స్ అంటే మానవ హేతుబద్ధత, నేర్చుకోవడం మరియు భాష వంటి పనులను కంప్యూటర్ చేయగల సాంకేతికత.',
    ml: 'ആർട്ടിഫിഷ്യൽ ഇന്റലിജൻസ് reasoning, learning, perception, language തുടങ്ങിയ മാനവ കഴിവുകൾ കമ്പ്യൂട്ടറുകൾക്ക് നൽകുന്ന സാങ്കേതികവിദ്യയാണ്.',
    bn: 'কৃত্রিম বুদ্ধিমত্তা এমন প্রযুক্তি যার মাধ্যমে কম্পিউটার মানুষের যুক্তি, শেখা এবং ভাষার মতো কাজ করতে পারে।',
    mr: 'कृत्रिम बुद्धिमत्ता संगणकाला मानवी तर्क, शिकणे आणि भाषा यांसारखी कामे करण्यासाठी सक्षम करणारे तंत्रज्ञान आहे.',
  })
  if (/photosynthesis/.test(text)) return inLanguage({
    en: 'Photosynthesis is the process in which green plants use sunlight, water and carbon dioxide to make glucose and release oxygen.',
    kn: 'Photosynthesis‌ನಲ್ಲಿ ಹಸಿರು ಸಸ್ಯಗಳು sunlight, water ಮತ್ತು carbon dioxide ಬಳಸಿ glucose ಉತ್ಪಾದಿಸಿ oxygen ಬಿಡುಗಡೆ ಮಾಡುತ್ತವೆ.',
    hi: 'प्रकाश संश्लेषण वह प्रक्रिया है जिसमें हरे पौधे सूर्य प्रकाश, पानी और कार्बन डाइऑक्साइड से ग्लूकोज बनाते हैं और ऑक्सीजन छोड़ते हैं।',
    ta: 'ஒளிச்சேர்க்கை பச்சை தாவரங்கள் சூரிய ஒளி, நீர் மற்றும் கார்பன் டைஆக்சைடை பயன்படுத்தி உணவு உருவாக்கும் முறை.',
    te: 'కిరణజన్య సంయోగ క్రియలో పచ్చని మొక్కలు సూర్యకాంతి, నీరు మరియు కార్బన్ డైఆక్సైడ్‌లను ఉపయోగించి గ్లూకోజ్ తయారు చేసి ఆక్సిజన్ విడుదల చేస్తాయి.',
    ml: 'ഫോട്ടോസിന്തസിസ് പച്ച സസ്യങ്ങൾ sunlight, water, carbon dioxide ഉപയോഗിച്ച് glucose ഉണ്ടാക്കി oxygen പുറത്തുവിടുന്ന പ്രക്രിയയാണ്.',
    bn: 'সালোকসংশ্লেষণ হলো সবুজ উদ্ভিদের সূর্যালোক, পানি ও কার্বন ডাইঅক্সাইড ব্যবহার করে গ্লুকোজ তৈরি ও অক্সিজেন মুক্ত করার প্রক্রিয়া।',
    mr: 'प्रकाशसंश्लेषण ही हिरव्या वनस्पती सूर्यप्रकाश, पाणी आणि कार्बन डायऑक्साइड वापरून अन्न तयार करून ऑक्सिजन सोडणारी प्रक्रिया आहे.',
  })
  if (/python/.test(text) && /reverse|string/.test(text)) return inLanguage({
    en: '```python\ntext = input("Enter text: ")\nprint(text[::-1])\n```\nThe `[::-1]` slice reverses the string.',
    kn: '```python\ntext = input("Text ನೀಡಿ: ")\nprint(text[::-1])\n```',
    hi: '```python\ntext = input("Text दर्ज करें: ")\nprint(text[::-1])\n```',
    ta: '```python\ntext = input("உரையை உள்ளிடவும்: ")\nprint(text[::-1])\n```',
    te: '```python\ntext = input("Text ఇవ్వండి: ")\nprint(text[::-1])\n```',
    ml: '```python\ntext = input("Text നൽകുക: ")\nprint(text[::-1])\n```',
    bn: '```python\ntext = input("লেখা দিন: ")\nprint(text[::-1])\n```',
    mr: '```python\ntext = input("मजकूर टाका: ")\nprint(text[::-1])\n```',
  })
  if (/capital of japan/.test(text)) return inLanguage({
    en: 'The capital of Japan is Tokyo.', kn: 'ಜಪಾನ್‌ನ ರಾಜಧಾನಿ ಟೋಕಿಯೋ.', hi: 'जापान की राजधानी टोक्यो है.',
    ta: 'ஜப்பானின் தலைநகரம் டோக்கியோ.', te: 'జపాన్ రాజధాని టోక్యో.',
    ml: 'ജപ്പാന്റെ തലസ്ഥാനം ടോക്യോയാണ്.', bn: 'জাপানের রাজধানী টোকিও.', mr: 'जपानची राजधानी टोकियो आहे.',
  })
  if (/translate|translation/.test(text)) return inLanguage({
    en: 'Please provide the source text and both source and target languages. I will preserve meaning and note ambiguity.',
    kn: 'source text ಮತ್ತು source/target ಭಾಷೆಗಳನ್ನು ನೀಡಿ.', hi: 'मूल पाठ और स्रोत/लक्ष्य भाषा बताएं.',
    ta: 'மூல உரை மற்றும் மொழிகளை வழங்குங்கள்.', te: 'మూల వచనం మరియు భాషలను ఇవ్వండి.',
    ml: 'source text ഉം source/target ഭാഷകളും നൽകുക.', bn: 'মূল লেখা ও ভাষা দিন.', mr: 'मूळ मजकूर आणि भाषा सांगा.',
  })
  if (/hello|hi\b|hey|how are you|namaste|namaskara|नमस्ते|नमस्कार|வணக்கம்|నమస్కారం|നമസ്കാരം|নमस्कার/.test(text)) return inLanguage({
    en: 'Hello! How can I help you today? I can answer general questions or help troubleshoot an appliance.',
    kn: 'ನಮಸ್ಕಾರ! ಇಂದು ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?', hi: 'नमस्ते! आज मैं कैसे मदद कर सकता हूं?',
    ta: 'வணக்கம்! இன்று நான் எப்படி உதவலாம்?', te: 'నమస్కారం! నేను ఎలా సహాయం చేయగలను?',
    ml: 'നമസ്കാരം! ഇന്ന് എങ്ങനെ സഹായിക്കാം?', bn: 'নমস্কার! আজ কীভাবে সাহায্য করতে পারি?',
    mr: 'नमस्कार! आज मी कशी मदत करू?',
  })
  if (/solve\s+(-?\d+)\s*\+\s*(-?\d+)/.test(text)) {
    const match = text.match(/solve\s+(-?\d+)\s*\+\s*(-?\d+)/)
    if (match) {
      const result = Number(match[1]) + Number(match[2])
      return inLanguage({
        en: `The result is ${result}. ${match[1]} + ${match[2]} = ${result}.`,
        kn: `ಫಲಿತಾಂಶ ${result}.`, hi: `परिणाम ${result} है।`,
        ta: `விடை ${result}.`, te: `ఫలితం ${result}.`,
        ml: `ഉത്തരം ${result}.`, bn: `ফলাফল ${result}।`, mr: `उत्तर ${result} आहे.`,
      })
    }
  }
  if (/math|calculate|solve|equation|[0-9]\s*[+*/-]\s*[0-9]/.test(text)) return inLanguage({
    en: 'Please share the complete equation or word problem. I will show the steps and final result.',
    kn: 'ಪೂರ್ಣ ಗಣಿತ ಪ್ರಶ್ನೆಯನ್ನು ನೀಡಿ.', hi: 'कृपया पूरा समीकरण या प्रश्न दें.',
    ta: 'முழு கணக்கு கேள்வியை வழங்குங்கள்.', te: 'పూర్తి గణిత ప్రశ్నను ఇవ్వండి.',
    ml: 'പൂർണ്ണ ഗണിത പ്രശ്നം നൽകുക.', bn: 'সম্পূর্ণ গণিত প্রশ্ন দিন.', mr: 'पूर्ण गणित प्रश्न द्या.',
  })
  if (/write|rewrite|email|letter|essay|story|caption/.test(text)) return inLanguage({
    en: 'Please specify the topic, audience, tone and desired length. I can draft a formal, friendly or concise response.',
    kn: 'topic, audience, tone ಮತ್ತು length ತಿಳಿಸಿ.', hi: 'विषय, पाठक, लहजा और लंबाई बताएं.',
    ta: 'தலைப்பு, வாசகர், பாணி மற்றும் நீளத்தை சொல்லுங்கள்.', te: 'విషయం, audience, tone మరియు length చెప్పండి.',
    ml: 'വിഷയം, audience, tone, നീളം നൽകുക.', bn: 'বিষয়, পাঠক, ভঙ্গি এবং দৈর্ঘ্য জানান.', mr: 'विषय, वाचक, शैली आणि लांबी सांगा.',
  })
  if (/translate|translation/.test(text)) return inLanguage({
    en: 'Please provide the source text and both source and target languages. I will preserve meaning and note ambiguity.',
    kn: 'source text ಮತ್ತು source/target ಭಾಷೆಗಳನ್ನು ನೀಡಿ.', hi: 'मूल पाठ और स्रोत/लक्ष्य भाषा बताएं.',
    ta: 'மூல உரை மற்றும் மொழிகளை வழங்குங்கள்.', te: 'మూల వచనం మరియు భాషలను ఇవ్వండి.',
    ml: 'source text ഉം source/target ഭാഷകളും നൽകുക.', bn: 'মূল লেখা ও ভাষা দিন.', mr: 'मूळ मजकूर आणि भाषा सांगा.',
  })
  if (/spinning|spin cycle|spinning ನಲ್ಲಿ|spinning సమయంలో/.test(text) || (/spinning/.test(prior) && /yes|yes it|it does|moves|shake|हां|ಹೌದು|ஆம்|అవును|അതെ|হ্যাঁ|हो/.test(text))) {
    if (/math|calculate|solve|equation|२\+|[0-9]\s*[+*/-]\s*[0-9]/.test(text)) {
      return inLanguage({
        en: 'I can help solve it step by step. Please share the complete question, including any formula or equation. In a general math answer, I will show each calculation and the final result.',
        kn: 'ದಯವಿಟ್ಟು ಪೂರ್ಣ ಗಣಿತ ಪ್ರಶ್ನೆಯನ್ನು ಮತ್ತು formula ನೀಡಿ. ನಾನು ಹಂತ ಹಂತವಾಗಿ ಪರಿಹಾರ ನೀಡುತ್ತೇನೆ.',
        hi: 'कृपया पूरा गणित प्रश्न दें। मैं चरण-दर-चरण हल और अंतिम परिणाम दिखाऊंगा।',
        ta: 'முழு கணக்கு கேள்வியையும் கொடுங்கள். படிப்படியாக தீர்வு கூறுகிறேன்.',
        te: 'పూర్తి గణిత ప్రశ్నను ఇవ్వండి. దశల వారీగా సమాధానం ఇస్తాను.',
        ml: 'പൂർണ്ണ ഗണിത പ്രശ്നം നൽകുക; ഘട്ടം ഘട്ടമായി പരിഹാരം നൽകാം.',
        bn: 'সম্পূর্ণ গণিতের প্রশ্নটি দিন। ধাপে ধাপে সমাধান ও ফলাফল দেব।',
        mr: 'पूर्ण गणित प्रश्न द्या. चरण-दर-चरण उत्तर आणि अंतिम निकाल देईन.',
      })
    }
    if (/write|email|letter|essay|story|caption|rewrite|communication/.test(text)) {
      return inLanguage({
        en: 'I can draft or rewrite that text. Please specify the topic, audience, tone and approximate length. I can make it formal, friendly, concise or more descriptive.',
        kn: 'ಪಠ್ಯವನ್ನು ಬರೆಯಲು ಅಥವಾ rewrite ಮಾಡಲು topic, audience, tone ಮತ್ತು length ತಿಳಿಸಿ.',
        hi: 'कृपया विषय, पाठक, लहजा और अपेक्षित लंबाई बताएं। मैं औपचारिक, मित्रवत या संक्षिप्त लेखन कर सकता हूं।',
        ta: 'தலைப்பு, வாசகர், பாணி மற்றும் நீளத்தை சொல்லுங்கள். முறையான அல்லது சுருக்கமான எழுத்தை வழங்குகிறேன்.',
        te: 'విషయం, аудитория, tone మరియు length చెప్పండి.',
        ml: 'വിഷയം, audience, tone, നീളം എന്നിവ പറയുക.',
        bn: 'বিষয়, পাঠক, ভঙ্গি এবং দৈর্ঘ্য জানান।',
        mr: 'विषय, वाचक, शैली आणि अंदाजे लांबी सांगा.',
      })
    }
    if (/translate|translation| meaning in |in kannada|in hindi|in tamil|in telugu|in malayalam|in bengali|in marathi/.test(text)) {
      return inLanguage({
        en: 'I can translate text while preserving meaning and noting ambiguity. Please provide the source text and source/target languages.',
        kn: 'ಪಠ್ಯವನ್ನು ಭಾಷಾಂತರಿಸಲು source ಮತ್ತು target ಭಾಷೆಗಳನ್ನು ತಿಳಿಸಿ.',
        hi: 'अनुवाद के लिए मूल पाठ और स्रोत/लक्ष्य भाषा बताएं।',
        ta: 'மூல உரை மற்றும் மொழிகளை வழங்குங்கள்.',
        te: 'మూల వచనం మరియు భాషలు ఇవ్వండి.',
        ml: 'source text ഉം ഭാഷകളും നൽകുക.',
        bn: 'মূল লেখা ও ভাষা দিন।',
        mr: 'मूळ मजकूर आणि भाषा सांगा.',
      })
    }
    if (/hello|hi|hey|namaste|namaskara|ನಮಸ್ಕಾರ|नमस्ते|வணக்கம்|నమస్కారం|నमस्कार|হ্যালো/.test(text)) {
      return inLanguage({
        en: 'Hello! How can I help you today? I can assist with appliance troubleshooting or answer a general, academic or everyday question.',
        kn: 'ನಮಸ್ಕಾರ! ಇಂದು ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ? ಉಪಕರಣ ತಪಾಸಣೆ ಅಥವಾ ಸಾಮಾನ್ಯ ಪ್ರಶ್ನೆ ಕೇಳಬಹುದು.',
        hi: 'नमस्ते! आज मैं कैसे मदद कर सकता हूं? उपकरण समस्या या सामान्य प्रश्न पूछ सकते हैं।',
        ta: 'வணக்கம்! சாதன பிரச்சனை அல்லது பொதுவான கேள்வியை கேட்கலாம்.',
        te: 'నమస్కారం! పరికర సమస్య లేదా సాధారణ ప్రశ్న అడగండి.',
        ml: 'നമസ്കാരം! ഉപകരണ പ്രശ്നമോ പൊതുവായ ചോദ്യമോ पूछാം.',
        bn: 'নমস্কার! যন্ত্র সমস্যা বা সাধারণ প্রশ্ন জানতে পারেন।',
        mr: 'नमस्कार! उपकरण समस्या किंवा सामान्य प्रश्न विचारा.',
      })
    }
    return inLanguage({
      en: 'Thank you. Does the machine also shake or move noticeably during spinning, and is the load distributed evenly? If it does shake, observe whether the floor is level and the machine is stable. Do not open or service internal parts.',
      kn: 'ಧನ್ಯವಾದಗಳು. spinning ಸಮಯದಲ್ಲಿ machine ಹೆಚ್ಚು ಚಲಿಸುತ್ತದೆಯೇ ಮತ್ತು कपड़ों load ಸಮವಾಗಿ распределಿತವಾಗಿದೆಯೇ? ನೆಲ ಸಮವಾಗಿದೆ ಮತ್ತು machine ಸ್ಥಿರವಾಗಿದೆ ಎಂದು ನೋಡಿರಿ.',
      hi: 'धन्यवाद। क्या मशीन स्पिन के दौरान हिलती या अधिक हिलती है, और कपड़े समान रूप से वितरित हैं? मशीन का आधार समतल और स्थिर है या नहीं, केवल बाहर देखकर जांचें।',
      ta: 'நன்றி. spinning நேரத்தில் இயந்திரம் அதிகமாக அசைகிறதா? சலவை சமமாக விநியோகிக்கப்பட்டதா? அடிப்பகுதி சமமாக இருக்கிறதா என்று பார்க்கவும்.',
      te: 'ధన్యవాదాలు. spinning సమయంలో మిషన్ కదులుతున్నదా? లోడ్ సమంగా ఉందా? మైదానం సమంగా ఉందో చూడండి.',
      ml: 'നന്ദി. spinning സമയത്ത് machine കൂടുതൽ വിറങ്ങണോ? load സമമായി распределിതമാണോ?',
      bn: 'ধন্যবাদ। স্পিনের সময় মেশিন কি বেশি নড়ে? কাপড় সমানভাবে বিতরণ করা হয়েছে কি?',
      mr: 'धन्यवाद. स्पिनच्या वेळी मशीन जास्त हलते का? कपडे समान रीतीने वितरीत आहेत का?',
    })
  }
  if (/price|cost|how much|rate|budget|ಬೆಲೆ|ಮೌಲ್ಯ|कीमत|মূল্য|दर/.test(text)) {
    return inLanguage({
      en: 'Washing machine prices vary by brand, capacity, wash type and features. An entry-level fully automatic model may differ significantly from a premium front-load model. Please share the preferred brand, capacity and region for a more relevant estimate. I cannot give a guaranteed local price without current market data.',
      kn: 'ವಾಷಿಂಗ್ ಮಷಿನ್ ಬೆಲೆ ಬ್ರ್ಯಾಂಡ್, ಸಾಮರ್ಥ್ಯ, ಮಶಿನ್ ವಿಧ ಮತ್ತು ವೈಶಿಷ್ಟ್ಯಗಳನ್ನು ಆಧರಿಸಿ ಬದಲಾಗುತ್ತದೆ. ನಿಮ್ಮ ಬ್ರ್ಯಾಂಡ್, ಸಾಮರ್ಥ್ಯ ಮತ್ತು ಸ್ಥಳ ತಿಳಿಸಿದರೆ ಹೆಚ್ಚು ಸೂಕ್ತವಾದ ಅಂದಾಜು ನೀಡಬಹುದು. ಪ್ರಸ್ತುತ ಮಾರುಕಟ್ಟೆ ದತ್ತಾಂಶ ಇಲ್ಲದ ಕಾರಣ ಖಚಿತ ಸ್ಥಳೀಯ ಬೆಲೆ ಹೇಳಲು ಸಾಧ್ಯವಿಲ್ಲ.',
      hi: 'वाशिंग मशीन की कीमत ब्रांड, क्षमता, प्रकार और फीचर्स के अनुसार बदलती है। कृपया पसंदीदा ब्रांड, क्षमता और क्षेत्र बताएं। बिना वर्तमान बाजार डेटा के मैं स्थानीय कीमत की गारंटी नहीं दे सकता।',
      ta: 'சலவை இயந்திர விலை பிராண்டு, கொள்ளளவு, வகை மற்றும் அம்சங்களுக்கு ஏற்ப வேறுபடும். உங்கள் பிராண்டு, கொள்ளளவு மற்றும் பகுதியை சொல்லுங்கள். தற்போதைய விலைத்தரவு இல்லாததால் உறுதியான விலை கூற முடியாது.',
      te: 'వాషింగ్ మెషిన్ ధర బ్రాండ్, సామర్థ్యం, రకం మరియు ఫీచర్లను బట్టి మారుతుంది. బ్రాండ్, సామర్థ్యం మరియు ప్రాంతం చెప్పండి. ప్రస్తుత మార్కెట్ సమాచారం లేకపోవడంతో ఖచ్చితమైన ధర చెప్పలేను.',
      ml: 'വാഷിംഗ് മെഷിൻ വില ബ്രാൻഡ്, ശേഷി, തരം, സവിശേഷതകൾ എന്നിവയെ ആശ്രയിച്ചിരിക്കുന്നു. പ്രിയപ്പെട്ട ബ്രാൻഡ്, ശേഷി, മേഖല എന്നിവ അറിയിച്ചാൽ കൂടുതൽ അനുമാനമാണ്.',
      bn: 'ওয়াশিং মেশিনের দাম ব্র্যান্ড, ধারণক্ষমতা, ধরণ এবং বৈশিষ্ট্যের ওপর নির্ভর করে। ব্র্যান্ড, ধারণক্ষমতা এবং এলাকা জানালে আরও কাছাকাছি মূল্য অনুমান করা যাবে।',
      mr: 'वॉशिंग मशीनची किंमत ब्रँड, क्षमता, प्रकार आणि वैशिष्ट्यांवर अवलंबून असते. ब्रँड, क्षमता आणि क्षेत्र सांगा.',
    })
  }
  if (/artificial intelligence|a\.i\./.test(text)) {
    return inLanguage({
      en: 'Artificial intelligence is technology that enables computers and software to perform tasks associated with human reasoning, learning, perception or language. It includes approaches such as machine learning and may produce errors, so important decisions should be checked independently.',
      kn: 'ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ ಎಂದರೆ ಕಂಪ್ಯೂಟರ್ಗಳು ಮತ್ತು ತಂತ್ರಾಂಶಗಳು ಮನುಷ್ಯರ ವಿಶ್ಲೇಷಣೆ, ಕಲಿಕೆ ಅಥವಾ ಭಾಷೆಯಂತೆ ಕಾರ್ಯಗಳನ್ನು ಮಾಡುವ ತಂತ್ರಜ್ಞಾನ. ಪ್ರಮುಖ decisions independent verification ಬೇಕಾಗುತ್ತದೆ.',
      hi: 'कृत्रिम बुद्धिमत्ता वह तकनीक है जिससे कंप्यूटर और सॉफ्टवेयर मानव-जैसे तर्क, सीखना, धारण और भाषा-संबंधी कार्य कर सकते हैं। महत्वपूर्ण निर्णयों की स्वतंत्र जांच आवश्यक है।',
      ta: 'செயற்கை நுண்ணறிவு என்பது மனிதரின் பகுத்தறிவு, கற்றல் மற்றும் மொழித் திறன் போன்ற செயல்களை கணினிகளால் செய்யும் தொழில்நுட்பம். முக்கிய முடிவுகளை தனியாகச் சரிபார்க்க வேண்டும்.',
      te: 'ఆర్టిఫిషియల్ ఇంటెలిజెన్స్ అంటే మానవ హేతుబద్ధత, నేర్చుకోవడం మరియు భాష వంటి పనులను కంప్యూటర్ చేయగల సాంకేతికత.',
      ml: 'ആർട്ടിഫിഷ്യൽ ഇന്റലിജൻസ് എന്നത് മനുഷ്യ reasoning, learning, language എന്നിവയുമായി ബന്ധപ്പെട്ട ജോലികൾ കമ്പ്യൂട്ടർ ചെയ്യുന്നതിന് സഹായിക്കുന്ന സാങ്കേതികമാണ്.',
      bn: 'কৃত্রিম বুদ্ধিমত্তা এমন প্রযুক্তি যার মাধ্যমে কম্পিউটার ও সফটওয়্যার মানুষের যুক্তি, শেখা এবং ভাষার মতো কাজ করতে পারে। গুরুত্বপূর্ণ সিদ্ধান্ত আলাদাভাবে যাচাই করা উচিত।',
      mr: 'कृत्रिम बुद्धिमत्ता ही संगणक व सॉफ्टवेअरला मानवी तर्क, शिकणे आणि भाषा यांसारखी कामे करण्यास सक्षम करणारी तंत्रज्ञान आहे.',
    })
  }
  if (/photosynthesis/.test(text)) {
    return inLanguage({
      en: 'Photosynthesis is the process by which green plants use sunlight, water and carbon dioxide to make glucose and release oxygen. Chlorophyll in leaves captures light energy.',
      kn: 'Photosynthesis ಎಂದರೆ ಹಸಿರು ಸಸ್ಯಗಳು sunlight, water ಮತ್ತು carbon dioxide ಬಳಸಿ glucose ಉತ್ಪಾದಿಸಿ oxygen ಬಿಡುಗಡೆ ಮಾಡುವ ಪ್ರಕ್ರಿಯೆ.',
      hi: 'प्रकाश संश्लेषण वह प्रक्रिया है जिसमें हरे पौधे सूर्य के प्रकाश, पानी और कार्बन डाइऑक्साइड से ग्लूकोज बनाते हैं और ऑक्सीजन छोड़ते हैं।',
      ta: 'ஒளிச்சேர்க்கை என்பது பச்சை தாவரங்கள் சூரிய ஒளி, நீர் மற்றும் கார்பன் டைஆக்சைடை பயன்படுத்தி உணவு உருவாக்கும் செயல்முறை.',
      te: 'కిరణజన్య సంయోగ క్రియలో పచ్చని మొక్కలు సూర్యకాంతి, నీరు మరియు కార్బన్ డైఆక్సైడ్‌లను ఉపయోగించి గ్లూకోజ్ తయారు చేసి ఆక్సిజన్ విడుదల చేస్తాయి.',
      ml: 'ഫോട്ടോസിന്തസിസ് പച്ച സസ്യങ്ങൾ sunlight, water, carbon dioxide ഉപയോഗിച്ച് glucose ഉണ്ടാക്കി oxygen പുറത്തുവിടുന്ന പ്രക്രിയയാണ്.',
      bn: 'সালোকসংশ্লেষণ হলো সবুজ উদ্ভিদের সূর্যালোক, পানি ও কার্বন ডাইঅক্সাইড ব্যবহার করে গ্লুকোজ তৈরি ও অক্সিজেন মুক্ত করার প্রক্রিয়া।',
      mr: 'प्रकाशसंश्लेषण ही हिरव्या वनस्पती सूर्यप्रकाश, पाणी आणि कार्बन डायऑक्साइड वापरून अन्न तयार करून ऑक्सिजन सोडणारी प्रक्रिया आहे.',
    })
  }
  if (/python|reverse a string|string slicing/.test(text)) {
    return inLanguage({
      en: 'Here is a Python string reversal example:\n\ntext = input("Enter text: ")\nreversed_text = text[::-1]\nprint(reversed_text)\n\nThe slice `[::-1]` traverses the string from the end to the beginning.',
      kn: 'Python ನಲ್ಲಿ:\n\ntext = input("Text ನೀಡಿ: ")\nprint(text[::-1])\n\n`[::-1]` slice string ಅನ್ನು ಹಿಮ್ಮುಖವಾಗಿ ಓದುತ್ತದೆ.',
      hi: 'Python उदाहरण:\n\ntext = input("Text दर्ज करें: ")\nprint(text[::-1])\n\n`[::-1]` स्लाइस अक्षर क्रम को उलटता है।',
      ta: 'Python எடுத்துக்காட்டு:\n\ntext = input("உரையை உள்ளிடவும்: ")\nprint(text[::-1])',
      te: 'Python ఉదాహరణ:\n\ntext = input("Text ఇవ్వండి: ")\nprint(text[::-1])',
      ml: 'Python ഉദാഹരണം:\n\ntext = input("Text നൽകുക: ")\nprint(text[::-1])',
      bn: 'Python উদাহরণ:\n\ntext = input("লেখা দিন: ")\nprint(text[::-1])',
      mr: 'Python उदाहरण:\n\ntext = input("मजकूर टाका: ")\nprint(text[::-1])',
    })
  }
  if (/capital of japan|capital.*japan/.test(text)) {
    return inLanguage({
      en: 'The capital of Japan is Tokyo.',
      kn: 'ಜಪಾನ್‌ನ ರಾಜಧಾನಿ ಟೋಕಿಯೋ.',
      hi: 'जापान की राजधानी टोक्यो है।',
      ta: 'ஜப்பானின் தலைநகரம் டோக்கியோ.',
      te: 'జపాన్ రాజధాని టోక్యో.',
      ml: 'ജപ്പാന്റെ തലസ്ഥാനം ടോക്യോയാണ്.',
      bn: 'জাপানের রাজধানী টোকিও।',
      mr: 'जपानची राजधानी टोकियो आहे.',
    })
  }
  if (/refrigerator|fridge|cooling|refrigerated|फ्रिज|रेफ्रिजरेटर|ಶೀತಕಾರಿ|குளிர்சாதன|రిఫ్రిజిరేటర్|ഫ്രിഡ്ജ്|রেফ্রিজারেটর|फ्रिज/.test(text)) {
    return inLanguage({
      en: 'I can help with cooling concerns. Check whether cooling has decreased, doors seal normally, vents are blocked, or the fan/compressor has an unusual pattern. Note the temperature setting and when the problem began. Do not inspect refrigerant or electrical parts.',
      kn: 'ಕೂಲಿಂಗ್ ಸಮಸ್ಯೆ ಬಗ್ಗೆ ಸಹಾಯ ಮಾಡುತ್ತೇನೆ. ತಾಪಮಾನ ಬದಲಾಗಿದೆ, door seal ಸರಿಯಾಗಿದೆಯೇ, vents obstruct ಆಗಿವೆಯೇ ಎಂದು ನೋಡಿ. ಕಂಪ್ರೆಸರ್ ಅಥವಾ ಫ್ಯಾನ್ ಶಬ್ದ ಏನಾದರೂ ಬದಲಾಗಿದೆ ಎಂದೇ ಬರೆಯಿರಿ.',
      hi: 'कूलिंग समस्या समझने में मदद कर सकता हूं। तापमान कितना है, दरवाजे ठीक बंद होते हैं, वेंट अवरुद्ध हैं और कंप्रेसर या पंखे की आवाज़ बदली है—ये जांचें। रेफ्रिजरेंट या बिजली के हिस्से न खोलें।',
      ta: 'குளிர்தல் பிரச்சனைக்காக உதவுகிறேன். கதவு நன்றாக மூடுகிறதா, காற்று பாதை தடுக்கப்படுகிறதா மற்றும் வெப்பநிலை மாற்றியமைக்கப்பட்டுள்ளதா பாருங்கள்.',
      te: 'కూలింగ్ సమస్యలో సహాయం చేస్తాను. తాపన స్థితి, door seal, vents మరియు fan/compressor శబ్దం గమనించండి.',
      ml: 'കൂളിംഗ് പ്രശ്നത്തിൽ സഹായിക്കാം. door seal, vents, temperature എന്നിവ പരിശോധിക്കുക.',
      bn: 'কুলিং সমস্যা বুঝতে সাহায্য করতে পারি। ডোর সিল, ভেন্ট, তাপমাত্রা ও কম্প্রেসর শব্দ দেখুন।',
      mr: 'कूलिंग समस्येमध्ये मदत करू शकतो. दरवाजा सील, वेंट आणि तापमान तपासा.',
    })
  }
  if (/air conditioner| air con|ac |ceiling fan|fan|एसी|पंखा|ಫ್ಯಾನ್|ஏசி|వెంటిలేటర్|ഫാൻ|ফ্যান|पंखा/.test(text)) {
    return inLanguage({
      en: 'Please note whether the noise or vibration starts at a certain fan speed or cooling mode, whether airflow changed, and whether there is an error code. Check only visible external mounting and vents. Internal or electrical inspection requires a qualified technician.',
      kn: 'ನಿರ್ದಿಷ್ಟ fan speed ಅಥವಾ cooling mode ನಲ್ಲಿ ಶಬ್ದ ಬರುತ್ತದೆಯೇ, airflow ಬದಲಾಗಿದೆ ಮತ್ತು error code ಇದೆಯೇ ಎಂದು ತಿಳಿಸಿ.',
      hi: 'बताएं कि आवाज़ या कंपन किस पंखा गति या कूलिंग मोड में शुरू होता है, एयरफ्लो बदला है या कोई एरर कोड है। केवल बाहरी वेंट और माउंटिंग देखें।',
      ta: 'காற்று வேகம் அல்லது குளிர்ச்சி நிலையில் ஒலி தொடங்குகிறதா, காற்றோட்டம் மாறியதா, error code இருக்கிறதா சொல்லுங்கள்.',
      te: 'ఏ fan speed లేదా cooling modeలో శబ్దం మొదలవుతుంది, airflow మారిందా, error code ఉందా చెప్పండి.',
      ml: 'ഏത് fan speed അല്ലെങ്കിൽ cooling mode ആണ് പ്രശ്നം തുടങ്ങിയത്, airflow മാറിയോയെന്ന് അറിയിക്കുക.',
      bn: 'কোন ফ্যান স্পিড বা কুলিং মোডে শব্দ শুরু হয়, airflow বদলেছে কি এবং error code আছে কি জানুন।',
      mr: 'कोणत्या फॅन गतीत किंवा कूलिंग मोडमध्ये आवाज सुरू होतो, हवा कमी झाली का आणि एरर कोड आहे का सांगा.',
    })
  }
  if (/noise|sound|rattle|grind|bang|vibration|buzz|कर्कश|ध्वनि|शोर|ಸದ್ದು|ஒலி|ధ్వని|ശബ്ദം|শব্দ|आवाज/.test(text)) {
    return inLanguage({
      en: 'I can help troubleshoot the sound. Please answer progressively: 1) Does it happen while washing, draining or spinning? 2) Is it grinding, banging, clicking or humming? 3) Does the machine vibrate unusually? 4) Has washing performance changed? If there is smoke, burning smell or sparking, stop using it and seek qualified help.',
      kn: 'ಧ್ವನಿ ಸಮಸ್ಯೆ ಪರೀಕ್ಷಿಸಲು ಸಹಾಯ ಮಾಡುತ್ತೇನೆ. 1) washing, draining ಅಥವಾ spinning ಸಮಯದಲ್ಲಿ ಇದೆಯೇ? 2) grinding, banging ಅಥವಾ humming ಆಗಿದೆಯೇ? 3) ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಹೆಚ್ಚಿನ ಕಂಪನ ಇದೆಯೇ? 4) washing performance ಬದಲಾಗಿದೆ? ಧೂಮ ಅಥವಾ ಸ್ಪಾರ್ಕಿಂಗ್ ಇದ್ದರೆ ಬಳಕೆ ನಿಲ್ಲಿಸಿ.',
      hi: 'मैं आवाज़ की समस्या समझने में मदद कर सकता हूं। कृपया बताएं: 1) यह धोने, पंप निकालने या स्पिन में होता है? 2) आवाज़ पीसने, खटखटाने या गुनगुनाने जैसी है? 3) कंपन सामान्य से अधिक है? धुआं, जलने की गंध या चिंगारी हो तो तुरंत उपयोग बंद करें।',
      ta: 'ஒலி பிரச்சனையை ஆராய உதவுகிறேன். 1) இது washing, draining அல்லது spinning நேரமா? 2) grinding, banging, humming தானா? 3) அதிக அதிர்வா? புகை அல்லது தீப்பொறி இருந்தால் பயன்பாட்டை நிறுத்துங்கள்.',
      te: 'శబ్ద సమస్యను అర్థం చేసుకోవడంలో సహాయం చేస్తాను. ఈ శబ్దం washing, draining లేదా spinning సమయంలోనా? grinding లేదా bangingనా? ధూమపానం లేదా స్పార్కింగ్ ఉంటే ఉపయోగం ఆపండి.',
      ml: 'ശബ്ദ പ്രശ്നം പരിശോധിക്കാൻ സഹായിക്കാം. അത് washing, draining അല്ലെങ്കിൽ spinning സമയത്തിലാണോ? grinding, banging അല്ലെങ്കിൽ humming ആണോ? കൂടിയ വൈബ്രേഷൻ ഉണ്ടോ?',
      bn: 'শব্দ সমস্যাটি বুঝতে সাহায্য করতে পারি। এটি washing, draining বা spinning-এর সময় হয় কি? শব্দটি grinding, banging না humming? অতিরিক্ত কম্পন আছে কি?',
      mr: 'आवाजाची समस्या समजण्यासाठी मदत करू शकतो. आवाज धुणे, पाण्याचा निचरा किंवा फिरण्याच्या वेळी येतो का? आवाज grind, bang किंवा hum सारखा आहे का?',
    })
  }
  if (/maintain|clean|care|maintenance|ರಖಣೆ|देखभाल|பராமரிப்பு|నిర్వహణ|പരിപാലനം|রক্ষণ|देखभाल/.test(text)) {
    return inLanguage({
      en: 'Use the appliance manually and manufacturer checklist: keep approved vents clear, clean removable filters only as directed, check visible hoses and door seals, avoid overload, and record any error codes. Do not open electrical or refrigerant parts.',
      kn: 'ತಯಾರಕರ ಕೈಪಿಡಿ ಬಳಸಿ; approved vents ಮತ್ತು filters ಸ್ವಚ್ಛವಾಗಿಡಿ, visible hose/door seal ಪರಿಶೀಲಿಸಿ, overload ತಪ್ಪಿಸಿ ಮತ್ತು error code ದಾಖಲಿಸಿ.',
      hi: 'निर्माता के दिशानिर्देश देखें, स्वीकृत वेंट और फिल्टर साफ रखें, दृश्य होज़/डोर सील जांचें, ओवरलोड से बचें और एरर कोड नोट करें।',
      ta: 'தயாரிப்பாளர் கையேட்டின் குறிப்புகளைப் பின்பற்றுங்கள்.',
      te: 'తయారీదారు మార్గదర్శకాలను పాటించండి.',
      ml: 'നിർമ്മാതാവിന്റെ നിർദ്ദേശങ്ങൾ പാലിക്കുക.',
      bn: 'নির্মাতার নির্দেশনা অনুসরণ করুন।',
      mr: 'निर्मात्याच्या सूचनांचे पालन करा.',
    })
  }
  return inLanguage({
    en: 'I can help with that. Please provide more context, such as the topic, what you already know, and the level or format you want.',
    kn: 'ನಾನು ಸಹಾಯ ಮಾಡಬಹುದು. topic, ನಿಮಗೆ ಬೇಕಾದ ಮಟ್ಟ ಮತ್ತು format ಬಗ್ಗೆ ಇನ್ನಷ್ಟು ಮಾಹಿತಿ ನೀಡಿ.',
    hi: 'मैं इसमें मदद कर सकता हूं। कृपया विषय, संदर्भ और आप जिस स्तर या format में उत्तर चाहते हैं, वह बताएं।',
    ta: 'இதில் உதவலாம். தலைப்பு, சூழல் மற்றும் விரும்பும் விவர நிலையை சொல்லுங்கள்.',
    te: 'దీనికి సహాయం చేయగలను. విషయం, నేపథ్యం మరియు కావలసిన వివరణ స్థాయిని చెప్పండి.',
    ml: 'ഇതിൽ സഹായിക്കാം. വിഷയം, സന്ദർഭം, ബോധ്യനില എന്നിവ പറയുക.',
    bn: 'আমি এতে সাহায্য করতে পারি। বিষয়, প্রেক্ষাপট ও কাঙ্ক্ষিত স্তর জানান।',
    mr: 'मी यात मदत करू शकतो. विषय, संदर्भ आणि अपेक्षित तपशील सांगा.',
  })
}

app.get('/api/chat/status', async (req, res) => {
  if (process.env.SONAFIX_AI_API_KEY) {
    try {
      const aiUrl = process.env.SONAFIX_AI_API_URL || 'https://api.openai.com/v1/chat/completions'
      const modelsUrl = aiUrl.replace(/\/chat\/completions\/?$/, '/models')
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 5000)
      const probe = await fetch(modelsUrl, { headers: { Authorization: `Bearer ${process.env.SONAFIX_AI_API_KEY}` }, signal: controller.signal })
      clearTimeout(timeout)
      if (probe.ok) return res.json({ connected: true, mode: 'ai', provider: process.env.SONAFIX_AI_PROVIDER || 'openai-compatible' })
      if (probe.status === 401) return res.json({ connected: false, mode: 'invalid-key', provider: process.env.SONAFIX_AI_PROVIDER || 'openai-compatible' })
      if (probe.status === 429) return res.json({ connected: false, mode: 'rate-limited', provider: process.env.SONAFIX_AI_PROVIDER || 'openai-compatible' })
    } catch {
      return res.json({ connected: false, mode: 'unavailable', provider: process.env.SONAFIX_AI_PROVIDER || 'openai-compatible' })
    }
  }
  if (process.env.SONAFIX_AI_PROVIDER === 'ollama') {
    try {
      const ollamaUrl = process.env.SONAFIX_OLLAMA_URL || 'http://127.0.0.1:11434'
      const probe = await fetch(`${ollamaUrl}/api/tags`)
      if (probe.ok) return res.json({ connected: true, mode: 'ai', provider: 'ollama' })
    } catch {}
  }
  res.json({
    connected: false,
    mode: 'unconfigured',
    provider: null,
  })
})

app.post('/api/chat', async (req, res) => {
  const { message, history = [], language = 'en', appliance = '', conversationId } = req.body
  if (!String(message || '').trim()) return res.status(400).json({ error: 'Message is required.' })

  let chatUser = null
  const chatToken = req.headers.authorization?.replace('Bearer ', '')
  if (chatToken) {
    try { chatUser = jwt.verify(chatToken, JWT_SECRET) } catch {}
  }
  if (chatUser && conversationId) {
    const existingConversation = db.prepare('SELECT id FROM chat_conversations WHERE id = ? AND user_id = ?').get(conversationId, chatUser.id)
    if (!existingConversation) db.prepare('INSERT INTO chat_conversations (id, user_id, title) VALUES (?, ?, ?)').run(conversationId, chatUser.id, 'SonaFix conversation')
    db.prepare('INSERT INTO chat_messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)').run(randomUUID(), conversationId, 'user', String(message))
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

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-24).map((item) => ({
      role: item.role === 'assistant' ? 'assistant' : 'user',
      content: String(item.text || ''),
    })),
    { role: 'user', content: String(message) },
  ]

  try {
    if (process.env.SONAFIX_AI_API_KEY) {
      const aiUrl = process.env.SONAFIX_AI_API_URL || 'https://api.openai.com/v1/chat/completions'
      const model = process.env.SONAFIX_AI_MODEL || 'gpt-4o-mini'
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 30000)
      const response = await fetch(aiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.SONAFIX_AI_API_KEY}` },
        body: JSON.stringify({ model, messages, temperature: 0.3 }),
        signal: controller.signal,
      })
      clearTimeout(timeout)
      if (response.status === 401) return res.status(502).json({ mode: 'invalid-key', error: 'The configured API key was rejected by the AI provider.' })
      if (response.status === 429) return res.status(429).json({ mode: 'rate-limited', error: 'The AI provider rate limit was reached. Please wait and try again.' })
      if (!response.ok) throw new Error(`AI provider returned HTTP ${response.status}`)
      const data = await response.json()
      const reply = data.choices?.[0]?.message?.content
      if (!reply) throw new Error('AI provider returned an empty response')
      if (chatUser && conversationId) db.prepare('INSERT INTO chat_messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)').run(randomUUID(), conversationId, 'assistant', reply)
      return res.json({ mode: 'ai', reply })
    }

    if (process.env.SONAFIX_AI_PROVIDER === 'ollama') {
      const ollamaUrl = process.env.SONAFIX_OLLAMA_URL || 'http://127.0.0.1:11434'
      const model = process.env.SONAFIX_AI_MODEL || 'llama3.2'
      const ollamaMessages = messages.map((item) => ({ role: item.role, content: item.content }))
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 30000)
      const response = await fetch(`${ollamaUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: ollamaMessages, stream: false }),
        signal: controller.signal,
      })
      clearTimeout(timeout)
      if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}`)
      const data = await response.json()
      const reply = data.message?.content
      if (!reply) throw new Error('Ollama returned an empty response')
      if (chatUser && conversationId) db.prepare('INSERT INTO chat_messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)').run(randomUUID(), conversationId, 'assistant', reply)
      return res.json({ mode: 'ai', reply })
    }

    return res.status(503).json({
      mode: 'unconfigured',
      error: 'No AI provider is configured. Add SONAFIX_AI_API_KEY or start Ollama and set SONAFIX_AI_PROVIDER=ollama.',
    })
  } catch (error) {
    return res.status(502).json({
      mode: 'unavailable',
      error: error instanceof Error ? error.message : 'The configured AI provider is unavailable.',
    })
  }
})

app.listen(process.env.PORT || 3001, () => console.log('SonaFix API listening on port 3001'))
