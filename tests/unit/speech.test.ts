/** Transcrição, legendas e sincronia no domínio (CARTA 007, T24–T28). Sem IA nem arquivos. */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  filterValue,
  isNonSpeech,
  parseSilences,
  parseWhisperOutput,
  trimToSpeech,
  whisperArgs,
} from '../../src/adapters/asr/whisper-ffmpeg';
import { buildRenderCommand } from '../../src/adapters/ffmpeg/render-command';
import {
  moveClip,
  removeClip,
  setClipSpeed,
  splitClip,
  trimClipEnd,
  trimClipStart,
} from '../../src/domain/edit';
import { commit, createHistory, redo, undo } from '../../src/domain/history';
import {
  addAsset,
  createProject,
  insertClip,
  validateProject,
  type Project,
} from '../../src/domain/project';
import { buildRenderPlan } from '../../src/domain/render-plan';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import {
  captionGeometry,
  captionMaxChars,
  cleanText,
  defaultCaptionStyle,
  isValidCaption,
  isValidStyleChange,
  resolveCaptionStyle,
  transcriptText,
  wrapWords,
  type Transcript,
} from '../../src/domain/speech';
import {
  activeCaptions,
  addTranscript,
  buildTranscriptJson,
  editSegmentText,
  generateCaptions,
  mergeSegmentWithNext,
  promoteCaptionStyle,
  reconcileCaptions,
  removeCaption,
  resetCaptionStyle,
  segmentTimelineRange,
  setCaptionStyle,
  setCaptionText,
  setCaptionTiming,
  setDefaultCaptionStyle,
  splitCaption,
  transcriptForClip,
} from '../../src/domain/speech-ops';
import { isTranscriptionActive } from '../../src/shared/transcription';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const CLIP = 'cccccccc-0000-4000-8000-000000000001';
const ASSET = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  durationUs: 60 * S,
  audio: true,
});
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};
const codeOf = (r: { ok: boolean; error?: { code: string } }) => r.error?.code;

