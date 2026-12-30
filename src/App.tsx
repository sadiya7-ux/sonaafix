import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import {
  Activity, ArrowLeft, Bot, ChevronDown, Clock3, Copy, Download, FileAudio,
  History, House, Languages, Mic, Pause, Play, Send, ShieldCheck,
  Square, StopCircle, Trash2, Upload, Volume2, WashingMachine, Wind, Snowflake,
  ChefHat, Droplets, CheckCircle2, AlertTriangle, UserRound, LogOut, Eye, EyeOff,
  X, Share2, Info, Bell, CalendarDays, Plus, Camera, Image as ImageIcon,
  ThumbsUp, ThumbsDown, HelpCircle, Menu,
} from 'lucide-react'
import { jsPDF } from 'jspdf'
import { useTranslation } from 'react-i18next'
import './index.css'

type LanguageCode = 'en' | 'kn' | 'hi' | 'ta' | 'te' | 'ml' | 'bn' | 'mr'
type Screen =
  | 'splash'
  | 'auth'
  | 'dashboard'
  | 'diagnose'
  | 'history'
  | 'homebot'
  | 'how'
  | 'profile'
  | 'appliances'
  | 'maintenance'
  | 'notifications'
  | 'repair'
  | 'settings'
type Phase = 'idle' | 'recording' | 'analysing' | 'result'
type CategoryFilter = 'All' | 'Laundry' | 'Cooling' | 'Kitchen' | 'Utilities'

type Appliance = {
  id: string
  name: string
  categoryGroup: Exclude<CategoryFilter, 'All'>
  icon: typeof WashingMachine
  supported: boolean
  accent: string
}

type UploadedFileMeta = {
  id: string
  kind: 'audio' | 'image'
  name: string
  url: string
  mimeType: string
  size: number
}

type DiagnosisCause = {
  name: string
  confidence: number
  check: string
}

type Diagnosis = {
  id: string
  appliance: string
  title: string
  confidence: number | null
  status: 'attention' | 'normal'
  date: string
  summary?: string
  causes?: DiagnosisCause[]
  safeChecks?: string[]
  enoughEvidence?: boolean
  audioObservations?: string
  imageObservations?: string
  aiFindings?: string | null
  audioUrl?: string
  imageUrls?: string[]
  questionnaire?: Record<string, string>
}

type ChatMessage = { role: 'user' | 'assistant'; text: string; isError?: boolean }
type RegisteredAppliance = { id: string; category: string; brand: string; model: string; age: string; notes: string }
type MaintenanceItem = { id: string; appliance_id: string; category: string; title: string; due_date: string; status: string; notes?: string }
type NotificationItem = { id: string; title: string; message: string; unread: number; created_at?: string }
type ConversationItem = { id: string; title: string; messages: Array<{ role: string; content: string }> }

const appliances: Appliance[] = [
  { id: 'washing', name: 'Washing machine', categoryGroup: 'Laundry', icon: WashingMachine, supported: true, accent: '#3974ea' },
  { id: 'refrigerator', name: 'Refrigerator', categoryGroup: 'Cooling', icon: Snowflake, supported: true, accent: '#19a7a0' },
  { id: 'fan', name: 'Ceiling fan', categoryGroup: 'Cooling', icon: Wind, supported: true, accent: '#7c63df' },
  { id: 'ac', name: 'Air conditioner', categoryGroup: 'Cooling', icon: Snowflake, supported: true, accent: '#5b83cb' },
  { id: 'mixer', name: 'Mixer / grinder', categoryGroup: 'Kitchen', icon: ChefHat, supported: false, accent: '#dc8a45' },
  { id: 'pump', name: 'Water pump', categoryGroup: 'Utilities', icon: Droplets, supported: true, accent: '#3c93bc' },
  { id: 'microwave', name: 'Microwave oven', categoryGroup: 'Kitchen', icon: ChefHat, supported: false, accent: '#d18a54' },
  { id: 'dishwasher', name: 'Dishwasher', categoryGroup: 'Laundry', icon: WashingMachine, supported: false, accent: '#4f9db1' },
  { id: 'television', name: 'Television', categoryGroup: 'Utilities', icon: Activity, supported: false, accent: '#6975b8' },
  { id: 'geyser', name: 'Geyser', categoryGroup: 'Utilities', icon: Droplets, supported: false, accent: '#e46f5d' },
  { id: 'purifier', name: 'Water purifier', categoryGroup: 'Kitchen', icon: Droplets, supported: false, accent: '#42a7b8' },
  { id: 'exhaust', name: 'Exhaust fan', categoryGroup: 'Cooling', icon: Wind, supported: false, accent: '#7fa182' },
]

const languageNames: [LanguageCode, string][] = [
  ['en', 'English'], ['kn', 'ಕನ್ನಡ'], ['hi', 'हिन्दी'], ['ta', 'தமிழ்'],
  ['te', 'తెలుగు'], ['ml', 'മലയാളം'], ['bn', 'বাংলা'], ['mr', 'मराठी'],
]

const langLocale: Record<LanguageCode, string> = {
  en: 'en-IN', kn: 'kn-IN', hi: 'hi-IN', ta: 'ta-IN', te: 'te-IN', ml: 'ml-IN', bn: 'bn-IN', mr: 'mr-IN',
}

const inconclusiveDiagnosisMessage =
  'Please record again closer to the appliance, with the microphone unobstructed while the appliance is running.'

function getQuestionsForAppliance(applianceName: string): string[][] {
  const lower = applianceName.toLowerCase()
  if (lower.includes('refrigerator')) {
    return [
      ['Where is the sound loudest?', 'Lower rear (compressor)', 'Inside freezer', 'Side walls / rattle', 'Unsure'],
      ['What type of sound?', 'Repeated clicking', 'Loud buzzing/humming', 'Scraping fan noise', 'Other'],
      ['How is cooling performance?', 'Cooling normally', 'Freezer cold, fridge warm', 'Not cooling', 'Burning smell'],
    ]
  }
  if (lower.includes('fan') || lower.includes('air conditioner')) {
    return [
      ['When does the noise occur?', 'At low speed', 'At high speed', 'Cooling mode only', 'Continuously'],
      ['What type of sound?', 'Bearing squeak', 'Blade wobble / rattle', 'Electrical hum', 'Hissing'],
      ['Any accompanying symptoms?', 'Normal airflow', 'Reduced airflow / cooling', 'Water dripping', 'Burning smell'],
    ]
  }
  return [
    ['When does the sound occur?', 'During washing / main cycle', 'During spinning / high load', 'During draining / startup', 'Throughout operation'],
    ['What type of sound?', 'Grinding', 'Clicking', 'Humming', 'Banging', 'Squeaking', 'Other'],
    ['Is vibration unusual?', 'Yes', 'No', 'Unsure'],
    ['Is the appliance balanced?', 'Yes', 'No', 'Unsure'],
    ['Is there visible water leakage?', 'Yes', 'No', 'Unsure'],
    ['Is an error code displayed?', 'Yes', 'No', 'Unsure'],
    ['Has the problem started recently?', 'Yes', 'No', 'Unsure'],
  ]
}

