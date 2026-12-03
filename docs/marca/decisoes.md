# Decisões de marca do Alexandre

Registro datado (hora de Manaus, UTC−4) de cada decisão de marca do Alexandre. Só entra o que ele aprovou, com a
referência do recado ou da tarefa. As regras que valem estão em `docs/marca/manual.md`.

## 21/11/2026 ~22:50 · T-0022 · resposta às perguntas do PO (fonte: `.coord/tarefas/T-0022.md`, Pedido)

Texto literal da parte de marca: "4) b caso nao tenha, padrao é bap".

| Nº | Decisão |
|---|---|
| 4 b | O botão do canto mostra a logo da empresa de cada cliente, enviada pelo admin no cadastro; **sem logo, a da BAP.** |

## 21/11/2026 ~23:23 · T-0022 · R-20261122-032433-alexandre

Resposta no chat do PO às perguntas do R-20261122-031122-gerente-projetos, com os prints das telas do login.
Texto literal: "1) a  2) a  3) a  4) a  5) a  6) a  7) a  8) a  9) a  10) a". As decisões de marca:

| Nº | Pergunta | Decisão |
|---|---|---|
| 6 a | Moldura da logo do cliente: a) retângulo deitado; b) quadrado ou círculo | **Retângulo deitado.** |
| 7 a | Usuário sem logo: a) logo inteiro da BAP, pequeno; b) só o símbolo "b" no círculo verde | **Logo inteiro da BAP, pequeno.** |
| 8 a | Cores de erro (vermelho `#B42318` e fundo `#FDECEA`), só no site, para erro e botão de desativar | **Aprovadas.** |
| 10 a | Grafia do nome da empresa (pergunta do design-de-marca, levada junto) | **"BAP AUTOPARTS"**, como no `CLAUDE.md`. |

Também aprovadas na mesma resposta, com efeito na marca: **9 a**, o desenho e as telas do login como simulados
(parecer `docs/marca/pareceres/T-0022-simulacao.md`). As outras respostas (1 a 5) são de serviço e de UX.

## 23/11/2026 ~07:20 · R-20261123-112006-alexandre

Resposta no chat do PO às 12 decisões da mensagem do PO.
Texto literal: "1) a  2) a  3) a  4) a  5) a  6) a  7) a  8) c  9) a  10) c  11) a  12) c". As decisões com efeito na marca:

| Nº | Pergunta | Decisão |
|---|---|---|
| 6 a | Etiqueta "BAP AUTOPARTS" ao lado do logo no cabeçalho de Lubrificantes (RD-0428) | **Fica.** RD-0428 fechado como mantido |
| 7 a | Fonte do .pptx de Lubrificantes (MC-0011) | **Fica em Arial.** MC-0011 fechado como mantido |
| 8 c | Tamanho do logo no cabeçalho (MC-0012) | **Continua parado** |
| 11 a | Capa da Linha Moto com "linhas" no lugar de "famílias" (MC-0015) | **Sim, com simulação** (T-0028); entra no manual só depois do "aprovado" da simulação |

Também com efeito na marca: **5 a**, a fase 1 da T-0006 (filtros "Amperagem" e "Partida a frio (CCA)"), com simulação
da tela antes (parecer `docs/marca/pareceres/T-0006-fase1-simulacao.md`), e **9 a**, o Portfólio gerado de novo, com
simulação (T-0028).

## 23/11/2026 ~08:28 · T-0028 · R-20261123-122814-po

Resposta do Alexandre na sessão do PO, passada pelo `po` no R-20261123-122814-po. Texto literal:
"1) a  2) a  3) b  4) a  5) a". As decisões com efeito na marca:

| Nº | Pergunta | Decisão |
|---|---|---|
| 5 a | Simulação da T-0028 (Portfólio pela v27 e capa da Linha Moto) | **Aprovada**, com a variante b e o ajuste das aplicações coladas. Com ela, vale a capa da Linha Moto com "linhas" no lugar de "famílias" (decisão 11 a do R-20261123-112006-alexandre; MC-0015 fechado) |
| 4 a | Datas do Portfólio (2026) | **Ficam nesta tarefa**; a troca para 2027 vai para a fila, com simulação própria |

As outras respostas (1 a e 2 a, a T-0006 fase 1; 3 b, os Rolamentos do Portfólio em Rodagem) são de tela e de
conteúdo; a simulação aprovada da T-0006 está no parecer `docs/marca/pareceres/T-0006-fase1-simulacao.md`.

## 02/12/2026 20h49 · T-0055 · MC-OLEO-06 · aprovação da simulação "Óleo por veículo"

Resposta do Alexandre em 02/12/2026 20h49 (Manaus) após a simulação revisada de "Óleo por veículo" + botão na página
inicial (`R-20261201-114000-alexandre` e `R-20261201-114200-alexandre`).
Texto literal: `"C1 aprovado / C2 publica / C3 pagina propria agora / C4 subir com conferir / C5 autorizo v32"`.

| Nº | Pergunta / Achado | Decisão |
|---|---|---|
| C1 (`MC-OLEO-06`) | Ampliar os tokens de estado `--erro` (`#B42318`) e `--erro-claro` (`#FDECEA`), já aprovados na decisão 8 a, para o selo **"Não"** ("Não indicar") na página **Óleo por veículo** e no bloco da página inicial; manter o selo **"Conferir"** no padrão neutro `.tag` (`var(--fundo)`, `var(--texto)`, contorno `#CFD5D1`) | **Aprovado.** Registrado em `docs/marca/manual.md` (seção *Cores de estado*). |
