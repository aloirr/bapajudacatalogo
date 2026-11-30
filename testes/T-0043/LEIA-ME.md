# T-0043 · teste independente do testes (parado em 30/11/2026, a pedido do gerente)

Candidato testado: web-site/T-0043-busca-hifen @ 63f0fd1e. Controle: origin/main @ b4f7483. Mesmo produtos.json (sha256 af000382…, 4.419 produtos).
O head do candidato passou a acfa0019 (refatoração, listas iguais às do 63f0fd1e, segundo o gerente): **não foi retestado**.

Feito:
- `comparar_busca.cjs` + `resultado.json`: Gol/Golf digitada e estruturada (VW › Gol/Golf, sem ano e 2010), nada entra nem sai, mesma ordem.
  c40 1990, c40, s10, f1000 e pickup: só entram códigos com o veículo escrito com hífen ou espaço; candidato sem hífen = controle com hífen. PASSOU.
- Prints 1366 e 390 px (candidato e controle) em `testes/prints/T-0043/`; 390 px sem rolar de lado.
- `scripts/testar_site.mjs` no controle e no candidato: 31 PASSOU, 0 FALHOU, 7 avisos, saída idêntica.
- `gerar_site.py`: código 0, sem [ERRO]/[PARADO], 4.419 produtos; palavra interna, preço e estoque = 0.

Faltou:
- `testes/t0033_busca_ano.mjs` no controle e no candidato: interrompido antes de terminar (sem resultado).
- Retestar o head acfa0019.