const sid = (n: number) => `ssssssss-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TID = 'tttttttt-0000-4000-8000-000000000001';
const transcript = (over: Partial<Transcript> = {}): Transcript => ({
  id: TID,
  assetId: ASSET.id,
  clipId: CLIP,
  language: 'pt',
  modelId: 'whisper-small-ggml',
  rangeStartUs: 0,
  rangeEndUs: 60 * S,
  segments: [
    { id: sid(1), startUs: 4 * S, endUs: 6 * S, text: 'Olá pessoal.', edited: false },
    { id: sid(2), startUs: 10 * S, endUs: 12 * S, text: 'Hoje vamos começar.', edited: false },
  ],
  createdAt: '2026-11-08T00:00:00.000Z',
  updatedAt: '2026-11-08T00:00:00.000Z',
  ...over,
});

function base(startS = 0): Project {
  let p = createProject({ initialTracks: 'default', name: 't', newId: sequentialIds() });
  p = unwrap(addAsset(p, ASSET));
  p = unwrap(
    insertClip(p, {
      trackId: p.tracks.find((t) => t.name === 'Vídeo 1')!.id,
      assetId: ASSET.id,
      timelineStartUs: startS * S,
      clipId: CLIP,
    }),
  );
  return unwrap(addTranscript(p, transcript()));
}
const withCaptions = (startS = 0) => unwrap(generateCaptions(base(startS), TID, CLIP));
const ranges = (p: Project) => p.captions.map((c) => [c.startUs, c.endUs]);
/** O mesmo caminho do reducer: a edição passa sempre pela sincronia. */
const edit = (p: Project, r: Parameters<typeof unwrap<Project>>[0]) =>
  reconcileCaptions(p, unwrap(r));

describe('transcrição (T7, T10)', () => {
  it('correção preserva tempos e não desloca outras falas', () => {
    const p = unwrap(editSegmentText(base(), TID, sid(1), 'Olá, pessoal!'));
    const [a, b] = p.transcripts[0]!.segments;
    expect(a).toMatchObject({ startUs: 4 * S, endUs: 6 * S, text: 'Olá, pessoal!', edited: true });
    expect(b).toMatchObject({ startUs: 10 * S, edited: false });
    expect(transcriptText(p.transcripts[0]!)).toBe('Olá, pessoal! Hoje vamos começar.');
  });

  it('recusa texto vazio ou longo e operação sem mudança', () => {
    expect(codeOf(editSegmentText(base(), TID, sid(1), '   '))).toBe('SEGMENT_TEXT_INVALID');
    expect(codeOf(editSegmentText(base(), TID, sid(1), 'x'.repeat(2001)))).toBe(
      'SEGMENT_TEXT_INVALID',
    );
    expect(codeOf(editSegmentText(base(), TID, sid(1), 'Olá pessoal.'))).toBe('EDIT_NOOP');
    expect(codeOf(editSegmentText(base(), TID, sid(9), 'x'))).toBe('SEGMENT_NOT_FOUND');
  });

  it('unir cobre os dois intervalos; desfazer restaura', () => {
    const before = base();
    const after = unwrap(mergeSegmentWithNext(before, TID, sid(1)));
    expect(after.transcripts[0]!.segments).toHaveLength(1);
    expect(after.transcripts[0]!.segments[0]).toMatchObject({ startUs: 4 * S, endUs: 12 * S });
    expect(undo(commit(createHistory(before), after)).present).toBe(before);
    expect(codeOf(mergeSegmentWithNext(before, TID, sid(2)))).toBe('SEGMENT_NO_NEXT');
  });

  it('substituir troca só a transcrição do mesmo clipe', () => {
    const p = unwrap(addTranscript(base(), transcript({ id: 'novo-id' }), true));
    expect(p.transcripts.map((t) => t.id)).toEqual(['novo-id']);
  });

  it('persiste correções ao salvar e reabrir', () => {
    const p = unwrap(editSegmentText(base(), TID, sid(1), 'Çãõ "aspas"\nlinha'));
    const again = unwrap(parseProject(serializeProject(p)));
    expect(again.transcripts[0]!.segments[0]!.text).toBe('Çãõ "aspas"\nlinha');
  });

  it('texto é higienizado contra caracteres de controle', () => {
    expect(cleanText('a\u0000b\r\nc\u001b')).toBe('ab\nc');
  });
});

describe('JSON exportado (T11, T28, CA-007-09/10)', () => {
  const json = (p: Project) => JSON.parse(JSON.stringify(unwrap(buildTranscriptJson(p, TID))));

  it('versionado, com base de tempo explícita e correções', () => {
    const doc = json(unwrap(editSegmentText(base(), TID, sid(1), 'Olá, ação & “aspas” 🎬\ne fim')));
    expect(doc).toMatchObject({
      schemaVersion: 1,
      timeBase: 'media',
      timeUnit: 'microseconds',
      source: { mediaId: ASSET.id, language: 'pt', model: 'whisper-small-ggml' },
    });
    expect(doc.segments[0]).toEqual({
      id: sid(1),
      startUs: 4 * S,
      endUs: 6 * S,
      text: 'Olá, ação & “aspas” 🎬\ne fim',
      edited: true,
    });
    expect(doc.text).toContain('🎬');
  });

  it('não expõe caminho completo da mídia', () => {
    const text = JSON.stringify(json(base()));
    expect(text).not.toContain(ASSET.path.replace(/\\/g, '\\\\'));
    expect(json(base()).source.mediaName).toBe(ASSET.path.split('\\').pop());
  });

  it('não mistura bases: mídia em segments, sequência em timeline, com clipe a 2x', () => {
    const p = edit(base(5), setClipSpeed(base(5), CLIP, 2));
    const doc = json(p);
    expect(doc.segments[0]).toMatchObject({ startUs: 4 * S, endUs: 6 * S });
    expect(doc.timeline[0]).toEqual({ segmentId: sid(1), startUs: 7 * S, endUs: 8 * S });
  });

  it('trecho cortado fica fora do mapeamento, mas continua nos segmentos', () => {
    const p = unwrap(trimClipEnd(base(), CLIP, 8 * S));
    const doc = json(p);
    expect(doc.segments).toHaveLength(2);
    expect(doc.timeline.map((t: { segmentId: string }) => t.segmentId)).toEqual([sid(1)]);
  });

  it('transcrição grande continua válida e exata', () => {
    const segments = Array.from({ length: 5000 }, (_, i) => ({
      id: `s${i}`,
      startUs: i * S,
      endUs: i * S + 500_000,
      text: `Trecho número ${i}, com acentuação.`,
      edited: false,
    }));
    const p = unwrap(addTranscript(base(), transcript({ id: 'grande', segments }), false));
    const doc = JSON.parse(JSON.stringify(unwrap(buildTranscriptJson(p, 'grande'))));
    expect(doc.segments).toHaveLength(5000);
    expect(doc.segments[4999].startUs).toBe(4999 * S);
  });

  it('transcrição inexistente é erro', () => {
    expect(codeOf(buildTranscriptJson(base(), 'x'))).toBe('TRANSCRIPT_NOT_FOUND');
  });
});

describe('geração de legendas (T14, CA-007-11)', () => {
  it('cria legendas ligadas, em tempo da sequência', () => {
    const p = withCaptions(3);
    expect(ranges(p)).toEqual([
      [7 * S, 9 * S],
      [13 * S, 15 * S],
    ]);
    expect(p.captions[0]).toMatchObject({
      text: 'Olá pessoal.',
      visible: true,
      style: {},
      link: { transcriptId: TID, segmentId: sid(1), clipId: CLIP, lost: false },
    });
  });

  it('junta trechos colados da mesma frase; respeita pausa e ponto', () => {
    const joined = transcript({
      segments: [
        { id: sid(1), startUs: 0, endUs: S, text: 'Hoje vamos', edited: false },
        { id: sid(2), startUs: S, endUs: 2 * S, text: 'começar agora.', edited: false },
        { id: sid(3), startUs: 2 * S, endUs: 3 * S, text: 'Outra frase', edited: false },
        { id: sid(4), startUs: 5 * S, endUs: 6 * S, text: 'depois da pausa', edited: false },
      ],
    });
    const p = unwrap(addTranscript(base(), joined, true));
    const texts = unwrap(generateCaptions(p, TID, CLIP)).captions.map((c) => c.text);
    expect(texts).toEqual(['Hoje vamos começar agora.', 'Outra frase', 'depois da pausa']);
  });

  it('limita linhas sem quebrar palavras, e adapta ao canvas estreito', () => {
    const words = 'palavra '.repeat(12).trim();
    expect(wrapWords(words, 20).every((l) => l.length <= 20)).toBe(true);
    expect(wrapWords('supercalifragilistico curto', 5)[0]).toBe('supercalifragilistico');
    expect(captionMaxChars(59, 1080)).toBeLessThan(captionMaxChars(59, 1920));
  });

  it('texto longo vira várias legendas de no máximo 2 linhas', () => {
    const long = transcript({
      segments: [
        { id: sid(1), startUs: 0, endUs: 8 * S, text: 'palavra '.repeat(40).trim(), edited: false },
      ],
    });
    const p = unwrap(generateCaptions(unwrap(addTranscript(base(), long, true)), TID, CLIP));
    expect(p.captions.length).toBeGreaterThan(1);
    for (const c of p.captions) expect(c.text.split('\n').length).toBeLessThanOrEqual(2);
    expect(p.captions.at(-1)!.endUs).toBe(8 * S);
  });

  it('usa só o que o clipe aparado mostra', () => {
    const trimmed = unwrap(trimClipEnd(base(), CLIP, 8 * S));
    expect(unwrap(generateCaptions(trimmed, TID, CLIP)).captions).toHaveLength(1);
  });

  it('sem fala no clipe é erro; gerar de novo substitui só as dele', () => {
    const empty = unwrap(addTranscript(base(), transcript({ segments: [] }), true));
    expect(codeOf(generateCaptions(empty, TID, CLIP))).toBe('CAPTIONS_NO_SPEECH');
    const again = unwrap(generateCaptions(withCaptions(), TID, CLIP));
    expect(again.captions).toHaveLength(2);
  });
});

describe('sincronia com a timeline (T22, T27, CA-007-16)', () => {
  it('mover o clipe leva as legendas junto', () => {
    const p = edit(withCaptions(), moveClip(withCaptions(), CLIP, 20 * S));
    expect(ranges(p)).toEqual([
      [24 * S, 26 * S],
      [30 * S, 32 * S],
    ]);
  });

  it.each([
    [2, 2 * S, 3 * S],
    [0.5, 8 * S, 12 * S],
    [1, 4 * S, 6 * S],
  ])('velocidade %sx mapeia pelo tempo do clipe', (speed, start, end) => {
    const p = withCaptions();
    const next = speed === 1 ? p : edit(p, setClipSpeed(p, CLIP, speed));
    expect(next.captions[0]).toMatchObject({ startUs: start, endUs: end });
  });

  it('a fala de 4 s da mídia ocupa 2 s a 2x (T5)', () => {
    const long = transcript({
      segments: [{ id: sid(1), startUs: 2 * S, endUs: 6 * S, text: 'Uma fala.', edited: false }],
    });
    const p = unwrap(generateCaptions(unwrap(addTranscript(base(), long, true)), TID, CLIP));
    const fast = edit(p, setClipSpeed(p, CLIP, 2));
    expect(fast.captions[0]!.endUs - fast.captions[0]!.startUs).toBe(2 * S);
  });

  it('sem deriva: ida e volta de velocidade devolve o tempo exato', () => {
    let p = withCaptions();
    const original = ranges(p);
    for (const speed of [2, 0.75, 1.25, 0.5, 1.5, 1]) p = edit(p, setClipSpeed(p, CLIP, speed));
    expect(ranges(p)).toEqual(original);
  });

  it('aparar o início desloca pelo ponto de entrada', () => {
    const p = withCaptions(2);
    const next = edit(p, trimClipStart(p, CLIP, 4 * S));
    expect(next.captions[0]).toMatchObject({ startUs: 6 * S, endUs: 8 * S });
  });

  it('dividir mantém cada legenda no lado da sua fala', () => {
    const p = withCaptions();
    const right = 'cccccccc-0000-4000-8000-000000000002';
    const split = edit(
      p,
      splitClip(p, CLIP, 8 * S, () => right),
    );
    expect(split.captions[0]!.link!.clipId).toBe(CLIP);
    expect(split.captions[1]!.link!.clipId).toBe(right);
    const moved = edit(split, moveClip(split, right, 30 * S));
    expect(moved.captions[1]).toMatchObject({ startUs: 32 * S, endUs: 34 * S });
    expect(moved.captions[0]).toMatchObject({ startUs: 4 * S });
  });

  it('remover o clipe preserva texto e estilo, sem exibir; desfazer volta', () => {
    const generated = withCaptions();
    const p = unwrap(setCaptionText(generated, generated.captions[0]!.id, 'Correção'));
    const id = p.captions[0]!.id;
    const gone = edit(p, removeClip(p, CLIP));
    expect(gone.captions[0]).toMatchObject({ text: 'Correção', link: { lost: true } });
    expect(activeCaptions(gone, 5 * S)).toEqual([]);
    expect(gone.transcripts).toHaveLength(1);
    expect(id).toBe(gone.captions[0]!.id);
  });

  it('cortar a fala marca como perdida; restaurar o aparo traz de volta', () => {
    const p = withCaptions();
    const cut = edit(p, trimClipEnd(p, CLIP, 8 * S));
    expect(cut.captions[1]!.link!.lost).toBe(true);
    const back = edit(cut, trimClipEnd(cut, CLIP, 60 * S));
    expect(back.captions[1]).toMatchObject({
      startUs: 10 * S,
      endUs: 12 * S,
      link: { lost: false },
    });
  });

  it('corte no meio limita a legenda à borda do clipe', () => {
    const p = withCaptions();
    const cut = edit(p, trimClipEnd(p, CLIP, 5500 * 1000));
    expect(cut.captions[0]).toMatchObject({ startUs: 4 * S, endUs: 5_500_000 });
  });

  it('legenda solta não muda quando clipes mudam', () => {
    const p = withCaptions();
    const id = p.captions[0]!.id;
    const free = unwrap(setCaptionTiming(p, id, 40 * S, 41 * S));
    expect(free.captions[0]!.link).not.toBeNull();
    const out = unwrap(setCaptionTiming(p, id, 90 * S, 91 * S));
    expect(out.captions[0]!.link).toBeNull();
    const moved = edit(out, moveClip(out, CLIP, 20 * S));
    expect(moved.captions[0]).toMatchObject({ startUs: 90 * S });
  });

  it('sem mudança nos clipes devolve o mesmo projeto', () => {
    const p = withCaptions();
    const same = { ...p, name: 'outro' };
    expect(reconcileCaptions(p, same)).toBe(same);
  });

  it('segmento no tempo da sequência acompanha o clipe', () => {
    const p = edit(base(5), setClipSpeed(base(5), CLIP, 2));
    const t = transcriptForClip(p, p.clips[0]!)!;
    expect(segmentTimelineRange(p, t, t.segments[0]!)).toEqual({ startUs: 7 * S, endUs: 8 * S });
  });
});

describe('edição de legenda (T15, T18, T21)', () => {
  const first = (p: Project) => p.captions[0]!;

  it('exibe só no intervalo: início inclusivo, fim exclusivo', () => {
    const p = withCaptions();
    expect(activeCaptions(p, 4 * S - 1)).toEqual([]);
    expect(activeCaptions(p, 4 * S)).toHaveLength(1);
    expect(activeCaptions(p, 6 * S - 1)).toHaveLength(1);
    expect(activeCaptions(p, 6 * S)).toEqual([]);
  });

  it('dividir mantém os lados e faz uma entrada', () => {
    const p = withCaptions();
    const parts = unwrap(splitCaption(p, first(p).id, 5 * S, () => 'dir'));
    expect(ranges(parts).slice(0, 2)).toEqual([
      [4 * S, 5 * S],
      [5 * S, 6 * S],
    ]);
    expect(codeOf(splitCaption(p, first(p).id, 20 * S))).toBe('CAPTION_SPLIT_OUTSIDE');
    expect(undo(commit(createHistory(p), parts)).present).toBe(p);
    expect(redo(undo(commit(createHistory(p), parts))).present).toBe(parts);
  });

  it('valida texto, linhas e duração mínima', () => {
    const p = withCaptions();
    expect(codeOf(setCaptionText(p, first(p).id, ' '))).toBe('CAPTION_TEXT_INVALID');
    expect(codeOf(setCaptionText(p, first(p).id, 'a\nb\nc\nd\ne\nf\ng'))).toBe(
      'CAPTION_TOO_MANY_LINES',
    );
    expect(codeOf(setCaptionTiming(p, first(p).id, S, S + 1))).toBe('CAPTION_TOO_SHORT');
    expect(codeOf(setCaptionTiming(p, first(p).id, S, S))).toBe('CAPTION_TIMING_INVALID');
    expect(codeOf(removeCaption(p, 'x'))).toBe('CAPTION_NOT_FOUND');
  });

  it('estilo: herda, sobrescreve e restaura sem afetar as outras', () => {
    const p = withCaptions();
    const custom = unwrap(setCaptionStyle(p, first(p).id, { color: '#ff0000', y: 0.2 }));
    expect(first(custom).style).toEqual({ color: '#ff0000', y: 0.2 });
    const changed = unwrap(setDefaultCaptionStyle(custom, { color: '#00ff00', fontSize: 80 }));
    const a = resolveCaptionStyle(first(changed), changed.captionStyle);
    const b = resolveCaptionStyle(changed.captions[1]!, changed.captionStyle);
    expect(a).toMatchObject({ color: '#ff0000', fontSize: 80, y: 0.2 });
    expect(b).toMatchObject({ color: '#00ff00', fontSize: 80 });
    const reset = unwrap(resetCaptionStyle(changed, first(changed).id));
    expect(first(reset).style).toEqual({});
  });

  it('promover vira padrão e devolve a legenda à herança', () => {
    const p = withCaptions();
    const custom = unwrap(setCaptionStyle(p, first(p).id, { fontId: 'impact' }));
    const promoted = unwrap(promoteCaptionStyle(custom, first(custom).id));
    expect(promoted.captionStyle.fontId).toBe('impact');
    expect(first(promoted).style).toEqual({});
  });

  it('recusa valores de estilo inválidos e chaves desconhecidas', () => {
    const p = withCaptions();
    for (const bad of [
      { color: 'red' },
      { color: "#fff';drop" },
      { fontId: '../../x' },
      { fontSize: 5 },
      { x: 2 },
      { outlineWidth: -1 },
      { desconhecido: 1 },
    ]) {
      expect(isValidStyleChange(bad)).toBe(false);
      expect(codeOf(setCaptionStyle(p, first(p).id, bad as never))).toBe('CAPTION_STYLE_INVALID');
    }
  });

  it('cor, posição e tempo sobrevivem a salvar e reabrir', () => {
    const generated = withCaptions();
    const p = unwrap(setCaptionStyle(generated, generated.captions[0]!.id, { x: 0.3 }));
    expect(unwrap(parseProject(serializeProject(p))).captions).toEqual(p.captions);
  });
});

describe('geometria e formatos (T24, CA-007-19)', () => {
  const style = defaultCaptionStyle(1920, 1080);

  it('âncora em fração do canvas, igual em qualquer janela', () => {
    expect(captionGeometry({ ...style, x: 0.5 }, 1, { width: 1080, height: 1920 }).anchorX).toBe(
      540,
    );
    expect(captionGeometry({ ...style, x: 0.25 }, 1, { width: 1920, height: 1080 }).anchorX).toBe(
      480,
    );
  });

  it('linhas descem pela altura de linha, centradas na âncora', () => {
    const { baselines } = captionGeometry({ fontSize: 100, x: 0.5, y: 0.5 }, 2, {
      width: 1000,
      height: 1000,
    });
    expect(baselines[1]! - baselines[0]!).toBeCloseTo(120);
    expect(baselines[0]).toBeCloseTo(500 - 120 + 95);
  });

  it('padrão legível proporcional ao formato', () => {
    expect(defaultCaptionStyle(1080, 1920).fontSize).toBe(59);
    expect(defaultCaptionStyle(1920, 1080).fontSize).toBe(59);
    expect(defaultCaptionStyle(640, 480).fontSize).toBe(26);
  });
});

describe('exportação (T23)', () => {
  const graph = (p: Project) =>
    buildRenderCommand(unwrap(buildRenderPlan(p)), () => 'x.mp4', undefined, {
      fontPathOf: (f) => `C:/Windows/Fonts/${f}`,
      textPathOf: (n) => `C:/tmp ç/${n}`,
    });

  it('texto vai para arquivos; nunca entra no filtro', () => {
    const generated = withCaptions();
    const p = unwrap(setCaptionText(generated, generated.captions[0]!.id, "a'b:c%{x},;\nlinha 2"));
    const cmd = graph(p);
    expect(cmd.textFiles.map((f) => f.content)).toContain("a'b:c%{x},;");
    expect(cmd.textFiles.map((f) => f.content)).toContain('linha 2');
    expect(cmd.filterGraph).not.toContain('%{x}');
    expect(cmd.filterGraph).toContain('expansion=none');
    expect(cmd.filterGraph).toContain("fontfile='C\\:/Windows/Fonts/arial.ttf'");
    expect(cmd.filterGraph).toContain('[vcap]');
    expect(cmd.outputArgs('o.mp4')).toContain('[vcap]');
  });

  it('usa o intervalo exato e omite ocultas ou perdidas', () => {
    const p = withCaptions();
    expect(graph(p).filterGraph).toContain("enable='gte(t,4.000000)*lt(t,6.000000)'");
    const hidden = { ...p, captions: p.captions.map((c) => ({ ...c, visible: false })) };
    expect(unwrap(buildRenderPlan(hidden)).captions).toEqual([]);
    expect(graph(hidden).outputArgs('o.mp4')).toContain('[vout]');
    const lost = edit(p, trimClipEnd(p, CLIP, 8 * S));
    expect(unwrap(buildRenderPlan(lost)).captions).toHaveLength(1);
  });

  it('valores de filtro com aspas e dois-pontos ficam escapados', () => {
    expect(filterValue("C:\\a b\\ç'd.bin")).toBe("'C\\:/a b/ç'\\\\\\''d.bin'");
  });
});

describe('adaptador de fala (T3, T4)', () => {
  it('monta argumentos separados, só com o trecho e fila inteira', () => {
    const args = whisperArgs({
      input: 'C:\\m\\vídeo.mp4',
      modelFile: 'ggml.bin',
      destination: 'C:\\t\\s.json',
      startUs: 5 * S,
      durationUs: 30 * S,
      language: 'pt',
    });
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-i') + 2)).toEqual([
      '-ss',
      '5.000000',
      '-t',
      '30.000000',
      '-i',
      'C:\\m\\vídeo.mp4',
    ]);
    const filter = args[args.indexOf('-af') + 1]!;
    expect(filter).toContain('queue=35');
    expect(filter).toContain('language=pt');
    expect(filter).toContain('use_gpu=false');
  });

  it('converte milissegundos em µs inteiros, limitando à duração', () => {
    const out =
      '{"start":0,"end":1500,"text":" Olá"}\n{"start":1500,"end":99000,"text":"fim."}\nlixo\n';
    expect(parseWhisperOutput(out, 3 * S)).toEqual([
      { startUs: 0, endUs: 1_500_000, text: 'Olá' },
      { startUs: 1_500_000, endUs: 3 * S, text: 'fim.' },
    ]);
  });

  it('descarta marcações que não são fala', () => {
    for (const text of ['[Música]', '(risos)', '♪ ♪', '...']) expect(isNonSpeech(text)).toBe(true);
    expect(isNonSpeech('Olá (com parênteses) aqui')).toBe(false);
    expect(parseWhisperOutput('{"start":0,"end":100,"text":"[Música]"}', S)).toEqual([]);
  });

  it('lê silêncios do log e recua a fala que os atravessa', () => {
    const log = 'x silence_start: 2.5\ny silence_end: 8 | silence_duration: 5.5\n';
    const silences = parseSilences(log);
    expect(silences).toEqual([{ startUs: 2_500_000, endUs: 8 * S }]);
    expect(
      trimToSpeech([{ startUs: 0, endUs: 8 * S, text: 'a' }], [{ startUs: 6 * S, endUs: 8 * S }]),
    ).toEqual([{ startUs: 0, endUs: 6 * S, text: 'a' }]);
  });

  it('não encurta mais que metade: silêncio detectado errado não apaga fala', () => {
    const segment = { startUs: 0, endUs: 4 * S, text: 'a' };
    expect(trimToSpeech([segment], [{ startUs: 1 * S, endUs: 5 * S }])).toEqual([segment]);
  });
});

describe('compatibilidade e segurança (T32, CA-007-23/24)', () => {
  it('schema 5 migra sem legendas e com estilo do formato', () => {
    const raw = JSON.parse(serializeProject(base()));
    raw.schemaVersion = 5;
    delete raw.transcripts;
    delete raw.captions;
    delete raw.captionStyle;
    raw.extra = 'mantido';
    const p = unwrap(parseProject(JSON.stringify(raw)));
    expect(p).toMatchObject({ schemaVersion: 6, transcripts: [], captions: [], extra: 'mantido' });
    expect(p.captionStyle.fontSize).toBe(59);
    expect(validateProject(p)).toEqual([]);
  });

  it('rejeita legenda malformada no arquivo', () => {
    const raw = JSON.parse(serializeProject(withCaptions()));
    raw.captions[0].style.fontId = '../fonte';
    expect(codeOf(parseProject(JSON.stringify(raw)))).toBe('PROJECT_INVALID');
    expect(isValidCaption({ id: 'x' })).toBe(false);
  });

  it('estado de transcrição nunca carrega o texto, e não há rede nem shell', async () => {
    expect(isTranscriptionActive('transcribing')).toBe(true);
    expect(isTranscriptionActive('completed')).toBe(false);
    const service = await readFile('src/main/transcription/transcription-service.ts', 'utf8');
    expect(service).not.toMatch(/\bfetch\(|https?:\/\/|shell: true/);
    expect(service).not.toMatch(/log\([^)]*text/);
  });
});
