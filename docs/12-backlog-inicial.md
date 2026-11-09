# Backlog inicial
| Épico | História | Prioridade | Dependência | Aceite | Fase |
|---|---|---|---|---|---|
| Fundação | Como editor, quero abrir o aplicativo local, para iniciar sem navegador. | Crítica | Nenhuma | CA-013 | 0 |
| Projeto | Como editor, quero criar e salvar um projeto, para retomar o trabalho. | Crítica | Fundação | CA-007 | 1 |
| Mídia | Como editor, quero importar um vídeo, para começar a edição. | Crítica | Fundação | CA-001 | 1 |
| Timeline | Como editor, quero organizar clipes em faixas, para montar cenas. | Alta | Projeto | CA-002, CA-003 | 2 |
| Corte | Como editor, quero dividir e aparar clipes, para remover trechos. | Alta | Timeline | CA-004 | 2 |
| Velocidade | Como editor, quero acelerar/desacelerar, para ajustar ritmo. | Alta | Corte | CA-005 | 2 |
| Prévia | Como editor, quero ouvir e ver a composição, para conferir antes de exportar. | Alta | Timeline | CA-006 | 2 |
| Histórico | Como editor, quero desfazer/refazer, para corrigir erros. | Alta | Timeline | CA-009 | 2 |
| Exportar | Como editor, quero MP4 1080p, para compartilhar meu vídeo. | Crítica | Prévia | CA-008 | 3 |
| Distribuição | Como editor, quero instalador offline, para usar no PC. | Alta | Exportar | CA-012 | 4 |
| UX | Como editor, quero thumbnails e waveforms, para navegar mais rápido. | Média | Prévia | Novo CA | Pós-MVP |
| Efeitos | Como editor, quero transições/legendas, para enriquecer o vídeo. | Futuro | MVP completo | Novo CA | Pós-MVP |
## Estado após CARTA 003
| Épico | Estado |
|---|---|
| Fundação, Projeto, Mídia | Concluídos |
| Timeline | Multifaixa (2V+2A), arrastar da biblioteca, mover entre faixas — concluído para o MVP; gerenciamento de faixas na UI pendente (P-021) |
| Corte | Concluído |
| Velocidade | Só domínio (P-015) |
| Prévia | Camada superior + áudio por faixa; pendências P-012, P-018, P-019 |
| Histórico | Concluído |
| UX (thumbnails) | Miniaturas antecipadas na CARTA 003; waveforms pendentes |
| Exportar, Distribuição | Não iniciados |
## Estado após CARTA 004
| Épico | Estado |
|---|---|
| Velocidade | Concluído (domínio, UI, prévia) |
| Prévia | Composição + mixagem multifaixa com limitador; não gapless (P-012) |
| Mídia | Religação concluída |
| Exportar | Próximo (CARTA 005), guiado por `docs/14` |
## Estado após CARTA 005
| Épico | Estado |
|---|---|
| Exportar | Concluído (MP4 Full HD verificado) |
| Distribuição | Próximo; bloqueado por licença do FFmpeg (P-029) |
## Estado após CARTA 005.2
| Épico | Estado |
|---|---|
| Lacunas | Implementado; conferência visual pendente |
| Transformações | Implementado; exportação medida; conferência visual pendente |
| Interface | Tokens, painel e estados aplicados; conferência visual pendente |
| Distribuição | Código-fonte no GitHub (D-068); licença do repositório pendente (P-034) |

## Estado após CARTA 005.3
| Épico | Estado |
|---|---|
| Gerenciamento de faixas | Implementado; conferência visual pendente |
| Altura e recolhimento | Implementado; conferência visual pendente |
| Formatos do projeto | Implementado; exportação medida; monitor pendente |
| Guias e tela cheia | Implementados; conferência no app pendente |
| Forma de onda | Adiada (P-040) |

## Estado após CARTA 005.4
| Épico | Estado |
|---|---|
| Composição em camadas | Implementada; exportação medida; monitor real pendente |
| Guias inteligentes | Implementadas; conferência visual pendente |

## Estado após CARTA 006
| Épico | Estado |
|---|---|
| Remoção de fundo | Experimental; MP4 verificado; monitor real pendente |
| Comparação de modelos | Pendente (P-051) |

## Estado após CARTA 007
| Épico | Estado |
|---|---|
| Transcrição | Implementada; IA real verificada; painel pendente de conferência |
| Legendas | Implementadas; MP4 medido; canvas pendente de conferência |
