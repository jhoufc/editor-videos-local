import { useEffect, useState } from 'react';
import type { RecentProject } from '../../shared/ipc';

interface HomeProps {
  busy: boolean;
  onNew(): void;
  onOpen(): void;
  onOpenRecent(id: string): void;
  /** Mensagem para a área de recentes (ex.: falha ao abrir um recente). */
  refreshKey: number;
}

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};

/**
 * Tela inicial (CARTA 005.1, D-057): criar, abrir e projetos recentes. A lista vem do
 * main (IDs opacos); itens indisponíveis aparecem marcados e podem sair da lista sem
 * apagar nenhum arquivo.
 */
export function Home({ busy, onNew, onOpen, onOpenRecent, refreshKey }: HomeProps) {
  const [recents, setRecents] = useState<RecentProject[] | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    void window.claro.recentList().then((r) => {
      if (alive) setRecents(r.ok ? r.value : []);
    });
    return () => {
      alive = false;
    };
  }, [refreshKey, version]);

  const remove = async (id: string) => {
    await window.claro.recentRemove(id);
    setVersion((v) => v + 1);
  };

  return (
    <main className="home" data-testid="home">
      <section className="home-start">
        <h1>CLARO Cut</h1>
        <p className="hint">Editor de vídeo local e não destrutivo.</p>
        <div className="home-actions">
          <button className="primary" onClick={onNew} disabled={busy} data-testid="home-new">
            Criar novo projeto
          </button>
          <button onClick={onOpen} disabled={busy} data-testid="home-open">
            Abrir projeto…
          </button>
        </div>
        <p className="hint small">
          Dica: no editor, arraste vídeos e áudios do Windows direto para a janela.
        </p>
      </section>
      <section className="home-recents" aria-labelledby="recents-title">
        <h2 id="recents-title">Projetos recentes</h2>
        {recents === null ? (
          <p className="hint">Carregando…</p>
        ) : recents.length === 0 ? (
          <p className="hint" data-testid="recents-empty">
            Nenhum projeto recente. Projetos salvos ou abertos aparecem aqui.
          </p>
        ) : (
          <ul className="recent-list">
            {recents.map((r) => (
              <li
                key={r.id}
                className={`recent ${r.available ? '' : 'unavailable'}`}
                data-testid="recent-item"
                data-available={r.available}
              >
                <button
                  className="recent-open"
                  onClick={() => onOpenRecent(r.id)}
                  disabled={busy || !r.available}
                  title={r.available ? `${r.folder}` : 'Arquivo não encontrado'}
                >
                  <span className="recent-name">{r.name}</span>
                  <span className="recent-meta">
                    {r.fileName} · {fmtDate(r.lastOpenedAt)}
                    {r.available ? '' : ' · indisponível (movido ou apagado)'}
                  </span>
                </button>
                <button
                  className="recent-remove"
                  onClick={() => void remove(r.id)}
                  aria-label={`Remover ${r.name} da lista (o arquivo não é apagado)`}
                  title="Remover da lista (não apaga o arquivo)"
                  data-testid="recent-remove"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
