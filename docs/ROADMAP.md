# Roadmap do catálogo BAP online (20/11/2026)

## Plano até o fim (revisto em 30/11/2026; atualizado em 06/12/2026)
> Revisão RM1 (Alexandre, 30/11/2026, ~15h10: "RM1 sim"). A prioridade do time é o ERP e o FDV; por isso os marcos do catálogo ficam **sem data** e avançam quando o Alexandre pedir. Previsões marcadas como **[estimativa do gerente, 30/11]**.

**Em produção:** site com login (T-0022), **base unificada v36** (`#279`, `#280`, `#281` — saneamento de aplicações/anos reduzindo `vo` para 8 itens), **1.419 produtos com foto real** (`#282`, +6 fotos PMZ; 4.419 produtos ativos no site), faixas de ano fechadas para `AAAA–2026` (v35, `#275`, `#276`), busca com hífen/espaço e todas as palavras (T-0043 decisões 118–119, `#269`, `#270`, `#277`), busca por medida (T-0006 Fases 2–3, `#263`), página Óleo por veículo (T-0055, `#256`, `#257`), treinamentos Onda 2 em `/admin/pdfs` (`#254`, `#261`, `#262`) e histórico por CNPJ + orçamento em PDF + CAT-COMPROU (`#264`, `#267`, `#273`, `#274`).

### Entregues no `main` após RM1 (30/11 a 06/12)
- **T-0047 base v32** (`#252`, `#257`): BIE20014, TER552120, VEL7520, ROL84888 e BIE20062 Tucson 2005–2015.
- **T-0045 PDFs** (`#258`): PDFs da Base v32 no padrão MENOS É MAIS e fotos retocadas.
- **T-0032 Onda 2** (`#254`, `#261`, `#262`): 9 decks + Onboarding e os 5 treinamentos da Onda 2 publicados em `/admin/pdfs`.
- **T-0055** (`#256`, `#257`): página Óleo por veículo com atalho na inicial e regra de marca MC-OLEO-06.
- **Limpar filtros** (`#259`, `#260`): botão unificado limpando carro, placa e nome.
- **T-0006 Fases 2 e 3** (`#263`): busca por medida de pneus, câmaras e rolamentos.
- **T-0037 base v33** (`#265`, `#266`): Lista A (11 itens) + rolamentos exclusivos de moto (Grupo A) na aba VEICULOS e JSON do site regerado.
- **CAT-SIM e CAT-COMPROU** (`#264`, `#267`, `#273`, `#274`): histórico por CNPJ, tag "Você comprou!", orçamento em PDF sem preço/estoque e link público assinado (aguarda configurar `CHAVE_INTERNA` no Render e variáveis no robô da BAP Central — no Backlog do Alexandre).
- **T-0043 (decisões 118–119)** (`#269`, `#270`, fechamento de testes `#277`): busca juntando hífen/espaço e exigindo todas as palavras.
- **Base v34** (`#271`, `#272`): T-0053 (`BIE20062`), T-0054 (`HR-V`/`CR-V`) e T-0048 Lote 1A.
- **Base v35** (`#275`, `#276`): fechamento de todas as faixas de ano abertas (`AAAA+`) para `AAAA–2026` na base e no site.
- **Base v36** (`#279`, `#280`, `#281`): saneamento de aplicações e anos reduzindo produtos com veículo oculto (`vo`) para **8** e fixtures de testes atualizadas.
- **Fotos reais PMZ** (`#282`): +6 fotos reais da BAP elevando para **1.419 produtos com foto** (3.000 restantes no Backlog do Alexandre).

### Marcos em aberto
| Marco | Conteúdo | Previsão | Dependência |
|---|---|---|---|
| T-0032 onda 3 | 5 sistemas restantes dos treinamentos (Motor, Elétrica, Filtração, Rodagem, Acessórios) | sem data | priorização do Alexandre |
| T-0048 | 287 produtos com o veículo só no texto da aplicação, em lotes (Lote 1A concluído na v34) | sem data **[estimativa do gerente, 30/11]** | simulação por lote |
| T-0046 | Nova pesquisa de anos (o que ficou da T-0040) | sem data **[estimativa do gerente, 30/11]** | CSV da sessão local da Fraga |
| Fase 2 | Domínio próprio | sem data | decisão do Alexandre |
| Fase 5 | BAP Ajuda 2.0 como aplicativo | a planejar | catálogo estável |

**Fim do projeto:** busca por medida no ar, base sem produto com veículo só no texto e o BAP Ajuda 2.0 lendo os mesmos dados.

**Pré-requisitos da produção real:** o catálogo já está em produção; cada mudança na base ou na tela segue a regra "Simule" (simulação aprovada antes do PR).

**Fora do plano (backlog):** este repositório não tem documento de backlog; o que não está acima fica no quadro (`.coord/quadro.md`), sem data até o Alexandre priorizar.

## Histórico: fases do roadmap de 20/11/2026

| Fase | Entrega | Situação |
|---|---|---|
| 1 | Site estático com a busca geral, por veículo (montadora, modelo, ano, sistema) e por código ou referência cruzada. A página do produto tem foto, aplicação, referências, ficha técnica e leve também. | **Feito** (20/11) |
| 2 | Publicar no Render: Blueprint do `render.yaml`, depois domínio (ex.: `catalogo.bapautoparts.com.br`) [SUPOSIÇÃO] | Render **feito** (T-0003); domínio a fazer |
| 3 | **Consulta por placa (API PLACAS)** | **Feito** (T-0005, em uso desde 20/11 11:29). Detalhe abaixo. |
| 4 | Fotos que faltam (lista no `site/data/produtos.json`: produtos sem `i`). Busca por medida (pneus, rolamentos, baterias). | A fazer |
| 4b | **Aba Estoque** (interna: admin e quem tem a permissão; ESTOQUE_BAP.xlsx da BAP Central, sem preço para o vendedor) | **Feito** (T-0034, no ar em 24/11 19:27); filtros Categoria, Sistema e Família (T-0035) e recarga diária às 06:00 (T-0036), no ar em 24/11 |
| 5 | BAP Ajuda 2.0 como aplicativo, lendo os mesmos dados deste repositório | Planejar |

## Fase 3 em detalhe: a consulta por placa

1. **Serviço web pequeno** no Render (uma função ou um Web Service):
   - Recebe a placa e chama a API PLACAS com a chave guardada em variável de ambiente (`API_PLACAS_TOKEN`).
   - Devolve montadora, modelo, ano e motor.
   - A chave **nunca** vai para o navegador.
2. **Cache** por placa (24 h), para economizar consultas. Limite de chamadas por IP.
3. No site, o campo **Placa**, ao lado da busca, chama o serviço e preenche a busca por veículo (montadora, modelo e ano).
4. Ligada (T-0005), com a chave cadastrada pelo Alexandre no Render. O que ficou aberto está nas pendências da T-0005.
5. Contador de aberturas (T-0018, v1.1.0): merge às 14:51 (#42), no ar às 14:52; a ligar na home no PR da T-0018.

## Sincronização

- Hoje: a base oficial está no repositório. As mudanças entram por PR com "aprovado", e o Render publica a cada merge. As fotos novas chegam pelo "Upload files" em `fotos-novas/` (T-0012). O `ATUALIZAR_CATALOGO.bat` foi aposentado.
- Depois: rodar todo dia, junto com a sincronização da BAP Central feita pelas assistentes.
