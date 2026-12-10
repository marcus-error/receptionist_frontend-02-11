import { createContext, useContext, useEffect, useState, useRef } from "react";
import { io } from "socket.io-client";
import { useNavigate } from "react-router-dom";

import API_BASE_URL from "../config/api.js";
import api from "../services/api.js";
import useAuth from "../hooks/useAuth.js";

// Derive Socket.IO root URL from central API_BASE_URL by stripping /api/v1 or /api suffix
const SOCKET_URL = API_BASE_URL.replace(/\/api(?:\/v1)?\/?$/, "");

const CallContext = createContext();

// ──────────────────────────────────────────────────────────────
// Web Audio API — Real-Time Customer Monitor & AI Audio Players
// ──────────────────────────────────────────────────────────────
let _audioCtx = null;
let _audioQueue = [];
let _isPlaying = false;
let _nextCustomerPlayTime = 0;
let _nextAiPlayTime = 0;
let _currentAiHtml5Audio = null;
const _playedAiAudioHashes = new Set();

function getAudioCtx() {
  if (!_audioCtx && typeof window !== "undefined") {
    const Cls = window.AudioContext || window.webkitAudioContext;
    if (Cls) _audioCtx = new Cls({ sampleRate: 16000 });
  }
  if (_audioCtx && _audioCtx.state === "suspended") {
    _audioCtx.resume().catch(() => {});
  }
  return _audioCtx;
}

export function unlockAudioContext() {
  if (typeof window === "undefined") return;
  const ctx = getAudioCtx();
  if (ctx && ctx.state === "suspended") {
    ctx.resume().then(() => {
      console.log("[Audio] AudioContext successfully unlocked!");
    }).catch(err => {
      console.warn("[Audio] AudioContext unlock warning:", err);
    });
  }
}

// Seamless time-scheduled customer RTP audio playback (Zero gap, crystal clear)
export async function playCustomerAudioChunk(base64Str, mimeType = "audio/wav", sampleRate = 8000) {
  if (typeof window === "undefined" || !base64Str) return;
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    const binary = atob(base64Str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    let audioBuffer = null;

    // Fast path: if standard WAV header (44 bytes), directly extract Int16 samples -> Float32 AudioBuffer
    if (binary.length > 44 && binary.startsWith("RIFF")) {
      const pcm16Bytes = bytes.subarray(44);
      const sampleCount = Math.floor(pcm16Bytes.length / 2);
      const int16 = new Int16Array(pcm16Bytes.buffer, pcm16Bytes.byteOffset, sampleCount);
      audioBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
      const channelData = audioBuffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        channelData[i] = int16[i] / 32768.0;
      }
    } else {
      // Async decode fallback
      try {
        audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
      } catch (decErr) {
        const sampleCount = Math.floor(bytes.length / 2);
        const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, sampleCount);
        audioBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
        const channelData = audioBuffer.getChannelData(0);
        for (let i = 0; i < sampleCount; i++) {
          channelData[i] = int16[i] / 32768.0;
        }
      }
    }

    if (!audioBuffer) return;

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;

    // Clarity boost for laptop speakers
    const gainNode = ctx.createGain();
    gainNode.gain.value = 1.75;
    source.connect(gainNode);
    gainNode.connect(ctx.destination);

    const now = ctx.currentTime;
    if (_nextCustomerPlayTime < now) {
      _nextCustomerPlayTime = now + 0.025; // 25ms initial jitter buffer
    }

    source.start(_nextCustomerPlayTime);
    _nextCustomerPlayTime += audioBuffer.duration;
    console.log(`[AUDIO_MONITOR_PLAY] source=CUSTOMER bytes=${base64Str.length}`);
  } catch (err) {
    console.warn("[Customer Audio Monitor Error]:", err);
  }
}

