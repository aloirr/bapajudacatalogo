# T-0032 onda 2b: 8 cores do treinamento de Baterias

Esta simulação substitui a prévia perdida do pacote f887d862, que não foi recuperado. As cores foram refeitas pela regra do `catalogo_grafico/treinamentos/PADRAO_TREINAMENTO.md` (seção 3). As escolhas da p. 23 são as que o Alexandre respondeu em 30/11/2026 ("T32-1 A, pílula continua laranja"; "T32-2 só Baterias agora; outros decks em tarefa nova").

## Origem
- O pacote original (ZIP SHA-256 `3abda84a…ea44`) e o commit f887d862 continuam inacessíveis: o commit não está no GitHub, e o pacote e a prévia só estavam no canal privado.
- Base anterior (`4105e7b4`): PDF `5849bdf3…4fb` e PPTX `cd76e416…357`, com 47 páginas.

## As 8 mudanças

| Página | Texto | Cor antes | Cor depois | Regra |
|---|---|---|---|---|
| 14 | TF · 24 meses | #F28C28 em branco (2,5:1) | #8A3F00 (7,5:1) | laranja nunca é texto sobre fundo claro: sai #8A3F00 |
| 14 | EFB · 24 meses | #F28C28 em #EEF7EF (2,2:1) | #8A3F00 (6,9:1) | idem |
| 14 | LP · 18 meses | #F28C28 em branco (2,5:1) | #8A3F00 (7,5:1) | idem |
| 14 | MX (leve) · 12 meses | #F28C28 em #EEF7EF (2,2:1) | #8A3F00 (6,9:1) | idem |
| 14 | MX…F · 15 meses | #F28C28 em branco (2,5:1) | #8A3F00 (7,5:1) | idem |
| 14 | MX (pesada) · 12 meses | #F28C28 em branco (2,5:1) | #8A3F00 (7,5:1) | idem |
| 23 | 12,3 V a 12,9 V | branco em #59BA61 (2,4:1) | #1E2B22 (6,1:1) | resposta T32-1 A: texto escuro na pílula verde, como na amarela |
| 23 | 13,5 V a 14,5 V | branco em #59BA61 (2,4:1) | #1E2B22 (6,1:1) | idem |

A pílula "Acima de 14,5 V" continua laranja, e o resto da página não muda.

## Como foi feito
- No `gerador/treinamentos/baterias.json`, a chave `"laranja_em_tabela": true` faz o `corrigir_cores()` trocar o laranja da tabela por #8A3F00. A chave existe só nesse JSON, e os outros decks ficam como estão. O slide 23 tem `"cor_texto": {"7": "tx1", "17": "tx1"}`.
- Comando: `PYTHONHASHSEED=0 python treinamento_molde.py baterias`, com o PDF gerado pelo LibreOffice.

## Conferência
- PPTX: só mudam 2 partes. Na p. 14, 6 `accent2` passam a `8A3F00`; na p. 23, 2 `bg1` passam a `tx1`.
- PDF a 150 ppi (PyMuPDF): 45 das 47 páginas são iguais à base pixel a pixel. Só mudam a p. 14 e a p. 23.
- Nas 47 páginas, o texto extraído é igual e cada trecho tem a mesma posição, fonte e corpo.
- Linha Moto e Lubrificantes, regerados com o gerador novo: o sha256 do PPTX é igual ao de `entregas/`.

## Arquivos
- `p14_antes.png` e `p14_depois.png`
- `p23_antes.png` e `p23_depois.png`