function App() {
  const { t, i18n } = useTranslation()
  const [screen, setScreen] = useState<Screen>(() =>
    localStorage.getItem('sonafix-token') ? 'dashboard' : 'splash'
  )
  const rawLang = (i18n.resolvedLanguage || i18n.language || 'en').slice(0, 2)
  const language: LanguageCode = rawLang in langLocale ? (rawLang as LanguageCode) : 'en'

  const [languageOpen, setLanguageOpen] = useState(false)
  const [selected, setSelected] = useState<Appliance>(appliances[0])
  const [phase, setPhase] = useState<Phase>('idle')
  const [seconds, setSeconds] = useState(10)
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null)
  const [diagnosisError, setDiagnosisError] = useState('')
  const [history, setHistory] = useState<Diagnosis[]>([])

  const [authMode, setAuthMode] = useState<'signin' | 'register' | 'forgot'>('signin')
  const [authError, setAuthError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [user, setUser] = useState<{ name: string; email: string } | null>(() => {
    try {
      const saved = localStorage.getItem('sonafix-user')
      return saved ? JSON.parse(saved) : null
    } catch {
      return null
    }
  })
  const [logoutOpen, setLogoutOpen] = useState(false)

  const [recordingConsent, setRecordingConsent] = useState(true)
  const [recordedAudioFile, setRecordedAudioFile] = useState<File | null>(null)
  const [savedAudioUrl, setSavedAudioUrl] = useState<string | null>(null)
  const [protectedAudioPreviewUrl, setProtectedAudioPreviewUrl] = useState<string | null>(null)
  const [protectedImagePreviews, setProtectedImagePreviews] = useState<string[]>([])
  const [imageFiles, setImageFiles] = useState<File[]>([])
  const [problemDescription, setProblemDescription] = useState('')
  const [questionAnswers, setQuestionAnswers] = useState<Record<string, string>>({})
  const [questionOpen, setQuestionOpen] = useState(false)

  const [speechStatus, setSpeechStatus] = useState<'idle' | 'playing' | 'paused'>('idle')
  const [speechTargetId, setSpeechTargetId] = useState<string | null>(null)
  const [voiceWarning, setVoiceWarning] = useState('')
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = localStorage.getItem('sonafix-chat')
      return saved
        ? (JSON.parse(saved) as ChatMessage[])
        : [{ role: 'assistant', text: "Hello! I'm HomeBot, your SonaFix home assistant." }]
    } catch {
      return [{ role: 'assistant', text: "Hello! I'm HomeBot, your SonaFix home assistant." }]
    }
  })
  const [chatInput, setChatInput] = useState('')
  const [chatTyping, setChatTyping] = useState(false)
  const [chatStatus, setChatStatus] = useState<
    'loading' | 'connected' | 'unconfigured' | 'unavailable' | 'invalid-key' | 'rate-limited'
  >('loading')
  const [chatProviderInfo, setChatProviderInfo] = useState('')
  const [conversationId, setConversationId] = useState(
    () => localStorage.getItem('sonafix-conversation-id') || crypto.randomUUID()
  )
  const [conversationHistory, setConversationHistory] = useState<ConversationItem[]>([])
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  const [registeredAppliances, setRegisteredAppliances] = useState<RegisteredAppliance[]>([])
  const [maintenanceItems, setMaintenanceItems] = useState<MaintenanceItem[]>([])
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [applianceFormOpen, setApplianceFormOpen] = useState(false)
  const [applianceForm, setApplianceForm] = useState({
    category: 'Washing machine',
    brand: '',
    model: '',
    age: '',
    notes: '',
  })
  const [applianceSearch, setApplianceSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All')
  const [selectedMaintenanceApplianceId, setSelectedMaintenanceApplianceId] = useState('')
  const [feedbackComment, setFeedbackComment] = useState('')
  const [feedbackSubmitted, setFeedbackSubmitted] = useState<boolean | null>(null)
  const [copyToast, setCopyToast] = useState('')

  const clearSessionAndLogout = useCallback(() => {
    window.speechSynthesis?.cancel()
    localStorage.removeItem('sonafix-token')
    localStorage.removeItem('sonafix-user')
    localStorage.removeItem('sonafix-history')
    localStorage.removeItem('sonafix-chat')
    localStorage.removeItem('sonafix-conversation-id')
    setUser(null)
    setHistory([])
    setRegisteredAppliances([])
    setMaintenanceItems([])
    setNotifications([])
    setConversationHistory([])
    setLogoutOpen(false)
    setScreen('auth')
  }, [])

  const changeLanguage = (code: LanguageCode) => {
    void i18n.changeLanguage(code)
    localStorage.setItem('sonafix-language', code)
    setLanguageOpen(false)
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [chatMessages, chatTyping])

  useEffect(() => {
    const existingToken = localStorage.getItem('sonafix-token')
    if (!existingToken) return
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${existingToken}` } })
      .then(async (res) => {
        if (!res.ok) throw new Error('Session expired')
        const data = await res.json()
        if (data?.user) {
          setUser(data.user)
          localStorage.setItem('sonafix-user', JSON.stringify(data.user))
        }
      })
      .catch(() => {
        clearSessionAndLogout()
      })
  }, [clearSessionAndLogout])

  useEffect(() => {
    setChatMessages((messages) => {
      if (messages.length === 1 && messages[0].role === 'assistant' && !messages[0].isError) {
        return [{ role: 'assistant', text: t('homeBotWelcome', "Hello! I'm HomeBot, your SonaFix home assistant.") }]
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

  const checkChatStatus = useCallback(() => {
    setChatStatus('loading')
    fetch('/api/chat/status')
      .then((response) => response.json())
      .then((status) => {
        if (status.connected) {
          setChatStatus('connected')
          setChatProviderInfo([status.provider, status.model].filter(Boolean).join(' • '))
        } else {
          setChatStatus(status.mode || 'unconfigured')
          setChatProviderInfo('')
        }
      })
      .catch(() => {
        setChatStatus('unavailable')
        setChatProviderInfo('')
      })
  }, [])

  useEffect(() => {
    checkChatStatus()
  }, [checkChatStatus])

  useEffect(() => {
    if (screen === 'homebot') checkChatStatus()
  }, [screen, checkChatStatus])

  const loadWorkspaceData = useCallback(async () => {
    const authToken = localStorage.getItem('sonafix-token')
    if (!authToken) return
    const headers = { Authorization: `Bearer ${authToken}` }
    try {
      const [appRes, maintRes, notifRes, repRes, convRes] = await Promise.all([
        fetch('/api/appliances', { headers }),
        fetch('/api/maintenance', { headers }),
        fetch('/api/notifications', { headers }),
        fetch('/api/reports', { headers }),
        fetch('/api/chat/conversations', { headers }),
      ])

      if ([appRes, maintRes, notifRes, repRes].some((r) => r.status === 401)) {
        clearSessionAndLogout()
        return
      }

      const [appliancesData, maintenanceData, notificationRows, reportsData, conversationsData] =
        await Promise.all([
          appRes.ok ? appRes.json() : [],
          maintRes.ok ? maintRes.json() : [],
          notifRes.ok ? notifRes.json() : [],
          repRes.ok ? repRes.json() : [],
          convRes.ok ? convRes.json() : [],
        ])

      setRegisteredAppliances(appliancesData)
      if (appliancesData.length && !selectedMaintenanceApplianceId) {
        setSelectedMaintenanceApplianceId(appliancesData[0].id)
      }
      setMaintenanceItems(maintenanceData)
      setNotifications(notificationRows)
      setConversationHistory(conversationsData)

      if (Array.isArray(reportsData)) {
        const mappedReports: Diagnosis[] = reportsData.map((row: {
          id: string
          appliance: string
          title: string
          confidence: number
          status: 'attention' | 'normal'
          created_at?: string
          details?: Partial<Diagnosis>
        }) => ({
          id: row.id,
          appliance: row.appliance,
          title: row.title,
          confidence:
            row.details?.enoughEvidence === true && typeof row.details.confidence === 'number'
              ? row.details.confidence
              : null,
          status: row.status === 'normal' ? 'normal' : 'attention',
          date: row.details?.date || row.created_at || new Date().toLocaleString(),
          summary: row.details?.summary,
          causes: row.details?.causes,
          safeChecks: row.details?.safeChecks,
          enoughEvidence: row.details?.enoughEvidence === true,
          audioObservations: row.details?.audioObservations,
          imageObservations: row.details?.imageObservations,
          aiFindings: row.details?.aiFindings ?? null,
          audioUrl: row.details?.audioUrl,
          imageUrls: row.details?.imageUrls,
          questionnaire: row.details?.questionnaire,
        }))
        setHistory(mappedReports)
        localStorage.setItem('sonafix-history', JSON.stringify(mappedReports))
      }
    } catch {
      // ignore transient network errors
    }
  }, [clearSessionAndLogout, selectedMaintenanceApplianceId])

  useEffect(() => {
    if (user) void loadWorkspaceData()
  }, [user, screen, loadWorkspaceData])

  useEffect(() => {
    return () => {
      window.speechSynthesis?.cancel()
      streamRef.current?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  useEffect(() => {
    let active = true
    const createdUrls: string[] = []
    setProtectedAudioPreviewUrl(null)
    setProtectedImagePreviews([])

    const authToken = localStorage.getItem('sonafix-token')
    if (phase !== 'result' || !diagnosis || !authToken) return

    const loadBlob = async (url: string) => {
      const resp = await fetch(url, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!resp.ok) return null
      const blob = await resp.blob()
      const objectUrl = URL.createObjectURL(blob)
      createdUrls.push(objectUrl)
      return objectUrl
    }

    if (diagnosis.audioUrl) {
      loadBlob(diagnosis.audioUrl)
        .then((u) => {
          if (active && u) setProtectedAudioPreviewUrl(u)
        })
        .catch(() => undefined)
    }

    if (diagnosis.imageUrls?.length) {
      Promise.all(diagnosis.imageUrls.map((u) => loadBlob(u)))
        .then((urls) => {
          if (active) setProtectedImagePreviews(urls.filter((u): u is string => Boolean(u)))
        })
        .catch(() => undefined)
    }

    return () => {
      active = false
      createdUrls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [phase, diagnosis])

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop()
    }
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
  }, [phase, stopRecording])

  const runServerDiagnosis = async (
    audioToUpload: File | null,
    imagesToUpload: File[],
    answersOverride?: Record<string, string>
  ) => {
    setPhase('analysing')
    setDiagnosisError('')
    setFeedbackSubmitted(null)
    const tokenValue = localStorage.getItem('sonafix-token')
    if (!tokenValue) {
      clearSessionAndLogout()
      return
    }

    try {
      let uploadedFiles: UploadedFileMeta[] = []
      if (audioToUpload || imagesToUpload.length > 0) {
        const form = new FormData()
        if (audioToUpload) form.append('audio', audioToUpload)
        imagesToUpload.forEach((img) => form.append('images', img))
        const uploadResp = await fetch('/api/diagnosis/upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokenValue}` },
          body: form,
        })
        const uploadData = await uploadResp.json()
        if (!uploadResp.ok) throw new Error(uploadData.error || 'File upload failed.')
        uploadedFiles = uploadData.files || []
      }

      const audioIds = uploadedFiles.filter((f) => f.kind === 'audio').map((f) => f.id)
      const imageIds = uploadedFiles.filter((f) => f.kind === 'image').map((f) => f.id)
      const audioUrl = uploadedFiles.find((f) => f.kind === 'audio')?.url
      const imageUrls = uploadedFiles.filter((f) => f.kind === 'image').map((f) => f.url)

      const qa = answersOverride || questionAnswers
      const qaText = Object.entries(qa)
        .map(([k, v]) => `${k}: ${v}`)
        .join('; ')
      const combinedDesc = [problemDescription.trim(), qaText].filter(Boolean).join(' | ')

      const analysisResp = await fetch('/api/diagnosis/analyse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenValue}`,
        },
        body: JSON.stringify({
          appliance: selected.name,
          description: combinedDesc || 'Submitted for preliminary inspection',
          audioFileIds: audioIds,
          imageFileIds: imageIds,
        }),
      })
      const details = await analysisResp.json()
      if (!analysisResp.ok) throw new Error(details.error || 'Diagnosis analysis failed.')

      const result: Diagnosis = {
        id: details.id,
        appliance: selected.name,
        title: details.title,
        confidence:
          details.enoughEvidence === true &&
          typeof details.confidence === 'number' &&
          Number.isFinite(details.confidence) &&
          details.confidence >= 0 &&
          details.confidence <= 100
            ? details.confidence
            : null,
        status: 'attention',
        date: new Date(details.date || Date.now()).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
        summary: details.summary,
        causes: details.causes,
        safeChecks: details.safeChecks,
        enoughEvidence: details.enoughEvidence === true,
        audioObservations: details.audioObservations,
        imageObservations: details.imageObservations,
        aiFindings: details.aiFindings || null,
        audioUrl,
        imageUrls,
        questionnaire: qa,
      }

      setDiagnosis(result)
      setQuestionOpen(false)
      setPhase('result')
      void loadWorkspaceData()
    } catch (err) {
      setDiagnosisError(err instanceof Error ? err.message : 'Diagnosis submission failed.')
      setPhase('idle')
    }
  }

  const startRecording = async () => {
    setDiagnosisError('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setDiagnosisError('Microphone recording is unavailable in this browser or requires localhost/HTTPS.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream

      const supportedMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', ''].find(
        (m) => !m || MediaRecorder.isTypeSupported(m)
      )
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream)

      chunksRef.current = []
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop())
        streamRef.current = null
        const mime = recorder.mimeType || 'audio/webm'
        const blob = new Blob(chunksRef.current, { type: mime })
        const ext = mime.includes('mp4') ? 'm4a' : 'webm'
        const file = new File([blob], `sonafix-recording.${ext}`, { type: mime })
        if (savedAudioUrl) URL.revokeObjectURL(savedAudioUrl)
        const previewUrl = URL.createObjectURL(blob)
        setSavedAudioUrl(previewUrl)
        setRecordedAudioFile(recordingConsent ? file : null)
        void runServerDiagnosis(recordingConsent ? file : null, imageFiles)
      }
      recorder.start()
      mediaRecorderRef.current = recorder
      setSeconds(10)
      setPhase('recording')
    } catch {
      setDiagnosisError('Microphone access was denied or unavailable. You can upload an audio or image file instead.')
    }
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
    setCopyToast('Report saved to history.')
    setTimeout(() => setCopyToast(''), 2500)
  }

  const deleteHistoryReport = async (id: string) => {
    const next = history.filter((row) => row.id !== id)
    setHistory(next)
    localStorage.setItem('sonafix-history', JSON.stringify(next))
    const authToken = localStorage.getItem('sonafix-token')
    if (authToken) {
      await fetch(`/api/reports/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => undefined)
    }
  }

  const diagnosisText = () => {
    if (!diagnosis) return ''
    return [
      `${diagnosis.appliance}.`,
      `${diagnosis.title}.`,
      diagnosis.summary || diagnosis.audioObservations || '',
      ...(diagnosis.causes || []).map(
        (cause) => `${cause.name}, ${cause.confidence}% AI confidence. ${cause.check}`
      ),
      ...(diagnosis.safeChecks || []),
      diagnosis.imageObservations || '',
      t('safeObservationText', 'Check only visible external placement and obstructions. Do not open electrical parts.'),
    ]
      .filter(Boolean)
      .join(' ')
  }

  const speak = (text = diagnosisText(), targetId = 'diagnosis-report') => {
    if (!('speechSynthesis' in window)) {
      setVoiceWarning('Speech playback is unavailable in this browser. The readable explanation remains available.')
      return
    }
    const voices = window.speechSynthesis.getVoices()
    const locale = langLocale[language].toLowerCase()
    const exact =
      voices.find((voice) => voice.lang.toLowerCase().replace('_', '-').startsWith(locale)) ||
      voices.find((voice) => voice.lang.toLowerCase().replace('_', '-').startsWith(language))

    if (voices.length > 0 && !exact) {
      setVoiceWarning(
        t('voiceNotMatching', 'No exact voice installed for this language; using default browser voice.')
      )
    } else {
      setVoiceWarning('')
    }

    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    if (exact) utterance.voice = exact
    utterance.lang = exact ? exact.lang : langLocale[language]
    utterance.rate = 0.94
    utterance.onend = () => {
      setSpeechStatus('idle')
      setSpeechTargetId(null)
    }
    utterance.onerror = () => {
      setSpeechStatus('idle')
      setSpeechTargetId(null)
    }
    utteranceRef.current = utterance
    setSpeechStatus('playing')
    setSpeechTargetId(targetId)
    window.speechSynthesis.speak(utterance)
  }

  const pauseSpeech = () => {
    window.speechSynthesis?.pause()
    setSpeechStatus('paused')
  }
  const resumeSpeech = () => {
    window.speechSynthesis?.resume()
    setSpeechStatus('playing')
  }
  const stopSpeech = () => {
    window.speechSynthesis?.cancel()
    setSpeechStatus('idle')
    setSpeechTargetId(null)
  }

  const handleAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setAuthError('')
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') || '')
    const password = String(form.get('password') || '')
    if (authMode === 'forgot') {
      try {
        const response = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        })
        const data = await response.json()
        setAuthError(response.ok ? 'Reset instructions submitted.' : data.error)
      } catch {
        setAuthError('Password recovery requires the backend email service.')
      }
      return
    }
    const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login'
    const body = authMode === 'register' ? { name: form.get('name'), email, password } : { email, password }
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      localStorage.setItem('sonafix-token', data.token)
      localStorage.setItem('sonafix-user', JSON.stringify(data.user))
      setUser(data.user)
      setScreen('dashboard')
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Authentication failed.')
    }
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
    setSelectedMaintenanceApplianceId((prev) => prev || appliance.id)
    setApplianceForm({ category: 'Washing machine', brand: '', model: '', age: '', notes: '' })
    setApplianceFormOpen(false)
  }

  const deleteAppliance = async (id: string) => {
    const tokenValue = localStorage.getItem('sonafix-token')
    await fetch(`/api/appliances/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenValue}` },
    })
    setRegisteredAppliances((items) => items.filter((item) => item.id !== id))
  }

  const saveMaintenance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const targetApplianceId = selectedMaintenanceApplianceId || registeredAppliances[0]?.id
    if (!targetApplianceId) return
    const formEl = event.currentTarget
    const form = new FormData(formEl)
    const tokenValue = localStorage.getItem('sonafix-token')
    const resp = await fetch('/api/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenValue}` },
      body: JSON.stringify({
        applianceId: targetApplianceId,
        title: form.get('title'),
        dueDate: form.get('dueDate'),
        notes: form.get('notes'),
      }),
    })
    if (resp.ok) {
      formEl.reset()
      await loadWorkspaceData()
    }
  }

  const toggleMaintenanceStatus = async (item: MaintenanceItem) => {
    const tokenValue = localStorage.getItem('sonafix-token')
    const nextStatus = item.status === 'completed' ? 'upcoming' : 'completed'
    const resp = await fetch(`/api/maintenance/${item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenValue}` },
      body: JSON.stringify({ status: nextStatus }),
    })
    if (resp.ok) {
      setMaintenanceItems((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, status: nextStatus } : m))
      )
    }
  }

  const markNotificationRead = async (id: string) => {
    const tokenValue = localStorage.getItem('sonafix-token')
    await fetch(`/api/notifications/${id}/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenValue}` },
    })
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, unread: 0 } : n)))
  }

  const submitFeedback = async (helpful: boolean) => {
    if (!diagnosis) return
    const tokenValue = localStorage.getItem('sonafix-token')
    const resp = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenValue}` },
      body: JSON.stringify({
        targetType: 'diagnosis_report',
        targetId: diagnosis.id,
        helpful,
        comment: feedbackComment,
      }),
    })
    if (resp.ok) {
      setFeedbackSubmitted(helpful)
      setFeedbackComment('')
    }
  }

  const reportSummary = () => {
    if (!diagnosis) return ''
    const qaSource = diagnosis.questionnaire || questionAnswers
    const answers = Object.entries(qaSource)
      .map(([key, value]) => `${key}: ${value}`)
      .join('\n')
    const causes = (diagnosis.causes || [])
      .map((cause, index) => `${index + 1}. ${cause.name} (${cause.confidence}%). ${cause.check}`)
      .join('\n')
    const safeChecks = (diagnosis.safeChecks || [])
      .map((check, index) => `${index + 1}. ${check}`)
      .join('\n')
    return [
      `SonaFix Technician Summary`,
      `Appliance: ${diagnosis.appliance}`,
      `Status: ${diagnosis.title}`,
      `Date: ${diagnosis.date}`,
      `AI confidence: ${diagnosis.confidence === null ? 'Inconclusive' : `${diagnosis.confidence}% (AI estimate, not a verified diagnosis)`}`,
      `Summary: ${diagnosis.summary || diagnosis.audioObservations || 'Inconclusive. Please record again closer to the appliance.'}`,
      `Possible causes:\n${causes || 'No cause could be identified. Please record again closer to the appliance.'}`,
      `Safe checks:\n${safeChecks || 'Check only visible external placement and obstructions. Do not open electrical parts.'}`,
      `Visual Assessment: ${diagnosis.imageObservations || 'No image submitted.'}`,
      `Questionnaire Answers:\n${answers || 'No troubleshooting answers recorded.'}`,
      `Safety: Stop use immediately if smoke, burning smell, sparking, or water near electrical components is present.`,
    ].join('\n\n')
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
    pdf.text(t('preliminaryDiagnosis', 'Preliminary Diagnosis Report'), 370, 47)

    let y = 110
    const addSection = (title: string, lines: string[]) => {
      if (y > 740) {
        pdf.addPage()
        y = 50
      }
      pdf.setFillColor(234, 246, 245)
      pdf.roundedRect(38, y - 18, 519, 24, 5, 5, 'F')
      pdf.setTextColor(...teal)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(11)
      pdf.text(title, 48, y)
      y += 20
      pdf.setTextColor(70, 78, 92)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(10)
      lines.forEach((line) => {
        const wrapped = pdf.splitTextToSize(line, 500) as string[]
        wrapped.forEach((wLine) => {
          if (y > 790) {
            pdf.addPage()
            y = 50
            pdf.setTextColor(70, 78, 92)
            pdf.setFont('helvetica', 'normal')
            pdf.setFontSize(10)
          }
          pdf.text(wLine, 48, y)
          y += 14
        })
        y += 3
      })
      y += 10
    }

    const qaSource = diagnosis.questionnaire || questionAnswers
    const qaLines = Object.entries(qaSource).map(([key, value]) => `${key}: ${value}`)

    addSection('A. Diagnosis Summary', [
      `Report ID: ${diagnosis.id}`,
      `Date: ${diagnosis.date}`,
      `Appliance: ${diagnosis.appliance}`,
      `Status: ${diagnosis.title}`,
      `AI confidence: ${diagnosis.confidence === null ? 'Inconclusive' : `${diagnosis.confidence}% (AI estimate, not a verified diagnosis)`}`,
      diagnosis.summary || diagnosis.audioObservations || 'Please record again closer to the appliance.',
    ])
    if (diagnosis.causes?.length) {
      addSection(
        'B. Possible Causes',
        diagnosis.causes.map(
          (cause, index) => `${index + 1}. ${cause.name} (${cause.confidence}%). ${cause.check}`
        )
      )
    }
    addSection('C. Observed Sound & Visual Analysis', [
      diagnosis.audioObservations || 'No audio recording supplied.',
      diagnosis.imageObservations || 'No image supplied.',
    ])
    addSection(
      'D. Safe Checks',
      diagnosis.safeChecks?.length
        ? diagnosis.safeChecks
        : ['Check only visible external placement and obstructions. Do not open electrical parts.']
    )
    addSection(
      'E. Troubleshooting Answers',
      qaLines.length ? qaLines : ['No questionnaire answers recorded.']
    )
    addSection('F. Safe Preliminary Observations', [
      'Observe whether the appliance is level and whether noise changes with operating phase.',
      'Check only visible external obstructions and normal door/panel closure.',
      'Do not open electrical parts or attempt internal repairs.',
    ])
    addSection('G. Technician-Ready Summary', reportSummary().split('\n'))
    addSection('H. Prototype Limitations', [
      'SonaFix is a prototype workflow based on the BMS Institute of Technology and Management societal project report. It does not guarantee real-world fault diagnoses.',
    ])
    pdf.save(`SonaFix-${diagnosis.id.slice(0, 8)}.pdf`)
  }

  const copySummary = async () => {
    await navigator.clipboard.writeText(reportSummary())
    setCopyToast('Technician summary copied.')
    setTimeout(() => setCopyToast(''), 2200)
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
      alert(t('voiceUnavailable', 'Speech recognition is not supported in this browser.'))
      return
    }
    const recognition = new Recognition()
    recognition.lang = langLocale[language]
    recognition.continuous = false
    recognition.interimResults = false
    recognition.onresult = (event) => setChatInput(event.results[0]?.[0]?.transcript || '')
    recognition.onerror = () => undefined
    recognition.start()
  }

  const sendChat = async (message = chatInput) => {
    const text = message.trim()
    if (!text || chatTyping) return

    const cleanHistory = chatMessages.filter((m) => !m.isError)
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
          history: cleanHistory,
          language,
          appliance: selected.name,
          conversationId,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        if (data?.mode) setChatStatus(data.mode)
        throw new Error(data.error || 'HomeBot could not respond.')
      }
      setChatStatus('connected')
      setChatMessages((messages) => [...messages, { role: 'assistant', text: data.reply }])
      void loadWorkspaceData()
    } catch (error) {
      const providerMessage = error instanceof Error ? error.message : 'The AI provider is unavailable.'
      setChatMessages((messages) => [
        ...messages,
        {
          role: 'assistant',
          isError: true,
          text: providerMessage.includes('No AI provider is configured')
            ? providerMessage
            : `AI service unavailable: ${providerMessage}`,
        },
      ])
    } finally {
      setChatTyping(false)
    }
  }

  const deleteConversation = async (id: string) => {
    const tokenValue = localStorage.getItem('sonafix-token')
    if (!tokenValue) return
    await fetch(`/api/chat/conversations/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenValue}` },
    }).catch(() => undefined)
    setConversationHistory((prev) => prev.filter((c) => c.id !== id))
    if (conversationId === id) {
      setConversationId(crypto.randomUUID())
      setChatMessages([
        { role: 'assistant', text: t('homeBotWelcome', "Hello! I'm HomeBot, your SonaFix home assistant.") },
      ])
    }
  }

  const unreadNotificationsCount = notifications.filter((n) => n.unread).length

  if (screen === 'splash') {
    return (
      <main className="splash-page">
        <div className="splash-art" aria-hidden="true">
          <div className="splash-house">
            <House size={74} strokeWidth={1.4} />
            <div className="sound-waves"><span /><span /><span /></div>
          </div>
        </div>
        <div className="splash-content">
          <div className="brand splash-brand">
            <span className="brand-mark"><Activity size={24} /></span>
            <span>Sona<span>Fix</span></span>
          </div>
          <h1>{t('tagline', 'Listen to your appliances before they break.')}</h1>
          <p>
            {t(
              'taglineSub',
              'BMS Institute of Technology and Management societal project prototype for acoustic & guided appliance triage.'
            )}
          </p>
          <div className="splash-language">
            {languageNames.map(([code, name]) => (
              <button key={code} className={language === code ? 'chosen' : ''} onClick={() => changeLanguage(code)}>
                {name}
              </button>
            ))}
          </div>
          <button className="primary-button splash-button" onClick={() => setScreen('auth')}>
            {t('getStarted', 'Get Started')} <ArrowLeft className="arrow-forward" size={18} />
          </button>
        </div>
      </main>
    )
  }

  if (screen === 'auth') {
    return (
      <main className="auth-page">
        <section className="auth-card">
          <div className="brand auth-brand">
            <span className="brand-mark"><Activity size={21} /></span>
            <span>Sona<span>Fix</span></span>
          </div>
          <h1>
            {authMode === 'signin'
              ? t('welcomeBack', 'Welcome back')
              : authMode === 'register'
                ? t('createAccount', 'Create account')
                : t('resetPassword', 'Reset password')}
          </h1>
          <p>
            {authMode === 'signin'
              ? 'Sign in to access your appliance reports.'
              : authMode === 'register'
                ? 'Keep your diagnosis reports private and saved.'
                : 'Enter your account email.'}
          </p>
          <form onSubmit={handleAuth}>
            {authMode === 'register' && (
              <label>
                {t('fullName', 'Full name')}
                <input name="name" required placeholder={t('fullName', 'Full name')} />
              </label>
            )}
            <label>
              {t('email', 'Email')}
              <input name="email" type="email" required placeholder="name@example.com" />
            </label>
            {authMode !== 'forgot' && (
              <label>
                {t('password', 'Password')}
                <div className="password-field">
                  <input
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    placeholder="Min 8 chars, include a letter & number"
                  />
                  <button type="button" onClick={() => setShowPassword(!showPassword)}>
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </label>
            )}
            {authMode === 'signin' && (
              <div className="auth-options">
                <label className="check-label"><input type="checkbox" /> {t('rememberMe', 'Remember me')}</label>
                <button type="button" onClick={() => setAuthMode('forgot')}>
                  {t('forgotPassword', 'Forgot password?')}
                </button>
              </div>
            )}
            {authError && <div className="auth-error">{authError}</div>}
            <button className="primary-button auth-submit" type="submit">
              {authMode === 'signin'
                ? t('signIn', 'Sign In')
                : authMode === 'register'
                  ? t('createAccount', 'Create Account')
                  : t('submitReset', 'Submit')}
            </button>
          </form>
          {authMode !== 'forgot' ? (
            <p className="auth-switch">
              {authMode === 'signin' ? 'New to SonaFix?' : 'Already have an account?'}{' '}
              <button
                type="button"
                onClick={() => {
                  setAuthMode(authMode === 'signin' ? 'register' : 'signin')
                  setAuthError('')
                }}
              >
                {authMode === 'signin' ? t('createAccount', 'Create account') : t('signIn', 'Sign in')}
              </button>
            </p>
          ) : (
            <button className="auth-back" type="button" onClick={() => setAuthMode('signin')}>
              <ArrowLeft size={15} /> {t('backToSignIn', 'Back to sign in')}
            </button>
          )}
        </section>
      </main>
    )
  }

  const chatStatusLabel =
    chatStatus === 'connected'
      ? `Connected${chatProviderInfo ? ` (${chatProviderInfo})` : ''}`
      : chatStatus === 'loading'
        ? 'Checking AI connection...'
        : chatStatus === 'invalid-key'
          ? 'API key rejected by AI provider'
          : chatStatus === 'rate-limited'
            ? 'AI provider rate limit reached'
            : chatStatus === 'unavailable'
              ? 'AI provider unreachable'
              : 'AI provider not configured'

  const currentQuestions = getQuestionsForAppliance(selected.name)
  const sortedDiagnosisCauses = (diagnosis?.causes || [])
    .slice()
    .sort((a, b) => b.confidence - a.confidence)
  const topCauseConfidence = sortedDiagnosisCauses[0]?.confidence
  const aiConfidence =
    diagnosis?.enoughEvidence === true &&
    typeof topCauseConfidence === 'number' &&
    Number.isFinite(topCauseConfidence) &&
    topCauseConfidence >= 0 &&
    topCauseConfidence <= 100
      ? topCauseConfidence
      : null
  const confidenceLevel =
    aiConfidence === null ? null : aiConfidence >= 70 ? 'High' : aiConfidence >= 40 ? 'Medium' : 'Low'

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setScreen('dashboard')}>
          <span className="brand-mark"><Activity size={21} /></span>
          <span>Sona<span>Fix</span></span>
        </button>
        <nav className="nav-links">
          <button className={screen === 'dashboard' ? 'active' : ''} onClick={() => setScreen('dashboard')}>
            <House size={18} /><span>Home</span>
          </button>
          <button className={screen === 'history' ? 'active' : ''} onClick={() => setScreen('history')}>
            <History size={18} /><span>History</span>
          </button>
          <button className={screen === 'homebot' ? 'active' : ''} onClick={() => setScreen('homebot')}>
            <Bot size={18} /><span>HomeBot</span>
          </button>
          <button className={screen === 'profile' ? 'active' : ''} onClick={() => setScreen('profile')}>
            <UserRound size={18} /><span>Profile</span>
          </button>
        </nav>
        <div className="header-actions">
          <button
            className="profile-button notif-btn"
            onClick={() => setScreen('notifications')}
            title="Notifications"
          >
            <Bell size={17} />
            {unreadNotificationsCount > 0 && <span className="notif-dot">{unreadNotificationsCount}</span>}
          </button>
          <div className="language-wrap">
            <button className="language-button" onClick={() => setLanguageOpen(!languageOpen)}>
              <Languages size={16} /> {language.toUpperCase()} <ChevronDown size={15} />
            </button>
            {languageOpen && (
              <div className="language-menu">
                {languageNames.map(([code, name]) => (
                  <button key={code} onClick={() => changeLanguage(code)}>{name}</button>
                ))}
              </div>
            )}
          </div>
          <button className="profile-button" onClick={() => setScreen('profile')}>
            <UserRound size={17} />
          </button>
        </div>
      </header>

      {screen === 'dashboard' && (
        <main className="sonafix-dashboard">
          <section className="dashboard-welcome">
            <div>
              <p className="dashboard-greeting">Welcome, {user?.name?.split(' ')[0] || 'User'}</p>
              <p>A healthier home, a happier you.</p>
            </div>
            <button className="profile-avatar-button" onClick={() => setScreen('how')} title="How SonaFix works">
              <HelpCircle size={20} />
            </button>
          </section>

          <button className="diagnose-hero" onClick={() => { setPhase('idle'); setScreen('diagnose') }}>
            <span className="hero-icon"><Mic size={30} /></span>
            <span>
              <strong>Diagnose Any Appliance</strong>
              <small>Record 10s sound, capture photo &amp; answer guided questions</small>
            </span>
            <Activity size={22} />
          </button>

          <label className="appliance-search">
            <input
              value={applianceSearch}
              onChange={(event) => setApplianceSearch(event.target.value)}
              placeholder="Search for appliance"
            />
            <span><Activity size={17} /></span>
          </label>

          <div className="dashboard-section-title">
            <h2>Appliances</h2>
            <button onClick={() => setScreen('appliances')}>More</button>
          </div>
          <div className="reference-appliance-grid">
            {appliances
              .filter((item) => item.name.toLowerCase().includes(applianceSearch.toLowerCase()))
              .slice(0, 8)
              .map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    className="reference-appliance-card"
                    onClick={() => {
                      setSelected(item)
                      setPhase('idle')
                      setScreen('diagnose')
                    }}
                  >
                    <span style={{ '--accent': item.accent } as CSSProperties}>
                      <Icon size={30} strokeWidth={1.7} />
                    </span>
                    <strong>{item.name}</strong>
                  </button>
                )
              })}
          </div>

          <div className="dashboard-section-title"><h2>Quick Actions</h2></div>
          <div className="quick-action-row">
            <button onClick={() => setScreen('homebot')}><span><Bot size={23} /></span><strong>HomeBot</strong></button>
            <button onClick={() => setScreen('maintenance')}><span><CalendarDays size={23} /></span><strong>Maintenance</strong></button>
            <button onClick={() => setScreen('settings')}><span><Activity size={23} /></span><strong>Settings</strong></button>
          </div>
        </main>
      )}

      {screen === 'diagnose' && (
        <main className={`main-content ${phase === 'result' ? 'result-mode' : ''}`}>
          {phase !== 'result' ? (
            <>
              <section className="appliance-section">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">STEP 1 OF 2</p>
                    <h1>{t('chooseAppliance', 'Choose an appliance')}</h1>
                    <p>{t('chooseApplianceSub', 'Select the appliance making an unusual sound or showing an issue.')}</p>
                  </div>
                </div>
                <div className="appliance-grid">
                  {appliances.map((item) => {
                    const Icon = item.icon
                    return (
                      <button
                        key={item.id}
                        className={`appliance-card ${selected.id === item.id ? 'selected' : ''}`}
                        onClick={() => setSelected(item)}
                      >
                        {selected.id === item.id && <CheckCircle2 className="card-check" size={18} />}
                        <span className="appliance-icon" style={{ '--accent': item.accent } as CSSProperties}>
                          <Icon size={30} />
                        </span>
                        <span className="appliance-name">{t(`appliances.${item.id}`, item.name)}</span>
                        <span className={item.supported ? 'status supported' : 'status catalog'}>
                          {item.supported ? t('supported', 'Supported') : t('catalogueOnly', 'Catalogue')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>

              <aside className="record-panel">
                <div className="record-heading">
                  <p className="eyebrow">STEP 2 OF 2</p>
                  <h2>{t('recordSound', 'Capture audio & image')}</h2>
                </div>

                {diagnosisError && <div className="auth-error" style={{ marginTop: 12 }}>{diagnosisError}</div>}

                {phase === 'idle' && (
                  <>
                    <div className="record-visual idle">
                      <span className="mic-button"><Mic size={34} /></span>
                    </div>
                    <h3>{t('readyToRecord', 'Ready to record 10s sample')}</h3>
                    <p className="record-tip">
                      {t('recordTip', 'Hold your device safely near the appliance. Prototype stores audio as inconclusive (no YAMNet/TFLite model loaded).')}
                    </p>

                    <input
                      className="problem-input"
                      value={problemDescription}
                      onChange={(e) => setProblemDescription(e.target.value)}
                      placeholder="Optional: brief symptom note..."
                    />

                    <label className="consent-row">
                      <input
                        type="checkbox"
                        checked={recordingConsent}
                        onChange={(event) => setRecordingConsent(event.target.checked)}
                      />{' '}
                      {t('saveRecordingConsent', 'Save recording for owner-protected report')}
                    </label>

                    <button className="primary-button" onClick={startRecording}>
                      <Mic size={18} /> {t('startRecording', 'Start 10s Recording')}
                    </button>

                    <button className="secondary-button" onClick={() => fileInputRef.current?.click()}>
                      <Upload size={17} /> {t('uploadAudio', 'Upload Audio File')}
                    </button>

                    <button className="secondary-button" onClick={() => imageInputRef.current?.click()}>
                      <Camera size={17} /> Upload or Capture Image
                    </button>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="audio/*"
                      hidden
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        if (!file) return
                        if (savedAudioUrl) URL.revokeObjectURL(savedAudioUrl)
                        setSavedAudioUrl(URL.createObjectURL(file))
                        setRecordedAudioFile(file)
                        void runServerDiagnosis(file, imageFiles)
                        event.target.value = ''
                      }}
                    />

                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      multiple
                      hidden
                      onChange={(event) => {
                        setImageFiles(Array.from(event.target.files || []).slice(0, 4))
                      }}
                    />

                    {imageFiles.length > 0 && (
                      <>
                        <div className="selected-files">
                          {imageFiles.map((file) => (
                            <span key={file.name}><ImageIcon size={13} /> {file.name}</span>
                          ))}
                        </div>
                        <button
                          className="primary-button"
                          onClick={() => void runServerDiagnosis(recordedAudioFile, imageFiles)}
                        >
                          <ImageIcon size={17} /> Analyse Selected Files
                        </button>
                      </>
                    )}
                  </>
                )}

                {phase === 'recording' && (
                  <>
                    <div className="record-visual live">
                      <div className="pulse-ring">
                        <span className="mic-button recording">
                          <Square size={18} fill="currentColor" />
                        </span>
                      </div>
                    </div>
                    <h3 className="timer">00:{String(seconds).padStart(2, '0')}</h3>
                    <div className="waveform" aria-hidden="true">
                      {Array.from({ length: 18 }).map((_, idx) => (
                        <span key={idx} style={{ height: `${18 + ((idx * 13) % 28)}px` }} />
                      ))}
                    </div>
                    <button className="stop-button" onClick={stopRecording}>
                      <Square size={15} fill="currentColor" /> {t('stopRecording', 'Stop Recording')}
                    </button>
                  </>
                )}

                {phase === 'analysing' && (
                  <>
                    <div className="record-visual analysing">
                      <div className="scanner"><Activity size={38} /></div>
                    </div>
                    <h3>{t('analysing', 'Saving & preparing report...')}</h3>
                    <p className="record-tip">{t('analysingSub', 'Uploading owner-protected files and generating preliminary observations.')}</p>
                    <div className="progress-track"><span /></div>
                  </>
                )}
              </aside>
            </>
          ) : (
            <section className="result-layout">
              <button
                className="back-button"
                onClick={() => {
                  stopSpeech()
                  setPhase('idle')
                  setDiagnosis(null)
                }}
              >
                <ArrowLeft size={18} /> {t('newCheck', 'New Check')}
              </button>

              {questionOpen ? (
                <div className="questionnaire">
                  <div className="page-heading">
                    <p className="eyebrow">{t('guidedTroubleshooting', 'GUIDED TROUBLESHOOTING')}</p>
                    <h1>{t('tellUsMore', `Tell us more about your ${selected.name}`)}</h1>
                  </div>
                  {currentQuestions.map(([question, ...options]) => (
                    <div className="question-row" key={question}>
                      <p>{question}</p>
                      <div>
                        {options.map((option) => (
                          <button
                            key={option}
                            type="button"
                            className={questionAnswers[question] === option ? 'chosen' : ''}
                            onClick={() =>
                              setQuestionAnswers((answers) => ({ ...answers, [question]: option }))
                            }
                          >
                            {option}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <button
                    className="primary-button"
                    onClick={() => {
                      setQuestionOpen(false)
                      if (diagnosis) {
                        setDiagnosis({ ...diagnosis, questionnaire: { ...questionAnswers } })
                      }
                    }}
                  >
                    {t('completeAssessment', 'Update Assessment')}
                  </button>
                </div>
              ) : (
                <div className="result-main">
                  <p className="eyebrow">PRELIMINARY ASSESSMENT · PROTOTYPE</p>
                  <h1>{t('preliminaryDiagnosis', 'Preliminary Diagnosis Report')}</h1>

                  <div className="diagnosis-card">
                    <div className="diagnosis-status"><AlertTriangle size={24} /></div>
                    <div>
                      <p className="diagnosis-label">{diagnosis?.appliance || selected.name}</p>
                      <h2>{aiConfidence === null ? 'Inconclusive' : diagnosis?.title || 'Preliminary AI Observations Ready'}</h2>
                      <p>
                        {aiConfidence === null
                          ? inconclusiveDiagnosisMessage
                          : diagnosis?.summary || diagnosis?.audioObservations}
                      </p>
                    </div>
                    <div className={`confidence-summary ${confidenceLevel?.toLowerCase() || 'inconclusive'}`}>
                      <div
                        className="confidence-ring"
                        style={{ '--confidence': `${aiConfidence ?? 0}%` } as CSSProperties}
                        role="img"
                        aria-label={
                          aiConfidence === null
                            ? 'AI confidence inconclusive'
                            : `AI confidence ${aiConfidence} percent`
                        }
                      >
                        <strong>{aiConfidence === null ? '—' : `${aiConfidence}%`}</strong>
                        <span>{aiConfidence === null ? 'Inconclusive' : 'AI confidence'}</span>
                      </div>
                      {confidenceLevel && <span className="confidence-level">{confidenceLevel}</span>}
                      <p className="confidence-disclaimer">AI estimate, not a verified diagnosis.</p>
                    </div>
                  </div>

                  <div className="explanation-grid">
                    <div className="info-card">
                      <div className="info-icon"><Info size={20} /></div>
                      <div>
                        <h3>Visual / AI Findings</h3>
                        <p>{diagnosis?.imageObservations || 'No image submitted.'}</p>
                      </div>
                    </div>
                    <div className="info-card next-card">
                      <div className="info-icon"><ShieldCheck size={20} /></div>
                      <div>
                        <h3>{t('safeNextStep', 'Safe Next Step')}</h3>
                        <p>
                          {t(
                            'safeObservationText',
                            'Check only visible external placement, filters, and obstructions. Do not open electrical compartments.'
                          )}
                        </p>
                        {diagnosis?.safeChecks?.length ? (
                          <ul className="safe-check-list">
                            {diagnosis.safeChecks.map((check, index) => <li key={`${index}-${check}`}>{check}</li>)}
                          </ul>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="detail-grid">
                    <div className="detail-card">
                      <h3>{t('possibleCauses', 'Common Checks')}</h3>
                      {aiConfidence !== null && sortedDiagnosisCauses.length ? (
                        <ol>
                          {sortedDiagnosisCauses.map((cause) => (
                            <li key={cause.name}>
                              <strong>{cause.name} · {cause.confidence}%</strong>
                              <span>{cause.check}</span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p>{inconclusiveDiagnosisMessage}</p>
                      )}
                    </div>
                    <div className="detail-card">
                      <h3>{t('informationMissing', 'Guided Questionnaire')}</h3>
                      <ul>
                        <li>Operating phase</li>
                        <li>Sound character</li>
                        <li>Vibration, leakage, or error codes</li>
                      </ul>
                      <button className="secondary-button" onClick={() => setQuestionOpen(true)}>
                        {t('answerQuestions', 'Answer Guided Questions')}
                      </button>
                    </div>
                  </div>

                  {Object.keys(diagnosis?.questionnaire || questionAnswers).length > 0 && (
                    <div className="assessment-card">
                      <h3>Recorded Troubleshooting Observations</h3>
                      <p>
                        {Object.entries(diagnosis?.questionnaire || questionAnswers)
                          .map(([key, value]) => `${key}: ${value}`)
                          .join(' · ')}
                      </p>
                    </div>
                  )}

                  {voiceWarning && <p className="voice-warning">{voiceWarning}</p>}
                  <div className="voice-controls">
                    <button className="secondary-button" onClick={() => speak(diagnosisText(), 'diagnosis-report')}>
                      <Volume2 size={18} /> {t('listen', 'Listen')}
                    </button>
                    {speechTargetId === 'diagnosis-report' && speechStatus === 'playing' && (
                      <>
                        <button onClick={pauseSpeech}><Pause size={16} /> {t('pause', 'Pause')}</button>
                        <button onClick={stopSpeech}><StopCircle size={16} /> {t('stop', 'Stop')}</button>
                      </>
                    )}
                    {speechTargetId === 'diagnosis-report' && speechStatus === 'paused' && (
                      <>
                        <button onClick={resumeSpeech}><Play size={16} /> {t('resume', 'Resume')}</button>
                        <button onClick={stopSpeech}><StopCircle size={16} /> {t('stop', 'Stop')}</button>
                      </>
                    )}
                    <span>
                      {speechTargetId === 'diagnosis-report' && speechStatus === 'playing'
                        ? 'Playing'
                        : speechTargetId === 'diagnosis-report' && speechStatus === 'paused'
                          ? 'Paused'
                          : ''}
                    </span>
                  </div>

                  <div className="tech-summary">
                    <div>
                      <p className="eyebrow">TECHNICIAN-READY INFORMATION</p>
                      <h3>{t('technicianSummary', 'Technician Summary')}</h3>
                      <p className="full-summary-text">{reportSummary()}</p>
                    </div>
                    <div className="summary-actions">
                      <button onClick={copySummary}><Copy size={16} /> {t('copy', 'Copy')}</button>
                      <button onClick={downloadPdf}><Download size={16} /> {t('downloadPdf', 'Download PDF')}</button>
                      <button onClick={shareSummary}><Share2 size={16} /> {t('share', 'Share')}</button>
                    </div>
                  </div>

                  {copyToast && <div className="safety-disclaimer" style={{ marginTop: 10 }}>{copyToast}</div>}

                  {(protectedAudioPreviewUrl || savedAudioUrl) && (
                    <audio
                      className="recording-player"
                      src={protectedAudioPreviewUrl || savedAudioUrl || undefined}
                      controls
                    />
                  )}

                  {protectedImagePreviews.length > 0 && (
                    <div className="image-preview-strip">
                      {protectedImagePreviews.map((src, i) => (
                        <img key={i} src={src} alt={`Uploaded appliance ${i + 1}`} />
                      ))}
                    </div>
                  )}

                  <div className="feedback-box">
                    <strong>Was this preliminary report helpful?</strong>
                    <div className="feedback-controls">
                      <input
                        value={feedbackComment}
                        onChange={(e) => setFeedbackComment(e.target.value)}
                        placeholder="Optional feedback for prototype evaluation..."
                      />
                      <button type="button" onClick={() => void submitFeedback(true)}>
                        <ThumbsUp size={15} /> Helpful
                      </button>
                      <button type="button" onClick={() => void submitFeedback(false)}>
                        <ThumbsDown size={15} /> Needs work
                      </button>
                    </div>
                    {feedbackSubmitted !== null && (
                      <small>Feedback saved ({feedbackSubmitted ? 'Helpful' : 'Needs work'}). Thank you!</small>
                    )}
                  </div>

                  <div className="result-actions">
                    <button className="primary-button" onClick={saveReport}>
                      <CheckCircle2 size={18} /> {t('saveHistory', 'Save to History')}
                    </button>
                    <button className="secondary-button" onClick={() => setScreen('repair')}>
                      <ShieldCheck size={18} /> Repair Guide
                    </button>
                    <button className="secondary-button" onClick={() => setScreen('homebot')}>
                      <Bot size={18} /> {t('askHomeBot', 'Ask HomeBot')}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </main>
      )}

      {screen === 'appliances' && (
        <main className="module-page">
          <div className="page-heading with-action">
            <div>
              <p className="eyebrow">APPLIANCE CATALOGUE &amp; INVENTORY</p>
              <h1>Appliances</h1>
            </div>
            <div className="header-actions">
              <button className="primary-button" style={{ width: 'auto', padding: '0 14px' }} onClick={() => setApplianceFormOpen(true)}>
                <Plus size={16} /> Add Appliance
              </button>
              <button className="back-icon" onClick={() => setScreen('dashboard')}><ArrowLeft size={18} /></button>
            </div>
          </div>

          <label className="appliance-search catalogue-search">
            <input
              value={applianceSearch}
              onChange={(event) => setApplianceSearch(event.target.value)}
              placeholder="Search appliance"
            />
            <span><Activity size={17} /></span>
          </label>

          <div className="catalogue-categories">
            {(['All', 'Laundry', 'Cooling', 'Kitchen', 'Utilities'] as CategoryFilter[]).map((cat) => (
              <button
                key={cat}
                className={categoryFilter === cat ? 'chosen' : ''}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="catalogue-grid">
            {appliances
              .filter(
                (item) =>
                  (categoryFilter === 'All' || item.categoryGroup === categoryFilter) &&
                  item.name.toLowerCase().includes(applianceSearch.toLowerCase())
              )
              .map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    className="catalogue-card"
                    onClick={() => {
                      setSelected(item)
                      setPhase('idle')
                      setScreen('diagnose')
                    }}
                  >
                    <span className="catalogue-icon" style={{ '--accent': item.accent } as CSSProperties}>
                      <Icon size={34} />
                    </span>
                    <strong>{item.name}</strong>
                    <small className={item.supported ? 'supported-text' : ''}>
                      {item.supported ? 'Supported' : 'Catalogue'}
                    </small>
                  </button>
                )
              })}
          </div>

          <div className="dashboard-section-title" style={{ marginTop: 26 }}>
            <h2>My Registered Appliances</h2>
          </div>

          {registeredAppliances.length ? (
            <div className="appliance-management-grid">
              {registeredAppliances.map((item) => (
                <article className="management-card" key={item.id}>
                  <span className="management-icon"><WashingMachine size={24} /></span>
                  <div>
                    <h3>{item.brand || item.category}</h3>
                    <p>{item.category}{item.model ? ` · ${item.model}` : ''}</p>
                    {item.age && <small>Approx. age: {item.age}</small>}
                  </div>
                  <button className="icon-button" onClick={() => void deleteAppliance(item.id)}>
                    <Trash2 size={16} />
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <span><WashingMachine size={34} /></span>
              <h2>No appliances registered</h2>
              <p>Add an appliance to keep its maintenance and diagnosis history organised.</p>
              <button className="primary-button" onClick={() => setApplianceFormOpen(true)}>
                <Plus size={16} /> Add Appliance
              </button>
            </div>
          )}

          {applianceFormOpen && (
            <div className="modal-backdrop">
              <form className="modal appliance-form" onSubmit={saveAppliance}>
                <button type="button" className="modal-close" onClick={() => setApplianceFormOpen(false)}>
                  <X size={18} />
                </button>
                <h2>Add appliance</h2>
                <label>
                  Category
                  <select
                    value={applianceForm.category}
                    onChange={(event) => setApplianceForm({ ...applianceForm, category: event.target.value })}
                  >
                    {appliances.map((item) => <option key={item.id}>{item.name}</option>)}
                  </select>
                </label>
                <div className="form-grid">
                  <label>
                    Brand
                    <input
                      value={applianceForm.brand}
                      onChange={(event) => setApplianceForm({ ...applianceForm, brand: event.target.value })}
                      placeholder="Example: LG / Bosch"
                    />
                  </label>
                  <label>
                    Model
                    <input
                      value={applianceForm.model}
                      onChange={(event) => setApplianceForm({ ...applianceForm, model: event.target.value })}
                      placeholder="Model number"
                    />
                  </label>
                </div>
                <label>
                  Approximate age
                  <input
                    value={applianceForm.age}
                    onChange={(event) => setApplianceForm({ ...applianceForm, age: event.target.value })}
                    placeholder="Example: 3 years"
                  />
                </label>
                <label>
                  Notes
                  <textarea
                    value={applianceForm.notes}
                    onChange={(event) => setApplianceForm({ ...applianceForm, notes: event.target.value })}
                  />
                </label>
                <div>
                  <button type="button" className="secondary-button" onClick={() => setApplianceFormOpen(false)}>
                    Cancel
                  </button>
                  <button className="primary-button" type="submit">Save appliance</button>
                </div>
              </form>
            </div>
          )}
        </main>
      )}

      {screen === 'repair' && (
        <main className="module-page repair-page">
          <div className="repair-heading">
            <button
              className="back-icon"
              onClick={() => {
                setScreen('diagnose')
                setPhase('result')
              }}
            >
              <ArrowLeft size={18} />
            </button>
            <div><p className="eyebrow">REPAIR GUIDANCE</p><h1>{selected.name}</h1></div>
          </div>
          <div className="repair-hero">
            <span><ShieldCheck size={28} /></span>
            <div><p>Safe Preliminary Guidance</p><h2>External inspection &amp; technician prep</h2></div>
          </div>
          <section className="repair-card">
            <h2>Safe next steps</h2>
            <ol>
              <li><span>1</span><div><strong>Observe the operating phase</strong><p>Note whether the sound occurs at startup, under load, or continuously.</p></div></li>
              <li><span>2</span><div><strong>Check visible placement</strong><p>Confirm the appliance is level and no visible external object or filter blockage is present.</p></div></li>
              <li><span>3</span><div><strong>Stop unsafe operation</strong><p>Stop use immediately if you notice smoke, burning smell, sparking, or water near electrical parts.</p></div></li>
            </ol>
          </section>
          <section className="repair-cost">
            <div><p>Estimated part cost</p><strong>₹1,000–₹2,500</strong></div>
            <div><p>Estimated service cost</p><strong>₹800–₹1,500</strong></div>
            <small>Illustrative estimates only. Actual costs vary by appliance model, city, and technician.</small>
          </section>
          <div className="safety-banner">
            <AlertTriangle size={18} />
            <p>Diagnosis is preliminary. Do not attempt internal electrical or sealed-system repairs yourself. Consult a qualified technician.</p>
          </div>
        </main>
      )}

      {screen === 'settings' && (
        <main className="module-page settings-page">
          <div className="page-heading"><p className="eyebrow">APP PREFERENCES</p><h1>Settings</h1></div>
          <section className="settings-card">
            <button onClick={() => setScreen('profile')}>
              <Languages size={19} />
              <span><strong>Language</strong><small>{languageNames.find(([code]) => code === language)?.[1]}</small></span>
              <ChevronDown size={17} />
            </button>
            <button onClick={() => speak('SonaFix browser voice guidance is active.', 'settings-test')}>
              <Volume2 size={19} />
              <span><strong>Voice guidance</strong><small>Test browser text-to-speech playback</small></span>
              <ChevronDown size={17} />
            </button>
            <button onClick={() => setScreen('history')}>
              <ShieldCheck size={19} />
              <span><strong>Privacy &amp; Reports</strong><small>Manage saved diagnosis reports</small></span>
              <ChevronDown size={17} />
            </button>
            <button onClick={() => setScreen('maintenance')}>
              <CalendarDays size={19} />
              <span><strong>Maintenance reminders</strong><small>Scheduled appliance care</small></span>
              <ChevronDown size={17} />
            </button>
          </section>
        </main>
      )}

      {screen === 'maintenance' && (
        <main className="module-page">
          <div className="page-heading"><p className="eyebrow">PREVENTIVE CARE</p><h1>Maintenance</h1></div>
          {registeredAppliances.length ? (
            <form className="maintenance-form" onSubmit={saveMaintenance}>
              <label style={{ marginBottom: 10 }}>
                Appliance
                <select
                  value={selectedMaintenanceApplianceId || registeredAppliances[0]?.id}
                  onChange={(e) => setSelectedMaintenanceApplianceId(e.target.value)}
                >
                  {registeredAppliances.map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.brand ? `${app.brand} (${app.category})` : app.category}
                    </option>
                  ))}
                </select>
              </label>
              <div className="form-grid">
                <label>Reminder title<input name="title" required placeholder="Clean filter" /></label>
                <label>Due date<input name="dueDate" type="date" required /></label>
              </div>
              <label style={{ marginTop: 10 }}>
                Notes<textarea name="notes" placeholder="Optional maintenance instructions" />
              </label>
              <button className="primary-button" type="submit"><Plus size={17} /> Add reminder</button>
            </form>
          ) : (
            <div className="small-empty">
              <CalendarDays size={30} />
              <p>Register an appliance before scheduling maintenance.</p>
              <button className="secondary-button" onClick={() => setScreen('appliances')}>Add appliance</button>
            </div>
          )}

          {maintenanceItems.length > 0 && (
            <div className="maintenance-list">
              {maintenanceItems.map((item) => (
                <article key={item.id}>
                  <span><CalendarDays size={18} /></span>
                  <div>
                    <h3>{item.title}</h3>
                    <p>{item.category} · Due {item.due_date}</p>
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ width: 'auto', height: 34, marginTop: 0, padding: '0 10px' }}
                    onClick={() => void toggleMaintenanceStatus(item)}
                  >
                    {item.status === 'completed' ? 'Completed ✓' : 'Mark Done'}
                  </button>
                </article>
              ))}
            </div>
          )}
        </main>
      )}

      {screen === 'notifications' && (
        <main className="module-page">
          <div className="page-heading"><p className="eyebrow">UPDATES</p><h1>Notifications</h1></div>
          {notifications.length ? (
            <div className="notification-list">
              {notifications.map((item) => (
                <article key={item.id} className={item.unread ? 'unread' : ''}>
                  <span><Bell size={18} /></span>
                  <div><h3>{item.title}</h3><p>{item.message}</p></div>
                  {item.unread ? (
                    <button
                      type="button"
                      className="secondary-button"
                      style={{ width: 'auto', height: 32, marginTop: 0, padding: '0 10px' }}
                      onClick={() => void markNotificationRead(item.id)}
                    >
                      Mark read
                    </button>
                  ) : (
                    <small style={{ color: '#8a9b97', fontSize: 10 }}>Read</small>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <span><Bell size={34} /></span>
              <h2>No notifications</h2>
              <p>Maintenance and diagnosis updates will appear here.</p>
            </div>
          )}
        </main>
      )}

      {screen === 'history' && (
        <main className="history-page">
          <div className="page-heading"><p className="eyebrow">SAVED REPORTS</p><h1>{t('history', 'History')}</h1></div>
          {history.length === 0 ? (
            <div className="empty-state">
              <span><History size={34} /></span>
              <h2>{t('noReports', 'No diagnosis reports yet')}</h2>
              <p>{t('noReportsSub', 'Run a diagnosis to save your preliminary report and technician summary.')}</p>
              <button className="primary-button" onClick={() => setScreen('diagnose')}>
                {t('runDiagnosis', 'Run Diagnosis')}
              </button>
            </div>
          ) : (
            <div className="history-list">
              {history.map((item) => {
                const matchedApp = appliances.find((appliance) => appliance.name === item.appliance) || appliances[0]
                return (
                  <article className="history-item" key={item.id}>
                    <span className="history-icon"><FileAudio size={22} /></span>
                    <button
                      className="history-copy"
                      onClick={() => {
                        setSelected(matchedApp)
                        setDiagnosis(item)
                        setPhase('result')
                        setScreen('diagnose')
                      }}
                    >
                      <h3>{t(`appliances.${matchedApp.id}`, item.appliance)}</h3>
                      <p>{item.title} · Prototype preliminary report</p>
                    </button>
                    <time><Clock3 size={14} /> {item.date}</time>
                    <button className="icon-button" onClick={() => void deleteHistoryReport(item.id)}>
                      <Trash2 size={17} />
                    </button>
                  </article>
                )
              })}
            </div>
          )}
        </main>
      )}

      {screen === 'homebot' && (
        <main className="chat-page">
          <aside className={`chat-sidebar ${mobileSidebarOpen ? 'mobile-open' : ''}`}>
            <div className="chat-brand">
              <span><Bot size={24} /></span>
              <div><h2>{t('homeBot', 'HomeBot')}</h2><p>{chatStatusLabel}</p></div>
            </div>
            <button
              className="new-chat"
              onClick={() => {
                setConversationId(crypto.randomUUID())
                setChatMessages([
                  { role: 'assistant', text: t('homeBotWelcome', "Hello! I'm HomeBot, your SonaFix home assistant.") },
                ])
                setMobileSidebarOpen(false)
              }}
            >
              {t('newConversation', '+ New Conversation')}
            </button>
            <p className="chat-label">{t('suggestedQuestions', 'SUGGESTED QUESTIONS').toUpperCase()}</p>
            {[
              'My washing machine is making a loud noise.',
              'My refrigerator is not cooling properly.',
              'How do I maintain my appliances?',
              'What information should I collect for a technician?',
            ].map((suggestion) => (
              <button
                className="suggestion"
                key={suggestion}
                onClick={() => {
                  setMobileSidebarOpen(false)
                  void sendChat(suggestion)
                }}
              >
                {suggestion}
              </button>
            ))}

            {conversationHistory.length > 0 && (
              <>
                <p className="chat-label">SAVED CONVERSATIONS</p>
                {conversationHistory.slice(0, 6).map((conversation) => (
                  <div className="saved-conv-row" key={conversation.id}>
                    <button
                      className="suggestion"
                      onClick={() => {
                        setConversationId(conversation.id)
                        setChatMessages(
                          conversation.messages.map((message) => ({
                            role: message.role === 'assistant' ? 'assistant' : 'user',
                            text: message.content,
                          }))
                        )
                        setMobileSidebarOpen(false)
                      }}
                    >
                      {conversation.title || 'Saved conversation'}
                    </button>
                    <button
                      className="icon-button"
                      title="Delete conversation"
                      onClick={() => void deleteConversation(conversation.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </>
            )}
          </aside>

          <section className="chat-window">
            <div className="chat-header">
              <div>
                <button
                  type="button"
                  className="mobile-menu-btn"
                  onClick={() => setMobileSidebarOpen((v) => !v)}
                  title="Conversations"
                >
                  <Menu size={18} />
                </button>
                <span className="bot-avatar"><Bot size={20} /></span>
                <div><h2>{t('homeBot', 'HomeBot')}</h2><p>{chatStatusLabel}</p></div>
              </div>
              <button
                onClick={() => {
                  setConversationId(crypto.randomUUID())
                  setChatMessages([
                    { role: 'assistant', text: t('homeBotWelcome', "Hello! I'm HomeBot, your SonaFix home assistant.") },
                  ])
                }}
                title={t('clearConversation', 'Clear conversation')}
              >
                <Trash2 size={17} />
              </button>
            </div>

            {chatStatus !== 'connected' && chatStatus !== 'loading' && (
              <div className="chat-status-banner">
                <AlertTriangle size={16} />
                <span>
                  {chatStatus === 'unconfigured'
                    ? 'HomeBot requires a backend AI provider. Configure SONAFIX_AI_API_KEY (or SONAFIX_AI_PROVIDER=ollama) in .env and restart npm run server.'
                    : `HomeBot status: ${chatStatusLabel}`}
                </span>
              </div>
            )}

            <div className="chat-messages">
              {chatMessages.map((message, index) => {
                const msgId = `chat-${index}`
                const isSpeakingThis = speechTargetId === msgId
                return (
                  <div className={`chat-row ${message.role}`} key={index}>
                    <span className="chat-avatar">
                      {message.role === 'assistant' ? <Bot size={17} /> : <UserRound size={17} />}
                    </span>
                    <div>
                      <p>{message.text}</p>
                      {message.role === 'assistant' && !message.isError && (
                        <div className="chat-tts-bar">
                          {(!isSpeakingThis || speechStatus === 'idle') && (
                            <button className="chat-speak" onClick={() => speak(message.text, msgId)}>
                              <Volume2 size={14} /> {t('listen', 'Listen')}
                            </button>
                          )}
                          {isSpeakingThis && speechStatus === 'playing' && (
                            <button className="chat-speak" onClick={pauseSpeech}>
                              <Pause size={14} /> {t('pause', 'Pause')}
                            </button>
                          )}
                          {isSpeakingThis && speechStatus === 'paused' && (
                            <button className="chat-speak" onClick={resumeSpeech}>
                              <Play size={14} /> {t('resume', 'Resume')}
                            </button>
                          )}
                          {isSpeakingThis && speechStatus !== 'idle' && (
                            <button className="chat-speak" onClick={stopSpeech}>
                              <Square size={14} /> {t('stop', 'Stop')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
              {chatTyping && (
                <div className="chat-row assistant">
                  <span className="chat-avatar"><Bot size={17} /></span>
                  <div className="typing"><i /><i /><i /></div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <div className="chat-compose">
              <input
                value={chatInput}
                disabled={chatTyping}
                onChange={(event) => setChatInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void sendChat()
                }}
                placeholder={t('chatPlaceholder', 'Ask HomeBot anything...')}
              />
              <button className="mic-chat" type="button" onClick={startVoiceInput} disabled={chatTyping}>
                <Mic size={18} />
              </button>
              <button
                className="send-chat"
                type="button"
                onClick={() => void sendChat()}
                disabled={chatTyping || !chatInput.trim()}
              >
                <Send size={18} />
              </button>
            </div>
          </section>
        </main>
      )}

      {screen === 'how' && (
        <main className="how-page">
          <div className="page-heading"><p className="eyebrow">SIMPLE &amp; PRIVATE</p><h1>How SonaFix works</h1></div>
          <div className="steps-grid">
            {[
              ['01', Mic, 'Choose an appliance', 'Select a household appliance category.'],
              ['02', Mic, 'Capture 10s & Photo', 'Record safely near the appliance and attach an optional photo.'],
              ['03', Activity, 'Guided Observations', 'Answer appliance-specific troubleshooting questions.'],
              ['04', Languages, 'Preliminary Report', 'Review safe observations, export PDF, or ask HomeBot.'],
            ].map(([number, Icon, title, text]) => {
              const IconType = Icon as typeof Mic
              return (
                <article className="step-card" key={String(number)}>
                  <span>{number as string}</span>
                  <IconType size={28} />
                  <h2>{title as string}</h2>
                  <p>{text as string}</p>
                </article>
              )
            })}
          </div>
          <div className="limitation-banner">
            <AlertTriangle size={20} />
            <p>
              <strong>Prototype limitation:</strong> No trained YAMNet/TensorFlow Lite audio model is included in this prototype.
              Audio files are stored owner-protected and marked inconclusive rather than falsely classified.
            </p>
          </div>
        </main>
      )}

      {screen === 'profile' && (
        <main className="profile-page">
          <div className="profile-card">
            <span className="profile-avatar"><UserRound size={28} /></span>
            <h1>{user?.name || 'SonaFix User'}</h1>
            <p>{user?.email}</p>
            <div className="profile-language">
              <label>{t('language', 'Language')}</label>
              {languageNames.map(([code, name]) => (
                <button key={code} className={language === code ? 'chosen' : ''} onClick={() => changeLanguage(code)}>
                  {name}
                </button>
              ))}
            </div>
            <button className="secondary-button" onClick={() => setLogoutOpen(true)}>
              <LogOut size={17} /> {t('logout', 'Sign Out')}
            </button>
          </div>
        </main>
      )}

      {logoutOpen && (
        <div className="modal-backdrop">
          <div className="modal">
            <button className="modal-close" onClick={() => setLogoutOpen(false)}><X size={18} /></button>
            <h2>{t('logoutConfirm', 'Sign out of SonaFix?')}</h2>
            <p>{t('logoutSub', 'Your reports remain saved securely in your account.')}</p>
            <div>
              <button className="secondary-button" onClick={() => setLogoutOpen(false)}>{t('cancel', 'Cancel')}</button>
              <button className="primary-button" onClick={clearSessionAndLogout}>{t('logout', 'Sign Out')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App