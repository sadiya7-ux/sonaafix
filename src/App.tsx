import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import {
  Activity, ArrowLeft, Bot, ChevronDown, Clock3, Copy, Download, FileAudio,
  History, House, Languages, Mic, Pause, Play, Send, ShieldCheck,
  Square, StopCircle, Trash2, Upload, Volume2, WashingMachine, Wind, Snowflake,
  ChefHat, Droplets, CheckCircle2, AlertTriangle, UserRound, LogOut, Eye, EyeOff,
  X, Share2, Info, Bell, CalendarDays, Plus, Camera, Image as ImageIcon,
} from 'lucide-react'
import { jsPDF } from 'jspdf'
import { useTranslation } from 'react-i18next'
import './index.css'

type LanguageCode = 'en' | 'kn' | 'hi' | 'ta' | 'te' | 'ml' | 'bn' | 'mr'
type Screen = 'splash' | 'auth' | 'dashboard' | 'diagnose' | 'history' | 'homebot' | 'how' | 'profile' | 'report' | 'appliances' | 'maintenance' | 'notifications' | 'repair' | 'settings'
type Phase = 'idle' | 'recording' | 'analysing' | 'result'

type Appliance = { id: string; name: string; icon: typeof WashingMachine; supported: boolean; accent: string }
type Diagnosis = { id: string; appliance: string; title: string; confidence: number | null; status: 'attention' | 'normal'; date: string }
type ChatMessage = { role: 'user' | 'assistant'; text: string }
type RegisteredAppliance = { id: string; category: string; brand: string; model: string; age: string; notes: string }
type MaintenanceItem = { id: string; appliance_id: string; category: string; title: string; due_date: string; status: string }

const appliances: Appliance[] = [
  { id: 'washing', name: 'Washing machine', icon: WashingMachine, supported: true, accent: '#3974ea' },
  { id: 'refrigerator', name: 'Refrigerator', icon: Snowflake, supported: true, accent: '#19a7a0' },
  { id: 'fan', name: 'Ceiling fan', icon: Wind, supported: true, accent: '#7c63df' },
  { id: 'ac', name: 'Air conditioner', icon: Snowflake, supported: true, accent: '#5b83cb' },
  { id: 'mixer', name: 'Mixer / grinder', icon: ChefHat, supported: false, accent: '#dc8a45' },
  { id: 'pump', name: 'Water pump', icon: Droplets, supported: true, accent: '#3c93bc' },
  { id: 'microwave', name: 'Microwave oven', icon: ChefHat, supported: false, accent: '#d18a54' },
  { id: 'dishwasher', name: 'Dishwasher', icon: WashingMachine, supported: false, accent: '#4f9db1' },
  { id: 'television', name: 'Television', icon: Activity, supported: false, accent: '#6975b8' },
  { id: 'geyser', name: 'Geyser', icon: Droplets, supported: false, accent: '#e46f5d' },
  { id: 'purifier', name: 'Water purifier', icon: Droplets, supported: false, accent: '#42a7b8' },
  { id: 'exhaust', name: 'Exhaust fan', icon: Wind, supported: false, accent: '#7fa182' },
]

const languageNames: [LanguageCode, string][] = [
  ['en', 'English'], ['kn', 'ಕನ್ನಡ'], ['hi', 'हिन्दी'], ['ta', 'தமிழ்'],
  ['te', 'తెలుగు'], ['ml', 'മലയാളം'], ['bn', 'বাংলা'], ['mr', 'मराठी'],
]

const langLocale: Record<LanguageCode, string> = {
  en: 'en-IN', kn: 'kn-IN', hi: 'hi-IN', ta: 'ta-IN', te: 'te-IN', ml: 'ml-IN', bn: 'bn-IN', mr: 'mr-IN',
}

