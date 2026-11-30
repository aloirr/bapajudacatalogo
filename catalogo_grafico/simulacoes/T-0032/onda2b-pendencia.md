# T-0032 onda 2b: pacote do candidato inacessível

Registro do `catalogo-grafico`, 30/11/2026 (sessão do `gerente-projetos`).

## Base
- Branch `catalogo-grafico/T-0032-onda2b` @ `4105e7b4a5202ce4928737aee8fbacd2e41ca58d`.
- Arquivos atuais da base:

| Arquivo | sha256 | Páginas |
|---|---|---|
| `catalogo_grafico/entregas/Treinamento_Baterias_BAP_Vendedores.pdf` | `5849bdf33523e5c0c8f88ac043f951d86459276e8740a1f02827701bf2ebd4fb` | 47 |
| `catalogo_grafico/entregas/Treinamento_Baterias_BAP_Vendedores.pptx` | `cd76e416d73294c915549cc9ff891ea2aecc4f89d72da0996b06e238ec701357` | 47 slides |

## O que o candidato deveria conter
Segundo R-20261129-105407, R-20261129-140803 e R-20261129-171337 (`gerente-projetos`) e R-20261129-174954-alexandre:
- commit `f887d862e58030cab4045a1bf2c2b0f1054c829e`, aplicação isolada do pacote original sobre a base;
- oito mudanças só de cor no PPTX de Baterias: seis na p. 14 e duas na p. 23;
- PDF e PPTX regerados; 45 das 47 páginas iguais à base.

Os recados descrevem o pacote, mas não trazem o patch nem dizem quais cores mudaram.

## Por que não foi reaplicado
- O commit `f887d862` não está no GitHub: `git fetch origin f887d862…` responde "not our ref".
- O pacote (ZIP, SHA-256 `3abda84a2daabeeea09cdd642342ea3aa90dd42c323873d47c50b0e1e096ea44`) e a prévia só estão no canal privado citado em R-20261129-110121-gerente-projetos. Esta sessão não tem acesso a ele.
- O gerador existe (`catalogo_grafico/gerador/treinamento_molde.py`, com `corrigir_cores()`, e `gerador/treinamentos/baterias.json`). Mas, sem a prévia, não há como saber quais cores foram aprovadas. Por isso não refizemos as mudanças à mão.

## O que falta para retomar
1. O ZIP original (SHA-256 `3abda84a…ea44`) **ou** um Git bundle incremental com `f887d862` sobre `4105e7b4`, colocado no repositório ou em local que o Claude acesse.
2. A prévia das páginas 14 e 23.

## Como retomar
1. Conferir o SHA-256 do ZIP, ou fazer `git bundle verify` e `git fetch` do bundle.
2. Aplicar o pacote no branch `catalogo-grafico/T-0032-onda2b-candidato`, depois de rodar `git apply --check`.
3. Gerar o PDF ou conferir o que veio no pacote (`PYTHONHASHSEED=0`, dentro de `catalogo_grafico/gerador/`).
4. Comparar as 47 páginas com a base (texto e imagem, PyMuPDF a 150 ppi). Só a p. 14 e a p. 23 podem mudar, e só na cor.
5. Conferir a p. 14 e a p. 23 com a prévia, mostrando o antes e o depois.
6. Seguir para a revisão (`testes`, `designer-ux`, `design-de-marca`, `revisor-codigo`, `corretor-redundancias`).
