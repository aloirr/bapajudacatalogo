# BAP Ajuda · Catálogo BAP: guia do repositório para o Claude Code

Catálogo da **BAP AUTOPARTS**. Tudo é em **português do Brasil**: respostas, recados, commits e docs. Horário: Manaus (UTC−4). As suposições são marcadas como **[SUPOSIÇÃO]**.

## O que mora aqui
- **Catálogo online:** `site/`, servido só com login pelo serviço `servicos/login/` (T-0022) em bapajudacatalogo-login.onrender.com (`render.yaml`); o endereço antigo redireciona para o novo.
  - Dados: `site/data/produtos.json`, gerado por `scripts/gerar_site.py` a partir da base unificada.
- **Base unificada:** `dados/BASE_BAP_UNIFICADA_PRODUTOS_BAP.xlsx` é a fonte única.
  - Aba `PRODUTOS`: CODIGO_BAP, DESCRICAO, APLICACAO, REFERENCIAS_CRUZADAS, DADOS_ADICIONAIS, PRODUTO, CATEGORIA, SISTEMA, FAMILIA, LINHA, NO_CATALOGO_DIGITAL, STATUS_CADASTRO, POSICAO, LADO, DETALHE_CATALOGO, DIFERENCIAL, ITEM_PARECIDO, OFERECA_JUNTO.
  - Versões anteriores: `dados/versoes/`.
- **Catálogo gráfico e digital:** `catalogo_grafico/gerador/` (scripts Python) e as entregas em `catalogo_grafico/entregas/`.
- **Memória:** `docs/legado/` (agente do catálogo no Cowork, histórico e recados). É congelada.

## Regras que não mudam
1. **Sem preço e sem estoque** no site e em qualquer material para cliente.
   - A ficha técnica só usa a lista branca `FICHA` do `gerar_site.py`.
   - A trava `TRAVA` não deixa gravar JSON com dado interno.
   - Nunca afrouxe a trava sem o "autorizo" do Alexandre.
2. **Chaves** (API PLACAS, Google...) nunca vão para o Git, para um doc ou para o chat: só em variável de ambiente.
   - Nunca guardar, digitar ou imprimir senha, chave ou token.
3. **"Simule" quer dizer mostrar antes.** Mudança na base unificada, em layout de página ou em PDF de catálogo: a primeira entrega é a simulação, que vai para aprovação.
4. **A base unificada é dado.** Toda mudança faz três coisas:
   - gera uma nova versão em `dados/versoes/` (v15, v16...);
   - registra na aba `LOG_CORRECOES`;
   - conserva os campos digitados.
5. O BAP Ajuda 2.0 (`aloirr/bapajuda2.0`) **não é mexido daqui**: ele vai ser reformulado como aplicativo.
6. A BAP Central (`aloirr/bapcentral`) só lê a base. Avise o Alexandre quando a base mudar de formato.

## MENOS É MAIS (T-0045)
Pedido do Alexandre, 27/11/2026 (R-20261127-174951-alexandre), literal: "Crie uma regra para todos os agentes de todos os projetos: "MENOS É MAIS" as paginas precisam ficar totalmente preenchidas horizontalmente antes de ir para baixo. e precisam ter tamanhos padrões em todas as paginas, além de seguiram um padrão de mercado, de marca, de redundancia e design."

Vale para o site (todas as telas, no computador e no celular) e para as páginas dos PDFs do catálogo. Tem quatro partes:
1. **Sem excesso:** o conteúdo ocupa a largura útil antes de descer. Nada de coluna estreita com sobra lateral vazia quando há conteúdo para preencher.
2. **Tamanhos padrão:** as mesmas larguras, margens, colunas, tipografia e componentes em todas as páginas.
3. **Padrão de mercado:** catálogo de autopeças, com tabela, grade e cartões como o setor usa. Nenhuma marca de terceiros é copiada.
4. **Padrão de marca, de redundância e de design:** a marca BAP (`docs/marca/`), o `corretor-redundancias` e os tokens do `designer-ux` (`docs/ux/`).
- **Revisão:** o `designer-ux` e o `design-de-marca` reprovam a tela ou a página de PDF que deixe faixa lateral vazia com conteúdo que caberia ali, ou que fuja dos tamanhos padrão.
- Mudança de layout continua indo antes como simulação (regra 3).

### Botões sempre embaixo e juntos
Pedido do Alexandre, 27/11/2026 (R-20261127-175856-alexandre), literal: "botoes sempre embaixo e juntos. fica feio varios botoes e varios lugares. coloque como regra de marca e design"

É regra de marca e de design. Vale para o site e para os botões e links do PDF digital. Regras práticas:
- **Uma barra por bloco:** cada bloco (janela do produto, painel, cartão com ações) tem uma única barra de botões, no rodapé, com os botões juntos.
- **Ações da página:** ficam numa barra no rodapé da página.
- **Fora da barra:** só a busca, os filtros de busca e os links de linha (o código do produto, o "ver mais").
- **Ordem:** ação à esquerda e destrutivo à direita. [SUPOSIÇÃO: o `designer-ux` ajusta a ordem ao padrão de mercado e à marca, e registra em `docs/ux/`.]
- **Revisão:** o `designer-ux` e o `design-de-marca` reprovam a tela com botões espalhados. O `corretor-redundancias` aponta botão repetido em mais de um lugar.

