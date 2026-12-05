// Dive inside — Gemini Live voice tutor session manager.
//
// Connects to gemini-4-live under the v1beta API with one NON_BLOCKING tool
// (build_model). Manual activity signals (activityStart / activityEnd) drive
// crisp Hold-to-Talk in noisy rooms, and page-driven step turns keep voice
// and 3D drawing tightly synchronized without mid-narration tool calls.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TUTOR_PROMPT_PATH = path.resolve(__dirname, '..', 'prompts', 'tutor-live.md');

export const LIVE_MODEL = 'gemini-4-live';
export const DEFAULT_VOICE = 'Aoede';

let cachedPrompt = null;
let cachedMtimeMs = 0;

export async function loadTutorPrompt() {
  const stat = await fs.stat(TUTOR_PROMPT_PATH);
  if (cachedPrompt && stat.mtimeMs === cachedMtimeMs) {
    return cachedPrompt;
  }
  const text = await fs.readFile(TUTOR_PROMPT_PATH, 'utf8');
  cachedPrompt = text.trim();
  cachedMtimeMs = stat.mtimeMs;
  return cachedPrompt;
}

export function createLiveGenAIClient(apiKey) {
  return new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
}

export function buildModelToolDeclarations() {
  return [
    {
      functionDeclarations: [
        {
          name: 'build_model',
          behavior: 'NON_BLOCKING',
          description:
            'Build a step-by-step interactive 3D model for a physical system or dive inside a clicked part. ONLY call when the learner explicitly asks for a new model or explicitly asks/presses to dive inside. NEVER call on a plain part click or mid-narration.',
          parameters: {
            type: 'OBJECT',
            properties: {
              topic: {
                type: 'STRING',
                description:
                  'The physical system or structure to build in 3D (e.g. "how blood moves through my body", "simplified animal cell", "DNA double helix", "adenine molecule", "gear pair").',
              },
              context: {
                type: 'STRING',
                description:
                  'Optional context, such as which clicked part the learner is diving inside.',
              },
            },
            required: ['topic'],
          },
        },
      ],
    },
  ];
}

function sampleRateFromMime(mimeType) {
  const match = /rate=(\d+)/.exec(String(mimeType || ''));
  return match ? Number(match[1]) : 24000;
}

export async function connectLiveTutor({
  ai,
  instructions,
  sceneContext = '',
  voice = DEFAULT_VOICE,
  model = LIVE_MODEL,
  maxSessionMs = 600_000,
  onEvent = () => {},
}) {
  const baseInstruction = instructions || (await loadTutorPrompt());
  const cleanScene = String(sceneContext || '').trim().slice(0, 600);
  const systemInstruction = cleanScene
    ? `${baseInstruction}\n\n# Current screen state (reconnected session)\n${cleanScene}\nWait for the learner's question or click. Do not rebuild the current model unless explicitly asked.`
    : baseInstruction;
  let session = null;
  let closed = false;

  const emit = event => {
    if (!closed) onEvent(event);
  };

  const sessionTimer = setTimeout(() => {
    const limit = maxSessionMs % 60_000 === 0
      ? `${maxSessionMs / 60_000}-minute`
      : `${maxSessionMs / 1000}-second`;
    emit({
      type: 'error',
      code: 'session_limit',
      message: `Voice session reached the ${limit} limit. Hold to talk to start a fresh session.`,
    });
    close();
  }, maxSessionMs);

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(sessionTimer);
    if (session) {
      try {
        session.close();
      } catch {
        // Ignore already-closed WebSocket.
      }
      session = null;
    }
  }

  function handleMessage(message) {
    if (!message || closed) return;

    if (message.setupComplete) {
      emit({ type: 'ready' });
    }

    if (message.usageMetadata) {
      emit({ type: 'usage', usage: message.usageMetadata });
    }

    if (message.goAway) {
      emit({ type: 'goAway', timeLeft: message.goAway.timeLeft || null });
    }

    if (message.toolCallCancellation && Array.isArray(message.toolCallCancellation.ids)) {
      emit({ type: 'toolCancel', ids: message.toolCallCancellation.ids });
    }

    if (message.toolCall && Array.isArray(message.toolCall.functionCalls)) {
      for (const call of message.toolCall.functionCalls) {
        emit({
          type: 'toolCall',
          id: call.id,
          name: call.name,
          args: call.args || {},
        });
      }
    }

    const content = message.serverContent;
    if (content) {
      if (content.interrupted) {
        emit({ type: 'interrupted' });
      }

      const parts = (content.modelTurn && content.modelTurn.parts) || [];
      for (const part of parts) {
        if (part.inlineData && part.inlineData.data && /^audio\//.test(part.inlineData.mimeType || '')) {
          emit({
            type: 'audio',
            data: part.inlineData.data,
            sampleRate: sampleRateFromMime(part.inlineData.mimeType),
          });
        }
      }

      if (content.outputTranscription && content.outputTranscription.text) {
        emit({ type: 'transcript', text: content.outputTranscription.text });
      }

      if (content.turnComplete) {
        const status = content.interactionStatus || 'IDLE';
        const isIdle = status === 'IDLE' || status === 'INTERACTION_STATUS_UNSPECIFIED';
        emit({
          type: 'turnComplete',
          interactionStatus: status,
          isIdle,
        });
      }
    }
  }

  const config = {
    responseModalities: ['AUDIO'],
    systemInstruction,
    tools: buildModelToolDeclarations(),
    outputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection: { disabled: true },
    },
    thinkingConfig: { thinkingLevel: 'MINIMAL' },
  };
  if (voice) {
    config.speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } };
  }

  const options = {
    model,
    config,
    callbacks: {
      onmessage: message => {
        try {
          handleMessage(message);
        } catch {
          emit({ type: 'error', message: 'Could not read a message from Gemini Live.' });
        }
      },
      onerror: err => {
        emit({
          type: 'error',
          message: String((err && err.message) || 'Gemini Live connection error.'),
        });
      },
      onclose: event => {
        if (closed) return;
        const code = event?.code ?? 1000;
        const reason = event?.reason ? String(event.reason).slice(0, 180) : '';
        emit({ type: 'close', code, reason });
        close();
      },
    },
  };
  try {
    session = await ai.live.connect(options);
  } catch (error) {
    close();
    throw error;
  }

  if (closed) {
    try {
      session.close();
    } catch {
      // Already closed while connecting.
    }
    session = null;
  }

  return {
    startActivity() {
      if (!session || closed) return;
      session.sendRealtimeInput({ activityStart: {} });
    },
    sendAudio(base64Pcm16k) {
      if (!session || closed || !base64Pcm16k) return;
      session.sendRealtimeInput({
        audio: { data: base64Pcm16k, mimeType: 'audio/pcm;rate=16000' },
      });
    },
    endActivity() {
      if (!session || closed) return;
      session.sendRealtimeInput({ activityEnd: {} });
    },
    sendTextTurn(text) {
      if (!session || closed) return;
      const clean = String(text || '').trim();
      if (!clean) return;
      session.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: clean }] }],
        turnComplete: true,
      });
    },
    sendSilentContext(text) {
      if (!session || closed) return;
      const clean = String(text || '').trim();
      if (!clean) return;
      session.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: `[Screen state update — do not reply yet] ${clean}` }] }],
        turnComplete: false,
      });
    },
    sendToolResult(id, name, response, { scheduling = 'WHEN_IDLE' } = {}) {
      if (!session || closed) return;
      const entry = { id, name, response };
      if (scheduling) entry.scheduling = scheduling;
      session.sendToolResponse({ functionResponses: [entry] });
    },
    close,
  };
}
