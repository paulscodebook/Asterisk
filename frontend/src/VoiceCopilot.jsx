import { useCallback, useEffect, useRef, useState } from 'react';

function getLiveVoiceWsUrl() {
  const envBase = import.meta.env.VITE_WS_BASE;
  if (envBase) {
    return `${envBase.replace(/\/$/, '')}/ws/live-voice`;
  }
  if (typeof window === 'undefined') return '/ws/live-voice';
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProtocol}//${window.location.host}/ws/live-voice`;
}

const WS_URL = getLiveVoiceWsUrl();

const FRAME_SAMPLES_16K_20MS = 320; // 320 samples * 2 bytes = 640 bytes = 20ms @ 16kHz
const RMS_ECHO_GATE_THRESHOLD = 0.045; // Gate speaker bleed below 0.045 RMS; allow human barge-in above
const SILENT_PCM_20MS = new Int16Array(FRAME_SAMPLES_16K_20MS);

/**
 * Inline AudioWorklet processor for 16kHz 20ms (640-byte) mono Int16 PCM mic capture.
 * Runs off the main thread so React/Canvas animations never drop audio frames.
 */
const CAPTURE_WORKLET_CODE = `
class AsteriskMicCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.frameSize = 320; // 20ms @ 16kHz = 640 bytes
    this.ring = new Int16Array(this.frameSize);
    this.ringOffset = 0;
    this.ratio = sampleRate / this.targetRate;
    this.srcCursor = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input || input.length === 0) return true;

    // Compute RMS on the raw mic block for echo-gate / barge-in detection
    let sumSq = 0;
    for (let i = 0; i < input.length; i++) {
      const v = input[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / input.length);

    // Downsample to 16kHz mono Int16 using fractional cursor (no boundary clicks)
    if (Math.abs(this.ratio - 1) < 0.001) {
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        this.ring[this.ringOffset++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.ringOffset >= this.frameSize) {
          const out = this.ring.slice(0, this.frameSize);
          this.port.postMessage({ pcm: out.buffer, rms }, [out.buffer]);
          this.ringOffset = 0;
        }
      }
    } else {
      while (this.srcCursor < input.length) {
        const idx = Math.floor(this.srcCursor);
        const frac = this.srcCursor - idx;
        const s0 = input[idx];
        const s1 = idx + 1 < input.length ? input[idx + 1] : s0;
        const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
        this.ring[this.ringOffset++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        if (this.ringOffset >= this.frameSize) {
          const out = this.ring.slice(0, this.frameSize);
          this.port.postMessage({ pcm: out.buffer, rms }, [out.buffer]);
          this.ringOffset = 0;
        }
        this.srcCursor += this.ratio;
      }
      this.srcCursor -= input.length;
    }
    return true;
  }
}
registerProcessor('asterisk-mic-capture', AsteriskMicCaptureProcessor);
`;

/**
 * Inline AudioWorklet processor for dropout-free 24kHz PCM ring-buffer playback.
 * Streams incoming chunks continuously on the audio thread so main-thread UI work
 * never stutters or cuts off Gemini mid-sentence.
 */