## Time e quadro
- **10 agentes** em `.claude/agents/`; como trabalham: `.coord/README.md`.
  - `gerente-projetos`: conversa com o Alexandre, transforma o pedido em tarefa, divide em passos, chama os agentes, cobra testes e revisão, abre o PR, colhe o "aprovado" das simulações e executa o merge.
  - Donos de pasta: `catalogo-dados` (`dados/`), `catalogo-grafico` (`catalogo_grafico/`), `web-site` (`site/` e `scripts/gerar_site.py`), `integracao-placas` (`servicos/placas/` e `servicos/login/`).
  - Conferência: `testes` (gerar_site, buscas, prints 1366 e 390 px), `designer-ux` (especificação e revisão de UX de tela e PDF; dono de `docs/ux/`), `design-de-marca` (guarda a marca BAP no site e nos PDFs; dono de `docs/marca/`), `revisor-codigo` (revisão independente de cada PR) e `corretor-redundancias` (excesso e repetição em toda rodada, inclusive em documentos, com achados RD-nnnn em `docs/qualidade/redundancias/`).
  - `designer-ux`, `design-de-marca` e `corretor-redundancias` só leem e apontam: cada um escreve só na sua pasta.
- **Quadro:** `.coord/quadro.md`, uma tarefa por arquivo em `.coord/tarefas/T-nnnn.md`.
  - Cada tarefa tem o pedido **literal** do Alexandre, a especificação e os critérios de aceite.
- **Donos:** `.coord/donos.json`. Só o dono mexe na pasta.
  - `.claude/**`, `.coord/donos.json`, `render.yaml`, `.github/**`, `CLAUDE.md`, `AGENTS.md` e `.gitignore` são do **Alexandre**.
- **Caminho:** pedido → `gerente-projetos` → tarefa → donos → `testes` → `designer-ux` e `design-de-marca` (em mudança de tela, PDF, e-mail ou marca) → `revisor-codigo` → `corretor-redundancias` → correções e validação local → PR → merge.
  - **Merge (alinhado em 06/12/2026 ao modelo sem PO separado, igual à BAP Central, ERP e FDV):**
    - **PR comum (sem caminho de governança):** o `gerente-projetos` executa o merge direto depois de conferir o número, o SHA do head (40 caracteres), o CI verde, `verificar` limpo e as revisões LIBERADO;
    - **PR de governança:** só com o recado do **Alexandre** publicado no `bapajudacatalogo-recados` (`recados/gerente-projetos`, autor `alexandre@bapajuda.invalid`, sem `via:`) contendo `"autorizo o merge do PR #N no commit <sha de 40>"`.
  - Todo merge é squash, com `--match-head-commit` / `expectedHeadSha` (40 caracteres) e, no corpo, `Agente: <dono>` e a tarefa `T-nnnn` (R-20261120-131230-alexandre).
  - O guardião confere todo merge (pelo terminal e pela integração do GitHub): o SHA do head (40 caracteres), o CI do PR verde e, quando houver caminho de governança, o recado do Alexandre publicado no `bapajudacatalogo-recados`.
  - As simulações de tela, base e PDF continuam indo ao Alexandre.
  - **"autorizo"** libera, só naquela tarefa, o que a regra trava (ex.: a `TRAVA` ou a `FICHA`).

## Testar antes de entregar
- `py -3 scripts/gerar_site.py` deve rodar sem erro e sem `[PARADO]`.
- Abra o site com `py -3 -m http.server 8000 -d site`.
- Teste a busca geral, a busca por veículo e a busca por código ou referência, no computador e no celular (390 px).
- Ao mudar a tela, entregue os prints.

<!-- SESSOES-E-RECADOS (20/11/2026) -->
## Sessões e recados (igual à BAP Central)
- A variável **`BAP_AGENTE`** do ambiente do claude.ai/code define o papel da sessão (hook `SessionStart` `.claude/hooks/papel-da-sessao.mjs`):
  - **BapAjuda-GP** → `gerente-projetos`: sessão fixa do gerente, que conversa com o Alexandre e chama os outros agentes como subagentes.
  - Sem a variável, a sessão é **restrita**: os guardiões não deixam alterar nada.
