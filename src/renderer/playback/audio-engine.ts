/**
 * Grafo Web Audio da prévia (D-037). Um nó de fonte por <audio> de faixa, criado
 * UMA vez por elemento (limitação da API) e reaproveitado; o React só monta os
 * elementos. Os elementos são CORS (crossOrigin="anonymous") porque o grafo
 * silencia mídia de outra origem; o protocolo responde CORS só para a origem do app.
 *
 *   <audio faixa> → ganho da faixa → [medidor da faixa] ┐
 *   <audio faixa> → ganho da faixa → [medidor da faixa] ┼→ soma → [medidor pré]
 *                                                       ┘     → limitador → compensação de makeup → clipper → [medidor pós] → saída
 */
import { LIMITER, MAKEUP_COMPENSATION, softClipCurve } from './mix';

interface Voice {
  el: HTMLAudioElement;
  gain: GainNode;
  analyser: AnalyserNode;
}

export interface MeterReading {
  /** Pico absoluto por faixa (pós-ganho) desde a última leitura. */
  tracks: Record<string, number>;
  /** Pico da soma antes da proteção. */
  pre: number;
  /** Pico da saída final (o que vai para a placa). */
  post: number;
  /** Redução de ganho aplicada pelo limitador (dB, ≤ 0). */
  reductionDb: number;
}

const FFT = 2048;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private sum!: GainNode;
  private preAnalyser!: AnalyserNode;
  private limiter!: DynamicsCompressorNode;
  private postAnalyser!: AnalyserNode;
  private readonly voices = new Map<string, Voice>();
  private readonly sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private readonly buffer = new Float32Array(FFT);

  private ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.sum = ctx.createGain();
    this.preAnalyser = ctx.createAnalyser();
    this.preAnalyser.fftSize = FFT;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = LIMITER.thresholdDb;
    this.limiter.knee.value = LIMITER.kneeDb;
    this.limiter.ratio.value = LIMITER.ratio;
    this.limiter.attack.value = LIMITER.attackS;
    this.limiter.release.value = LIMITER.releaseS;
    const compensation = ctx.createGain();
    compensation.gain.value = MAKEUP_COMPENSATION; // anula o makeup automático do Chromium
    const clipper = ctx.createWaveShaper();
    clipper.curve = softClipCurve();
    clipper.oversample = '2x';
    this.postAnalyser = ctx.createAnalyser();
    this.postAnalyser.fftSize = FFT;
    this.sum.connect(this.preAnalyser);
    this.sum.connect(this.limiter);
    this.limiter.connect(compensation);
    compensation.connect(clipper);
    clipper.connect(this.postAnalyser);
    this.postAnalyser.connect(ctx.destination);
    this.ctx = ctx;
    return ctx;
  }

  /** Liga o <audio> de uma faixa ao grafo (idempotente por elemento). */
  attach(trackId: string, el: HTMLAudioElement): void {
    const current = this.voices.get(trackId);
    if (current?.el === el) return;
    this.detach(trackId);
    const ctx = this.ensure();
    let source = this.sources.get(el);
    if (!source) {
      source = ctx.createMediaElementSource(el);
      this.sources.set(el, source);
    }
    const gain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = FFT;
    source.connect(gain);
    gain.connect(analyser);
    gain.connect(this.sum);
    this.voices.set(trackId, { el, gain, analyser });
  }

  detach(trackId: string): void {
    const voice = this.voices.get(trackId);
    if (!voice) return;
    this.sources.get(voice.el)?.disconnect();
    voice.gain.disconnect();
    voice.analyser.disconnect();
    this.voices.delete(trackId);
  }

  /** Ganho linear da faixa, com rampa curta (sem estalos ao mover o volume). */
  setGain(trackId: string, gain: number): void {
    const voice = this.voices.get(trackId);
    if (!voice || !this.ctx) return;
    const param = voice.gain.gain;
    if (Math.abs(param.value - gain) < 1e-4) return;
    param.setTargetAtTime(gain, this.ctx.currentTime, 0.01);
  }

  async resume(): Promise<void> {
    const ctx = this.ensure();
    if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
  }

  private peak(analyser: AnalyserNode): number {
    analyser.getFloatTimeDomainData(this.buffer);
    let max = 0;
    for (const v of this.buffer) {
      const a = Math.abs(v);
      if (a > max) max = a;
    }
    return max;
  }

  read(): MeterReading | null {
    if (!this.ctx) return null;
    const tracks: Record<string, number> = {};
    for (const [trackId, voice] of this.voices) tracks[trackId] = this.peak(voice.analyser);
    return {
      tracks,
      pre: this.peak(this.preAnalyser),
      post: this.peak(this.postAnalyser), // medição honesta: sem limitar o valor lido
      reductionDb: this.limiter.reduction,
    };
  }

  dispose(): void {
    for (const id of [...this.voices.keys()]) this.detach(id);
    void this.ctx?.close();
    this.ctx = null;
  }
}
