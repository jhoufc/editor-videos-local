/** Textos livres, modelos e efeitos (D-098). Sem arquivos: domínio, plano e comando. */
import { describe, expect, it } from 'vitest';
import { buildRenderCommand } from '../../src/adapters/ffmpeg/render-command';
import { moveClip } from '../../src/domain/edit';
import { addAsset, createProject, insertClip, type Project } from '../../src/domain/project';
import { buildRenderPlan } from '../../src/domain/render-plan';
import { parseProject, serializeProject } from '../../src/domain/serialization';
import {
  isValidCaptionStyle,
  isValidStyleChange,
  resolveCaptionStyle,
  templateStyle,
  TEXT_TEMPLATES,
  type CaptionStyle,
} from '../../src/domain/speech';
import {
  activeCaptions,
  addTitle,
  addTranscript,
  applyTextTemplate,
  generateCaptions,
  reconcileCaptions,
  setCaptionStyle,
  setCaptionText,
  setDefaultCaptionStyle,
  TITLE_DURATION_US,
} from '../../src/domain/speech-ops';
import { sequentialIds, videoAsset } from '../helpers';

const S = 1_000_000;
const CLIP = 'cccccccc-0000-4000-8000-000000000001';
const TID = 'tttttttt-0000-4000-8000-000000000001';
const ASSET = videoAsset({
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  durationUs: 60 * S,
  audio: true,
});
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

function withCaptions(): Project {
  let p = createProject({ initialTracks: 'default', name: 't', newId: sequentialIds() });
  p = unwrap(addAsset(p, ASSET));
  p = unwrap(
    insertClip(p, {
      trackId: p.tracks.find((t) => t.name === 'Vídeo 1')!.id,
      assetId: ASSET.id,
      timelineStartUs: 0,
      clipId: CLIP,
    }),
  );
  p = unwrap(
    addTranscript(p, {
      id: TID,
      assetId: ASSET.id,
      clipId: CLIP,
      language: 'pt',
      modelId: 'whisper-small-ggml',
      rangeStartUs: 0,
      rangeEndUs: 60 * S,
      segments: [{ id: 's1', startUs: 4 * S, endUs: 6 * S, text: 'Olá.', edited: false }],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }),
  );
  return unwrap(generateCaptions(p, TID, CLIP, () => 'legenda-1'));
}
const titled = (templateId: Parameters<typeof addTitle>[1] = 'classic', startUs = 4 * S) =>
  unwrap(addTitle(withCaptions(), templateId, startUs, () => 'titulo-1'));

describe('textos livres e modelos', () => {
  it('cria texto do modelo no playhead, centralizado, sem vínculo nem herança', () => {
    const { project, id } = titled('highlight', 2 * S);
    const title = project.captions.find((c) => c.id === id)!;
    expect(title).toMatchObject({
      kind: 'title',
      startUs: 2 * S,
      endUs: 2 * S + TITLE_DURATION_US,
      link: null,
      style: { fontId: 'impact', color: '#ffd400', shadow: true, x: 0.5, y: 0.5 },
    });
    expect(isValidCaptionStyle(title.style)).toBe(true);
    const changed = unwrap(setDefaultCaptionStyle(project, { color: '#00ff00' }));
    expect(resolveCaptionStyle(title, changed.captionStyle).color).toBe('#ffd400');
  });

  it('todos os modelos geram estilo válido em qualquer formato', () => {
    for (const t of TEXT_TEMPLATES) {
      for (const canvas of [
        { width: 1920, height: 1080 },
        { width: 1080, height: 1920 },
        { width: 640, height: 480 },
      ]) {
        expect(isValidCaptionStyle(templateStyle(t.id, canvas))).toBe(true);
      }
    }
    expect(templateStyle('hollow', { width: 1920, height: 1080 })).toMatchObject({
      fill: false,
      outlineWidth: 4,
    });
  });

  it('aplicar modelo troca o visual e mantém texto, tempo e posição', () => {
    const { project, id } = titled();
    const moved = unwrap(setCaptionStyle(project, id, { x: 0.2, y: 0.3, align: 'left' }));
    const texted = unwrap(setCaptionText(moved, id, 'Meu título'));
    const applied = unwrap(applyTextTemplate(texted, id, 'black-box'));
    expect(applied.captions.find((c) => c.id === id)).toMatchObject({
      text: 'Meu título',
      startUs: 4 * S,
      style: { x: 0.2, y: 0.3, align: 'left', box: true, boxColor: '#000000' },
    });
  });

  it('títulos ficam acima das legendas, na prévia e no plano', () => {
    const { project } = titled();
    const reordered = { ...project, captions: [...project.captions].reverse() };
    expect(activeCaptions(reordered, 5 * S).map((c) => c.kind)).toEqual(['caption', 'title']);
    expect(unwrap(buildRenderPlan(reordered)).captions.at(-1)!.style.fontId).toBe('arial-black');
  });

  it('títulos não seguem os clipes', () => {
    const { project } = titled();
    const moved = reconcileCaptions(project, unwrap(moveClip(project, CLIP, 20 * S)));
    expect(moved.captions.find((c) => c.kind === 'title')).toMatchObject({ startUs: 4 * S });
    expect(moved.captions.find((c) => c.kind === 'caption')).toMatchObject({ startUs: 24 * S });
  });

  it('salva e reabre com o visual completo', () => {
    const { project } = titled('hollow');
    expect(unwrap(parseProject(serializeProject(project))).captions).toEqual(project.captions);
  });
});

