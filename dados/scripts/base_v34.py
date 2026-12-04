"""v34 da base unificada · T-0054 ("HR-V"/"CR-V") + T-0053 (BIE20062 opção a) + T-0048 Lote 1A (+20 linhas VEICULOS).

Aprovação do Alexandre: "T53 a / T54 aprovado / T48-L1 aprovado" (R-20261204-050306-alexandre, 04/12/2026, Manaus).

Mudanças em relação à v33:
- PRODUTOS (9 células em 5 produtos, todos no site):
  - T-0054 (4 células): corrigir "HR V" / "CR V" -> "HR-V" / "CR-V" na APLICACAO de
    JUH70150 (L3167), JUH70170 (L3187), JUH70200 (L3217) e JUH70284 (L3301).
  - T-0053 opção a (5 células em BIE20062, L2329): alinhar como TRASEIRO e ESQUERDO E DIREITO
    (POSICAO = TRASEIRO, DETALHE_CATALOGO = Tras., APLICACAO diant. -> tras.,
    DADOS_ADICIONAIS POSICAO_LADO: Dianteira -> Traseira, OFERECA_JUNTO AMT7126 -> AMT7182);
    mantém LADO, VEICULOS (5 linhas) e REFERENCIAS_CRUZADAS (OEM 54.830.2E.000 sinalizado
    no LOG_CORRECOES para conferência física da peça/embalagem PDX 21.11).
- VEICULOS (+20 linhas novas no fim da aba, 15 produtos do site, 0 removidas, 0 editadas):
  - T-0048 Lote 1A: 1 produto sem linha (JUH70188 — LADA Niva 4x4) + 14 produtos com cobertura parcial
    (BCE3001, KAC11409, POL1608, ROL563644, CL15, CL17, CL25, CL14, BV14, CL18, CL24, POL1655, POL1698, CRU512213),
    todas com ORIGEM='automático', SITUACAO='separado', MOTIVO vazio e ANO_DUVIDA vazio.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
from collections import Counter
from pathlib import Path

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parent))
from base_comum import (BASE, CAB_VEICULOS, RAIZ, aba, acrescentar_leia_me, acrescentar_linhas,  # noqa: E402
                        acrescentar_log, antes_log, comparar, conferir_cabecalho, contar_duvidoso, gerar_site_copia,
                        gravar, limpo, parar, refazer, sem_interno, sha, texto_novo_difere, versao)

TAREFA, DATA = "T-0054 / T-0053 / T-0048-L1A", "04/12/2026"
ANTERIOR, NOVA = 33, 34
AUTORIZACAO_PADRAO = "T53 a / T54 aprovado / T48-L1 aprovado (R-20261204-050306-alexandre)"
SAIDA = RAIZ / "dados" / "T-0048" / f"v{NOVA}"
AD = SAIDA / f"antes_depois_v{NOVA}.xlsx"

CAB_PRODUTOS = ["CODIGO_BAP", "DESCRICAO", "APLICACAO", "REFERENCIAS_CRUZADAS", "DADOS_ADICIONAIS", "PRODUTO",
                "CATEGORIA", "SISTEMA", "FAMILIA", "LINHA", "NO_CATALOGO_DIGITAL", "STATUS_CADASTRO", "POSICAO", "LADO",
                "DETALHE_CATALOGO", "DIFERENCIAL", "ITEM_PARECIDO", "OFERECA_JUNTO"]
COL_P = {c: i + 1 for i, c in enumerate(CAB_PRODUTOS)}
COL_V = {c: i + 1 for i, c in enumerate(CAB_VEICULOS)}
SEPARADO, ORIGEM_TEXTO = "separado", "automático"

# ---------------------------------------------------------------- fontes
F_T54 = "Grafia oficial Honda ('HR-V'/'CR-V'), já padronizada na aba VEICULOS e nos demais produtos da base (T-0054, decisão 120)"
F_T53 = (
    "Convergência de 4 fontes (Fraga T-0040 TRASEIRO + TRW JTSB0163/BLS4620 + Cofap BTC32202 + Nakata N99151; "
    "dianteira já coberta por BIE20030; foto simétrica confirma ESQUERDO E DIREITO). "
    "OEM: 54.830.2E.000 mantido sem alterar na REFERENCIAS_CRUZADAS — sinalizado para conferência física na peça/embalagem (PDX 21.11)"
)
F_T53_OJ = (
    "Alinhamento de eixo com BIE20062 TRASEIRO: AMT7182 é amortecedor traseiro dir./esq. (NO_CATALOGO_DIGITAL = SIM), "
    "substituindo AMT7126 (dianteiro dir.)"
)

# ---------------------------------------------------------------- PRODUTOS (código, linha, coluna, antes, depois, fonte, tarefa)
JUH70150_ANTES = "HONDA CR V 01/17 12/21 Traseiro Direito / Esquerdo Automático 4x4 19 dentes int. / 20 dentes ext."
JUH70170_ANTES = "HONDA HR V 01/16 12/20 Automático 1.8 25 dentes int. / 30 dentes ext."
JUH70200_ANTES = "HONDA CR V 01/2009 12/2011 Manual 2.0 16V 32 dentes int./ 30 dentes ext. Roda Dir / Esq"
JUH70284_ANTES = "HONDA CR V 01/17 12/21 Traseiro Direito / Esquerdo Automático 4x4 19 dentes int. / 23 dentes ext."

BIE_APLIC_ANTES = (
    "Tucson 2005–2015 (diant. Direita ou Esquerda) ; "
    "KIA - Sportage 2.0 L 16V 2004–2019 · Sportage 2.7 L 24V 2004–2011"
)
BIE_APLIC_DEPOIS = BIE_APLIC_ANTES.replace("(diant. Direita ou Esquerda)", "(tras. Direita ou Esquerda)", 1)

BIE_DA_ANTES = (
    "CATEGORIA: BIELETAS | POSICAO_LADO: Dianteira | BIELETA - Rank: 61 | CODIGO DE BARRA: 7898725406176 | "
    "LADO: Direito / Esquerdo | LINHA_ORIGEM: 66 | FONTE: CATALOGO_BAP_AGENTE_PRONTO.xlsx | "
    "CATEGORIA: BIELETA | POSICAO_LADO: Dianteira | BIELETA - Rank: 61 | CODIGO DE BARRA: 7898725406176 | "
    "LADO: Direito / Esquerdo | LINHA_ORIGEM: 66 | FONTE: CATALOGO_BAP_AGENTE_PRONTO.xlsx | "
    "COMPLEMENTO_FRAGA: aplicação do catálogo online BAP (catalogofraga) 13/11/2026"
)
BIE_DA_DEPOIS = BIE_DA_ANTES.replace("POSICAO_LADO: Dianteira", "POSICAO_LADO: Traseira")

BIE_REFS_MANTIDA = (
    "CROSS REFERENCIAS - PDX PN: 21.11, TRW/AXIOS: JTSB0163:009, OEM: 54.830.2E.000, "
    "NAKATA PN: N99151, COFAP PN: BTC32202, TRW PN: JTSB0163, BLS4620, AXIOS PN: 0"
)

PRODUTOS_CELULAS: list[tuple] = [
    # T-0054
    ("JUH70150", 3167, "APLICACAO", JUH70150_ANTES, JUH70150_ANTES.replace("CR V", "CR-V", 1), F_T54, "T-0054"),
    ("JUH70170", 3187, "APLICACAO", JUH70170_ANTES, JUH70170_ANTES.replace("HR V", "HR-V", 1), F_T54, "T-0054"),
    ("JUH70200", 3217, "APLICACAO", JUH70200_ANTES, JUH70200_ANTES.replace("CR V", "CR-V", 1), F_T54, "T-0054"),
    ("JUH70284", 3301, "APLICACAO", JUH70284_ANTES, JUH70284_ANTES.replace("CR V", "CR-V", 1), F_T54, "T-0054"),
    # T-0053 opção a (BIE20062)
    ("BIE20062", 2329, "POSICAO", "DIANTEIRO E TRASEIRO", "TRASEIRO", F_T53, "T-0053a"),
    ("BIE20062", 2329, "DETALHE_CATALOGO", "Tras. esq.", "Tras.", F_T53, "T-0053a"),
    ("BIE20062", 2329, "APLICACAO", BIE_APLIC_ANTES, BIE_APLIC_DEPOIS, F_T53, "T-0053a"),
    ("BIE20062", 2329, "DADOS_ADICIONAIS", BIE_DA_ANTES, BIE_DA_DEPOIS, F_T53, "T-0053a"),
    ("BIE20062", 2329, "OFERECA_JUNTO", "AMT7126", "AMT7182", F_T53_OJ, "T-0053a"),
]

# ---------------------------------------------------------------- VEICULOS NOVAS (T-0048 Lote 1A)
# (código, fab, mod, ver, ini, fim, cil, fonte, tarefa)
NOVAS: list[tuple] = [
    ("JUH70188", "LADA", "Niva", "4x4", 1991, 1996, None,
     "APLICACAO (digitada): 'LADA Niva 4x4 01/91 12/96 Trava no eixo Anel interno Dianteiro...'", "T-0048-L1A"),
    ("BCE3001", "FORD", "Versailles", None, 1991, 1996, "2.0",
     "APLICACAO (digitada): 'FORD - ... Versailles, Royale 2.0 1991–1996 ...'", "T-0048-L1A"),
    ("BCE3001", "CHEVROLET", "Kadett", None, 1996, None, None,
     "APLICACAO (digitada): '... GM - Corsa Sedan, Corsa Pick-up, Kadett 1996>.'", "T-0048-L1A"),
    ("KAC11409", "VOLKSWAGEN", "Up", None, 2014, None, "1.0",
     "APLICACAO (digitada): 'VW - ... Up! 1.0 12V 2014> · Up! 1.0 12V TSI 2014> ...'", "T-0048-L1A"),
    ("POL1608", "FIAT", "500", None, 2008, None, "1.4",
     "APLICACAO (digitada): 'FIAT - 500 1.4 16V 2008> com A/C Motor Fire · 500 1.4 8V 2012> · 500 1.4 16V 2014> Turbo Abarth'", "T-0048-L1A"),
    ("ROL563644", "CHEVROLET", "Joy", None, 2019, 2021, None,
     "APLICACAO (digitada): '... | DETALHE: ... Aplicável em Chevrolet Onix e Prisma G2 (2012–2019), Joy / Joy Plus (2019–2021)...'", "T-0048-L1A"),
    ("CL15", "CHEVROLET", "Zafira", None, 2001, 2012, None,
     "APLICACAO (digitada): '... GM - ... Meriva 2002–2012 · Opala 1989–1992 ; Zafira 2001–2012 ; ...'", "T-0048-L1A"),
    ("CL17", "LEXUS", "ES", "300h", 2015, None, None,
     "APLICACAO (digitada): '... LEXUS - ES 300h 2015> ; ...'", "T-0048-L1A"),
    ("CL25", "LEXUS", "ES", "300h", 2015, None, None,
     "APLICACAO (digitada): '... LEXUS - ES 300h 2015> ; ...'", "T-0048-L1A"),
    ("CL14", "LEXUS", "RX", "450h+ / 550h", 2025, None, None,
     "APLICACAO (digitada): '... LEXUS - RX 450h+ 2025> · RX 550h 2025> ; ...'", "T-0048-L1A"),
    ("BV14", "LEXUS", "RX", "450h+ / 550h", 2025, None, None,
     "APLICACAO (digitada): '... LEXUS - RX 450h+ 2025> · RX 550h 2025> ; ...'", "T-0048-L1A"),
    ("CL18", "LEXUS", "IS", "250h", 2013, 2015, None,
     "APLICACAO (digitada): '... LEXUS - IS 250h 2013–2015 · RX 450h+ 2025> · RX 550h 2025> ; ...'", "T-0048-L1A"),
    ("CL18", "LEXUS", "RX", "450h+ / 550h", 2025, None, None,
     "APLICACAO (digitada): '... LEXUS - IS 250h 2013–2015 · RX 450h+ 2025> · RX 550h 2025> ; ...'", "T-0048-L1A"),
    ("CL24", "LEXUS", "IS", "250h", 2013, 2015, None,
     "APLICACAO (digitada): '... LEXUS - IS 250h 2013–2015 ; ...'", "T-0048-L1A"),
    ("POL1655", "MERCEDES-BENZ", "LK", "1620 · OM366LA", 1996, None, None,
     "APLICACAO (digitada): 'LK1620 1996> OM366LA · ...'", "T-0048-L1A"),
    ("POL1655", "MERCEDES-BENZ", "LO", "610 · OM364LA", 2000, 2002, None,
     "APLICACAO (digitada): '... LO610 2000–2002 OM364LA · ...'", "T-0048-L1A"),
    ("POL1655", "MERCEDES-BENZ", "LO", "814 · OM364A", 1996, 2001, None,
     "APLICACAO (digitada): '... LO814 1996–2001 OM364A · ...'", "T-0048-L1A"),
    ("POL1698", "SCANIA", "124", "R-124 · DC9 / D13", 1998, None, None,
     "APLICACAO (digitada): '... R-124 DC9 · D13 1998> ...'", "T-0048-L1A"),
    ("CRU512213", "MERCEDES-BENZ", "OF", "1113 4x2", 1970, 1979, None,
     "APLICACAO (digitada): 'MB - ... 1113 OF 4x2 (1970–1979) ...'", "T-0048-L1A"),
    ("CRU512213", "MERCEDES-BENZ", "OF", "1115 4x2", 1987, 1991, None,
     "APLICACAO (digitada): '... · 1115 OF 4x2 (1987–1991) ...'", "T-0048-L1A"),
]

CODIGOS_OLHADOS = list(dict.fromkeys(
    [x[0] for x in PRODUTOS_CELULAS] + [x[0] for x in NOVAS]
))


def fmt(v) -> str:
    return "(vazio)" if v in (None, "") else str(v)


def montar(wb, autorizacao: str) -> dict:
    wp, wv = wb["PRODUTOS"], wb["VEICULOS"]
    conferir_cabecalho(wp, CAB_PRODUTOS)
    conferir_cabecalho(wv, CAB_VEICULOS)

    erros, mud_p = [], []
    cel_p = set()

    # 1. Conferir PRODUTOS
    for cod, n, col, antes, depois, fonte, item in PRODUTOS_CELULAS:
        c = COL_P[col]
        hoje = wp.cell(n, c).value
        if limpo(wp.cell(n, 1).value).upper() != cod or hoje != antes or hoje == depois:
            erros.append(f"{cod} PRODUTOS {n} {col}: hoje {hoje!r}, esperado {antes!r}")
            continue
        mud_p.append((cod, "PRODUTOS", n, col, hoje, depois, fonte, item))
        cel_p.add((n, c))

    # 2. Conferir campos preservados de BIE20062 e existencia de AMT7182 no site
    if limpo(wp.cell(2329, COL_P["LADO"]).value) != "ESQUERDO E DIREITO":
        erros.append("BIE20062 LADO não é ESQUERDO E DIREITO")
    if wp.cell(2329, COL_P["REFERENCIAS_CRUZADAS"]).value != BIE_REFS_MANTIDA:
        erros.append("BIE20062 REFERENCIAS_CRUZADAS difere do esperado na v33")
    linhas_p = {limpo(wp.cell(r, 1).value).upper(): r for r in range(2, wp.max_row + 1)}
    r_amt = linhas_p.get("AMT7182")
    if not r_amt or limpo(wp.cell(r_amt, COL_P["NO_CATALOGO_DIGITAL"]).value).upper() != "SIM":
        erros.append("AMT7182 não encontrado ativo no catálogo digital")

    # 3. Conferir que todos os códigos de NOVAS existem na PRODUTOS com NO_CATALOGO_DIGITAL=SIM
    # e que as 20 linhas novas não existem duplicadas na VEICULOS
    existentes_v = set()
    for r in wv.iter_rows(min_row=2, values_only=True):
        existentes_v.add((limpo(r[0]).upper(), limpo(r[1]).upper(), limpo(r[2]).upper(), limpo(r[3]), r[4], r[5]))
    for cod, fab, mod, ver, ini, fim_ano, cil, fonte, item in NOVAS:
        rp = linhas_p.get(cod)
        if not rp or limpo(wp.cell(rp, COL_P["NO_CATALOGO_DIGITAL"]).value).upper() != "SIM":
            erros.append(f"{cod}: não está ativo no catálogo digital")
        chave = (cod, fab.upper(), mod.upper(), limpo(ver), ini, fim_ano)
        if chave in existentes_v:
            erros.append(f"{cod}: linha VEICULOS já existe {chave}")

    parar(erros)

    # Aplicar alterações na PRODUTOS
    for cod, n, col, antes, depois, *_ in PRODUTOS_CELULAS:
        wp.cell(n, COL_P[col]).value = depois

    # Acrescentar 20 linhas novas no fim da VEICULOS
    linhas_novas_v = [
        [cod, fab, mod, ver, ini, fim_ano, ORIGEM_TEXTO, SEPARADO, None, cil, None]
        for cod, fab, mod, ver, ini, fim_ano, cil, *_ in NOVAS
    ]
    feitas_v = acrescentar_linhas(wv, linhas_novas_v)

    # Montar LOG_CORRECOES
    log = []
    for cod, aba_n, n, col, antes, depois, fonte, item in mud_p:
        tipo = "CORRECAO_APLICACAO" if col == "APLICACAO" else "CORRECAO_PRODUTO"
        tarefa_tag = "T-0054" if item == "T-0054" else "T-0053"
        fim = f"Autorização: {autorizacao}. {tarefa_tag} (v{NOVA}), {DATA}"
        log.append([tipo, aba_n, cod, None, f"{aba_n}: linha {n} {col} {antes_log(antes)} -> {antes_log(depois)}. Fonte: {fonte}. {fim}"])

    for cod, fab, mod, ver, ini, fim_ano, cil, fonte, item in NOVAS:
        anos = f"{ini}–{fim_ano}" if fim_ano else f"{ini} em diante"
        fim = f"Autorização: {autorizacao}. T-0048 Lote 1A (v{NOVA}), {DATA}"
        log.append([
            "VEICULO_NOVO", "VEICULOS", cod, None,
            f"VEICULOS: linha nova no fim da aba, {fab} {mod}{' ' + ver if ver else ''} {anos}"
            f"{f' ({cil})' if cil else ''}, ORIGEM '{ORIGEM_TEXTO}', separado. Fonte: {fonte}. {fim}",
        ])

    ult = acrescentar_log(wb, log)
    lg = wb["LOG_CORRECOES"]
    if lg.auto_filter.ref:
        lg.auto_filter.ref = re.sub(r"\d+$", str(lg.max_row), lg.auto_filter.ref)

    leia_n = acrescentar_leia_me(wb, leia_me(autorizacao))

    return {
        "mud_p": mud_p,
        "celulas": {"PRODUTOS": cel_p},
        "feitas_v": feitas_v,
        "ult": ult,
        "leia_n": leia_n,
        "log": log,
    }


def leia_me(autorizacao: str) -> list[tuple]:
    return [
        (f"BASE BAP UNIFICADA v{NOVA} ({DATA})", None),
        ("T-0054, T-0053 (opção a) e T-0048 Lote 1A",
         f"Aprovado pelo Alexandre ({autorizacao}): 9 células na PRODUTOS "
         f"(T-0054: 'HR V'/'CR V' -> 'HR-V'/'CR-V' em JUH70150, JUH70170, JUH70200 e JUH70284; "
         f"T-0053 opção a: BIE20062 alinhado como TRASEIRO e ESQUERDO E DIREITO em POSICAO, DETALHE_CATALOGO, "
         f"APLICACAO, DADOS_ADICIONAIS e OFERECA_JUNTO AMT7126 -> AMT7182, mantendo VEICULOS e OEM 54.830.2E.000 "
         f"sinalizado para conferência física PDX 21.11) e 20 linhas novas 'separado' na VEICULOS "
         f"(T-0048 Lote 1A: 15 produtos do site com veículo e ano literais na APLICACAO, incluindo JUH70188 LADA Niva). "
         f"Detalhes em LOG_CORRECOES."),
        ("Formato", f"Mesmas abas e colunas da v{ANTERIOR}. Antes e depois: dados/T-0048/v{NOVA}/antes_depois_v{NOVA}.xlsx."),
        (None, None),
    ]


def conferir(p: Path, wb, r: dict) -> tuple[list[str], dict, dict]:
    dif = comparar(
        p,
        versao(ANTERIOR),
        r["celulas"],
        r["ult"],
        f"v{ANTERIOR}",
        leia_n=r["leia_n"],
        novas_no_fim={"VEICULOS": len(NOVAS)},
        filtro_log_ate_o_fim=True,
    )
    dif += texto_novo_difere(p, wb, r["ult"], r["leia_n"])
    salva = openpyxl.load_workbook(p)
    # Conferir cada célula gravada na PRODUTOS
    wp = salva["PRODUTOS"]
    for cod, n, col, _, depois, *_ in PRODUTOS_CELULAS:
        c = COL_P[col]
        if wp.cell(n, c).value != depois:
            dif.append(f"PRODUTOS {wp.cell(n, c).coordinate}: valor diferente do gravado")
    # Conferir cada célula das 20 novas linhas na VEICULOS
    wv = salva["VEICULOS"]
    for (n, c), v in r["feitas_v"].items():
        if wv.cell(n, c).value != v:
            dif.append(f"VEICULOS {wv.cell(n, c).coordinate}: valor da linha nova diferente")
    # Conferir contagem de duvidoso (nunca pode subir)
    d0 = contar_duvidoso(openpyxl.load_workbook(versao(ANTERIOR), read_only=True))
    d1 = contar_duvidoso(salva)
    dif += [f"{a}: 'duvidoso' subiu ({d0[a]} -> {d1[a]})" for a in d0 if d1[a] > d0[a]]
    return dif, d0, d1


def efeito_site(antes: dict, depois: dict) -> list[list]:
    saida = []
    for c in CODIGOS_OLHADOS:
        a, d = antes["produtos"].get(c, {}), depois["produtos"].get(c, {})
        for k in ("a", "po", "de", "oj", "x", "ve", "vo"):
            if a.get(k) != d.get(k):
                saida.append([c, k] + [json.dumps(x[k], ensure_ascii=False) if x.get(k) else "(não tem)" for x in (a, d)])
        if not any(x[0] == c for x in saida):
            saida.append([c, "(nada muda no JSON)", "", ""])
    return saida


def gravar_ad(r: dict, site: list[list], autorizacao: str, d0: dict, d1: dict, total: tuple) -> None:
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    n_tipo = Counter(x[0] for x in r["log"])
    resumo = [
        ("Tarefas", TAREFA, ""),
        ("Autorização", autorizacao, ""),
        ("Base de partida", f"v{ANTERIOR} (sha256 {sha(versao(ANTERIOR))})", ""),
        ("Códigos alterados", len(CODIGOS_OLHADOS), ", ".join(CODIGOS_OLHADOS)),
        ("Células trocadas (PRODUTOS)", len(PRODUTOS_CELULAS), "4 T-0054 + 5 T-0053a"),
        ("Linhas novas (VEICULOS)", len(NOVAS), "15 produtos do site (T-0048 Lote 1A)"),
        ("Linhas no LOG_CORRECOES", len(r["log"]), "; ".join(f"{k} {v}" for k, v in sorted(n_tipo.items()))),
        ("Linhas no LEIA-ME", r["leia_n"], ""),
        (f"Células com 'duvidoso', PRODUTOS (v{ANTERIOR} -> v{NOVA})", d0["PRODUTOS"], d1["PRODUTOS"]),
        (f"Células com 'duvidoso', VEICULOS (v{ANTERIOR} -> v{NOVA})", d0["VEICULOS"], d1["VEICULOS"]),
        (f"Produtos no site (gerar_site, v{ANTERIOR} -> v{NOVA})", total[0], total[1]),
    ]
    aba(wb, "RESUMO", ["ITEM", "VALOR / ANTES", "DEPOIS / OBS"], resumo)
    aba(wb, "MUDANCAS", ["CODIGO_BAP", "ABA", f"LINHA (v{ANTERIOR})", "COLUNA", "ANTES", "DEPOIS", "FONTE", "TAREFA"],
        [[cod, a, n, col, fmt(antes), fmt(depois), fonte, item]
         for cod, a, n, col, antes, depois, fonte, item in r["mud_p"]]
        + [[cod, "VEICULOS", "nova (fim da aba)", "(linha nova)", "(não existe)",
            f"{fab} | {mod} | {fmt(ver)} | {ini}–{fmt(fim)} | cil={fmt(cil)} | {ORIGEM_TEXTO} | {SEPARADO}", fonte, item]
           for cod, fab, mod, ver, ini, fim, cil, fonte, item in NOVAS])
    aba(wb, "EFEITO_SITE", ["CODIGO_BAP", "CAMPO DO JSON", f"ANTES (v{ANTERIOR})", f"DEPOIS (v{NOVA})"], site)
    sem_interno(wb)
    SAIDA.mkdir(parents=True, exist_ok=True)
    wb.save(AD)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--autorizacao", default=AUTORIZACAO_PADRAO)
    ap.add_argument("--refazer", action="store_true", help=f"volta base à v{ANTERIOR} do origin/main e grava a v{NOVA}")
    arg = ap.parse_args()
    if arg.refazer:
        refazer(ANTERIOR, NOVA)
    if versao(NOVA).exists():
        raise SystemExit(f"[PARADO] a v{NOVA} já existe em dados/versoes")
    sha_antes = sha(BASE)
    if sha_antes != sha(versao(ANTERIOR)):
        raise SystemExit(f"[PARADO] a base de hoje não é a v{ANTERIOR}")

    wb = openpyxl.load_workbook(BASE)
    r = montar(wb, arg.autorizacao)
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / BASE.name
        wb.save(p)
        dif, d0, d1 = conferir(p, wb, r)
        parar(dif)
        if sha(BASE) != sha_antes:
            parar(["a base mudou durante a montagem"])
        g0 = gerar_site_copia(versao(ANTERIOR), Path(tmp) / f"gs{ANTERIOR}")
        g1 = gerar_site_copia(p, Path(tmp) / f"gs{NOVA}")
        gravar_ad(r, efeito_site(g0, g1), arg.autorizacao, d0, d1, (g0["total"], g1["total"]))
        gravar(p, versao(NOVA))

    print(f"  {AD.relative_to(RAIZ)}")
    print(f"  PRODUTOS: {len(PRODUTOS_CELULAS)} células; VEICULOS: +{len(NOVAS)} linhas; "
          f"LOG_CORRECOES +{len(r['log'])}; LEIA-ME +{r['leia_n']}")
    print(f"  duvidoso {d0} -> {d1}; site {g0['total']} -> {g1['total']}")
    print(f"  sha256 v{ANTERIOR}: {sha_antes} -> v{NOVA}: {sha(BASE)}")


if __name__ == "__main__":
    main()
