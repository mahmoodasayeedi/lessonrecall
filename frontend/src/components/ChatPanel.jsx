import { useEffect, useRef, useState } from 'react'
import { api, apiStream, friendlyChatError } from '../api'
import AnswerText, { analyse, citedMoments } from './AnswerText'
import ChatComposer from './ChatComposer'
import { speak, stopSpeaking, createRecognizer } from './speech'
import { toast } from './toast'


 const QUICK = {
  English: ['Explain that more simply', 'Give me an example', 'Quiz me on this'],
  German:  ['Erkläre das einfacher', 'Gib mir ein Beispiel', 'Frag mich dazu ab'],
  Spanish: ['Explícalo más fácil', 'Dame un ejemplo', 'Hazme un quiz sobre esto'],
  French:  ['Explique plus simplement', 'Donne-moi un exemple', 'Fais-moi un quiz là-dessus'],
  Arabic:  ['اشرح ذلك بشكل أبسط', 'أعطني مثالاً', 'اختبرني في هذا'],
  Urdu:    ['اسے آسان الفاظ میں سمجھائیں', 'ایک مثال دیں', 'اس پر میرا کوئز لیں'],
  Hindi:   ['इसे और आसान तरीके से समझाइए', 'एक उदाहरण दीजिए', 'इस पर मेरा क्विज़ लीजिए'],
}
const STARTERS = {
  English: ['What is this video about?', 'Summarise the key points', 'What should I remember for the exam?'],
  German:  ['Worum geht es in diesem Video?', 'Fasse die wichtigsten Punkte zusammen', 'Was sollte ich mir für die Prüfung merken?'],
  Spanish: ['¿De qué trata este video?', 'Resume los puntos clave', '¿Qué debo recordar para el examen?'],
  French:  ['De quoi parle cette vidéo ?', 'Résume les points clés', 'Que dois-je retenir pour l’examen ?'],
  Arabic:  ['عن ماذا يتحدث هذا الفيديو؟', 'لخّص النقاط الرئيسية', 'ماذا يجب أن أتذكر للامتحان؟'],
  Urdu:    ['یہ ویڈیو کس بارے میں ہے؟', 'اہم نکات کا خلاصہ کریں', 'امتحان کے لیے مجھے کیا یاد رکھنا چاہیے؟'],
  Hindi:   ['यह वीडियो किस बारे में है?', 'मुख्य बिंदुओं का सारांश दें', 'परीक्षा के लिए मुझे क्या याद रखना चाहिए?'],
}
const CLIP_SECONDS = 25

