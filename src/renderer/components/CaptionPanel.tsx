import { useState } from 'react';
import type { Project } from '../../domain/project';
import {
  CAPTION_FONTS,
  MAX_CAPTION_FONT,
  MAX_CAPTION_OUTLINE,
  MIN_CAPTION_FONT,
  resolveCaptionStyle,
  TEXT_TEMPLATES,
  type Caption,
  type CaptionAlign,
  type CaptionFontId,
  type CaptionStyle,
  type TextTemplateId,
} from '../../domain/speech';
import { formatTimecode, formatUs } from '../../domain/time';

export interface CaptionPanelHandlers {
  onText(id: string, text: string): void;
  onStyle(id: string, change: Partial<CaptionStyle>): void;
  onResetStyle(id: string): void;
  onPromoteStyle(id: string): void;
  onVisible(id: string, visible: boolean): void;
  onUnlink(id: string): void;
  onRemove(id: string): void;
  onTemplate(id: string, templateId: TextTemplateId): void;
}

const ALIGNMENTS: { id: CaptionAlign; label: string }[] = [
  { id: 'left', label: 'Esquerda' },
  { id: 'center', label: 'Centro' },
  { id: 'right', label: 'Direita' },
];

/** Propriedades da legenda selecionada (T17, T18). O domínio valida cada valor. */
export function CaptionPanel({
  project,
  caption,
  handlers,
}: {
  project: Project;
  caption: Caption;
  handlers: CaptionPanelHandlers;
}) {
  const style = resolveCaptionStyle(caption, project.captionStyle);
  const [text, setText] = useState(caption.text);
  const set = (change: Partial<CaptionStyle>) => handlers.onStyle(caption.id, change);
  const number = (value: string, min: number, max: number, apply: (n: number) => void) => {
    const n = Math.round(Number(value));
    if (Number.isFinite(n) && n >= min && n <= max) apply(n);
  };

  return (
    <div className="props-body" data-testid="caption-properties">
      <section className="props-section">
        <h3>{caption.kind === 'title' ? 'Texto' : 'Legenda'}</h3>
        {caption.kind === 'title' && (
          <label className="field">
            <span className="field-label">Modelo</span>
            <select
              value=""
              data-testid="text-template"
              onChange={(e) => {
                const id = e.currentTarget.value as TextTemplateId;
                if (id) handlers.onTemplate(caption.id, id);
              }}
            >
              <option value="">Aplicar modelo…</option>
              {TEXT_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <textarea
          className="caption-text"
          rows={3}
          value={text}
          aria-label="Texto da legenda"
          data-testid="caption-text"
          onChange={(e) => setText(e.currentTarget.value)}
          onBlur={() => {
            if (text !== caption.text) handlers.onText(caption.id, text);
          }}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <dl className="props-facts">
          <dt>Início</dt>
          <dd>{formatTimecode(caption.startUs, project.fps)}</dd>
          <dt>Duração</dt>
          <dd>{formatUs(caption.endUs - caption.startUs)}</dd>
        </dl>
        {caption.link?.lost && (
          <p className="props-note" role="alert" data-testid="caption-lost">
            Esta fala saiu dos clipes da timeline, então a legenda não aparece.
            <button onClick={() => handlers.onUnlink(caption.id)}>Manter onde está</button>
          </p>
        )}
        <label className="props-check">
          <input
            type="checkbox"
            checked={caption.visible}
            data-testid="caption-visible"
            onChange={(e) => handlers.onVisible(caption.id, e.currentTarget.checked)}
          />
          Visível
        </label>
      </section>
      <section className="props-section" aria-label="Aparência">
        <h3>Aparência</h3>
        <label className="field">
          <span className="field-label">Fonte</span>
          <select
            value={style.fontId}
            data-testid="caption-font"
            onChange={(e) => set({ fontId: e.currentTarget.value as CaptionFontId })}
          >
            {CAPTION_FONTS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <div className="field-grid">
          <label className="field">
            <span className="field-label">Tamanho</span>
            <input
              key={`size-${style.fontSize}`}
              type="number"
              min={MIN_CAPTION_FONT}
              max={MAX_CAPTION_FONT}
              defaultValue={style.fontSize}
              data-testid="caption-size"
              onBlur={(e) =>
                number(e.currentTarget.value, MIN_CAPTION_FONT, MAX_CAPTION_FONT, (fontSize) =>
                  fontSize !== style.fontSize ? set({ fontSize }) : undefined,
                )
              }
            />
          </label>
          <label className="field">
            <span className="field-label">Cor</span>
            <input
              type="color"
              value={style.color}
              data-testid="caption-color"
              onChange={(e) => set({ color: e.currentTarget.value })}
            />
          </label>
          <label className="field">
            <span className="field-label">Contorno</span>
            <input
              key={`outline-${style.outlineWidth}`}
              type="number"
              min={0}
              max={MAX_CAPTION_OUTLINE}
              defaultValue={style.outlineWidth}
              data-testid="caption-outline"
              onBlur={(e) =>
                number(e.currentTarget.value, 0, MAX_CAPTION_OUTLINE, (outlineWidth) =>
                  outlineWidth !== style.outlineWidth ? set({ outlineWidth }) : undefined,
                )
              }
            />
          </label>
          <label className="field">
            <span className="field-label">Cor do contorno</span>
            <input
              type="color"
              value={style.outlineColor}
              data-testid="caption-outline-color"
              onChange={(e) => set({ outlineColor: e.currentTarget.value })}
            />
          </label>
          <label className="field">
            <span className="field-label">Posição X %</span>
            <input
              key={`x-${style.x}`}
              type="number"
              min={0}
              max={100}
              defaultValue={Math.round(style.x * 100)}
              data-testid="caption-x"
              onBlur={(e) => number(e.currentTarget.value, 0, 100, (v) => set({ x: v / 100 }))}
            />
          </label>
          <label className="field">
            <span className="field-label">Posição Y %</span>
            <input
              key={`y-${style.y}`}
              type="number"
              min={0}
              max={100}
              defaultValue={Math.round(style.y * 100)}
              data-testid="caption-y"
              onBlur={(e) => number(e.currentTarget.value, 0, 100, (v) => set({ y: v / 100 }))}
            />
          </label>
        </div>
        <div className="props-actions" role="group" aria-label="Alinhamento">
          {ALIGNMENTS.map((a) => (
            <button
              key={a.id}
              aria-pressed={style.align === a.id}
              data-testid={`caption-align-${a.id}`}
              onClick={() => set({ align: a.id })}
            >
              {a.label}
            </button>
          ))}
        </div>
        <div className="props-actions">
          <button onClick={() => set({ x: 0.5, y: 0.5 })} data-testid="caption-center">
            Centralizar
          </button>
          {caption.kind === 'caption' && (
            <button
              onClick={() => handlers.onResetStyle(caption.id)}
              disabled={Object.keys(caption.style).length === 0}
              data-testid="caption-reset"
            >
              Restaurar padrão
            </button>
          )}
        </div>
        {caption.kind === 'caption' && (
          <button
            onClick={() => handlers.onPromoteStyle(caption.id)}
            title="Legendas sem ajustes próprios passam a usar este visual."
            data-testid="caption-promote"
          >
            Usar como estilo padrão
          </button>
        )}
      </section>
      <section className="props-section" aria-label="Efeitos">
        <h3>Efeitos</h3>
        <label className="props-check">
          <input
            type="checkbox"
            checked={style.fill}
            data-testid="text-fill"
            onChange={(e) =>
              set(
                e.currentTarget.checked || style.outlineWidth > 0
                  ? { fill: e.currentTarget.checked }
                  : { fill: false, outlineWidth: Math.max(2, Math.round(style.fontSize * 0.04)) },
              )
            }
          />
          Preencher as letras (desmarcado = só contorno)
        </label>
        <label className="props-check">
          <input
            type="checkbox"
            checked={style.shadow}
            disabled={!style.fill}
            data-testid="text-shadow"
            onChange={(e) => set({ shadow: e.currentTarget.checked })}
          />
          Sombra
        </label>
        <label className="props-check">
          <input
            type="checkbox"
            checked={style.box}
            data-testid="text-box-toggle"
            onChange={(e) => set({ box: e.currentTarget.checked })}
          />
          Fundo atrás do texto
        </label>
        {style.box && (
          <div className="field-grid">
            <label className="field">
              <span className="field-label">Cor do fundo</span>
              <input
                type="color"
                value={style.boxColor}
                data-testid="text-box-color"
                onChange={(e) => set({ boxColor: e.currentTarget.value })}
              />
            </label>
            <label className="field">
              <span className="field-label">Opacidade %</span>
              <input
                key={`op-${style.boxOpacity}`}
                type="number"
                min={0}
                max={100}
                defaultValue={style.boxOpacity}
                data-testid="text-box-opacity"
                onBlur={(e) =>
                  number(e.currentTarget.value, 0, 100, (boxOpacity) => set({ boxOpacity }))
                }
              />
            </label>
            <label className="field">
              <span className="field-label">Margem</span>
              <input
                key={`pad-${style.boxPadding}`}
                type="number"
                min={0}
                max={200}
                defaultValue={style.boxPadding}
                data-testid="text-box-padding"
                onBlur={(e) =>
                  number(e.currentTarget.value, 0, 200, (boxPadding) => set({ boxPadding }))
                }
              />
            </label>
          </div>
        )}
        <p className="props-note">Duplo clique no texto edita no monitor. Enter quebra a linha.</p>
      </section>
      <section className="props-section">
        <button className="danger" onClick={() => handlers.onRemove(caption.id)}>
          {caption.kind === 'title' ? 'Excluir texto' : 'Excluir legenda'}
        </button>
      </section>
    </div>
  );
}
