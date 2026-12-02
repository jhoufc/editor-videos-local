# Modelo de dados
Unidades temporais: microssegundos inteiros; identificadores UUID; timestamps UTC ISO 8601.
| Entidade | Campos e tipos | Relações |
|---|---|---|
| Project | id:UUID, schemaVersion:int, name:string, width:int, height:int (padrão 1920×1080; limites em docs/18), fps:racional, createdAt, updatedAt | 1:N MediaAsset, 1:N Track |
| MediaAsset | id:UUID, path:string, kind:video/audio, durationUs:int, width?:int, height?:int, fps?:racional, audio:boolean, status | 1:N Clip |
| Track | id:UUID, projectId:UUID, kind:video/audio, order:int, name:string, muted:boolean, volume:number | 1:N Clip |
| Clip | id:UUID, trackId:UUID, assetId:UUID, timelineStartUs:int, sourceInUs:int, sourceOutUs:int, speed:number, transform:{scale:number, x:int, y:int} | 1 MediaAsset e 1 Track |
| ExportJob | id:UUID, projectId:UUID, outputPath:string, state:enum, progress:0..100, errorCode?:string | Histórico apenas da sessão no MVP |
## Estados e restrições
MediaAsset status = pronta/ausente/inválida. Clip válido exige asset presente, faixa compatível, tempo não negativo, recorte válido, speed finita entre 0,5 e 2.
Track.order único no projeto; não sobrepor clipes dentro da mesma faixa no MVP.
## Persistência
Projeto JSON com versão de schema e escrita temporária + rename atômico quando suportado. Caminhos da mídia podem ser absolutos com aviso de portabilidade; nunca embutir mídia no JSON.
## Estado do schema (CARTA 002)
`schemaVersion` permanece 1: dividir/aparar/mover só alteram `timelineStartUs`, `sourceInUs`, `sourceOutUs` e criam/removem Clips. Campos desconhecidos são preservados (D-016). Histórico de desfazer e posição do playhead não são persistidos; ao abrir, o playhead volta a 0.
## Estado do schema (CARTA 003)
Sem mudança de formato: `schemaVersion` 1 já guardava várias faixas (`tracks[]` com `kind`, `order`, `name`, `muted`) e clipes com `trackId`. Faixas padrão ausentes são acrescentadas ao abrir (D-025). Miniaturas e URLs `claro-media://` nunca são gravadas no projeto.
## Estado do schema (CARTA 004)
`schemaVersion` = 2. Mudança: `Track.volume` (número 0–2, padrão 1). Migração 1→2 automática ao abrir (acrescenta `volume: 1`, preserva campos desconhecidos); projetos salvos passam a ser schema 2 e versões anteriores do app os recusam como "versão mais nova". `Clip.speed` já existia (0,5–2).
## Estado do schema (CARTA 005)
Sem mudança: a exportação lê o schema 2 como está. `ExportJob` continua só em memória (estado do serviço na sessão); nenhum dado de exportação é gravado no projeto.
## Schema 3 (CARTA 005.2)
`Clip.transform` em todos os clipes (sem efeito nos de áudio). Migração 2 → 3 grava o padrão `{scale: 1, x: 0, y: 0}` e preserva campos desconhecidos. Lacunas não são persistidas. Significado dos valores em `docs/17`.
## Índices
Em memória: Map por id; arrays por track ordenados por timelineStartUs. Sem banco SQL ou índices em disco.
## Privacidade
Caminhos locais potencialmente pessoais: não telemetrar nem enviar; logs sem paths completos.
## Exclusão e auditoria
Excluir clip/track é reversível via histórico de comandos da sessão, sem remover mídia original; após fechar, não há auditoria persistente no MVP. Descartar projeto não exclui originais.
## Isolamento
Não há organizações ou multiusuários; SO controla acesso a arquivos locais.

## Schema 4 (CARTA 005.3)
`schemaVersion` = 4. Mudanças: `Track.hidden` (booleano; sempre `false` em áudio) e `Track.locked` (booleano); `Project.width` e `Project.height` deixam de ser fixos. Migração 3→4 automática: `hidden` e `locked` falsos, sem sobrescrever valores existentes; dimensões mantidas; campos desconhecidos preservados. Altura, recolhimento e guias **não** fazem parte do schema: ficam em `localStorage` (D-074).

## Composição (CARTA 005.4)
Sem mudança de schema: continua 4. Camadas são derivadas de faixas, clipes e `Clip.transform` a cada instante; guias e encaixe não são persistidos. Em memória, `RenderPlan` ganhou o segmento `layers`.

## Schema 5 (CARTA 006)
`schemaVersion` = 5. `Clip.matte`: `null` ou `{enabled, resultId, modelId, pipelineVersion, rangeStartUs, rangeEndUs}`. Migração 4→5: `matte: null`; campos desconhecidos preservados. Resultados e pesos ficam no perfil do aplicativo, fora do projeto e do Git.

## Schema 6 (CARTA 007)
`schemaVersion` = 6. Novos em `Project`: `transcripts`, `captions` e `captionStyle`. Migração 5→6: listas vazias e estilo derivado do formato; campos desconhecidos preservados. Formato completo em `docs/21`.

## Schema 8 (CARTA 008)
`schemaVersion` = 8. Novo em `Project`: `transitions[]` com `{id, kind, durationUs, fromClipId, toClipId}` (sem `trackId`: é a faixa dos clipes). Migração 7→8: lista vazia; campos desconhecidos preservados. Ao abrir, transições malformadas ou que não cabem mais são descartadas e contadas, sem impedir a abertura. Em memória, o `RenderPlan` ganhou camadas `transition` (janela inteira + recorte da fatia) e os segmentos de áudio ganharam `leadSamples` e `fades`. Formato completo em `docs/22`.
