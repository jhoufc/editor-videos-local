# Instruções ao agente — CLARO Cut

## Identidade e fase

Editor desktop para iniciantes, offline, não destrutivo; objetivo: edição multifaixa e exportação no formato do projeto. Fase: núcleo do MVP e ferramentas essenciais implementados (CARTAs 001–008: multifaixa, lacunas, transformações, faixas, formatos, camadas, exportação, remoção de fundo local experimental, transcrição local, legendas e transições); distribuição por código-fonte no GitHub (D-068), sem instalador obrigatório; projeto GPL-3.0-only (D-086), revisão de dependências e pesos em aberto (P-029, P-034, P-052). Verifique o código; não presuma o relatado.

## Fontes de verdade e ordem de leitura

1. `docs/00-visao-geral.md`
2. `docs/02-escopo-mvp.md`
3. `docs/04-regras-de-negocio.md`
4. `docs/06-arquitetura.md`
5. `docs/09-seguranca-e-riscos.md`
6. `docs/11-criterios-de-aceite.md`
   Consulte também requisitos, dados, integrações, decisões e backlog conforme o módulo.

## Regras inegociáveis

- Não ampliar escopo nem alterar regras sem solicitação e registro em `docs/13-decisoes-e-pendencias.md`.
- Nunca modificar mídia original; salvar edição como metadados.
- Renderer sem acesso direto a Node ou sistema de arquivos; Electron com `contextIsolation: true`, `nodeIntegration: false`, sandbox compatível, CSP e IPC por canais específicos com validação no processo principal.
- Caminhos e argumentos fornecidos pelo usuário devem ser validados; chamar FFmpeg com `spawn` e argumentos separados, nunca interpolar comando de shell.
- Não baixar codecs nem pesos pelo app, nem transmitir arquivos do usuário; manter offline. IA só local, em worker separado.
- Salvar projetos de forma atômica, oferecer tratamento para mídia ausente e impedir exportação parcial apresentada como concluída.
- Não registrar caminhos sensíveis completos, conteúdo de mídia ou segredos em logs.
- Nenhum backend remoto, login, pagamentos, nuvem, banco SQL ou webhooks no MVP.
- Se houver mudança persistente de formato, versionar o schema e criar migração de arquivos de projeto.
- Não apresentar protótipos ou mocks como funções concluídas.

## Stack e organização

Electron main/preload + React/Vite/TypeScript renderer; domínio de timeline puro; FFmpeg/FFprobe encapsulados em adaptador. Testes Vitest e e2e com Playwright Electron quando viável. Empacotamento Windows após validação. FFmpeg pode ser localizado em caminho configurado durante desenvolvimento; distribuição exige revisão de licenças e codecs.

## Fluxo obrigatório

1. Ler documentos, inspecionar repositório e ambiente.
2. Apresentar plano curto, dependências e riscos.
3. Implementar em etapas pequenas com testes.
4. Executar typecheck, lint, testes e build.
5. Atualizar docs e registrar decisões.
6. Entregar resumo com arquivos modificados, validações reais e pendências.

## Pronto significa

Código executável, testes críticos verdes, sem caminhos de IPC genéricos, mídias originais intactas, documentação coerente e limitações declaradas.
