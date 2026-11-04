# PROMPT CARTA — FUNDAÇÃO DO CLARO CUT
## C — CONTEXTO
Você está no repositório do CLARO Cut, editor de vídeo desktop não destrutivo para iniciantes. Fase atual: fundação; não assuma que há código. Leia `CLAUDE.md`, `docs/00-visao-geral.md`, `docs/02-escopo-mvp.md`, `docs/03-requisitos.md`, `docs/04-regras-de-negocio.md`, `docs/06-arquitetura.md`, `docs/09-seguranca-e-riscos.md`, `docs/11-criterios-de-aceite.md` e `docs/13-decisoes-e-pendencias.md`.
## A — AÇÃO ESPERADA
Criar um aplicativo desktop inicial executável com Electron/React/TypeScript e o primeiro fluxo real: criar projeto, escolher um arquivo local, inspecionar metadados por FFprobe, adicioná-lo a uma faixa, salvar e reabrir o JSON. A implementação da edição multifaixa completa e renderização virá em CARTAs posteriores.
## R — REGRAS E RESTRIÇÕES
- Preserve todas as mídias originais; nunca recodifique ou altere fontes nesta etapa.
- Sem conta, servidor, cloud, banco, pagamentos, IA ou telemetria.
- `contextIsolation:true`, `nodeIntegration:false`, sandbox quando compatível, CSP local; preload expõe apenas `openMedia`, `openProject`, `saveProject`, `probeMedia`.
- Main valida formato, caminhos, payload, sender e erros; usar spawn sem shell para FFprobe e timeout.
- Sem mocks apresentados como FFprobe real; se executável indisponível, exibir erro concreto e documentar instalação/configuração.
- JSON versionado; gravação temporária segura. Sem sobrescrever fonte.
- Registre decisões não previstas em `docs/13-decisoes-e-pendencias.md`; não amplie escopo.
## T — TAREFA DETALHADA
1. Inspecione repositório, ferramentas e FFprobe disponíveis; apresente plano breve e riscos.
2. Inicialize package, Vite/React TS, Electron main/preload, lint, formatting, typecheck e scripts dev/build/test.
3. Configure janela com isolamento, política CSP e canais IPC estreitos; crie tipos compartilhados.
4. Implemente tipos e validações puras de Project, MediaAsset, Track e Clip em microssegundos.
5. Implemente criação de projeto 1920x1080 e uma faixa de vídeo.
6. Crie diálogo nativo de mídia; obtenha duração/streams via FFprobe real e valide metadados, com erros.
7. Permita inserir mídia na faixa no tempo zero e mostrar item com duração na UI; preview de arquivo individual apenas se confiável.
8. Implemente salvar/abrir projeto JSON versionado com escrita atômica e detecção de arquivos ausentes.
9. Crie testes unitários de invariantes e serialização, teste de integração com FFprobe quando disponível e teste IPC inválido.
10. Execute typecheck, lint, testes e build; corrija falhas.
11. Atualize docs impactados e reporte arquivos, comandos e resultados reais, limitações e CARTA sugerido para timeline multifaixa.
## A — ACEITE E AVALIAÇÃO
- Aplicativo abre localmente em desenvolvimento.
- Projeto com uma faixa é criado, salvo e reaberto sem perda de IDs nem metadados.
- Mídia válida retorna metadados reais; inválida ou ausente dá erro compreensível.
- Nenhum arquivo fonte se altera.
- Renderer não tem Node e IPC desconhecido é rejeitado.
- Typecheck, lint, testes e build executados com resultados reportados.
- O que não for funcional está declarado como pendência, não simulado como concluído.
