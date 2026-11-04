/**
 * Parâmetros e funções puras da mixagem da prévia (D-037). Sem DOM: testável em Node.
 *
 * Cadeia: fontes (ganho da faixa) → soma → limitador (DynamicsCompressor) →
 * clipper suave de segurança → saída. Não há atenuação fixa da soma nem
 * normalização: sinais abaixo do limiar passam com ganho 1.
 */

/** Limitador: atua só acima de −3 dBFS, com razão alta (comportamento de limitador). */
export const LIMITER = {
  thresholdDb: -3,
  kneeDb: 0,
  ratio: 20,
  attackS: 0.002,
  releaseS: 0.15,
} as const;

/**
 * O DynamicsCompressorNode do Chromium aplica ganho de compensação automático
 * (makeup) = (1 / ganho_da_curva_em_0dBFS)^0,6 — medido no app: +1,71 dB com os
 * parâmetros acima. Isso normalizaria sinais fracos; o compensamos com o inverso
 * para que, abaixo do limiar, a saída seja igual à entrada (D-037).
 */
export function compressorMakeupGain(thresholdDb: number, ratio: number): number {
  // Curva com joelho 0: em 0 dBFS a saída é limiar + (0 − limiar) / razão.
  const outDb = thresholdDb + (0 - thresholdDb) / ratio;
  const fullRangeGain = 10 ** (outDb / 20);
  return (1 / fullRangeGain) ** 0.6;
}

export const MAKEUP_COMPENSATION = 1 / compressorMakeupGain(LIMITER.thresholdDb, LIMITER.ratio);

/** Abaixo de KNEE a curva é a identidade; acima, satura suavemente até CEILING. */
export const CLIPPER_KNEE = 0.9;
export const CLIPPER_CEILING = 0.98;

/**
 * Curva do WaveShaper de segurança: identidade em |x| ≤ KNEE e saturação tanh
 * acima, nunca alcançando CEILING (< 1,0 = sem clipping digital). Pega apenas o
 * que escapar do ataque do limitador.
 */
export function softClipCurve(samples = 4097, knee = CLIPPER_KNEE, ceiling = CLIPPER_CEILING) {
  const curve = new Float32Array(samples);
  const range = ceiling - knee;
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1; // WaveShaper mapeia a entrada [-1, 1]
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + range * Math.tanh((a - knee) / range);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

/** Converte ganho linear em dB (−∞ para 0). */
export const gainToDb = (g: number) => (g <= 0 ? -Infinity : 20 * Math.log10(g));

/** Política de correção de desvio de cada voz em relação ao relógio da sequência (D-039). */
export const DRIFT = {
  /** Abaixo disso não se corrige nada. */
  softS: 0.04,
  /** Acima disso, seek (respeitando o intervalo mínimo entre seeks). */
  hardS: 0.2,
  /** Ajuste máximo de taxa na correção suave (±4%). */
  maxNudge: 0.04,
  /** Intervalo mínimo entre seeks de correção da mesma voz. */
  hardCooldownMs: 800,
} as const;

/**
 * Taxa de reprodução para corrigir suavemente um desvio (positivo = voz adiantada).
 * Retorna `speed` puro quando o desvio está dentro da tolerância.
 */
export function nudgedRate(speed: number, driftS: number): number {
  if (Math.abs(driftS) <= DRIFT.softS) return speed;
  const k = Math.max(-DRIFT.maxNudge, Math.min(DRIFT.maxNudge, driftS * 0.5));
  return speed * (1 - k);
}

/** Mensagem para erros de mídia (MediaError.code) da prévia, por tipo de fonte. */
export function mediaErrorMessage(kind: 'video' | 'audio', code: number | undefined): string {
  const what = kind === 'video' ? 'o vídeo' : 'o áudio';
  switch (code) {
    case 4: // MEDIA_ERR_SRC_NOT_SUPPORTED
      return `A prévia não suporta ${what} deste arquivo (codec ou formato não suportado pelo mecanismo de prévia).`;
    case 3: // MEDIA_ERR_DECODE
      return `Falha ao decodificar ${what} deste arquivo (dados corrompidos ou codec parcialmente suportado).`;
    case 2: // MEDIA_ERR_NETWORK
      return `Não foi possível ler ${what}: o arquivo pode ter sido movido, apagado ou estar sem permissão.`;
    default:
      return `Erro ao carregar ${what} na prévia.`;
  }
}