const PLAYER_WORKLET_CODE = `
class AsteriskPcmPlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = 24000 * 12; // 12-second circular ring buffer @ 24kHz
    this.buffer = new Float32Array(this.capacity);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.available = 0;
    this.prebufferSamples = 840; // 35ms initial cushion on idle -> active
    this.playing = false;
    this.speakingReported = false;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.available = 0;
        this.playing = false;
        if (this.speakingReported) {
          this.speakingReported = false;
          this.port.postMessage({ type: 'speaking', value: false });
        }
        return;
      }
      if (msg.type === 'push' && msg.samples) {
        const samples = msg.samples;
        const len = samples.length;
        // Drop oldest samples only if ring buffer would overflow
        if (len >= this.capacity) {
          const tail = samples.subarray(len - this.capacity);
          this.buffer.set(tail, 0);
          this.readIdx = 0;
          this.writeIdx = 0;
          this.available = this.capacity;
        } else {
          if (this.available + len > this.capacity) {
            const overflow = this.available + len - this.capacity;
            this.readIdx = (this.readIdx + overflow) % this.capacity;
            this.available -= overflow;
          }
          const firstPart = Math.min(len, this.capacity - this.writeIdx);
          this.buffer.set(samples.subarray(0, firstPart), this.writeIdx);
          if (firstPart < len) {
            this.buffer.set(samples.subarray(firstPart), 0);
          }
          this.writeIdx = (this.writeIdx + len) % this.capacity;
          this.available += len;
        }
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0]?.[0];
    if (!out) return true;

    if (!this.playing) {
      if (this.available >= this.prebufferSamples) {
        this.playing = true;
        if (!this.speakingReported) {
          this.speakingReported = true;
          this.port.postMessage({ type: 'speaking', value: true });
        }
      } else {
        out.fill(0);
        return true;
      }
    }

    const toRead = Math.min(out.length, this.available);
    for (let i = 0; i < toRead; i++) {
      out[i] = this.buffer[this.readIdx];
      this.readIdx = (this.readIdx + 1) % this.capacity;
    }
    if (toRead < out.length) {
      out.fill(0, toRead);
      this.playing = false;
      if (this.speakingReported) {
        this.speakingReported = false;
        this.port.postMessage({ type: 'speaking', value: false });
      }
    }
    this.available -= toRead;
    return true;
  }
}
registerProcessor('asterisk-pcm-player', AsteriskPcmPlayerProcessor);
`;