function App() {
  const { t, i18n } = useTranslation()
  const token = localStorage.getItem('sonafix-token')
  const [screen, setScreen] = useState<Screen>(token ? 'dashboard' : 'splash')
  const language = i18n.resolvedLanguage?.slice(0, 2) as LanguageCode
  const [languageOpen, setLanguageOpen] = useState(false)
  const [selected, setSelected] = useState(appliances[0])
  const [phase, setPhase] = useState<Phase>('idle')
  const [seconds, setSeconds] = useState(10)
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null)
  const [history, setHistory] = useState<Diagnosis[]>([])
  const [authMode, setAuthMode] = useState<'signin' | 'register' | 'forgot'>('signin')
  const [authError, setAuthError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [user, setUser] = useState<{ name: string; email: string } | null>(() => {
    const saved = localStorage.getItem('sonafix-user')
    return saved ? JSON.parse(saved) : null
  })
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [savedAudioUrl, setSavedAudioUrl] = useState<string | null>(null)
  const [speechStatus, setSpeechStatus] = useState<'idle' | 'playing' | 'paused'>('idle')
  const [voiceWarning, setVoiceWarning] = useState('')
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const [questionAnswers, setQuestionAnswers] = useState<Record<string, string>>({})
  const [questionOpen, setQuestionOpen] = useState(false)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => {
    const saved = localStorage.getItem('sonafix-chat')
    return saved ? JSON.parse(saved) as ChatMessage[] : [{ role: 'assistant', text: "Hello! I'm HomeBot, your SonaFix home assistant." }]
  })
  const [chatInput, setChatInput] = useState('')
  const [chatTyping, setChatTyping] = useState(false)
  const [chatStatus, setChatStatus] = useState<'loading' | 'connected' | 'unconfigured' | 'unavailable'>('loading')
  const [conversationId, setConversationId] = useState(() => localStorage.getItem('sonafix-conversation-id') || crypto.randomUUID())
  const [conversationHistory, setConversationHistory] = useState<Array<{ id: string; title: string; messages: Array<{ role: string; content: string }> }>>([])
  const chatEndRef = useRef<HTMLDivElement>(null)
  const [recordingConsent, setRecordingConsent] = useState(false)
  const [registeredAppliances, setRegisteredAppliances] = useState<RegisteredAppliance[]>([])
  const [maintenanceItems, setMaintenanceItems] = useState<MaintenanceItem[]>([])
  const [notifications, setNotifications] = useState<Array<{ id: string; title: string; message: string; unread: number }>>([])
  const [imageFiles, setImageFiles] = useState<File[]>([])
  const [applianceFormOpen, setApplianceFormOpen] = useState(false)
  const [applianceForm, setApplianceForm] = useState({ category: 'Washing machine', brand: '', model: '', age: '', notes: '' })
  const [applianceSearch, setApplianceSearch] = useState('')

  const changeLanguage = (code: LanguageCode) => {
    void i18n.changeLanguage(code)
    localStorage.setItem('sonafix-language', code)
    setLanguageOpen(false)
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [chatMessages, chatTyping])

  useEffect(() => {
    const saved = localStorage.getItem('sonafix-history')
    if (saved) {
      const parsed = JSON.parse(saved) as Diagnosis[]
      setHistory(parsed.filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index))
    }
  }, [])

  useEffect(() => {
    setChatMessages((messages) => {
      if (messages.length === 1 && messages[0].role === 'assistant') {
        return [{ role: 'assistant', text: t('homeBotWelcome') }]
      }
      return messages
    })
  }, [language, t])

  useEffect(() => {
    localStorage.setItem('sonafix-chat', JSON.stringify(chatMessages))
  }, [chatMessages])

  useEffect(() => {
    localStorage.setItem('sonafix-conversation-id', conversationId)
  }, [conversationId])

  useEffect(() => {
    fetch('/api/chat/status')
      .then((response) => response.json())
      .then((status) => setChatStatus(status.connected ? 'connected' : status.mode === 'unavailable' ? 'unavailable' : 'unconfigured'))
      .catch(() => setChatStatus('unavailable'))
  }, [])

  useEffect(() => {
    const tokenValue = localStorage.getItem('sonafix-token')
    if (!tokenValue) return
    fetch('/api/chat/conversations', { headers: { Authorization: `Bearer ${tokenValue}` } })
      .then((response) => response.ok ? response.json() : [])
      .then((conversations) => setConversationHistory(conversations))
      .catch(() => undefined)
  }, [screen])

  useEffect(() => {
    const authToken = localStorage.getItem('sonafix-token')
    if (!authToken) return
    const headers = { Authorization: `Bearer ${authToken}` }
    Promise.all([
      fetch('/api/appliances', { headers }).then((response) => response.ok ? response.json() : []),
      fetch('/api/maintenance', { headers }).then((response) => response.ok ? response.json() : []),
      fetch('/api/notifications', { headers }).then((response) => response.ok ? response.json() : []),
      fetch('/api/reports', { headers }).then((response) => response.ok ? response.json() : []),
    ]).then(([appliances, maintenance, notificationRows, reports]) => {
      setRegisteredAppliances(appliances)
      setMaintenanceItems(maintenance)
      setNotifications(notificationRows)
      if (Array.isArray(reports) && reports.length) {
        setHistory((current) => {
          const merged = [...reports, ...current]
          return merged.filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index)
        })
      }
    }).catch(() => undefined)
  }, [screen])

  useEffect(() => () => {
    window.speechSynthesis?.cancel()
  }, [])

  useEffect(() => {
    if (phase !== 'recording') return
    const timer = window.setInterval(() => {
      setSeconds((value) => {
        if (value <= 1) {
          window.clearInterval(timer)
          stopRecording()
          return 0
        }
        return value - 1
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [phase])

  useEffect(() => {
    const voicesChanged = () => {
      if (phase === 'result') checkVoiceAvailability()
    }
    window.speechSynthesis?.addEventListener?.('voiceschanged', voicesChanged)
    return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', voicesChanged)
  }, [language, phase])

  const checkVoiceAvailability = () => {
    if (!('speechSynthesis' in window)) {
      setVoiceWarning('Speech playback is unavailable in this browser. The readable explanation remains available.')
      return false
    }
    const voices = window.speechSynthesis.getVoices()
    const exact = voices.find((voice) => voice.lang.toLowerCase().replace('_', '-').startsWith(langLocale[language].toLowerCase()))
      || voices.find((voice) => voice.lang.toLowerCase().replace('_', '-').startsWith(language))
    if (!voices.length || !exact) {
      setVoiceWarning(t('voiceNotMatching'))
      return false
    }
    setVoiceWarning('')
    return true
  }

  const makeDiagnosis = () => {
    setPhase('analysing')
    window.setTimeout(() => {
      const result: Diagnosis = {
        id: crypto.randomUUID(),
        appliance: selected.name,
        title: 'DEMONSTRATION RESULT – NOT A REAL AI PREDICTION',
        confidence: null,
        status: 'attention',
        date: new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      }
      setDiagnosis(result)
      setQuestionOpen(false)
      setPhase('result')
    }, 2200)
  }

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      chunksRef.current = []
      recorder.ondataavailable = (event) => chunksRef.current.push(event.data)
      recorder.onstop = () => {
        if (recordingConsent) setSavedAudioUrl(URL.createObjectURL(new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })))
        stream.getTracks().forEach((track) => track.stop())
        makeDiagnosis()
      }
      recorder.start()
      mediaRecorderRef.current = recorder
      setSeconds(10)
      setPhase('recording')
    } catch {
      alert('Microphone access is unavailable. You can still upload an audio file.')
    }
  }

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop()
  }

  const saveReport = async () => {
    if (!diagnosis) return
    const next = [diagnosis, ...history.filter((item) => item.id !== diagnosis.id)]
    setHistory(next)
    localStorage.setItem('sonafix-history', JSON.stringify(next))
    const authToken = localStorage.getItem('sonafix-token')
    if (authToken) {
      await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(diagnosis),
      }).catch(() => undefined)
    }
  }

  const diagnosisText = () => {
    if (!diagnosis) return ''
    return `${t(`appliances.${selected.id}`)}. ${diagnosis.title}. ${diagnosis.confidence}% ${t('demoConfidence')}. ${t('safetyDisclaimer')} ${t('safeObservationText')}`
  }

  const speak = (text = diagnosisText()) => {
    if (!checkVoiceAvailability()) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    const voices = window.speechSynthesis.getVoices()
    const locale = langLocale[language].toLowerCase()
    const voice = voices.find((item) => item.lang.toLowerCase().replace('_', '-').startsWith(locale))
      || voices.find((item) => item.lang.toLowerCase().startsWith(locale.split('-')[0]))
    if (voice) utterance.voice = voice
    utterance.lang = langLocale[language]
    utterance.rate = 0.92
    utterance.onend = () => setSpeechStatus('idle')
    utterance.onerror = () => {
      setSpeechStatus('idle')
      setVoiceWarning('Speech playback stopped because the browser could not play this narration.')
    }
    utteranceRef.current = utterance
    window.speechSynthesis.speak(utterance)
    setSpeechStatus('playing')
  }

  const pauseSpeech = () => {
    window.speechSynthesis.pause()
    setSpeechStatus('paused')
  }
  const resumeSpeech = () => {
    window.speechSynthesis.resume()
    setSpeechStatus('playing')
  }
  const stopSpeech = () => {
    window.speechSynthesis.cancel()
    setSpeechStatus('idle')
  }
  const replaySpeech = () => speak()

  const handleAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setAuthError('')
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') || '')
    const password = String(form.get('password') || '')
    if (authMode === 'forgot') {
      try {
        const response = await fetch('/api/auth/forgot-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
        const data = await response.json()
        setAuthError(response.ok ? 'Reset instructions submitted.' : data.error)
      } catch { setAuthError('Password recovery requires the backend email service.') }
      return
    }
    const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login'
    const body = authMode === 'register'
      ? { name: form.get('name'), email, password }
      : { email, password }
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      localStorage.setItem('sonafix-token', data.token)
      localStorage.setItem('sonafix-user', JSON.stringify(data.user))
      setUser(data.user)
      setScreen('diagnose')
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Authentication failed.')
    }
  }

  const logout = () => {
    stopSpeech()
    localStorage.removeItem('sonafix-token')
    localStorage.removeItem('sonafix-user')
    setUser(null)
    setLogoutOpen(false)
    setScreen('auth')
  }

  const saveAppliance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const tokenValue = localStorage.getItem('sonafix-token')
    const response = await fetch('/api/appliances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenValue}` },
      body: JSON.stringify(applianceForm),
    })
    if (!response.ok) return
    const appliance = await response.json()
    setRegisteredAppliances((items) => [appliance, ...items])
    setApplianceFormOpen(false)
  }

  const deleteAppliance = async (id: string) => {
    const tokenValue = localStorage.getItem('sonafix-token')
    await fetch(`/api/appliances/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokenValue}` } })
    setRegisteredAppliances((items) => items.filter((item) => item.id !== id))
  }

  const saveMaintenance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!registeredAppliances[0]) return
    const form = new FormData(event.currentTarget)
    const tokenValue = localStorage.getItem('sonafix-token')
    await fetch('/api/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenValue}` },
      body: JSON.stringify({
        applianceId: registeredAppliances[0].id,
        title: form.get('title'),
        dueDate: form.get('dueDate'),
        notes: form.get('notes'),
      }),
    })
    setScreen('maintenance')
  }

  const reportSummary = () => {
    if (!diagnosis) return ''
    const answers = Object.entries(questionAnswers).map(([key, value]) => `${key}: ${value}`).join('\n')
    return `SonaFix Technician Summary\nAppliance: ${diagnosis.appliance}\nProblem: ${diagnosis.title}\nInitial observation: Demonstration result - no real AI confidence percentage.\nDate: ${diagnosis.date}\nQuestionnaire answers:\n${answers || 'No troubleshooting answers recorded.'}\nSafety: Stop use if smoke, burning smell, sparking or water near electrical components is present.`
  }

  const downloadPdf = () => {
    if (!diagnosis) return
    const pdf = new jsPDF({ unit: 'pt', format: 'a4' })
    const teal = [25, 143, 144] as const
    pdf.setFillColor(...teal)
    pdf.rect(0, 0, 595, 74, 'F')
    pdf.setTextColor(255, 255, 255)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(22)
    pdf.text('SonaFix', 42, 47)
    pdf.setFontSize(11)
    pdf.text(t('preliminaryDiagnosis'), 390, 47)
    pdf.setTextColor(36, 48, 70)
    let y = 110
    const addSection = (title: string, lines: string[]) => {
      pdf.setFillColor(234, 246, 245)
      pdf.roundedRect(38, y - 18, 519, 24, 5, 5, 'F')
      pdf.setTextColor(...teal)
      pdf.setFont('helvetica', 'bold')
      pdf.text(title, 48, y)
      y += 20
      pdf.setTextColor(70, 78, 92)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(10)
      lines.forEach((line) => {
        const wrapped = pdf.splitTextToSize(line, 500)
        if (y + wrapped.length * 12 > 790) { pdf.addPage(); y = 50 }
        pdf.text(wrapped, 48, y)
        y += wrapped.length * 12 + 4
      })
      y += 12
    }
    pdf.setFontSize(10)
    addSection('A. Diagnosis Summary', [`Report ID: ${diagnosis.id}`, `Date: ${diagnosis.date}`, `Appliance: ${diagnosis.appliance}`, `Status: ${diagnosis.title}`, `Confidence: ${diagnosis.confidence == null ? 'Not reported - demonstration result' : `${diagnosis.confidence}%`}`, 'Recording duration: approximately 10 seconds'])
    addSection('B. Observed Sound Analysis', ['No real AI model or verified sound measurements are currently connected. This demonstration describes a possible imbalance pattern but has not analysed the saved recording.', 'Recording quality, frequency observations and reference-sound differences require a trained model and controlled evaluation.'])
    addSection('C. Possible Causes', ['1. Load imbalance or uneven load distribution', '2. Loose external component or uneven floor placement', '3. Mechanical wear', '4. Appliance-specific drainage or airflow noise'])
    addSection('D. Troubleshooting Answers', Object.entries(questionAnswers).map(([key, value]) => `${key}: ${value}`).concat(Object.keys(questionAnswers).length ? [] : ['No questionnaire answers recorded.']))
    addSection('E. Safe Preliminary Observations', ['Observe whether the appliance is level and whether the noise changes with operating phase.', 'Check only visible external obstructions and normal door or panel closure.', 'Do not open electrical parts or attempt internal repairs.'])
    addSection('F. Diagnostic Assessment', ['Initial assessment is preliminary and is not a confirmed internal fault. User observations must be combined with a qualified inspection when symptoms persist.'])
    addSection('G. Recommended Next Steps', ['Use only manufacturer-approved maintenance instructions.', 'Stop operation if there is smoke, sparking, burning smell or water near electrical components.', 'Seek qualified technician inspection if the issue continues or performance deteriorates.'])
    addSection('I. Technician-Ready Summary', reportSummary().split('\n'))
    addSection('J. Cost Estimates', ['Replacement part and labour figures shown by the interface are illustrative estimates, not quotations or current local prices.'])
    addSection('K. Limitations', ['SonaFix is an aid and cannot replace professional diagnosis. The current prototype does not claim to make real acoustic predictions.'])
    pdf.save(`SonaFix-${diagnosis.id.slice(0, 8)}.pdf`)
  }

  const copySummary = async () => {
    await navigator.clipboard.writeText(reportSummary())
  }
  const shareSummary = async () => {
    if (navigator.share) await navigator.share({ title: 'SonaFix Technician Summary', text: reportSummary() })
    else await copySummary()
  }

  const startVoiceInput = () => {
    type RecognitionInstance = {
      lang: string
      continuous: boolean
      interimResults: boolean
      onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null
      onerror: (() => void) | null
      start: () => void
    }
    type RecognitionConstructor = new () => RecognitionInstance
    const speechWindow = window as unknown as {
      SpeechRecognition?: RecognitionConstructor
      webkitSpeechRecognition?: RecognitionConstructor
    }
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition
    if (!Recognition) {
      alert(t('voiceUnavailable'))
      return
    }
    const recognition = new Recognition()
    recognition.lang = langLocale[language]
    recognition.continuous = false
    recognition.interimResults = false
    recognition.onresult = (event) => setChatInput(event.results[0]?.[0]?.transcript || '')
    recognition.onerror = () => setChatInput((current) => current)
    recognition.start()
  }

  const sendChat = async (message = chatInput) => {
    const text = message.trim()
    if (!text) return
    setChatMessages((messages) => [...messages, { role: 'user', text }])
    setChatInput('')
    setChatTyping(true)
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('sonafix-token') || ''}`,
        },
        body: JSON.stringify({
          message: text,
          history: chatMessages,
          language,
          appliance: selected.name,
          conversationId,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'HomeBot could not respond.')
      setChatMessages((messages) => [...messages, { role: 'assistant', text: data.reply }])
    } catch (error) {
      const providerMessage = error instanceof Error ? error.message : 'The AI provider is unavailable.'
      setChatMessages((messages) => [
        ...messages,
        { role: 'assistant', text: providerMessage.includes('No AI provider is configured')
          ? providerMessage
          : `AI service unavailable: ${providerMessage}` },
      ])
    } finally {
      setChatTyping(false)
    }
  }

  if (screen === 'splash') return (
    <main className="splash-page">
      <div className="splash-art" aria-hidden="true">
        <div className="splash-house"><House size={74} strokeWidth={1.4} /><div className="sound-waves"><span /><span /><span /></div></div>
      </div>
      <div className="splash-content">
        <div className="brand splash-brand"><span className="brand-mark"><Activity size={24} /></span><span>Sona<span>Fix</span></span></div>
        <h1>{t('tagline')}</h1>
        <p>{t('taglineSub')}</p>
        <div className="splash-language">{languageNames.map(([code, name]) => <button key={code} className={language === code ? 'chosen' : ''} onClick={() => changeLanguage(code)}>{name}</button>)}</div>
        <button className="primary-button splash-button" onClick={() => setScreen('auth')}>{t('getStarted')} <ArrowLeft className="arrow-forward" size={18} /></button>
      </div>
    </main>
  )

  if (screen === 'auth') return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand auth-brand"><span className="brand-mark"><Activity size={21} /></span><span>Sona<span>Fix</span></span></div>
        <h1>{authMode === 'signin' ? t('welcomeBack') : authMode === 'register' ? t('createAccount') : t('resetPassword')}</h1>
        <p>{authMode === 'signin' ? 'Sign in to access your appliance reports.' : authMode === 'register' ? 'Keep your diagnosis reports private and saved.' : 'Enter your account email.'}</p>
        <form onSubmit={handleAuth}>
          {authMode === 'register' && <label>{t('fullName')}<input name="name" required placeholder={t('fullName')} /></label>}
          <label>{t('email')}<input name="email" type="email" required placeholder="name@example.com" /></label>
          {authMode !== 'forgot' && (
            <label>{t('password')}<div className="password-field"><input name="password" type={showPassword ? 'text' : 'password'} required minLength={8} /><button type="button" onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
          )}
          {authMode === 'signin' && <div className="auth-options"><label className="check-label"><input type="checkbox" /> {t('rememberMe')}</label><button type="button" onClick={() => setAuthMode('forgot')}>{t('forgotPassword')}</button></div>}
          {authError && <div className="auth-error">{authError}</div>}
          <button className="primary-button auth-submit" type="submit">{authMode === 'signin' ? t('signIn') : authMode === 'register' ? t('createAccount') : t('submitReset')}</button>
        </form>
        {authMode !== 'forgot' ? <p className="auth-switch">{authMode === 'signin' ? 'New to SonaFix?' : 'Already have an account?'} <button onClick={() => setAuthMode(authMode === 'signin' ? 'register' : 'signin')}>{authMode === 'signin' ? t('createAccount') : t('signIn')}</button></p> : <button className="auth-back" onClick={() => setAuthMode('signin')}><ArrowLeft size={15} /> {t('backToSignIn')}</button>}
      </section>
    </main>
  )

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setScreen('dashboard')}><span className="brand-mark"><Activity size={21} /></span><span>Sona<span>Fix</span></span></button>
        <nav className="nav-links">
          <button className={screen === 'dashboard' ? 'active' : ''} onClick={() => setScreen('dashboard')}><House size={18} /><span>Home</span></button>
          <button className={screen === 'history' ? 'active' : ''} onClick={() => setScreen('history')}><History size={18} /><span>History</span></button>
          <button className={screen === 'homebot' ? 'active' : ''} onClick={() => setScreen('homebot')}><Bot size={18} /><span>HomeBot</span></button>
          <button className={screen === 'profile' ? 'active' : ''} onClick={() => setScreen('profile')}><UserRound size={18} /><span>Profile</span></button>
        </nav>
        <div className="header-actions">
          <div className="language-wrap">
            <button className="language-button" onClick={() => setLanguageOpen(!languageOpen)}><Languages size={16} /> {language.toUpperCase()} <ChevronDown size={15} /></button>
            {languageOpen && <div className="language-menu">{languageNames.map(([code, name]) => <button key={code} onClick={() => changeLanguage(code)}>{name}</button>)}</div>}
          </div>
          <button className="profile-button" onClick={() => setScreen('profile')}><UserRound size={17} /></button>
        </div>
      </header>

      {screen === 'dashboard' && (
        <main className="sonafix-dashboard">
          <section className="dashboard-welcome">
            <div>
              <p className="dashboard-greeting">Good Morning, {user?.name?.split(' ')[0] || 'User'}</p>
              <p>A healthier home, a happier you.</p>
            </div>
            <button className="profile-avatar-button" onClick={() => setScreen('profile')}><UserRound size={20} /></button>
          </section>

          <button className="diagnose-hero" onClick={() => setScreen('diagnose')}>
            <span className="hero-icon"><Mic size={30} /></span>
            <span><strong>Diagnose Any Appliance</strong><small>Record sound or get help</small></span>
            <Activity size={22} />
          </button>

          <label className="appliance-search">
            <input value={applianceSearch} onChange={(event) => setApplianceSearch(event.target.value)} placeholder="Search for appliance" />
            <span><Activity size={17} /></span>
          </label>

          <div className="dashboard-section-title"><h2>Appliances</h2><button onClick={() => setScreen('appliances')}>More</button></div>
          <div className="reference-appliance-grid">
            {appliances.filter((item) => item.name.toLowerCase().includes(applianceSearch.toLowerCase())).slice(0, 8).map((item) => {
              const Icon = item.icon
              return (
                <button key={item.id} className="reference-appliance-card" onClick={() => { setSelected(item); setScreen(item.supported ? 'diagnose' : 'appliances') }}>
                  <span style={{ '--accent': item.accent } as CSSProperties}><Icon size={30} strokeWidth={1.7} /></span>
                  <strong>{item.name}</strong>
                </button>
              )
            })}
          </div>

          <div className="dashboard-section-title"><h2>Quick Actions</h2></div>
          <div className="quick-action-row">
            <button onClick={() => setScreen('homebot')}><span><Bot size={23} /></span><strong>HomeBot</strong></button>
            <button onClick={() => setScreen('history')}><span><History size={23} /></span><strong>History</strong></button>
            <button onClick={() => setScreen('settings')}><span><Activity size={23} /></span><strong>Settings</strong></button>
          </div>
        </main>
      )}

      {screen === 'diagnose' && (
        <main className={`main-content ${phase === 'result' ? 'result-mode' : ''}`}>
          {phase !== 'result' ? (
            <>
              <section className="appliance-section">
                <div className="section-heading"><div><p className="eyebrow">STEP 1 OF 2</p><h1>{t('chooseAppliance')}</h1><p>{t('chooseApplianceSub')}</p></div></div>
                <div className="appliance-grid">
                  {appliances.map((item) => {
                    const Icon = item.icon
                    return <button key={item.id} className={`appliance-card ${selected.id === item.id ? 'selected' : ''}`} onClick={() => setSelected(item)}>
                      {selected.id === item.id && <CheckCircle2 className="card-check" size={18} />}
                      <span className="appliance-icon" style={{ '--accent': item.accent } as CSSProperties}><Icon size={30} /></span>
                      <span className="appliance-name">{t(`appliances.${item.id}`)}</span><span className={item.supported ? 'status supported' : 'status catalog'}>{item.supported ? t('supported') : t('catalogueOnly')}</span>
                    </button>
                  })}
                </div>
              </section>
              <aside className="record-panel">
                <div className="record-heading"><p className="eyebrow">STEP 2 OF 2</p><h2>{t('recordSound')}</h2></div>
                {phase === 'idle' && <>
                  <div className="record-visual idle"><span className="mic-button"><Mic size={34} /></span></div>
                  <h3>{t('readyToRecord')}</h3><p className="record-tip">{t('recordTip')}</p>
                  <label className="consent-row"><input type="checkbox" checked={recordingConsent} onChange={(event) => setRecordingConsent(event.target.checked)} /> {t('saveRecordingConsent')}</label>
                  <button className="primary-button" onClick={startRecording}><Mic size={18} /> {t('startRecording')}</button>
                  <button className="secondary-button" onClick={() => fileInputRef.current?.click()}><Upload size={17} /> {t('uploadAudio')}</button>
                  <button className="secondary-button" onClick={() => imageInputRef.current?.click()}><Camera size={17} /> Upload or capture image</button>
                  <input ref={fileInputRef} type="file" accept="audio/*" hidden onChange={() => makeDiagnosis()} />
                  <input ref={imageInputRef} type="file" accept="image/*" capture="environment" multiple hidden onChange={(event) => setImageFiles(Array.from(event.target.files || []).slice(0, 4))} />
                  {imageFiles.length > 0 && <div className="selected-files">{imageFiles.map((file) => <span key={file.name}><ImageIcon size={13} /> {file.name}</span>)}</div>}
                  {imageFiles.length > 0 && <button className="primary-button" onClick={async () => {
                    const form = new FormData()
                    imageFiles.forEach((file) => form.append('images', file))
                    form.append('description', 'Visible appliance condition submitted for inspection')
                    const tokenValue = localStorage.getItem('sonafix-token')
                    const uploadResponse = await fetch('/api/diagnosis/upload', { method: 'POST', headers: { Authorization: `Bearer ${tokenValue}` }, body: form })
                    if (!uploadResponse.ok) return
                    const uploaded = await uploadResponse.json()
                    const analysis = await fetch('/api/diagnosis/analyse', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenValue}` },
                      body: JSON.stringify({ appliance: selected.name, description: 'Visible appliance condition', imageFileIds: uploaded.files.map((file: { id: string }) => file.id) }),
                    })
                    if (!analysis.ok) return
                    const details = await analysis.json()
                    setDiagnosis({ id: details.id, appliance: selected.name, title: details.title, confidence: 0, status: 'attention', date: new Date().toLocaleString() })
                    setPhase('result')
                  }}><ImageIcon size={17} /> Analyse selected images</button>}
                </>}
                {phase === 'recording' && <>
                  <div className="record-visual live"><div className="pulse-ring"><span className="mic-button recording"><Square size={18} fill="currentColor" /></span></div></div>
                  <h3 className="timer">00:{String(seconds).padStart(2, '0')}</h3>
                  <button className="stop-button" onClick={stopRecording}><Square size={15} fill="currentColor" /> {t('stopRecording')}</button>
                </>}
                {phase === 'analysing' && <><div className="record-visual analysing"><div className="scanner"><Activity size={38} /></div></div><h3>{t('analysing')}</h3><p className="record-tip">{t('analysing')}</p><div className="progress-track"><span /></div></>}
              </aside>
            </>
          ) : (
            <section className="result-layout">
              <button className="back-button" onClick={() => { stopSpeech(); setPhase('idle'); setDiagnosis(null) }}><ArrowLeft size={18} /> {t('newCheck')}</button>
              {questionOpen ? (
                <div className="questionnaire"><div className="page-heading"><p className="eyebrow">{t('guidedTroubleshooting')}</p><h1>{t('tellUsMore')}</h1></div>
                  {[
                    ['When does the sound occur?', 'During washing', 'During spinning', 'During draining', 'Throughout the cycle'],
                    ['What type of sound?', 'Grinding', 'Clicking', 'Humming', 'Banging', 'Squeaking', 'Other'],
                    ['Is vibration unusual?', 'Yes', 'No', 'Unsure'],
                    ['Is the appliance balanced?', 'Yes', 'No', 'Unsure'],
                    ['Does the sound occur with different loads?', 'Yes', 'No', 'Unsure'],
                    ['Is there visible water leakage?', 'Yes', 'No', 'Unsure'],
                    ['Is an error code displayed?', 'Yes', 'No', 'Unsure'],
                    ['Has the problem started recently?', 'Yes', 'No', 'Unsure'],
                  ].map(([question, ...options]) => <div className="question-row" key={question}><p>{question}</p><div>{options.map((option) => <button key={option} className={questionAnswers[question] === option ? 'chosen' : ''} onClick={() => setQuestionAnswers((answers) => ({ ...answers, [question]: option }))}>{option}</button>)}</div></div>)}
                  <button className="primary-button" onClick={() => setQuestionOpen(false)}>{t('completeAssessment')}</button>
                </div>
              ) : (
                <div className="result-main">
                  <p className="eyebrow">ANALYSIS COMPLETE · DEMONSTRATION</p><h1>{t('preliminaryDiagnosis')}</h1>
                  <div className="diagnosis-card"><div className="diagnosis-status"><AlertTriangle size={24} /></div><div><p className="diagnosis-label">{selected.name}</p><h2>DEMONSTRATION RESULT – NOT A REAL AI PREDICTION</h2><p>The available prototype does not perform real acoustic inference. No fabricated confidence percentage is reported.</p></div><div className="confidence-ring demo-confidence"><strong>—</strong><span>Confidence not reported</span></div></div>
                  <div className="explanation-grid">
                    <div className="info-card"><div className="info-icon"><Info size={20} /></div><div><h3>{t('whatItMayMean')}</h3><p>{t('demonstrationExplanation')}</p></div></div>
                    <div className="info-card next-card"><div className="info-icon"><ShieldCheck size={20} /></div><div><h3>{t('safeNextStep')}</h3><p>{t('safeObservationText')}</p></div></div>
                  </div>
                  <div className="detail-grid">
                    <div className="detail-card"><h3>{t('possibleCauses')}</h3><ol><li><strong>Load imbalance</strong><span>May explain repeated rattling or uneven movement.</span></li><li><strong>Loose external component</strong><span>Needs visual, non-invasive observation.</span></li><li><strong>Mechanical wear</strong><span>Professional confirmation may be necessary.</span></li></ol></div>
                    <div className="detail-card"><h3>{t('informationMissing')}</h3><ul><li>Operating phase</li><li>Sound type</li><li>Visible vibration or leakage</li><li>Error code, if any</li></ul><button className="secondary-button" onClick={() => setQuestionOpen(true)}>{t('answerQuestions')}</button></div>
                  </div>
                  {Object.keys(questionAnswers).length > 0 && <div className="assessment-card"><h3>Updated preliminary assessment</h3><p>{Object.entries(questionAnswers).map(([key, value]) => `${key}: ${value}`).join(' · ')}</p><p>Questionnaire responses are additional observations, not confirmation of an internal fault.</p></div>}
                  <div className="cost-card"><div><p className="eyebrow">ESTIMATED COSTS</p><h3>Repair vs. replacement</h3></div><div className="cost-options"><div><span>Possible parts</span><strong>Illustrative</strong></div><div><span>Labour / service</span><strong>Illustrative</strong></div></div><p className="cost-note">No actual local cost data was sourced. Values shown are not quotations.</p></div>
                  {voiceWarning && <p className="voice-warning">{voiceWarning}</p>}
                  <div className="voice-controls"><button className="secondary-button" onClick={replaySpeech}><Volume2 size={18} /> {t('listen')}</button>{speechStatus === 'playing' && <><button onClick={pauseSpeech}><Pause size={16} /> {t('pause')}</button><button onClick={stopSpeech}><StopCircle size={16} /> {t('stop')}</button></>}{speechStatus === 'paused' && <><button onClick={resumeSpeech}><Play size={16} /> {t('resume')}</button><button onClick={stopSpeech}><StopCircle size={16} /> {t('stop')}</button></>}<span>{speechStatus === 'playing' ? 'Playing' : speechStatus === 'paused' ? 'Paused' : ''}</span></div>
                  <div className="tech-summary"><div><p className="eyebrow">TECHNICIAN-READY INFORMATION</p><h3>{t('technicianSummary')}</h3><p>{reportSummary()}</p></div><div className="summary-actions"><button onClick={copySummary}><Copy size={16} /> {t('copy')}</button><button onClick={downloadPdf}><Download size={16} /> {t('downloadPdf')}</button><button onClick={shareSummary}><Share2 size={16} /> {t('share')}</button></div></div>
                  {savedAudioUrl && <audio className="recording-player" src={savedAudioUrl} controls />}
                  <div className="result-actions"><button className="primary-button" onClick={saveReport}><CheckCircle2 size={18} /> {t('saveHistory')}</button><button className="secondary-button" onClick={() => setScreen('repair')}><ShieldCheck size={18} /> View Repair Guide</button><button className="secondary-button" onClick={() => setScreen('homebot')}><Bot size={18} /> {t('askHomeBot')}</button></div>
                </div>
              )}
            </section>
          )}
        </main>
      )}

      {screen === 'appliances' && (
        <main className="module-page">
          <div className="page-heading with-action"><div><p className="eyebrow">MORE APPLIANCES</p><h1>Appliance catalogue</h1></div><button className="back-icon" onClick={() => setScreen('dashboard')}><ArrowLeft size={18} /></button></div>
          <label className="appliance-search catalogue-search"><input value={applianceSearch} onChange={(event) => setApplianceSearch(event.target.value)} placeholder="Search appliance" /><span><Activity size={17} /></span></label>
          <div className="catalogue-categories">
            <button className="chosen">All</button><button>Laundry</button><button>Cooling</button><button>Kitchen</button><button>Utilities</button>
          </div>
          <div className="catalogue-grid">
            {appliances.filter((item) => item.name.toLowerCase().includes(applianceSearch.toLowerCase())).map((item) => {
              const Icon = item.icon
              return <button key={item.id} className="catalogue-card" onClick={() => { if (!item.supported) { setSelected(item); setScreen('diagnose') } else { setSelected(item); setScreen('diagnose') } }}>
                <span className="catalogue-icon" style={{ '--accent': item.accent } as CSSProperties}><Icon size={34} /></span>
                <strong>{item.name}</strong>
                <small className={item.supported ? 'supported-text' : ''}>{item.supported ? 'Supported' : 'Future support'}</small>
              </button>
            })}
          </div>
          {registeredAppliances.length ? <div className="appliance-management-grid">{registeredAppliances.map((item) => <article className="management-card" key={item.id}><span className="management-icon"><WashingMachine size={24} /></span><div><h3>{item.brand || item.category}</h3><p>{item.category}{item.model ? ` · ${item.model}` : ''}</p>{item.age && <small>Approx. age: {item.age}</small>}</div><button className="icon-button" onClick={() => deleteAppliance(item.id)}><Trash2 size={16} /></button></article>)}</div> : <div className="empty-state"><span><WashingMachine size={34} /></span><h2>No appliances registered</h2><p>Add an appliance to keep its maintenance and diagnosis history organised.</p></div>}
          {applianceFormOpen && <div className="modal-backdrop"><form className="modal appliance-form" onSubmit={saveAppliance}><button type="button" className="modal-close" onClick={() => setApplianceFormOpen(false)}><X size={18} /></button><h2>Add appliance</h2><label>Category<select value={applianceForm.category} onChange={(event) => setApplianceForm({ ...applianceForm, category: event.target.value })}>{appliances.map((item) => <option key={item.id}>{item.name}</option>)}</select></label><div className="form-grid"><label>Brand<input value={applianceForm.brand} onChange={(event) => setApplianceForm({ ...applianceForm, brand: event.target.value })} placeholder="Example brand" /></label><label>Model<input value={applianceForm.model} onChange={(event) => setApplianceForm({ ...applianceForm, model: event.target.value })} placeholder="Model number" /></label></div><label>Approximate age<input value={applianceForm.age} onChange={(event) => setApplianceForm({ ...applianceForm, age: event.target.value })} placeholder="Example: 3 years" /></label><label>Notes<textarea value={applianceForm.notes} onChange={(event) => setApplianceForm({ ...applianceForm, notes: event.target.value })} /></label><div><button type="button" className="secondary-button" onClick={() => setApplianceFormOpen(false)}>Cancel</button><button className="primary-button" type="submit">Save appliance</button></div></form></div>}
        </main>
      )}

      {screen === 'repair' && (
        <main className="module-page repair-page">
          <div className="repair-heading"><button className="back-icon" onClick={() => setPhase('result')}><ArrowLeft size={18} /></button><div><p className="eyebrow">REPAIR GUIDANCE</p><h1>{selected.name}</h1></div></div>
          <div className="repair-hero"><span><ShieldCheck size={28} /></span><div><p>Possible area to investigate</p><h2>Mechanical wear / imbalance</h2></div></div>
          <section className="repair-card"><h2>Safe next steps</h2><ol><li><span>1</span><div><strong>Observe the operating phase</strong><p>Note whether the sound occurs while washing, draining or spinning.</p></div></li><li><span>2</span><div><strong>Check visible placement</strong><p>Confirm the appliance is level and no visible external object is blocking it.</p></div></li><li><span>3</span><div><strong>Stop unsafe operation</strong><p>Stop use if you notice smoke, burning smell, sparking or water near electrical parts.</p></div></li></ol></section>
          <section className="repair-cost"><div><p>Estimated part cost</p><strong>₹1,000–₹2,500</strong></div><div><p>Estimated service cost</p><strong>₹800–₹1,500</strong></div><small>Illustrative estimates only. Costs vary by model and location.</small></section>
          <div className="safety-banner"><AlertTriangle size={18} /><p>Diagnosis is preliminary. Do not attempt electrical or hazardous repairs yourself. Consult a qualified technician when necessary.</p></div>
        </main>
      )}

      {screen === 'settings' && (
        <main className="module-page settings-page">
          <div className="page-heading"><p className="eyebrow">APP PREFERENCES</p><h1>Settings</h1></div>
          <section className="settings-card"><button onClick={() => setScreen('profile')}><Languages size={19} /><span><strong>Language</strong><small>{languageNames.find(([code]) => code === language)?.[1]}</small></span><ChevronDown size={17} /></button><button><Volume2 size={19} /><span><strong>Voice guidance</strong><small>Browser text-to-speech</small></span><ChevronDown size={17} /></button><button><ShieldCheck size={19} /><span><strong>Privacy</strong><small>Manage saved recordings and reports</small></span><ChevronDown size={17} /></button><button onClick={() => setScreen('maintenance')}><CalendarDays size={19} /><span><strong>Maintenance reminders</strong><small>Scheduled appliance care</small></span><ChevronDown size={17} /></button></section>
        </main>
      )}

      {screen === 'maintenance' && (
        <main className="module-page">
          <div className="page-heading"><p className="eyebrow">PREVENTIVE CARE</p><h1>Maintenance</h1></div>
          {registeredAppliances.length ? <form className="maintenance-form" onSubmit={saveMaintenance}><div className="form-grid"><label>Reminder title<input name="title" required placeholder="Clean filter" /></label><label>Due date<input name="dueDate" type="date" required /></label></div><label>Notes<textarea name="notes" placeholder="Optional maintenance instructions" /></label><button className="primary-button" type="submit"><Plus size={17} /> Add reminder</button></form> : <div className="small-empty"><CalendarDays size={30} /><p>Register an appliance before scheduling maintenance.</p><button className="secondary-button" onClick={() => setScreen('appliances')}>Add appliance</button></div>}
          {maintenanceItems.length > 0 && <div className="maintenance-list">{maintenanceItems.map((item) => <article key={item.id}><span><CalendarDays size={18} /></span><div><h3>{item.title}</h3><p>{item.category} · Due {item.due_date}</p></div><strong className={item.status}>{item.status}</strong></article>)}</div>}
        </main>
      )}

      {screen === 'notifications' && (
        <main className="module-page"><div className="page-heading"><p className="eyebrow">UPDATES</p><h1>Notifications</h1></div>{notifications.length ? <div className="notification-list">{notifications.map((item) => <article key={item.id} className={item.unread ? 'unread' : ''}><span><Bell size={18} /></span><div><h3>{item.title}</h3><p>{item.message}</p></div></article>)}</div> : <div className="empty-state"><span><Bell size={34} /></span><h2>No notifications</h2><p>Maintenance and diagnosis updates will appear here.</p></div>}</main>
      )}

      {screen === 'history' && <main className="history-page"><div className="page-heading"><p className="eyebrow">SAVED ON THIS DEVICE</p><h1>{t('history')}</h1></div>{history.length === 0 ? <div className="empty-state"><span><History size={34} /></span><h2>{t('noReports')}</h2><p>{t('noReportsSub')}</p><button className="primary-button" onClick={() => setScreen('diagnose')}>{t('runDiagnosis')}</button></div> : <div className="history-list">{history.map((item) => <article className="history-item" key={item.id}><span className="history-icon"><FileAudio size={22} /></span><button className="history-copy" onClick={() => { setSelected(appliances.find((appliance) => appliance.name === item.appliance) || appliances[0]); setDiagnosis(item); setPhase('result'); setScreen('diagnose') }}><h3>{t(`appliances.${appliances.find((appliance) => appliance.name === item.appliance)?.id || 'washing'}`)}</h3><p>{item.title} · {item.confidence == null ? 'Confidence not reported' : `${item.confidence}% confidence`}</p></button><time><Clock3 size={14} /> {item.date}</time><button className="icon-button" onClick={() => { const next = history.filter((row) => row.id !== item.id); setHistory(next); localStorage.setItem('sonafix-history', JSON.stringify(next)) }}><Trash2 size={17} /></button></article>)}</div>}</main>}

      {screen === 'homebot' && <main className="chat-page"><aside className="chat-sidebar"><div className="chat-brand"><span><Bot size={24} /></span><div><h2>{t('homeBot')}</h2><p>{chatStatus === 'connected' ? 'AI Assistant' : chatStatus === 'loading' ? 'Checking AI connection...' : 'AI provider not configured'}</p></div></div><button className="new-chat" onClick={() => { setConversationId(crypto.randomUUID()); setChatMessages([{ role: 'assistant', text: t('homeBotWelcome') }]) }}>{t('newConversation')}</button><p className="chat-label">{t('suggestedQuestions').toUpperCase()}</p>{[
        'My washing machine is making a loud noise.',
        'My refrigerator is not cooling properly.',
        'How do I maintain my appliances?',
        'What information should I collect for a technician?',
      ].map((suggestion) => <button className="suggestion" key={suggestion} onClick={() => sendChat(suggestion)}>{suggestion}</button>)}{conversationHistory.length > 0 && <><p className="chat-label">CONVERSATIONS</p>{conversationHistory.slice(0, 5).map((conversation) => <button className="suggestion" key={conversation.id} onClick={() => { setConversationId(conversation.id); setChatMessages(conversation.messages.map((message) => ({ role: message.role === 'assistant' ? 'assistant' : 'user', text: message.content }))) }}>{conversation.title}</button>)}</>}</aside><section className="chat-window"><div className="chat-header"><div><span className="bot-avatar"><Bot size={20} /></span><div><h2>{t('homeBot')}</h2><p>{chatStatus === 'connected' ? 'AI Assistant' : chatStatus === 'loading' ? 'Checking AI connection...' : 'AI provider not configured'}</p></div></div><button onClick={() => { setConversationId(crypto.randomUUID()); setChatMessages([]) }} title={t('clearConversation')}><Trash2 size={17} /></button></div><div className="chat-messages">{chatMessages.map((message, index) => <div className={`chat-row ${message.role}`} key={index}><span className="chat-avatar">{message.role === 'assistant' ? <Bot size={17} /> : <UserRound size={17} />}</span><div><p>{message.text}</p>{message.role === 'assistant' && <button className="chat-speak" onClick={() => speak(message.text)}><Volume2 size={14} /> {t('listen')}</button>}</div></div>)}{chatTyping && <div className="chat-row assistant"><span className="chat-avatar"><Bot size={17} /></span><div className="typing"><i /><i /><i /></div></div>}<div ref={chatEndRef} /></div><div className="chat-compose"><input value={chatInput} onChange={(event) => setChatInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void sendChat() }} placeholder={t('chatPlaceholder')} /><button className="mic-chat" onClick={startVoiceInput}><Mic size={18} /></button><button className="send-chat" onClick={() => void sendChat()}><Send size={18} /></button></div></section></main>}

      {screen === 'how' && <main className="how-page"><div className="page-heading"><p className="eyebrow">SIMPLE & PRIVATE</p><h1>How SonaFix works</h1></div><div className="steps-grid">{[['01', Mic, 'Choose an appliance', 'Select a supported appliance category.'], ['02', Mic, 'Capture 10 seconds', 'Record safely near the appliance.'], ['03', Activity, 'Analyse the pattern', 'The proposed workflow uses audio and model patterns.'], ['04', Languages, 'Review guidance', 'Read safe observations and clear limitations.']].map(([number, Icon, title, text]) => { const IconType = Icon as typeof Mic; return <article className="step-card" key={String(number)}><span>{number as string}</span><IconType size={28} /><h2>{title as string}</h2><p>{text as string}</p></article> })}</div></main>}

      {screen === 'profile' && <main className="profile-page"><div className="profile-card"><span className="profile-avatar"><UserRound size={28} /></span><h1>{user?.name || 'SonaFix User'}</h1><p>{user?.email}</p><div className="profile-language"><label>{t('language')}</label>{languageNames.map(([code, name]) => <button key={code} className={language === code ? 'chosen' : ''} onClick={() => changeLanguage(code)}>{name}</button>)}</div><button className="secondary-button" onClick={() => setLogoutOpen(true)}><LogOut size={17} /> {t('logout')}</button></div></main>}
      {logoutOpen && <div className="modal-backdrop"><div className="modal"><button className="modal-close" onClick={() => setLogoutOpen(false)}><X size={18} /></button><h2>{t('logoutConfirm')}</h2><p>{t('noReportsSub')}</p><div><button className="secondary-button" onClick={() => setLogoutOpen(false)}>{t('cancel')}</button><button className="primary-button" onClick={logout}>{t('logout')}</button></div></div></div>}
    </div>
  )
}

export default App
