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
import { Note, PanelHeader, Row, Section, Toggle } from './panel-kit';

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

/** Campo inteiro confirmado ao sair; fora dos limites é ignorado (o domínio valida). */
function IntField({
  label,
  value,
  min,
  max,
  suffix,
  testId,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  suffix?: string;
  testId: string;
  onCommit(value: number): void;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-input">
        <input
          key={`${testId}-${value}`}
          type="number"
          min={min}
          max={max}
          defaultValue={value}
          data-testid={testId}
          onBlur={(e) => {
            const n = Math.round(Number(e.currentTarget.value));
            if (Number.isFinite(n) && n >= min && n <= max && n !== value) onCommit(n);
          }}
        />
        {suffix && <span className="field-suffix">{suffix}</span>}
      </span>
    </label>
  );
}

function ColorField({
  label,
  value,
  testId,
  onChange,
}: {
  label: string;
  value: string;
  testId: string;
  onChange(value: string): void;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="color-field">
        <input
          type="color"
          value={value}
          data-testid={testId}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
        <span className="color-value">{value.toUpperCase()}</span>
      </span>
    </label>
  );
}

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
  const isTitle = caption.kind === 'title';
  const firstLine = caption.text.split('\n')[0]?.trim() || (isTitle ? 'Texto' : 'Legenda');

  return (
    <div className="props-body" data-testid="caption-properties">
      <PanelHeader kind={isTitle ? 'title' : 'caption'} title={firstLine}>
        {formatTimecode(caption.startUs, project.fps)} · {formatUs(caption.endUs - caption.startUs)}
      </PanelHeader>

      <Section title="Texto">
        {isTitle && (
          <Row label="Modelo">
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
          </Row>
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
        {caption.link?.lost && (
          <Note tone="warning" role="alert" testId="caption-lost">
            Esta fala saiu dos clipes da timeline, então a legenda não aparece.{' '}
            <button className="small" onClick={() => handlers.onUnlink(caption.id)}>
              Manter onde está
            </button>
          </Note>
        )}
        <Toggle
          label="Visível"
          checked={caption.visible}
          testId="caption-visible"
          onChange={(visible) => handlers.onVisible(caption.id, visible)}
        />
        <Note>Duplo clique no texto edita no monitor. Enter quebra a linha.</Note>
      </Section>

      <Section title="Letra" label="Aparência">
        <Row label="Fonte">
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
        </Row>
        <div className="field-grid two">
          <IntField
            label="Tamanho"
            value={style.fontSize}
            min={MIN_CAPTION_FONT}
            max={MAX_CAPTION_FONT}
            suffix="px"
            testId="caption-size"
            onCommit={(fontSize) => set({ fontSize })}
          />
          <ColorField
            label="Cor"
            value={style.color}
            testId="caption-color"
            onChange={(color) => set({ color })}
          />
          <IntField
            label="Contorno"
            value={style.outlineWidth}
            min={0}
            max={MAX_CAPTION_OUTLINE}
            suffix="px"
            testId="caption-outline"
            onCommit={(outlineWidth) => set({ outlineWidth })}
          />
          <ColorField
            label="Cor do contorno"
            value={style.outlineColor}
            testId="caption-outline-color"
            onChange={(outlineColor) => set({ outlineColor })}
          />
        </div>
      </Section>

      <Section title="Posição">
        <div className="segmented" role="group" aria-label="Alinhamento">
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
        <div className="field-grid two">
          <IntField
            label="Horizontal"
            value={Math.round(style.x * 100)}
            min={0}
            max={100}
            suffix="%"
            testId="caption-x"
            onCommit={(v) => set({ x: v / 100 })}
          />
          <IntField
            label="Vertical"
            value={Math.round(style.y * 100)}
            min={0}
            max={100}
            suffix="%"
            testId="caption-y"
            onCommit={(v) => set({ y: v / 100 })}
          />
        </div>
        <button onClick={() => set({ x: 0.5, y: 0.5 })} data-testid="caption-center">
          Centralizar no quadro
        </button>
      </Section>

      <Section title="Efeitos">
        <Toggle
          label="Preencher as letras"
          checked={style.fill}
          testId="text-fill"
          onChange={(checked) =>
            set(
              checked || style.outlineWidth > 0
                ? { fill: checked }
                : { fill: false, outlineWidth: Math.max(2, Math.round(style.fontSize * 0.04)) },
            )
          }
        />
        {!style.fill && <Note>Sem preenchimento: só o contorno das letras aparece.</Note>}
        <Toggle
          label="Sombra"
          checked={style.shadow}
          disabled={!style.fill}
          testId="text-shadow"
          onChange={(shadow) => set({ shadow })}
        />
        <Toggle
          label="Fundo atrás do texto"
          checked={style.box}
          testId="text-box-toggle"
          onChange={(box) => set({ box })}
        />
        {style.box && (
          <div className="field-grid two">
            <ColorField
              label="Cor do fundo"
              value={style.boxColor}
              testId="text-box-color"
              onChange={(boxColor) => set({ boxColor })}
            />
            <IntField
              label="Opacidade"
              value={style.boxOpacity}
              min={0}
              max={100}
              suffix="%"
              testId="text-box-opacity"
              onCommit={(boxOpacity) => set({ boxOpacity })}
            />
            <IntField
              label="Margem"
              value={style.boxPadding}
              min={0}
              max={200}
              suffix="px"
              testId="text-box-padding"
              onCommit={(boxPadding) => set({ boxPadding })}
            />
          </div>
        )}
      </Section>

      {!isTitle && (
        <Section title="Estilo padrão" defaultOpen={false}>
          <button
            onClick={() => handlers.onPromoteStyle(caption.id)}
            title="Legendas sem ajustes próprios passam a usar este visual."
            data-testid="caption-promote"
          >
            Usar como estilo padrão
          </button>
          <button
            onClick={() => handlers.onResetStyle(caption.id)}
            disabled={Object.keys(caption.style).length === 0}
            data-testid="caption-reset"
          >
            Restaurar padrão
          </button>
          <Note>O estilo padrão vale para todas as legendas sem ajustes próprios.</Note>
        </Section>
      )}

      <div className="panel-footer">
        <button className="danger" onClick={() => handlers.onRemove(caption.id)}>
          {isTitle ? 'Excluir texto' : 'Excluir legenda'}
        </button>
      </div>
    </div>
  );
}