// Cited video moments of an answer, without duplicates, in answer order
function uniqueMoments(text) {
  const seen = new Set()
  return citedMoments(text).filter((c) => {
    const key = `${c.videoId}@${c.seconds}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
  export default function ChatPanel({ courseId, videoId, onPlay, peek, onMessagesChange }) {
  const [sessionId, setSessionId] = useState(null)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [scope, setScope] = useState('video')          // 'video' or 'course'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef(null)
  const [suggestions, setSuggestions] = useState([])
  const [listening, setListening] = useState(false)
const recognizerRef = useRef(null)
  
    // Continue the newest chat of this course, if there is one
 
const [language, setLanguage] = useState('')
const [steps, setSteps] = useState([])     // live agent steps while an answer is being prepared
const [reel, setReel] = useState(null)     // { clips, index, left } while the highlight reel plays

 function startReel(text) {
    const clips = uniqueMoments(text)
    if (clips.length) setReel({ clips, index: 0, left: CLIP_SECONDS })
  }

  // Play the current clip whenever the reel moves on
  useEffect(() => {
    if (!reel) return
    const c = reel.clips[reel.index]
    onPlay(c.seconds, c.videoId)
  }, [reel?.index, reel?.clips])   // eslint-disable-line react-hooks/exhaustive-deps

  // Countdown: one tick per second, next clip after CLIP_SECONDS, stop after the last one
  useEffect(() => {
    if (!reel) return
    const timer = setInterval(() => setReel((r) => {
      if (!r) return r
      if (r.left > 1) return { ...r, left: r.left - 1 }
      if (r.index + 1 < r.clips.length) return { ...r, index: r.index + 1, left: CLIP_SECONDS }
      return null
    }), 1000)
    return () => clearInterval(timer)
  }, [reel !== null])              // eslint-disable-line react-hooks/exhaustive-deps

  const skipClip = () => setReel((r) => (r && r.index + 1 < r.clips.length
    ? { ...r, index: r.index + 1, left: CLIP_SECONDS } : null))

const [planOpen, setPlanOpen] = useState(false)
const [plan, setPlan] = useState({ goal: 'Prepare for the exam', days: 5, minutes: 30 })

  

useEffect(() => {
  api('/auth/language').then((r) => setLanguage(r.language ?? '')).catch(() => {})
}, [])

const [speakingId, setSpeakingId] = useState(null)

useEffect(() => () => stopSpeaking(), [])   // stop talking when leaving the page

function toggleSpeak(id, text) {
  if (speakingId === id) { stopSpeaking(); setSpeakingId(null); return }
  setSpeakingId(id)
  speak(text, language, () => setSpeakingId(null))
}
const quickActions = QUICK[language] ?? QUICK.English   // "Same as my question" → English
const starters = STARTERS[language] ?? STARTERS.English
  useEffect(() => {
    async function loadLatestChat() {
      try {
        const sessions = await api(`/courses/${courseId}/chats`)
        if (sessions.length > 0) {
          setSessionId(sessions[0].id)
          setMessages(await api(`/chats/${sessions[0].id}/messages`))
        }
      } catch (e) {
        setError(e.message)
      }
    }
    loadLatestChat()
  }, [courseId])

  // Scroll to the newest message
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages, busy])


    const STREAMING = true      // set to false to go back to the old, non-streaming chat

  async function send(text, forceScope) {
    if (!text.trim() || busy) return
    setError('')
    setSteps([])
    setSuggestions([])
    setBusy(true)
    setInput('')
    const answerId = `stream-${Date.now()}`
    setMessages((m) => [...m, { id: `tmp-${Date.now()}`, role: 'user', content: text }])   // show it immediately
    try {
      let sid = sessionId
      if (!sid) {
        sid = (await api(`/courses/${courseId}/chats`, { method: 'POST' })).id
        setSessionId(sid)
      }
            const body = { message: text, videoId: (forceScope ?? scope) === 'video' ? videoId : null }

      if (!STREAMING) {
        const reply = await api(`/chats/${sid}/messages`, { method: 'POST', body })
        setMessages((m) => [...m.slice(0, -1), reply.userMessage, { ...reply.assistantMessage, toolsUsed: reply.toolsUsed }])
        setSuggestions(reply.suggestions || [])
        return
      }

      // Empty answer bubble that fills up token by token
      setMessages((m) => [...m, { id: answerId, role: 'assistant', content: '', streaming: true }])
      const update = (fn) => setMessages((m) => m.map((x) => (x.id === answerId ? fn(x) : x)))

      let finished = false
      await apiStream(`/chats/${sid}/messages/stream`, body, (ev) => {
        if (ev.type === 'status') {
          setSteps((s) => [...s, ev.text])
        } else if (ev.type === 'token') {
              update((x) => ({ ...x, content: x.content + ev.text }))
        } else if (ev.type === 'done') {
          finished = true
          // Replace the raw text with the cleaned answer (correct citation links)
          update((x) => ({ ...x, content: ev.answer, toolsUsed: ev.tools_used, streaming: false }))
          setSuggestions(ev.suggestions || [])
        } else if (ev.type === 'error') {
          finished = true
          setMessages((m) => m.filter((x) => x.id !== answerId))
          setError(friendlyChatError(ev.message))
        }
      })
      if (!finished) {
        setMessages((m) => m.filter((x) => x.id !== answerId))
        setError('The answer was interrupted. Please try again.')
      }
    } catch (err) {
      setMessages((m) => m.filter((x) => x.id !== answerId))
      setError(err.message)
    } finally {
      setBusy(false)
      setSteps([])
    }
  }
  // Tell the course page about the messages (for the Recall timeline pins)   ← NEW
  useEffect(() => {
    onMessagesChange?.(messages)
  }, [messages, onMessagesChange])
  
  async function newChat() {
    const s = await api(`/courses/${courseId}/chats`, { method: 'POST' })
    setSessionId(s.id)
    setMessages([])
  }

  function sendPlan() {
    setPlanOpen(false)
    send(`🗓️ Make me a ${plan.days}-day study plan, ${plan.minutes} minutes per day. Goal: ${plan.goal}.`, 'course')
  }
  const scopeButton = (value, text) => (
    <button type="button" onClick={() => setScope(value)} aria-pressed={scope === value}
      style={{ padding: '6px 12px', border: 'none', borderRadius: 8, font: 'inherit', fontSize: 13, cursor: 'pointer',
               background: scope === value ? '#fff' : 'transparent', color: scope === value ? 'var(--ink)' : 'var(--muted)',
               fontWeight: scope === value ? 600 : 400 }}>{text}</button>
  )
function toggleMic() {
  if (listening) { recognizerRef.current?.stop(); return }
  stopSpeaking()                                        // don't listen while she is talking
  const recognizer = createRecognizer({
    language,
    onText: (text) => setInput(text),                   // ← your input state setter
    onEnd: () => setListening(false),
    onError: (err) => {
      setListening(false)
      toast(err === 'not-allowed' ? 'Please allow microphone access' : `Voice input failed: ${err}`, 'error')
    },
  })
  if (!recognizer) { toast('Voice input works in Chrome or Edge', 'error'); return }
  recognizerRef.current = recognizer
  setListening(true)
  recognizer.start()
}
  return (
        <section aria-label="Ask LessonRecall" className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <img src="/avatar.png" alt="LessonRecall tutor" className={speakingId !== null ? 'speaking' : ''}
               style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--mint)' }} />
          <h2 style={{ fontSize: 20 }}>Ask LessonRecall</h2>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div role="group" aria-label="Search scope" style={{ display: 'inline-flex', padding: 3, borderRadius: 10, background: 'var(--soft)' }}>
            {scopeButton('video', 'This video')}
            {scopeButton('course', 'Whole course')}
          </div>
          <button className="btn" style={{ padding: '6px 10px', fontSize: 13 }} onClick={newChat}>New chat</button>
        </div>
      </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0, overflowY: 'auto' }}>
       {messages.length === 0 && !busy && (
  <div style={{ display: 'grid', justifyItems: 'center', textAlign: 'center', gap: 14, padding: '32px 12px' }}>
    <img src="/avatar.png" alt="" className={speakingId === 'intro' ? 'speaking' : ''}
         style={{ width: 88, height: 88, borderRadius: '50%', objectFit: 'cover', border: '3px solid var(--mint)' }} />
    <div>
      <h3 style={{ fontSize: 20, marginBottom: 4 }}>Hi! What would you like to recall?</h3>
      <p className="muted" style={{ maxWidth: 380 }}>
        I answer only from this course, and every answer links to the exact minute.
      </p>
    </div>
    <button className="btn" style={{ padding: '4px 12px', fontSize: 13 }}
            onClick={() => toggleSpeak('intro',
              'Hi! Ask me anything about this course. I answer only from your videos and slides, and every answer links to the exact minute.')}>
      {speakingId === 'intro' ? '■ Stop' : '🔊 Hear intro'}
    </button>
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
      {starters.map((q) => (
        <button key={q} onClick={() => send(q)}
          style={{ background: 'var(--soft)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: 999,
                   padding: '8px 14px', fontSize: 14, fontFamily: 'inherit', cursor: 'pointer' }}>
          {q}
        </button>
      ))}
    </div>
  </div>
)}

        {messages.map((m,i) => m.role === 'user' ? (
          <div key={m.id} style={{ alignSelf: 'flex-end', maxWidth: '80%', background: 'var(--ink)', color: '#fff',
                                   padding: '10px 14px', borderRadius: '14px 14px 4px 14px', fontSize: 14 }}>{m.content}</div>
        ) : (
              <AnswerCard key={m.id ?? i} message={m} onPlay={onPlay} peek={peek}
              onReel={() => startReel(m.content)}
              speaking={speakingId === i}
              onListen={() => toggleSpeak(i, m.content)} />
        ))}
                       {busy && !messages.at(-1)?.content && (
          <div role="status" aria-live="polite"
               style={{ display: 'grid', gap: 6, padding: '12px 14px', borderRadius: 12, background: 'var(--soft)',
                        border: '1px solid var(--line)', fontSize: 14, maxWidth: 420 }}>
            {(steps.length ? steps : ['Thinking…']).map((s, i, all) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8,
                                    color: i === all.length - 1 ? 'var(--ink)' : 'var(--muted)' }}>
                <span style={{ width: 16, textAlign: 'center', color: 'var(--mint)' }}>
                  {i === all.length - 1 ? '•' : '✓'}
                </span>
                {s}
              </div>
            ))}
            {steps.length > 0 && !/Writing|Planning|Reading/.test(steps.at(-1)) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ink)' }}>
                <span style={{ width: 16, textAlign: 'center', color: 'var(--mint)' }}>•</span>✍️ Writing the answer…
              </div>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && <div className="error" role="alert">{error}</div>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {suggestions.length > 0 && !busy && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Ask next</div>
          {suggestions.map((q) => (
            <button key={q} onClick={() => send(q)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '11px 14px',
                       borderRadius: 12, border: '1px solid var(--line)', background: 'var(--card)', font: 'inherit',
                       fontSize: 15, color: 'var(--ink)', cursor: 'pointer' }}>
              <span style={{ color: 'var(--mint)', fontWeight: 600 }}>→</span>{q}
            </button>
          ))}
        </div>
      )}
               {quickActions.map((q) => (
          <button key={q} onClick={() => send(q)}
            style={{ alignSelf: 'flex-start', background: 'var(--ink)', color: '#fff', border: 'none',
                     borderRadius: 999, padding: '7px 14px', fontSize: 13, fontFamily: 'inherit', cursor: 'pointer' }}>
            {q}
          </button>
        ))}
        <button onClick={() => setPlanOpen((o) => !o)} disabled={busy}
          style={{ alignSelf: 'flex-start', background: 'var(--mint-tint)', color: 'var(--ink)', border: '1px solid var(--mint)',
                   borderRadius: 999, padding: '7px 14px', fontSize: 13, fontFamily: 'inherit', cursor: 'pointer' }}>
          🗓️ Study plan
        </button>
      </div>
              {planOpen && (
        <div style={{ display: 'grid', gap: 10, padding: 14, borderRadius: 14, background: 'var(--soft)', border: '1px solid var(--line)' }}>
          <strong style={{ fontSize: 15 }}>🗓️ Plan my study (whole course)</strong>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            Goal
            <input className="input" value={plan.goal} onChange={(e) => setPlan({ ...plan, goal: e.target.value })} />
          </label>
          <div style={{ display: 'flex', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 13, flex: 1 }}>
              Days
              <input className="input" type="number" min="1" max="30" value={plan.days}
                     onChange={(e) => setPlan({ ...plan, days: e.target.value })} />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13, flex: 1 }}>
              Minutes per day
              <input className="input" type="number" min="10" max="240" step="5" value={plan.minutes}
                     onChange={(e) => setPlan({ ...plan, minutes: e.target.value })} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary" onClick={sendPlan} disabled={!plan.goal.trim() || busy}>Create plan</button>
            <button className="btn" onClick={() => setPlanOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
            {reel && (
        <div role="status" aria-live="polite"
             style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 12,
                      background: 'var(--ink)', color: '#fff', fontSize: 14 }}>
          <span style={{ whiteSpace: 'nowrap' }}>
            🎬 Clip {reel.index + 1} of {reel.clips.length} · {reel.index + 1 < reel.clips.length ? 'next' : 'ends'} in {reel.left}s
          </span>
          <div style={{ flex: 1, height: 6, borderRadius: 999, background: 'rgba(255,255,255,.2)', overflow: 'hidden' }}>
            <div style={{ width: `${((CLIP_SECONDS - reel.left) / CLIP_SECONDS) * 100}%`, height: '100%',
                          background: 'var(--mint)', transition: 'width 1s linear' }} />
          </div>
          <button className="btn" style={{ padding: '4px 10px', fontSize: 12 }} onClick={skipClip}>Skip</button>
          <button className="btn" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setReel(null)}>Stop</button>
        </div>
      )}
        <ChatComposer
        value={input}
        onChange={setInput}
        onSubmit={() => send(input)}
        busy={busy}
        listening={listening}
        onMic={toggleMic}
        placeholder="Ask about this lesson…"
      />
    </section>
  )
}

function AnswerCard({ message, onPlay, peek, onReel, speaking, onListen }) {
    if (message.streaming) {
    return (
      <div style={{ border: '1px solid var(--line)', borderRadius: 14, padding: 16, background: '#fff',
                    whiteSpace: 'pre-wrap', fontSize: 15 }}>
        {message.content}<span className="muted">▍</span>
      </div>
    )
  }
  const info = analyse(message.content)
  if (info.notCovered) {
    return (
      <div style={{ border: '1px dashed #BDB3D3', borderRadius: 14, padding: '14px 16px', background: 'var(--paper)' }}>
        <span className="badge badge-soft">Not covered in this course</span>
        <div className="muted" style={{ marginTop: 8 }}><AnswerText text={message.content} onPlay={onPlay} peek={peek}/></div>
      </div>
    )
  }
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 14, padding: 16, background: '#fff' }}>
      {info.sources > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <span className="badge badge-mint">Grounded in {info.sources} source{info.sources > 1 ? 's' : ''}</span>
          {info.hasVideo && info.hasPdf && <span className="badge badge-soft">Video and slides agree</span>}
        </div>
      )}
      <AnswerText text={message.content} onPlay={onPlay} peek={peek} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
        <button className="btn" onClick={onListen} style={{ padding: '4px 12px', fontSize: 13 }}>
          {speaking ? '■ Stop' : '🔊 Listen'}
        </button>
        {uniqueMoments(message.content).length > 1 && (
          <button className="btn" onClick={onReel} style={{ padding: '4px 12px', fontSize: 13 }}>
            🎬 Watch the answer ({uniqueMoments(message.content).length} clips)
          </button>
        )}
        {message.toolsUsed?.length > 0 && (
          <span className="muted" style={{ fontSize: 12 }}>Used: {message.toolsUsed.join(', ')}</span>
        )}
      </div>
    </div>
  )
}