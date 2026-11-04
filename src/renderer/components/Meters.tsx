import { useSyncExternalStore } from 'react';
import type { PlaybackController } from '../playback/playback-controller';
import { gainToDb } from '../playback/mix';

/** Leituras reais dos AnalyserNode do grafo de mixagem (D-037). */
export function useMeters(controller: PlaybackController) {
  return useSyncExternalStore(controller.subscribeMeters, controller.getMeters);
}

const fmtDb = (g: number) => {
  const db = gainToDb(g);
  return Number.isFinite(db) ? `${db.toFixed(1)} dB` : '−∞ dB';
};

function Bar({ value, label }: { value: number; label: string }) {
  // Escala em dB de −48 a 0 para o comprimento da barra.
  const db = gainToDb(value);
  const pct = Number.isFinite(db) ? Math.max(0, Math.min(100, ((db + 48) / 48) * 100)) : 0;
  return (
    <span className="meter-bar" role="meter" aria-label={label} aria-valuenow={Math.round(pct)}>
      <span className={`meter-fill ${value >= 0.89 ? 'hot' : ''}`} style={{ width: `${pct}%` }} />
    </span>
  );
}

/** Medidor da saída final: pico, pico da soma antes da proteção e redução do limitador. */
export function MasterMeter({ controller }: { controller: PlaybackController }) {
  const m = useMeters(controller);
  const clipped = m.postHold >= 0.999;
  return (
    <div
      className="master-meter"
      data-testid="master-meter"
      data-post={m.post}
      data-pre={m.pre}
      data-post-hold={m.postHold}
      data-pre-hold={m.preHold}
      data-min-reduction-db={m.minReductionDb}
      title="Pico da saída da prévia (após limitador). Redução = quanto o limitador atuou."
    >
      <span className="meter-label">Saída</span>
      <Bar value={m.post} label="Nível de saída" />
      <span className="meter-value">pico {fmtDb(m.postHold)}</span>
      {m.minReductionDb < -0.5 && (
        <span className="meter-value limiting">limitador {m.minReductionDb.toFixed(1)} dB</span>
      )}
      {clipped && <span className="meter-clip">CLIP</span>}
    </div>
  );
}

/** Medidor compacto de uma faixa (pós-volume/mute). */
export function TrackMeter({
  controller,
  trackId,
  name,
}: {
  controller: PlaybackController;
  trackId: string;
  name: string;
}) {
  const m = useMeters(controller);
  const level = m.tracks[trackId] ?? 0;
  return (
    <span
      className="track-meter"
      data-testid={`meter-${name}`}
      data-level={level}
      data-hold={m.tracksHold[trackId] ?? 0}
    >
      <Bar value={level} label={`Nível de ${name}`} />
    </span>
  );
}