// Real-Time AI Speech Audio Monitor Player (Plays AI voice on laptop speaker)
export async function playAiAudioChunk(base64Str, mimeType = "audio/wav") {
  if (typeof window === "undefined" || !base64Str) return;
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }

    const binary = atob(base64Str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    let audioBuffer = null;
    try {
      audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
    } catch (decErr) {
      // Fallback
    }

    if (audioBuffer) {
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      const gainNode = ctx.createGain();
      gainNode.gain.value = 1.6;
      source.connect(gainNode);
      gainNode.connect(ctx.destination);

      const now = ctx.currentTime;
      if (_nextAiPlayTime < now) {
        _nextAiPlayTime = now + 0.025; // 25ms initial jitter buffer
      }
      source.start(_nextAiPlayTime);
      _nextAiPlayTime += audioBuffer.duration;
      console.log(`[AUDIO_MONITOR_PLAY] source=AI scheduled_at=${_nextAiPlayTime.toFixed(2)} duration=${audioBuffer.duration.toFixed(2)} bytes=${base64Str.length}`);
    } else {
      if (_currentAiHtml5Audio) {
        try {
          _currentAiHtml5Audio.pause();
          _currentAiHtml5Audio = null;
        } catch (_) {}
      }
      const el = new Audio(`data:${mimeType};base64,${base64Str}`);
      _currentAiHtml5Audio = el;
      el.volume = 1.0;
      el.onended = () => {
        if (_currentAiHtml5Audio === el) _currentAiHtml5Audio = null;
      };
      await el.play().catch(e => console.warn("[AI Audio HTML5 fallback play error]:", e));
      console.log(`[AUDIO_MONITOR_PLAY] source=AI (HTML5) bytes=${base64Str.length}`);
    }
  } catch (err) {
    console.warn("[AI Audio Monitor Error]:", err);
  }
}