function int16ArrayBufferToFloat32(arrayBuffer) {
  const byteLen = arrayBuffer.byteLength - (arrayBuffer.byteLength % 2);
  const int16 = new Int16Array(arrayBuffer, 0, byteLen / 2);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

/**
 * Unified Gemini Live Bidirectional Voice Hook.
 * - Uses off-main-thread AudioWorkletNodes for both 16kHz 20ms mic capture and
 *   24kHz continuous ring-buffer playback (zero frame drops during graph animation).
 * - Gates speaker bleed below 0.045 RMS while assistant is speaking so Gemini never
 *   cuts itself off, while allowing natural human barge-in above 0.045 RMS.
 * - Streams raw binary PCM frames over `/ws/live-voice` with zero base64 overhead.
 */
export function useLiveVoice({ onUiCommand, onUserTranscript }) {
  const [active, setActive] = useState(false);
  const [status, setStatus] = useState('ready'); // ready | connecting | listening
  const [mode, setMode] = useState('');
  const [replyText, setReplyText] = useState('');

  const wsRef = useRef(null);
  const captureCtxRef = useRef(null);
  const captureWorkletRef = useRef(null);
  const playCtxRef = useRef(null);
  const playerWorkletRef = useRef(null);
  const blobUrlsRef = useRef([]);
  const isAssistantSpeakingRef = useRef(false);
  const mediaStreamRef = useRef(null);
  const recognitionRef = useRef(null);

  const onUiCommandRef = useRef(onUiCommand);
  const onUserTranscriptRef = useRef(onUserTranscript);
  useEffect(() => {
    onUiCommandRef.current = onUiCommand;
    onUserTranscriptRef.current = onUserTranscript;
  }, [onUiCommand, onUserTranscript]);

  const flushPlaybackRingBuffer = useCallback(() => {
    isAssistantSpeakingRef.current = false;
    if (playerWorkletRef.current) {
      try {
        playerWorkletRef.current.port.postMessage({ type: 'clear' });
      } catch {
        // ignore
      }
    }
  }, []);

  const ensurePlayerWorklet = useCallback(async () => {
    if (playerWorkletRef.current && playCtxRef.current) {
      if (playCtxRef.current.state === 'suspended') {
        await playCtxRef.current.resume();
      }
      return playerWorkletRef.current;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const playCtx = new AudioCtx({ sampleRate: 24000 });
    playCtxRef.current = playCtx;
    if (playCtx.state === 'suspended') {
      await playCtx.resume();
    }

    const blob = new Blob([PLAYER_WORKLET_CODE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    blobUrlsRef.current.push(url);
    await playCtx.audioWorklet.addModule(url);

    const playerNode = new AudioWorkletNode(playCtx, 'asterisk-pcm-player', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    playerNode.port.onmessage = (ev) => {
      if (ev.data?.type === 'speaking') {
        isAssistantSpeakingRef.current = Boolean(ev.data.value);
      }
    };
    playerNode.connect(playCtx.destination);
    playerWorkletRef.current = playerNode;
    return playerNode;
  }, []);

  const pushPcm24kBuffer = useCallback(
    (arrayBuffer) => {
      try {
        const float32 = int16ArrayBufferToFloat32(arrayBuffer);
        if (float32.length === 0) return;
        const player = playerWorkletRef.current;
        if (player) {
          if (playCtxRef.current?.state === 'suspended') {
            playCtxRef.current.resume();
          }
          isAssistantSpeakingRef.current = true;
          player.port.postMessage({ type: 'push', samples: float32 }, [float32.buffer]);
        } else {
          ensurePlayerWorklet().then((node) => {
            isAssistantSpeakingRef.current = true;
            node.port.postMessage({ type: 'push', samples: float32 }, [float32.buffer]);
          });
        }
      } catch {
        // ignore audio decode errors
      }
    },
    [ensurePlayerWorklet]
  );

  const pushPcm24kBase64 = useCallback(
    (base64Data) => {
      try {
        const bin = atob(base64Data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        pushPcm24kBuffer(bytes.buffer);
      } catch {
        // ignore
      }
    },
    [pushPcm24kBuffer]
  );

  const startFallbackSpeechRecognition = useCallback((ws) => {
    if (recognitionRef.current) return;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;
    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-IN';
      rec.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        const transcript = last?.[0]?.transcript?.trim();
        if (!transcript) return;
        onUserTranscriptRef.current?.(transcript);
        if (last.isFinal && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'text_command', text: transcript }));
        }
      };
      rec.start();
      recognitionRef.current = rec;
    } catch {
      // ignore
    }
  }, []);

  const stopVoice = useCallback(() => {
    flushPlaybackRingBuffer();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (captureWorkletRef.current) {
      try {
        captureWorkletRef.current.port.onmessage = null;
        captureWorkletRef.current.disconnect();
      } catch {
        // ignore
      }
      captureWorkletRef.current = null;
    }
    if (playerWorkletRef.current) {
      try {
        playerWorkletRef.current.port.onmessage = null;
        playerWorkletRef.current.disconnect();
      } catch {
        // ignore
      }
      playerWorkletRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (captureCtxRef.current) {
      try {
        captureCtxRef.current.close();
      } catch {
        // ignore
      }
      captureCtxRef.current = null;
    }
    if (playCtxRef.current) {
      try {
        playCtxRef.current.close();
      } catch {
        // ignore
      }
      playCtxRef.current = null;
    }
    blobUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    });
    blobUrlsRef.current = [];
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setActive(false);
    setStatus('ready');
  }, [flushPlaybackRingBuffer]);

  useEffect(() => () => stopVoice(), [stopVoice]);

  const startVoice = useCallback(() => {
    return new Promise((resolve) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        resolve(wsRef.current);
        return;
      }

      setStatus('connecting');
      setReplyText('Connecting to Gemini Live Voice Gateway...');

      const ws = new WebSocket(WS_URL);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = async () => {
        setActive(true);
        setStatus('listening');
        resolve(ws);

        // Pre-initialize 24kHz playback AudioWorklet ring buffer immediately
        try {
          await ensurePlayerWorklet();
        } catch {
          // ignore
        }

        // Start 16kHz 20ms AudioWorklet mic capture with hardware AEC/NS/AGC
        try {
          if (navigator.mediaDevices?.getUserMedia) {
            const stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                sampleRate: 16000,
                channelCount: 1,
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            });
            mediaStreamRef.current = stream;
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            const captureCtx = new AudioCtx({ sampleRate: 16000 });
            captureCtxRef.current = captureCtx;
            if (captureCtx.state === 'suspended') {
              await captureCtx.resume();
            }

            const blob = new Blob([CAPTURE_WORKLET_CODE], { type: 'application/javascript' });
            const url = URL.createObjectURL(blob);
            blobUrlsRef.current.push(url);
            await captureCtx.audioWorklet.addModule(url);

            const source = captureCtx.createMediaStreamSource(stream);
            const captureNode = new AudioWorkletNode(captureCtx, 'asterisk-mic-capture', {
              numberOfInputs: 1,
              numberOfOutputs: 0,
            });
            captureWorkletRef.current = captureNode;

            captureNode.port.onmessage = (ev) => {
              if (ws.readyState !== WebSocket.OPEN) return;
              const { pcm, rms } = ev.data || {};
              if (!pcm) return;

              // Echo gate while assistant is speaking: suppress speaker bleed < 0.045 RMS,
              // but allow loud human barge-in >= 0.045 RMS to interrupt cleanly.
              if (isAssistantSpeakingRef.current) {
                if (rms >= RMS_ECHO_GATE_THRESHOLD) {
                  flushPlaybackRingBuffer();
                  ws.send(pcm);
                } else {
                  ws.send(SILENT_PCM_20MS.buffer);
                }
              } else {
                ws.send(pcm);
              }
            };

            source.connect(captureNode);
          }
        } catch {
          setReplyText('Mic unavailable — type or tap a quick command below.');
        }
      };

      ws.onmessage = (event) => {
        // Fast path: raw 24kHz 16-bit PCM binary frames streamed directly from Gemini Live
        if (event.data instanceof ArrayBuffer) {
          pushPcm24kBuffer(event.data);
          return;
        }
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'SESSION_READY') {
            setMode(msg.mode || 'gemini_live');
            if (msg.mode === 'gemini_live') {
              setReplyText(`Listening (${msg.model}) — low-latency AudioWorklet active.`);
            } else {
              setReplyText('Listening — speak a transaction ID or tap a quick command.');
              startFallbackSpeechRecognition(ws);
            }
          } else if (msg.type === 'INTERRUPTED') {
            flushPlaybackRingBuffer();
          } else if (msg.type === 'AUDIO_OUT' && msg.data) {
            pushPcm24kBase64(msg.data);
          } else if (msg.type === 'TRANSCRIPT' && msg.text) {
            if (msg.role === 'user') {
              onUserTranscriptRef.current?.(msg.text);
            } else {
              setReplyText(`Asterisk: ${msg.text}`);
            }
          } else if (msg.type === 'UI_COMMAND') {
            onUiCommandRef.current?.(msg);
          }
        } catch {
          // ignore
        }
      };

      ws.onerror = () => {
        setReplyText('Voice WebSocket unavailable — verify backend server is reachable.');
        stopVoice();
        resolve(null);
      };

      ws.onclose = () => {
        setActive(false);
        setStatus('ready');
      };
    });
  }, [
    ensurePlayerWorklet,
    flushPlaybackRingBuffer,
    pushPcm24kBase64,
    pushPcm24kBuffer,
    startFallbackSpeechRecognition,
    stopVoice,
  ]);

  const toggleVoice = useCallback(() => {
    if (active) {
      stopVoice();
    } else {
      startVoice();
    }
  }, [active, startVoice, stopVoice]);

  const sendVoiceCommand = useCallback(
    async (text) => {
      const clean = (text || '').trim();
      if (!clean) return;
      onUserTranscriptRef.current?.(clean);
      const ws =
        wsRef.current && wsRef.current.readyState === WebSocket.OPEN
          ? wsRef.current
          : await startVoice();
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'text_command', text: clean }));
      }
    },
    [startVoice]
  );

  const clearReply = useCallback(() => setReplyText(''), []);

  return {
    active,
    status,
    mode,
    replyText,
    toggleVoice,
    sendVoiceCommand,
    clearReply,
  };
}

export default useLiveVoice;
