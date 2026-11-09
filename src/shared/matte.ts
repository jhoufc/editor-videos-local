import type { ClipMatte } from '../domain/matte';

/** Estados do processamento (CARTA 006, T12). `percent` só existe com quadros reais. */
export type MatteState =
  | 'idle'
  | 'validating'
  | 'preparing'
  | 'processing'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'canceled';

const ACTIVE: MatteState[] = ['validating', 'preparing', 'processing', 'finalizing'];
export const isMatteActive = (s: MatteState) => ACTIVE.includes(s);

export interface MatteStatus {
  state: MatteState;
  clipId: string | null;
  framesDone: number;
  framesTotal: number;
  /** 0–99,9 durante o processamento; null quando indeterminado. */
  percent: number | null;
  message: string | null;
}

export const IDLE_MATTE_STATUS: MatteStatus = {
  state: 'idle',
  clipId: null,
  framesDone: 0,
  framesTotal: 0,
  percent: null,
  message: null,
};

export interface MatteEnvironment {
  /** Pesos instalados e com hash conferido. */
  modelInstalled: boolean;
  /** FFmpeg tem codificador e decodificador VP9 com alfa. */
  codecsAvailable: boolean;
  runtimeAvailable: boolean;
}

export interface MatteStartRequest {
  project: unknown;
  clipId: string;
}

export interface MatteUrlRequest {
  resultId: string;
  /** Precisa estar autorizado na sessão; serve para conferir a identidade da mídia. */
  assetPath: string;
}

export type MatteStartResult = ClipMatte;

/**
 * Pesos aceitos (GPL-3.0, release v1.0.0 de PeterL1n/RobustVideoMatting). O app não baixa
 * nada: o arquivo é obtido pelo usuário e só é aceito com este hash (D-085).
 */
export const MATTE_MODEL_FILE = 'rvm_mobilenetv3_fp32.onnx';
export const MATTE_MODEL_SHA256 =
  '88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828';
export const MATTE_MODEL_URL =
  'https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx';