// ── Clean & Decode HTML Entities & Normalize Whitespace ────────
export function decodeTranscriptHtmlEntities(str) {
  if (!str) return "";
  let text = String(str);
  // Decode hex and decimal entities like &#x20;, &#32;, &nbsp;
  text = text.replace(/&#x20;?/gi, " ");
  text = text.replace(/&#32;?/gi, " ");
  text = text.replace(/&nbsp;?/gi, " ");
  text = text.replace(/&#39;/g, "'");
  text = text.replace(/&quot;/g, '"');
  text = text.replace(/&amp;/g, "&");
  text = text.replace(/&lt;/g, "<");
  text = text.replace(/&gt;/g, ">");
  text = text.replace(/[\u00a0\xa0]/g, " ");

  // In-browser HTML entity decoder fallback
  try {
    if (typeof DOMParser !== "undefined") {
      const doc = new DOMParser().parseFromString(text, "text/html");
      text = doc.body.textContent || "";
    }
  } catch (e) {
    // fallback to regex-replaced text
  }

  // Collapse multiple whitespace chars (spaces, tabs, newlines)
  text = text.replace(/[ \t\r\n]+/g, " ");
  // Clean space before punctuation
  text = text.replace(/\s+([,.:;?!])/g, "$1");
  return text.trim();
}

export function matchesCallIdentifier(callObj, incomingCallId) {
  if (!incomingCallId) return true;
  if (!callObj) return false;
  const target = String(incomingCallId).trim();
  const candidates = [callObj.call_sid, callObj.call_id, callObj.id]
    .filter(v => v !== undefined && v !== null && String(v).trim() !== "")
    .map(v => String(v).trim());
  if (candidates.length === 0) return true;
  return candidates.includes(target);
}

// ── Normalized Live Call Event Parser (Metadata-Driven) ────────
export function normalizeLiveCallEvent(data) {
  if (!data) return null;
  const call_id = String(data.call_id || data.call_sid || data.id || "").trim();
  const utterance_id = String(data.utterance_id || "").trim();
  const response_id = String(data.response_id || "").trim();
  const event_type = data.type || data.event_type || "";
  const rawText = data.text || "";
  const text = decodeTranscriptHtmlEntities(rawText);
  if (!text) return null;

  // Metadata-driven speaker mapping strictly from event properties
  const isAi = (
    data.source === "AI" ||
    data.speaker === "ai" ||
    data.role === "assistant" ||
    data.audio_source === "AI_TTS" ||
    data.audio_source === "AI_TTS_MONITOR" ||
    event_type.startsWith("AI")
  );
  const isCustomer = !isAi && (
    data.source === "CUSTOMER" ||
    data.speaker === "customer" ||
    data.role === "customer" ||
    data.audio_source === "CUSTOMER_RTP" ||
    data.audio_source === "CUSTOMER_RTP_MONITOR" ||
    event_type.startsWith("CUSTOMER")
  );

  const speaker = isAi ? "ai" : "customer";
  const source = isAi ? "AI" : "CUSTOMER";
  const role = isAi ? "assistant" : "customer";
  const is_partial = (
    event_type === "CUSTOMER_PARTIAL" ||
    event_type === "AI_CHUNK" ||
    data.is_partial === true ||
    data.is_chunk === true
  );

  return {
    call_id,
    utterance_id,
    response_id,
    source,
    audio_source: data.audio_source || (isAi ? "AI_TTS" : "CUSTOMER_RTP"),
    speaker,
    role,
    event_type: event_type || (isAi ? (is_partial ? "AI_CHUNK" : "AI_RESPONSE") : (is_partial ? "CUSTOMER_PARTIAL" : "CUSTOMER_FINAL")),
    text,
    is_partial,
    timestamp: data.timestamp || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  };
}

// Unlock AudioContext on first user interaction
if (typeof window !== "undefined") {
  const unlock = () => {
    unlockAudioContext();
    window.removeEventListener("click", unlock);
    window.removeEventListener("keydown", unlock);
    window.removeEventListener("touchstart", unlock);
  };
  window.addEventListener("click", unlock);
  window.addEventListener("keydown", unlock);
  window.addEventListener("touchstart", unlock);
}

// ──────────────────────────────────────────────────────────────
export function CallProvider({ children }) {
  const navigate = useNavigate();
  const { token, user } = useAuth();
  const [socket, setSocket] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const [callState, setCallState] = useState("idle"); // idle, in-progress, completed, failed
  const [conversationHistory, setConversationHistory] = useState([]);
  const [latestUtterance, setLatestUtterance] = useState(null);
  const [micGated, setMicGated] = useState(false);

  const audioRef = useRef(null);
  const activeCallRef = useRef(null);
  activeCallRef.current = activeCall;

  useEffect(() => {
    // Clear previous tenant state on logout / login / org switch
    setActiveCall(null);
    setCallState("idle");
    setConversationHistory([]);
    setLatestUtterance(null);
    setMicGated(false);

    let authToken = token || null;
    if (!authToken) {
      try {
        const rawTok = localStorage.getItem("token");
        authToken = rawTok ? JSON.parse(rawTok) : null;
      } catch {
        authToken = localStorage.getItem("token");
      }
    }
    if (!authToken || !user) {
      setSocket(null);
      return undefined;
    }

    // Ringtone element
    const audio = new Audio("/ringtone.mp3");
    audio.loop = true;
    audioRef.current = audio;

    // Connect to Socket.IO with authenticated JWT token for strict tenant room isolation
    const newSocket = io(SOCKET_URL, {
      transports: ["websocket", "polling"],
      auth: { token: authToken },
    });

    const isEventForTenant = (data) => {
      if (!data) return false;
      if (user?.role === "super_admin") return true;
      if (data.organization_id != null && user?.organization_id != null) {
        return Number(data.organization_id) === Number(user.organization_id);
      }
      return true;
    };

    newSocket.on("connect", () => {
      console.log("Socket.IO Connected:", newSocket.id);
    });

    // ── Incoming call (Auto-answered by AI Receptionist) ───
    const handleIncoming = (data) => {
      if (!isEventForTenant(data)) return;
      if (
        data?.direction === "outbound" ||
        data?.event === "outgoing-call" ||
        data?.event === "outbound-call" ||
        String(data?.caller_name || "").toLowerCase().startsWith("outbound") ||
        Boolean(data?.is_outbound)
      ) {
        return;
      }

      console.log("[CallContext] Inbound SIP call received:", data);
      
      // 1. Candidate search in order of backend trusted fields: caller_phone first!
      const candidates = [
        data.caller_phone,
        data.customer_number,
        data.caller_number,
        data.phone,
        data.from,
        data.caller?.caller_phone,
        data.caller?.customer_number,
        data.caller?.phone
      ];
      let rawPhone = "";
      for (const c of candidates) {
        if (!c) continue;
        const str = String(c).trim();
        if (str === "Private Number") { rawPhone = "Private Number"; break; }
        if (!["Unknown", "Unknown Caller", "SIP Trunk Line", "Anonymous", "Customer Mobile", "SIP Caller"].includes(str)) {
          const d = str.replace(/\D/g, "");
          const d10 = d.length >= 10 ? d.slice(-10) : d;
          if (["9410697548"].includes(d10)) continue;
          rawPhone = str;
          break;
        }
      }

      const rawName = String(data.customer_name || data.caller?.customer_name || data.caller?.name || data.caller_name || data.name || "").trim();
      
      let resolvedPhone = "Unknown Caller";
      if (rawPhone === "Private Number" || rawName === "Private Number") {
        resolvedPhone = "Private Number";
      } else if (rawPhone && !["Unknown", "Unknown Caller", "SIP Trunk Line", "Anonymous"].includes(rawPhone)) {
        resolvedPhone = rawPhone;
      } else if (rawName && !["Unknown", "Unknown Caller", "SIP Trunk Line", "Anonymous", "Name", "name", "None", "null"].includes(rawName)) {
        const d = rawName.replace(/\D/g, "");
        const d10 = d.length >= 10 ? d.slice(-10) : d;
        if (!["9410697548"].includes(d10) && d.length >= 10) {
          resolvedPhone = rawName.startsWith("+") ? rawName : (d.length === 10 ? `+91${d}` : `+${d}`);
        }
      }

      const genericNames = ["Unknown", "Unknown Caller", "SIP Caller", "Customer Mobile", "Customer", "Incoming Customer", "Private Number", "Name", "name", "None", "null", "Unknown Lead"];
      const resolvedName = (rawName && !genericNames.includes(rawName))
        ? rawName
        : (resolvedPhone === "Private Number" ? "Private Number" : (resolvedPhone !== "Unknown Caller" ? resolvedPhone : "Unknown Caller"));

      const callSid = data.call_sid || data.call_id || data.id;

      const authStartMs = data.start_time
        ? (typeof data.start_time === "number" ? data.start_time : new Date(data.start_time).getTime())
        : (data.answered_at ? new Date(data.answered_at).getTime() : (data.created_at ? new Date(data.created_at).getTime() : Date.now()));

      setActiveCall((prev) => {
        const prevSid = prev?.call_sid || prev?.call_id || prev?.id;
        const sameActiveCall = Boolean(prev && callSid && prevSid === callSid);
        return {
          call_sid: callSid,
          call_id: callSid,
          id: callSid,
          status: "in-progress",
          intent: data.intent || (sameActiveCall ? prev.intent : null),
          emotion: data.emotion || (sameActiveCall ? prev.emotion : null),
          language: data.language || (sameActiveCall ? prev.language : null),
          rag_source: data.rag_source || (sameActiveCall ? prev.rag_source : null),
          receptionist_state: "SIP Call Connected",
          phase: "listening",
          duration: "00:00",
          answered_at: data.answered_at || (sameActiveCall ? prev.answered_at : new Date(authStartMs).toISOString()),
          start_time: sameActiveCall && prev?.start_time ? prev.start_time : authStartMs,
          ...data,
          customer_number: resolvedPhone,
          caller_number: resolvedPhone,
          customer_name: resolvedName,
          caller_phone: resolvedPhone,
          caller_name: resolvedName,
          phone: resolvedPhone,
          name: resolvedName,
          caller: {
            ...(data.caller || {}),
            phone: resolvedPhone,
            name: resolvedName,
            customer_number: resolvedPhone,
            customer_name: resolvedName,
            caller_phone: resolvedPhone,
            caller_name: resolvedName,
            is_known: Boolean(resolvedName && !["Unknown", "Unknown Caller", "Private Number"].includes(resolvedName) && resolvedName !== resolvedPhone)
          }
        };
      });
      setCallState("in-progress");
      setConversationHistory([]);
      audio.pause();
      audio.currentTime = 0;

      unlockAudioContext();

      // Navigate to /admin/live-calls only if not currently on dialer
      if (typeof window !== "undefined" && !window.location.pathname.includes("/dialer")) {
        try {
          navigate("/admin/live-calls");
        } catch (navErr) {
          console.warn("Navigation to /admin/live-calls error:", navErr);
        }
      }

      // Browser notification
      const notificationTitle = "Inbound Call Connected - AI Receptionist";
      const notificationBody = (resolvedName !== "Unknown Caller" && resolvedPhone) 
        ? `${resolvedName} (${resolvedPhone})` 
        : (resolvedName !== "Unknown Caller" ? resolvedName : (resolvedPhone || "Inbound Caller"));

      if (typeof Notification !== "undefined") {
        if (Notification.permission === "granted") {
          new Notification(notificationTitle, {
            body: notificationBody,
            icon: "/favicon.ico"
          });
        } else if (Notification.permission !== "denied") {
          Notification.requestPermission().then(perm => {
            if (perm === "granted") {
              new Notification(notificationTitle, {
                body: notificationBody
              });
            }
          });
        }
      }
    };

    newSocket.on("incoming_call", handleIncoming);
    newSocket.on("incoming-call", handleIncoming);

    // ── Call status event (speaking, listening, processing, idle) ───
    newSocket.on("call_status_event", (data) => {
      const phase = data?.phase;
      if (!phase) return;
      const shouldGate = phase === "processing" || phase === "speaking";
      setMicGated(shouldGate);
      
      setActiveCall(prev => {
        if (!prev) return null;
        let receptionist_state = prev.receptionist_state || "";
        if (phase === "listening") {
          receptionist_state = "Caller connected, Listening to customer speech, VAD active";
        } else if (phase === "processing") {
          receptionist_state = "Transcribing customer audio, Querying RAG & LLM";
        } else if (phase === "speaking") {
          receptionist_state = "AI generating speech, Streaming audio to caller";
        }
        return {
          ...prev,
          phase,
          receptionist_state,
          rag_source: data.rag_source || prev.rag_source,
          intent: data.intent || prev.intent,
          emotion: data.emotion || prev.emotion,
          language: data.language || prev.language
        };
      });
    });

    // ── Call status update (in-progress, completed, failed) ─────────
    newSocket.on("call_status_update", (data) => {
      console.log("[CallContext] Call status update:", data);
      if (data?.status) {
        setCallState(data.status);
        if (["completed", "failed"].includes(data.status)) {
          audio.pause();
          audio.currentTime = 0;
          setCallState("idle");
          setActiveCall(null);
          _audioQueue = [];
          _isPlaying = false;
          return;
        }

        setActiveCall(prev => {
          const currentCallSid = data.call_sid || data.call_id || data.id;
          const prevCallSid = prev?.call_sid || prev?.call_id || prev?.id;

          // If different call_sid, do not inherit old call state
          const isSameCall = Boolean(prev && currentCallSid && prevCallSid && currentCallSid === prevCallSid);

          const updateCandidates = [
            data.caller_phone,
            data.customer_number,
            data.caller_number,
            data.phone,
            data.from,
            data.caller?.caller_phone,
            data.caller?.customer_number,
            data.caller?.phone
          ];
          let rawPhone = "";
          for (const c of updateCandidates) {
            if (!c) continue;
            const str = String(c).trim();
            if (str === "Private Number") { rawPhone = "Private Number"; break; }
            if (!["Unknown", "Unknown Caller", "SIP Trunk Line", "Anonymous", "Customer Mobile", "SIP Caller"].includes(str)) {
              const d = str.replace(/\D/g, "");
              const d10 = d.length >= 10 ? d.slice(-10) : d;
              if (["9410697548"].includes(d10)) continue;
              rawPhone = str;
              break;
            }
          }

          const rawName = String(data.customer_name || data.caller?.customer_name || data.caller?.name || data.caller_name || data.name || "").trim();

          let resolvedPhone = rawPhone;
          if ((!resolvedPhone || ["Unknown", "Unknown Caller"].includes(resolvedPhone)) && isSameCall) {
            resolvedPhone = prev.caller_phone || prev.customer_number || prev.caller_number || prev.phone || "Unknown Caller";
            const prevD = String(resolvedPhone).replace(/\D/g, "");
            const prevD10 = prevD.length >= 10 ? prevD.slice(-10) : prevD;
            if (["9410697548"].includes(prevD10)) {
              resolvedPhone = "Unknown Caller";
            }
          }
          if (!resolvedPhone) {
            resolvedPhone = "Unknown Caller";
          }

          const genericNames = ["Unknown", "Unknown Caller", "SIP Caller", "Customer Mobile", "Customer", "Incoming Customer", "Private Number", "Name", "name", "None", "null", "Unknown Lead"];
          let resolvedName = (rawName && !genericNames.includes(rawName)) ? rawName : "";
          if ((!resolvedName || ["Unknown", "Unknown Caller"].includes(resolvedName)) && isSameCall) {
            const prevName = prev.caller_name || prev.customer_name || prev.name || "";
            if (prevName && !genericNames.includes(prevName)) {
              resolvedName = prevName;
            } else {
              resolvedName = resolvedPhone;
            }
          }
          if (!resolvedName) {
            resolvedName = resolvedPhone;
          }

          const base = isSameCall ? prev : {};
          return {
            ...base,
            ...data,
            call_sid: currentCallSid || prevCallSid,
            customer_number: resolvedPhone,
            caller_number: resolvedPhone,
            customer_name: resolvedName,
            caller_phone: resolvedPhone,
            caller_name: resolvedName,
            phone: resolvedPhone,
            name: resolvedName,
            caller: {
              ...(base.caller || {}),
              ...(data.caller || {}),
              customer_number: resolvedPhone,
              customer_name: resolvedName,
              caller_phone: resolvedPhone,
              caller_name: resolvedName,
              phone: resolvedPhone,
              name: resolvedName
            }
          };
        });
      }
    });

    // ── Unified Transcripts & Live Conversation Stream ─────────────
    const _seenTranscriptKeys = new Set();
    const handleTranscriptEvent = (data) => {
      const event = normalizeLiveCallEvent(data);
      if (!event) return;

      const dedupKey = `${event.call_id}|${event.utterance_id}|${event.response_id}|${event.event_type}|${event.text}`;
      if (!event.is_partial && _seenTranscriptKeys.has(dedupKey)) {
        return;
      }
      _seenTranscriptKeys.add(dedupKey);
      if (_seenTranscriptKeys.size > 300) {
        _seenTranscriptKeys.delete(_seenTranscriptKeys.values().next().value);
      }

      console.log(`[LIVE_MONITOR_EVENT_RECEIVED] call_id=${event.call_id} event_type=${event.event_type} source=${event.source} speaker=${event.speaker} utterance_id=${event.utterance_id} response_id=${event.response_id}`);

      setActiveCall(prev => {
        if (!prev) {
          if (event.call_id) {
            setCallState("in-progress");
            return {
              call_sid: event.call_id,
              call_id: event.call_id,
              status: "in-progress",
              caller_said: event.role === "customer" ? event.text : "",
              ai_response: event.role === "assistant" ? event.text : "",
              phase: event.role === "customer" ? (event.is_partial ? "listening" : "processing") : "speaking"
            };
          }
          return null;
        }
        if (!matchesCallIdentifier(prev, event.call_id)) {
          console.log(`[LIVE_MONITOR_CALL_MISMATCH] active=${prev.call_sid || prev.call_id} incoming=${event.call_id}`);
          return prev;
        }
        return {
          ...prev,
          rag_source: data.rag_source || prev.rag_source,
          intent: data.intent || prev.intent,
          emotion: data.emotion || prev.emotion,
          language: data.language || prev.language,
          caller_said: event.role === "customer" ? event.text : prev.caller_said,
          ai_response: event.role === "assistant" ? event.text : prev.ai_response,
          phase: event.role === "customer" ? (event.is_partial ? "listening" : "processing") : "speaking"
        };
      });

      setConversationHistory(prev => {
        // If incoming event has a call_id and prev has messages from a different call_id, clear stale messages
        let baseList = prev;
        if (event.call_id && prev.length > 0 && prev.some(m => m.call_id && m.call_id !== event.call_id)) {
          baseList = [];
        }

        const isCustomer = (
          event.role === "customer" ||
          event.speaker === "customer" ||
          event.source === "CUSTOMER" ||
          (event.audio_source && event.audio_source.startsWith("CUSTOMER"))
        );
        const normalizedRole = isCustomer ? "customer" : "assistant";
        const normalizedSpeaker = isCustomer ? "customer" : "ai";
        const normalizedSource = isCustomer ? "CUSTOMER" : "AI";

        const rawUtt = String(event.utterance_id || "").trim();
        // Ensure customer and AI utterance IDs are explicitly namespaced to prevent cross-speaker collision
        let uttId = "";
        if (isCustomer) {
          if (rawUtt) {
            uttId = rawUtt.startsWith("cust_") ? rawUtt : (rawUtt.startsWith("ai_") ? `cust_${rawUtt.slice(3)}` : `cust_${rawUtt}`);
          } else {
            uttId = `cust_${Date.now()}`;
          }
        } else {
          if (rawUtt) {
            uttId = rawUtt.startsWith("ai_") ? rawUtt : (rawUtt.startsWith("cust_") ? `ai_${rawUtt.slice(5)}` : `ai_${rawUtt}`);
          } else {
            uttId = `ai_${Date.now()}`;
          }
        }

        // 1. If we have a matching utterance_id AND same speaker role, update it in place (partial -> final STT or ongoing AI response update)
        const existingIdx = baseList.findIndex(m => m.utterance_id === uttId && m.role === normalizedRole);
        if (existingIdx !== -1) {
          const currentText = (baseList[existingIdx].text || "").trim();
          const incomingText = (event.text || "").trim();
          let mergedText = incomingText;
          if (!isCustomer) {
            if (currentText === incomingText || currentText.includes(incomingText)) {
              mergedText = currentText;
            } else if (incomingText.includes(currentText)) {
              mergedText = incomingText;
            } else {
              mergedText = `${currentText} ${incomingText}`.trim();
            }
          }
          const updated = [...baseList];
          updated[existingIdx] = {
            ...updated[existingIdx],
            call_id: event.call_id || updated[existingIdx].call_id,
            role: normalizedRole,
            speaker: normalizedSpeaker,
            source: normalizedSource,
            text: mergedText,
            is_partial: Boolean(event.is_partial),
            timestamp: updated[existingIdx].timestamp || event.timestamp
          };
          return updated;
        }

        // 1b. If incoming is a customer final transcript, and the last item was an in-flight customer partial, finalize it
        if (isCustomer && !event.is_partial) {
          const lastIdx = baseList.length - 1;
          if (lastIdx >= 0 && baseList[lastIdx].role === "customer" && baseList[lastIdx].is_partial) {
            const updated = [...baseList];
            updated[lastIdx] = {
              ...updated[lastIdx],
              call_id: event.call_id || updated[lastIdx].call_id,
              utterance_id: uttId,
              text: event.text,
              is_partial: false,
              timestamp: event.timestamp || updated[lastIdx].timestamp
            };
            return updated;
          }
        }

        // 1c. If incoming is an AI response or chunk, and the last item was an in-flight AI partial, merge or finalize it
        if (!isCustomer) {
          const lastIdx = baseList.length - 1;
          if (lastIdx >= 0 && baseList[lastIdx].role === "assistant" && baseList[lastIdx].is_partial) {
            const currentText = (baseList[lastIdx].text || "").trim();
            const incomingText = (event.text || "").trim();
            let mergedText = incomingText;
            if (currentText === incomingText || currentText.includes(incomingText)) {
              mergedText = currentText;
            } else if (incomingText.includes(currentText)) {
              mergedText = incomingText;
            } else {
              mergedText = `${currentText} ${incomingText}`.trim();
            }
            const updated = [...baseList];
            updated[lastIdx] = {
              ...updated[lastIdx],
              call_id: event.call_id || updated[lastIdx].call_id,
              text: mergedText,
              is_partial: Boolean(event.is_partial),
              timestamp: updated[lastIdx].timestamp || event.timestamp
            };
            return updated;
          }
        }

        // 2. Prevent duplicate consecutive identical messages for same role
        const lastMsg = baseList[baseList.length - 1];
        if (lastMsg && lastMsg.role === normalizedRole && lastMsg.text.trim().toLowerCase() === event.text.trim().toLowerCase()) {
          return baseList;
        }

        console.log(`[LIVE_UI_EVENT] call_id=${event.call_id} event_type=${event.event_type} speaker=${normalizedSpeaker} text=${event.text.substring(0, 30)}`);

        // 3. Append new message with unique utterance_id key
        return [
          ...baseList,
          {
            id: `msg_${uttId}_${Date.now()}`,
            call_id: event.call_id,
            utterance_id: uttId,
            role: normalizedRole,
            speaker: normalizedSpeaker,
            source: normalizedSource,
            text: event.text,
            is_partial: Boolean(event.is_partial),
            timestamp: event.timestamp
          }
        ];
      });
    };

    const handleAiResponseEvent = (data) => {
      if (!data) return;
      handleTranscriptEvent(data);
      const text = data.text ? data.text.trim() : "";
      const incomingId = data.call_id || data.call_sid || data.id || "";
      if (text) {
        setLatestUtterance(text);
        setActiveCall(prev => {
          if (!prev) return null;
          if (!matchesCallIdentifier(prev, incomingId)) return prev;
          return {
            ...prev,
            ai_response: text,
            intent: data.intent || prev.intent || "Customer Request",
            emotion: data.emotion || prev.emotion || "Neutral",
            rag_source: data.rag_source || prev.rag_source || "Active Knowledge Base",
            phase: "speaking"
          };
        });
      }
    };

    newSocket.off("transcript_event");
    newSocket.off("call_transcript");
    newSocket.off("customer_transcript");
    newSocket.off("ai_chunk");
    newSocket.off("ai_response");

    newSocket.on("transcript_event", handleTranscriptEvent);
    newSocket.on("call_transcript", handleTranscriptEvent);
    newSocket.on("customer_transcript", handleTranscriptEvent);
    newSocket.on("ai_chunk", handleTranscriptEvent);
    newSocket.on("ai_response", handleAiResponseEvent);

    // ── 🔊 Audio Streaming (AI Speech Laptop Monitor ONLY) ──
    const handleAiAudioChunk = async (data) => {
      if (!data?.audio_base64) return;
      const isAi = (
        data.source === "AI" ||
        data.speaker === "ai" ||
        data.role === "assistant" ||
        data.audio_source === "AI_TTS" ||
        data.audio_source === "AI_TTS_MONITOR"
      );
      if (!isAi) return; // Strictly ignore customer voice on laptop speakers

      // Chunk deduplication to avoid double playback
      const chunkHash = data.utterance_id
        ? `${data.utterance_id}_${data.audio_base64.slice(0, 32)}_${data.audio_base64.length}`
        : `${data.audio_base64.slice(0, 32)}_${data.audio_base64.length}`;
      if (_playedAiAudioHashes.has(chunkHash)) {
        console.log(`[AUDIO_MONITOR_PLAY] Suppressed duplicate AI chunk ${chunkHash}`);
        return;
      }
      _playedAiAudioHashes.add(chunkHash);
      if (_playedAiAudioHashes.size > 200) {
        const firstKey = _playedAiAudioHashes.values().next().value;
        _playedAiAudioHashes.delete(firstKey);
      }

      unlockAudioContext();
      if (data?.text) setLatestUtterance(data.text);
      await playAiAudioChunk(data.audio_base64, data.mime_type || "audio/wav");
    };

    newSocket.on("ai_audio_chunk", handleAiAudioChunk);
    newSocket.on("audio_chunk", (data) => {
      if (data?.source === "AI" || data?.speaker === "ai" || data?.audio_source === "AI_TTS_MONITOR") {
        handleAiAudioChunk(data);
      }
    });

    // ── Real-Time Pipeline Latency Telemetry ───────────────────────
    newSocket.on("pipeline_latency", (data) => {
      console.log("[CallContext] pipeline_latency:", data);
      setActiveCall(prev => {
        if (!prev) return null;
        if (data.call_sid && prev.call_sid && data.call_sid !== prev.call_sid) return prev;
        return {
          ...prev,
          telemetry: {
            ...(prev.telemetry || {}),
            ...data,
            total_latency_ms: data.total_latency_ms || data.customer_stop_to_ai_speech_ms,
            stt_latency_ms: data.stt_latency_ms,
            rag_latency_ms: data.rag_latency_ms,
            llm_latency_ms: data.llm_latency_ms,
            tts_latency_ms: data.tts_latency_ms,
          }
        };
      });
    });

    // ── Call Ended (SIP BYE / Hangup) ──────────────────────────────
    const handleCallEnded = (data) => {
      console.log("[CallContext] call_ended received, resetting active call:", data);
      audio.pause();
      audio.currentTime = 0;
      setCallState("idle");
      setMicGated(false);
      _audioQueue = [];
      _isPlaying = false;
      _nextCustomerPlayTime = 0;
      _nextAiPlayTime = 0;
      if (_currentAiHtml5Audio) {
        try { _currentAiHtml5Audio.pause(); } catch (_) {}
        _currentAiHtml5Audio = null;
      }
      _playedAiAudioHashes.clear();
      setActiveCall(null);
    };

    newSocket.on("call_ended", handleCallEnded);
    newSocket.on("CALL_ENDED", handleCallEnded);

    setSocket(newSocket);

    return () => {
      newSocket.off("transcript_event", handleTranscriptEvent);
      newSocket.off("call_transcript", handleTranscriptEvent);
      newSocket.off("customer_transcript", handleTranscriptEvent);
      newSocket.off("ai_chunk", handleTranscriptEvent);
      newSocket.off("ai_response", handleAiResponseEvent);
      newSocket.off("call_ended", handleCallEnded);
      newSocket.off("CALL_ENDED", handleCallEnded);
      newSocket.disconnect();
      audio.pause();
      _audioQueue = [];
      _isPlaying = false;
      _nextCustomerPlayTime = 0;
      _nextAiPlayTime = 0;
      if (_currentAiHtml5Audio) {
        try { _currentAiHtml5Audio.pause(); } catch (_) {}
        _currentAiHtml5Audio = null;
      }
      _playedAiAudioHashes.clear();
    };
  }, [navigate, token, user?.organization_id, user?.role]);

  const acceptCall = () => {
    setCallState("in-progress");
    getAudioCtx();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (socket && activeCall?.call_sid) {
      socket.emit("accept_call", { call_sid: activeCall.call_sid });
    }
  };

  const declineCall = async () => {
    const callSid = activeCallRef.current?.call_sid || activeCall?.call_sid;
    console.log("[CallContext] declineCall requested for call_sid:", callSid);
    
    setCallState("idle");
    setActiveCall(null);
    _audioQueue = [];
    _isPlaying = false;
    
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }

    if (socket && callSid) {
      socket.emit("decline_call", { call_sid: callSid });
    }

    // Additional HTTP fallback to guarantee hangup on customer phone
    if (callSid) {
      try {
        await api.post(`/telephony/calls/${callSid}/hangup`);
      } catch (err) {
        console.warn("HTTP hangup fallback completed:", err?.message);
      }
    }
  };

  return (
    <CallContext.Provider value={{
      socket,
      activeCall,
      setActiveCall,
      callState,
      setCallState,
      conversationHistory,
      setConversationHistory,
      latestUtterance,
      micGated,
      acceptCall,
      declineCall
    }}>
      {children}
    </CallContext.Provider>
  );
}

export function useCall() {
  const context = useContext(CallContext);
  if (!context) {
    return {
      socket: null,
      activeCall: null,
      setActiveCall: () => {},
      callState: "idle",
      setCallState: () => {},
      conversationHistory: [],
      setConversationHistory: () => {},
      acceptCall: () => {},
      declineCall: () => {},
      latestUtterance: null,
      micGated: false
    };
  }
  return context;
}

