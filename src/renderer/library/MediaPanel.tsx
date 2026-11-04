import type { PointerEvent } from 'react';
import type { MediaAsset } from '../../domain/project';
import { formatUs } from '../../domain/time';
import { fileNameOf } from '../../shared/paths';

const STATUS_LABEL: Record<MediaAsset['status'], string> = {
  ready: 'pronta',
  missing: 'ausente',
  invalid: 'inválida',
};

function describeAsset(asset: MediaAsset): string {
  const parts = [formatUs(asset.durationUs)];
  if (asset.width && asset.height) parts.push(`${asset.width}×${asset.height}`);
  if (asset.fps) parts.push(`${(asset.fps.num / asset.fps.den).toFixed(2)} fps`);
  parts.push(
    asset.kind === 'video' ? (asset.audio ? 'vídeo + áudio' : 'vídeo sem áudio') : 'áudio',
  );
  return parts.join(' · ');
}

interface MediaPanelProps {
  assets: MediaAsset[];
  busy: boolean;
  onImport(): void;
  onInsert(assetId: string): void;
  onRelink(assetId: string): void;
  onDragStart(e: PointerEvent<HTMLElement>, asset: MediaAsset): void;
}

/** Biblioteca: arraste o cartão para a timeline ou use o botão (alternativa acessível). */
export function MediaPanel({
  assets,
  busy,
  onImport,
  onInsert,
  onRelink,
  onDragStart,
}: MediaPanelProps) {
  return (
    <section className="media" aria-labelledby="media-title">
      <div className="section-head">
        <h2 id="media-title">Mídias</h2>
        <button onClick={onImport} disabled={busy}>
          Importar…
        </button>
      </div>
      {assets.length === 0 ? (
        <p className="hint">Nenhuma mídia importada.</p>
      ) : (
        <>
          <p className="hint small">Arraste para uma faixa ou use “Inserir”.</p>
          <ul className="asset-list">
            {assets.map((asset) => {
              const name = fileNameOf(asset.path);
              const ready = asset.status === 'ready';
              return (
                <li
                  key={asset.id}
                  className={`asset ${asset.status} ${asset.kind} ${ready ? 'draggable' : ''}`}
                  data-testid="asset"
                  data-asset-id={asset.id}
                  onPointerDown={ready ? (e) => onDragStart(e, asset) : undefined}
                >
                  <div className="asset-name" title={name}>
                    <span className={`kind-dot ${asset.kind}`} aria-hidden="true" />
                    {name}
                  </div>
                  <div className="asset-meta" title={describeAsset(asset)}>
                    {describeAsset(asset)} · {STATUS_LABEL[asset.status]}
                  </div>
                  {asset.status === 'missing' ? (
                    <button
                      onClick={() => onRelink(asset.id)}
                      disabled={busy}
                      className="relink"
                      data-testid="relink"
                      aria-label={`Localizar arquivo de ${name}`}
                    >
                      Localizar…
                    </button>
                  ) : (
                    <button
                      onClick={() => onInsert(asset.id)}
                      disabled={busy || !ready}
                      aria-label={`Inserir ${name} no fim da faixa`}
                    >
                      Inserir
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
