import type { Transcript } from '../domain/speech';

/** Estados da transcrição (CARTA 007, T6). Não há percentual real: o motor processa de uma vez. */
export type TranscriptionState =
  | 'idle'
  | 'preparing'
  | 'loading-model'
  | 'transcribing'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'canceled';

const ACTIVE: TranscriptionState[] = ['preparing', 'loading-model', 'transcribing', 'finalizing'];
export const isTranscriptionActive = (s: TranscriptionState) => ACTIVE.includes(s);

export interface TranscriptionStatus {
  state: TranscriptionState;
  clipId: string | null;
  message: string | null;
}

export const IDLE_TRANSCRIPTION: TranscriptionStatus = {
  state: 'idle',
  clipId: null,
  message: null,
};

export interface TranscriptionEnvironment {
  modelInstalled: boolean;
  engineAvailable: boolean;
}

export interface TranscribeRequest {
  project: unknown;
  clipId: string;
  language: string;
}

export interface TranscriptExportRequest {
  project: unknown;
  transcriptId: string;
}

export type TranscribeResult = Transcript;

export const TRANSCRIPTION_LANGUAGES = [
  { id: 'pt', label: 'Português' },
  { id: 'en', label: 'Inglês' },
  { id: 'es', label: 'Espanhol' },
  { id: 'auto', label: 'Detectar' },
] as const;

/** Limite documentado (docs/21): a fila inteira do trecho fica em memória durante a inferência. */
export const MAX_TRANSCRIPTION_US = 30 * 60 * 1_000_000;

/** Pesos MIT (OpenAI Whisper, formato whisper.cpp). O app não baixa nada (D-085, D-090). */
export const ASR_MODEL_FILE = 'ggml-small.bin';
export const ASR_MODEL_ID = 'whisper-small-ggml';
export const ASR_MODEL_SHA256 = '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b';
export const ASR_MODEL_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin';