- **Modelo (pedido do Alexandre, 24/11/2026):** toda sessão nova (`create_session`) é criada com o **Opus 5.5** (`claude-opus-5-5`) e esforço **médio** (`effort: "medium"`).
- **Recados** ficam no **`aloirr/bapajudacatalogo-recados`**. A sessão abre com **os dois repositórios anexados** (este e o de recados).
  - Leia e grave **só com `node scripts/coord.mjs`** (`caixa`, `pendencias`, `ler`, `fio`, `enviar`, `lido`). Com o clone anexado, ele grava **com git**: `pull --rebase`, commit com o nome do agente (`<agente>@bapajuda.invalid`) e `push origin HEAD:main`, pela integração de GitHub do próprio Claude. Nenhum token entra.
  - **Ponte do gerente-projetos (T-0016d, atualizado 06/12/2026):** só o `gerente-projetos` grava recado de decisão do Alexandre, com `node scripts/coord.mjs enviar --de alexandre --ponte …` (cabeçalho `via: gerente-projetos`, autor `gerente-projetos@bapajuda.invalid`); esse recado nunca vale como autorização de merge.
  - **Nunca grave pela API do GitHub:** o proxy da nuvem bloqueia ("Write access to this GitHub API path is not permitted through this proxy").
  - **Autorizado pelo Alexandre (20/11/2026):** gravar direto no `main` do `bapajudacatalogo-recados`, só em `recados/` e `lidos/`. O código deste repositório continua indo por branch e PR.
- **Donos:** `.coord/donos.json` (a primeira regra que casa manda). Governança (`.claude`, `donos.json`, `coord*.mjs`, `.github`, `render.yaml`, `CLAUDE.md`, `AGENTS.md`, `.gitignore`): merge só com autorização do Alexandre, como em **Merge**, acima.
- Recado do celular: issue com o formulário **Recado** no `aloirr/bapajudacatalogo-recados` (conta domontecristo).
<!-- /SESSOES-E-RECADOS -->

## Graphify (mapa do código, T-0020)
- O mapa fica em `graphify-out/` (fora do Git). Ele é montado no setup do ambiente, só com o código: `GRAPHIFY_BACKEND=none graphify extract . --code-only` e depois `graphify cluster-only .` (sem `GRAPHIFY_BACKEND=none` ele chama um LLM e gasta token: nunca rode sem).
- **Antes de procurar no código**, use o mapa: `graphify query "<pergunta>"`, `graphify path "<A>" "<B>"` ou `graphify explain "<conceito>"`. Abra o arquivo só nas linhas que o mapa apontar. Ponha esta regra no prompt de todo subagente que explora código.
- **Trava (pedido do Alexandre, 24/11/2026):** `Read`, `Grep` e a leitura pelo Bash (`cat`, `sed`, `grep`, `rg`...) em arquivo de código só depois de a sessão rodar `graphify query`, `explain` ou `path` (ou ler `graphify-out/GRAPH_REPORT.md`); arquivo grande só com offset/limit. Não desliga com `BAP_GUARDA=off`. Pastas, extensões e limite: `.claude/hooks/guarda-graphify-lib.mjs`.
- **Depois de mudar código**, rode `graphify update .`.
- PDFs, imagens e docs ficam fora do mapa.

## Tudo Local Antes do GitHub · 13/12/2026

Regra fixa do Alexandre para todos os agentes, inclusive Claude, Codex e Google. As revisões cabem a agentes distintos do autor, mesmo quando o projeto não tiver um perfil com o nome da função.

> Tudo Local Antes do GitHub: desenvolver, rodar banco local (Postgres sem Docker), testes, lint, typecheck, build, coord.mjs verificar, revisões independentes (revisor-codigo, corretor-redundancias e, quando houver tela/PDF/e-mail, designer-ux e design-de-marca) e todas as correções 100% localmente antes de abrir PR. Consolidar tudo do mesmo dono na rodada em 1 único PR limpo e subir ao GitHub somente no final (1 commit/push final por PR já revisado e verde localmente), exclusivamente para o CI final obrigatório (ci-ok/conferir), Guardiões, merge e deploy sob as autorizações vigentes. Não usar o GitHub Actions como ambiente de tentativa e erro.

## Regra fixa de integração contínua · 13/12/2026

Alexandre definiu este padrão para os projetos atuais e novos do ecossistema Macuxi e BAP.

- Medir o tempo total, a fila e as etapas mais lentas antes e depois da mudança. Comparar execuções verdes de escopo equivalente. Registrar os tempos reais e distinguir estimativas.
- Executar etapas independentes em paralelo quando houver ganho. Dividir suítes longas por duração, mantendo testes que compartilham estado no mesmo grupo. Isolar bancos, diretórios e artefatos. Respeitar a memória, a capacidade dos executores e o orçamento.
- Preservar escopo, testes, Guardiões, revisões e aprovações. Comprovar que a divisão cobre cada caso uma única vez, inclusive testes novos. Manter a verificação final obrigatória e bloquear falha, cancelamento ou ausência de qualquer etapa exigida para o escopo.
- Cancelar somente execuções superadas do mesmo PR. Separar chaves de cache por ferramenta e grupo. Não reutilizar credenciais, dados de clientes ou resultados de outra revisão como evidência.
- Manter publicação, migrações e deploy sob as autorizações próprias. Ao iniciar um projeto, incluir estas regras nas instruções do repositório e validar o CI no primeiro PR.