describe('efeitos na exportação', () => {
  const graph = (change: Partial<CaptionStyle>) => {
    const p = withCaptions();
    const styled = unwrap(setCaptionStyle(p, p.captions[0]!.id, change));
    return buildRenderCommand(unwrap(buildRenderPlan(styled)), () => 'x.mp4', undefined, {
      fontPathOf: (f) => f,
      textPathOf: (n) => n,
    }).filterGraph;
  };

  it('caixa com cor, opacidade e margem', () => {
    expect(graph({ box: true, boxColor: '#ff0000', boxOpacity: 50, boxPadding: 10 })).toMatch(
      /fontcolor=0x000000@0:box=1:boxcolor=0xff0000@0\.5:boxborderw=10/,
    );
  });

  it('sombra deslocada e semitransparente', () => {
    expect(graph({ shadow: true, fontSize: 100 })).toMatch(
      /x=\d+(\.\d+)?-text_w\/2:y=[\d.]+:.*@0\.6/,
    );
  });

  it('só contorno vira anel recortado por máscara', () => {
    const g = graph({ fill: false, outlineWidth: 4 });
    expect(g).toContain('alphamerge');
    expect(g).toContain('fontcolor=black:borderw=4:bordercolor=white');
    expect(g).toContain('overlay=x=0:y=0');
  });

  it('só contorno sem contorno não desenha nada', () => {
    expect(graph({ fill: false, outlineWidth: 0 })).not.toContain('drawtext');
  });
});

describe('compatibilidade e validação', () => {
  it('migração 6 → 7: textos existentes viram legenda e efeitos ficam desligados', () => {
    const raw = JSON.parse(serializeProject(withCaptions()));
    raw.schemaVersion = 6;
    for (const c of raw.captions) delete c.kind;
    for (const k of ['fill', 'box', 'boxColor', 'boxOpacity', 'boxPadding', 'shadow']) {
      delete raw.captionStyle[k];
    }
    const p = unwrap(parseProject(JSON.stringify(raw)));
    expect(p.schemaVersion).toBe(7);
    expect(p.captions.every((c) => c.kind === 'caption')).toBe(true);
    expect(p.captionStyle).toMatchObject({ fill: true, box: false, shadow: false });
  });

  it('recusa efeitos inválidos', () => {
    for (const bad of [
      { boxOpacity: 101 },
      { boxColor: 'preto' },
      { fill: 'sim' },
      { boxPadding: -1 },
      { shadow: 1 },
    ]) {
      expect(isValidStyleChange(bad)).toBe(false);
    }
  });

  it('tipo de texto desconhecido no arquivo é recusado', () => {
    const raw = JSON.parse(serializeProject(withCaptions()));
    raw.captions[0].kind = 'banner';
    expect(parseProject(JSON.stringify(raw)).ok).toBe(false);
  });
});
