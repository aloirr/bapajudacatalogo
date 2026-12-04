"""v33 da base unificada · T-0037 (Lista A: 11 itens + Rolamentos exclusivos de moto, decisão T37C manter).

Aprovação do Alexandre: "T0037 aprovado / T37C manter" (03/12/2026, Manaus).

Mudanças em relação à v32:
- PRODUTOS (7 células):
  - Item 2a/2b: grafia Versailles / Kadett / Pick-up em BCE3001 (APLICACAO) e BOL40031 (APLICACAO);
  - Item 9a/9b: correção de caixa alta em CXD13090 (APLICACAO) e POL1678 (APLICACAO);
  - Item 12: descolar texto de Nissan Frontier em FCB6266 (APLICACAO);
  - Parte 2 (Grupo A): LINHA 'LEVE E PESADA' -> 'MOTO' em ROL6301-2RS e ROL6301-2RS-C3
    (Grupos B [17] e C [20, decisão T37C manter] mantidos intocados).
- VEICULOS:
  - CELULAS (50 células em 22 linhas):
    - Item 4: CIL8528 L200 e L200 4N15 (limita 2019 + observação 'exc. Mod. 2020 c/ Disco', limpa herdado);
    - Item 5: ROL0015E (10 linhas Fiat + Alfa Romeo 145 recebem CILINDRADA '1.0 / 1.3 / 1.4 / 1.5 / 1.6', limpa herdado);
    - Item 6: CXD13090 (Focus para Motor Duratec exc. 1.6 Sigma, cil 2.0; limpa AA/AA ambíguo em C30 e Focus);
    - Item 7: PIV5002 (7 linhas 1976-2013 recebem VERSAO e CILINDRADA '1.05 / 1.3 / 1.5', limpa herdado);
    - Item 8 (parcial): AMT7063 Mercedes-Benz 712 recebe '(exc. 712C)' na VERSAO.
  - REMOVIDAS (29 linhas):
    - Item 3: 5 linhas espúrias VOLKSWAGEN Polo em LAM2005, LAM2006, LAM2007, LAM2012, LAM2013;
    - Item 4: 1 linha espúria MITSUBISHI Triton 2020- em CIL8528;
    - Item 8: 22 linhas separado de 20 amortecedores com modelos literalmente excluídos (AMT7001..AMT7508);
    - Item 11: 1 linha espúria JAC T5 em LAM2020.
  - NOVAS (2 linhas no fim da VEICULOS):
    - Item 10: TAX10305 PEUGEOT 307 'Após Chassi 10310' 2001-2011;
    - Item 12: FCB6266 NISSAN Frontier 'XE Cabine Simples 4x2 Mec. 140 cv' 2002-2008, cil '2.8'.

Conferência em duas etapas com base_comum.comparar:
(1) etapa 1 contra v32 (PRODUTOS, VEICULOS CELULAS/REMOVIDAS, LOG_CORRECOES, LEIA-ME);
(2) etapa 2 contra etapa 1 (NOVAS no fim da VEICULOS).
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

TAREFA, DATA = "T-0037", "03/12/2026"
ANTERIOR, NOVA = 32, 33
AUTORIZACAO_PADRAO = "T0037 aprovado / T37C manter"
SAIDA = RAIZ / "dados" / "T-0037" / f"v{NOVA}"
AD = SAIDA / f"antes_depois_v{NOVA}.xlsx"

CAB_PRODUTOS = ["CODIGO_BAP", "DESCRICAO", "APLICACAO", "REFERENCIAS_CRUZADAS", "DADOS_ADICIONAIS", "PRODUTO",
                "CATEGORIA", "SISTEMA", "FAMILIA", "LINHA", "NO_CATALOGO_DIGITAL", "STATUS_CADASTRO", "POSICAO", "LADO",
                "DETALHE_CATALOGO", "DIFERENCIAL", "ITEM_PARECIDO", "OFERECA_JUNTO"]
COL_P = {c: i + 1 for i, c in enumerate(CAB_PRODUTOS)}
COL_V = {c: i + 1 for i, c in enumerate(CAB_VEICULOS)}
SEPARADO, DUVIDOSO, ORIGEM_TEXTO = "separado", "duvidoso", "automático"

# ---------------------------------------------------------------- fontes
F_2A = "Revisão ortográfica da APLICACAO (digitada): 'Versailes' -> 'Versailles', 'PIck-up' -> 'Pick-up' e 'Kadet' -> 'Kadett'"
F_2B = "Revisão ortográfica da APLICACAO (digitada): 'MONZA/KADET 1.8-2.0 MOTOR' -> 'Monza / Kadett 1.8–2.0 Motor'"
F_3 = "DESCRICAO/APLICACAO de lâmpada ('1 Polo' / '01 POLO' é polo elétrico, não veículo VW Polo)"
F_4 = "APLICACAO (digitada): 'MITSUBISHI - L200 Triton (exc. Mod. 2020 c/ Disco) · todos os anos aplicáveis'"
F_5 = "APLICACAO (digitada): 'FIAT / ALFA ROMEO - Uno, Mille, Fiorino, Prêmio, Elba, Palio, Siena, Strada, Doblò (s/ ABS), Alfa Romeo 145/146 - 1984 a 2014 - 1.0, 1.3, 1.4, 1.5, 1.6 8V'"
F_6 = "APLICACAO (digitada): 'C30 1.6 /2.0 06 /13 ... FOCUS 09/14 2.0 Motor Duratec (Sistema Eletro Hidráulico) - Não aplica no Focus 1.6 - Motor Sigma'"
F_7 = "APLICACAO (digitada): 'FIAT - 147 / Elba / Fiorino / Oggi / Panorama / Premio / Uno 01/1976–12/2013 · s/ ar · Hidr. / Mec. · Manual · s/ ABS · 1.050 / 1.3 / 1.5 Gas. · Linha Uno e 147'"
F_8 = "APLICACAO (digitada): modelo literalmente excluído por 'Exc.'/'exc.' no texto do próprio produto"
F_8_712 = "APLICACAO (digitada): 'MB - 709 / 710 / 712 · 01/1981-12/2005 · EXC. 712C'"
F_9A = "Padronização de caixa na APLICACAO: 'FOCUS' -> 'Focus' e '(SISTEMA ELETRO HIDRAULICO)' -> '(Sistema Eletro Hidráulico)'"
F_9B = "Padronização de caixa na APLICACAO: 'PICASSO' -> 'Picasso'"
F_10 = "APLICACAO (digitada): '307 2001/2011 (Após Chassi 10310)' complementando as linhas Fraga 2002–2010"
F_11 = "DESCRICAO/APLICACAO de lâmpada ('T5' é formato de soquete, 'W2.1X9.5D' é base; não é veículo JAC T5)"
F_12 = "APLICACAO (texto colado 'NISSANFRONTIERXECABINESIMPLES4X2MEC 2812VTURBO(140') e faixa 2002–2008 / 2.8 confirmada na base (FAR6150, FCB6154, AMT7590, TER5599615)"
F_MOTO = "APLICACAO, DETALHE e VEICULOS exclusivos de motocicletas (Honda CG/Titan/Fan/Bros/Biz/Pop, Yamaha YBR/Factor/Crypton, Suzuki Yes/Burgman); decisão T37C manter para Grupo C"

# ---------------------------------------------------------------- PRODUTOS (código, linha, coluna, antes, depois, fonte, item)
BCE_ANTES = (
    "FORD - Escort, Verona 2.0 1994–1996, Escort 1.6, Escort SW 2000–2002 Escort 1.8 16v 1996–2002, Sedan 1.8 16V 1997>, "
    "Versailes, Royale 2.0 1991–1996, Ka, Fiesta, Courier 1993> ; FIAT - Fiorino 1.3 /1.5 /1.6mpi 1995–2004, "
    "Palio 1.0/1.5/1.6 8V/16V 1996>, Palio Weekend 1.5/1.6 8V/16V, Uno Fire 2000>, Strada 1.5/1.6 8V/16V 1999>, "
    "Siena 1.6 8V/16V 2000> ; VW - Gol 2.0 8V/16V 1994–1996, Gol, Parati, Saveiro .0/1.6/1.8/2.0 Mi 1997>, Kombi 1.6 1997>, "
    "Logus, Pointer 1996>, Polo – todos, Santana/Quantum 2.0 i/Mi 1996> ; RENAULT - R19 1.8 16S/RN/RT 1995> ; "
    "MB - Classe A (A160/190) 1999> ; GM - Corsa Sedan, Corsa PIck-up, Kadet 1996>."
)
BCE_DEPOIS = (
    BCE_ANTES.replace("Versailes", "Versailles")
    .replace("Corsa PIck-up", "Corsa Pick-up")
    .replace("Kadet 1996>", "Kadett 1996>")
)
BOL_ANTES = (
    "MONZA/KADET 1.8-2.0 MOTOR ; GM - Ipanema 1.8 L 8V 1989–1997 · Ipanema 2.0 L 8V 1991–1998 · "
    "Kadett 1.8 L 8V 1989–1997 · Kadett 2.0 L 8V 1989–1998 · Omega 2.0 L 8V 1992–1995 · Suprema 2.0 L 8V 1993–1995"
)
BOL_DEPOIS = BOL_ANTES.replace("MONZA/KADET 1.8-2.0 MOTOR", "Monza / Kadett 1.8–2.0 Motor", 1)
CXD_ANTES = "C30 1.6 /2.0 06 /13; / S40 03/... / V50 03/... / C 70 06/13 / FOCUS 09/14 2.0 Motor Duratec (SISTEMA ELETRO HIDRAULICO) - Não aplica no Focus 1.6 - Motor Sigma"
CXD_DEPOIS = CXD_ANTES.replace("FOCUS 09/14 2.0 Motor Duratec (SISTEMA ELETRO HIDRAULICO)", "Focus 09/14 2.0 Motor Duratec (Sistema Eletro Hidráulico)", 1)
POL_ANTES = "C4 - C5 - C8 - PICASSO 2.0 16V 01/... | 307 - 406 2.0 16V 04/13 (Somente para o motor EW10J4) ; CITROËN - C4 Picasso 2.0 L 16V 2007–2015"
POL_DEPOIS = POL_ANTES.replace("PICASSO", "Picasso", 1)
FCB_ANTES = (
    "NISSANFRONTIERXECABINESIMPLES4X2MEC 2812VTURBO(140 ; GM - Blazer Std Turbo 2.5 L 8V SOHC L4 1997–2002 · "
    "Silverado Conquest 4.2 L 18V SOHC L6 1997> · Silverado Std 4.1 L 12V SOHC L6 1997–2005 ; FORD - Ranger XL C.Cab. "
    "2.5 L 8V SOHC L4 1997–2001 · Ranger XL R.Cab. 4X4 2.5 L 8V SOHC L4 1997–2001 · Ranger XL S.Cab. 2.5 L 8V SOHC L4 "
    "1997–2001 · Ranger XLT C.Cab. 2.5 L 8V SOHC L4 1997–2001 · Ranger XLT R.Cab. 2.5 L 8V SOHC L4 1997–2001 · Ranger "
    "XLT S.Cab. 2.5 L 8V SOHC L4 1997–2001 ; MB - Sprinter Chassi 310 D 2.5 L 8V SOHC L4 1997–2000 ; MB - Sprinter "
    "Chassi 412 Cdi 2.5 L 8V SOHC L4 2000–2003 ; MB - Sprinter Chassi 412 Cdi Windlauf 2.5 L 8V SOHC · L4 2000–2003 ; "
    "MB - Sprinter Furgão 310 D 2.5 L 8V SOHC L4 1997–2000 ; MB - Sprinter Van 310 D 2.5 L 8V SOHC L4 1997>"
)
FCB_DEPOIS = FCB_ANTES.replace(
    "NISSANFRONTIERXECABINESIMPLES4X2MEC 2812VTURBO(140",
    "NISSAN - Frontier XE Cabine Simples 4x2 Mec. 2.8 12V Turbo (140 cv)",
    1,
)

PRODUTOS_CELULAS: list[tuple] = [
    ("BCE3001", 1245, "APLICACAO", BCE_ANTES, BCE_DEPOIS, F_2A, "2a"),
    ("BOL40031", 1299, "APLICACAO", BOL_ANTES, BOL_DEPOIS, F_2B, "2b"),
    ("CXD13090", 76, "APLICACAO", CXD_ANTES, CXD_DEPOIS, F_9A, "9a"),
    ("POL1678", 3765, "APLICACAO", POL_ANTES, POL_DEPOIS, F_9B, "9b"),
    ("FCB6266", 2833, "APLICACAO", FCB_ANTES, FCB_DEPOIS, F_12, "12"),
    ("ROL6301-2RS", 596, "LINHA", "LEVE E PESADA", "MOTO", F_MOTO, "GrupoA"),
    ("ROL6301-2RS-C3", 597, "LINHA", "LEVE E PESADA", "MOTO", F_MOTO, "GrupoA"),
]

# ---------------------------------------------------------------- VEICULOS CELULAS (código, linha, coluna, antes, depois, fonte, item)
HERDADO = "herdado: o ano vem depois de outro modelo da lista"
VEICULOS_CELULAS: list[tuple] = [
    # Item 4 — CIL8528
    ("CIL8528", 16789, "VERSAO", None, "exc. Mod. 2020 c/ Disco", F_4, "4"),
    ("CIL8528", 16789, "ANO_FIM", 2020, 2019, F_4, "4"),
    ("CIL8528", 16789, "ANO_DUVIDA", HERDADO, None, F_4, "4"),
    ("CIL8528", 16795, "VERSAO", "4N15 2.4 L 16V DOHC L4", "4N15 2.4 L 16V DOHC L4 (exc. Mod. 2020 c/ Disco)", F_4, "4"),
    ("CIL8528", 16795, "ANO_FIM", 2020, 2019, F_4, "4"),
    # Item 6 — CXD13090
    ("CXD13090", 781, "ANO_DUVIDA", "AA/AA ambíguo ('06 /13' pode ser mês/ano)", None, F_6, "6"),
    ("CXD13090", 783, "VERSAO", None, "Motor Duratec (exc. 1.6 Motor Sigma)", F_6, "6"),
    ("CXD13090", 783, "CILINDRADA", "1.6 / 2.0", "2.0", F_6, "6"),
    ("CXD13090", 783, "ANO_DUVIDA", "AA/AA ambíguo ('09/14' pode ser mês/ano)", None, F_6, "6"),
    # Item 8 parcial — AMT7063 (Mercedes-Benz 712)
    ("AMT7063", 7303, "VERSAO", "OM 364 A 4.0 L 8V SOHV L4", "OM 364 A 4.0 L 8V SOHV L4 (exc. 712C)", F_8_712, "8"),
]
# Item 5 — ROL0015E (linhas 4515 a 4524)
for _n in range(4515, 4525):
    VEICULOS_CELULAS += [
        ("ROL0015E", _n, "CILINDRADA", None, "1.0 / 1.3 / 1.4 / 1.5 / 1.6", F_5, "5"),
        ("ROL0015E", _n, "ANO_DUVIDA", HERDADO, None, F_5, "5"),
    ]
# Item 7 — PIV5002 (linhas 31104 a 31110)
for _n in range(31104, 31110):
    VEICULOS_CELULAS += [
        ("PIV5002", _n, "VERSAO", None, "s/ ar · Hidr. / Mec. · Manual · s/ ABS · Linha Uno e 147", F_7, "7"),
        ("PIV5002", _n, "CILINDRADA", None, "1.05 / 1.3 / 1.5", F_7, "7"),
        ("PIV5002", _n, "ANO_DUVIDA", HERDADO, None, F_7, "7"),
    ]
VEICULOS_CELULAS += [
    ("PIV5002", 31110, "VERSAO", None, "s/ ar · Hidr. / Mec. · Manual · s/ ABS · Linha Uno e 147", F_7, "7"),
    ("PIV5002", 31110, "CILINDRADA", "1.3 / 1.5", "1.05 / 1.3 / 1.5", F_7, "7"),
]

# ---------------------------------------------------------------- VEICULOS REMOVIDAS (código, linha, esperado, fonte, item)
# esperado = (FABRICANTE, MODELO, VERSAO, ANO_INICIO, ANO_FIM, SITUACAO)
REMOVIDAS: list[tuple] = [
    # Item 3 — Polo espúrio em 5 lâmpadas
    ("LAM2005", 40104, ("VOLKSWAGEN", "Polo", None, None, None, SEPARADO), F_3, "3"),
    ("LAM2006", 40108, ("VOLKSWAGEN", "Polo", None, None, None, SEPARADO), F_3, "3"),
    ("LAM2007", 40112, ("VOLKSWAGEN", "Polo", None, None, None, DUVIDOSO), F_3, "3"),
    ("LAM2012", 40118, ("VOLKSWAGEN", "Polo", None, None, None, SEPARADO), F_3, "3"),
    ("LAM2013", 40121, ("VOLKSWAGEN", "Polo", None, None, None, SEPARADO), F_3, "3"),
    # Item 4 — CIL8528 Triton 2020-
    ("CIL8528", 16790, ("MITSUBISHI", "Triton", None, 2020, None, SEPARADO), F_4, "4"),
    # Item 8 — 20 amortecedores (22 linhas)
    ("AMT7001", 6873, ("FIAT", "Grand Siena", None, 1997, 2016, SEPARADO), F_8, "8"),
    ("AMT7019", 7034, ("RENAULT", "Stepway", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7050", 7240, ("HYUNDAI", "HB20X", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7051", 7248, ("HYUNDAI", "HB20X", None, 2012, 2019, SEPARADO), F_8, "8"),
    ("AMT7051", 7255, ("HYUNDAI", "HB20X", "GAMMA 1.6 L 16V DOHC L4", 2012, 2019, SEPARADO), F_8, "8"),
    ("AMT7051", 7256, ("HYUNDAI", "HB20X", "KAPPA T-GDI 1.0 L 12V DOHC L3", 2016, 2016, SEPARADO), F_8, "8"),
    ("AMT7053", 7262, ("HYUNDAI", "HB20X", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7069", 7325, ("RENAULT", "Stepway", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7092", 7456, ("RENAULT", "Stepway", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7134", 7659, ("MITSUBISHI", "Triton", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7177", 7830, ("RENAULT", "Stepway", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7186", 7866, ("CITROËN", "C3 Picasso", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7194", 7888, ("MITSUBISHI", "Triton", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7197", 7901, ("MITSUBISHI", "Triton", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7214", 7966, ("CITROËN", "C4 Picasso", None, 2007, 2013, SEPARADO), F_8, "8"),
    ("AMT7216", 7973, ("CITROËN", "C3 Picasso", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7233", 8040, ("CITROËN", "C3 Picasso", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7246", 8091, ("CITROËN", "C4 Picasso", None, 2007, 2013, SEPARADO), F_8, "8"),
    ("AMT7251", 8123, ("CITROËN", "C4 Picasso", None, 2007, 2013, SEPARADO), F_8, "8"),
    ("AMT7357", 8494, ("VOLKSWAGEN", "Golf Variant", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7507", 35678, ("CHEVROLET", "Joy", None, None, None, SEPARADO), F_8, "8"),
    ("AMT7508", 35685, ("CHEVROLET", "Joy", None, None, None, SEPARADO), F_8, "8"),
    # Item 11 — LAM2020 JAC T5
    ("LAM2020", 40131, ("JAC", "T5", None, None, None, SEPARADO), F_11, "11"),
]

# ---------------------------------------------------------------- VEICULOS NOVAS (código, fab, mod, ver, ini, fim, cil, fonte, item)
NOVAS: list[tuple] = [
    ("TAX10305", "PEUGEOT", "307", "Após Chassi 10310", 2001, 2011, None, F_10, "10"),
    ("FCB6266", "NISSAN", "Frontier", "XE Cabine Simples 4x2 Mec. 140 cv", 2002, 2008, "2.8", F_12, "12"),
]

# Códigos mantidos intocados na Parte 2 (Grupo B [17] + Grupo C [20], decisão T37C manter)
ROL_MANTIDOS = [
    ("ROL6003-2RS", "LEVE"), ("ROL6003-2RS-C3", "LEVE"), ("ROL6003-2Z", "LEVE"),
    ("ROL6202-2RS", "LEVE"), ("ROL6202-2RS-C3", "LEVE"), ("ROL6202-2Z", "LEVE"), ("ROL6304-2Z", "LEVE"),
    ("ROL6201-2Z", "LEVE E PESADA"), ("ROL6203-2RS", "LEVE E PESADA"), ("ROL6203-2RS-C3", "LEVE E PESADA"),
    ("ROL6203-2Z", "LEVE E PESADA"), ("ROL6204-2RS", "LEVE E PESADA"), ("ROL6204-2RS-C3", "LEVE E PESADA"),
    ("ROL6204-2Z", "LEVE E PESADA"), ("ROL6303-2RS", "LEVE E PESADA"), ("ROL6303-2RS-C3", "LEVE E PESADA"),
    ("ROL6303-2Z", "LEVE E PESADA"),
    # Grupo C (decisão T37C manter)
    ("ROL6000-2RS", "LEVE"), ("ROL6000-2RS-C3", "LEVE"), ("ROL6001", "LEVE"),
    ("ROL6001-2RS", "LEVE"), ("ROL6001-2RS-C3", "LEVE"), ("ROL6005-2RS", "LEVE"),
    ("ROL6005-2RS-C3", "LEVE"), ("ROL6200-2RS", "LEVE"), ("ROL6200-2RS-C3", "LEVE"),
    ("ROL6302-2RS", "LEVE"), ("ROL6302-2RS-C3", "LEVE"), ("ROL6304-2RS", "LEVE"), ("ROL6304-2RS-C3", "LEVE"),
    ("ROL6002-2RS", "LEVE E PESADA"), ("ROL6002-2RS-C3", "LEVE E PESADA"), ("ROL6004-2RS", "LEVE E PESADA"),
    ("ROL6004-2RS-C3", "LEVE E PESADA"), ("ROL6004-2Z", "LEVE E PESADA"),
    ("ROL6201-2RS", "LEVE E PESADA"), ("ROL6201-2RS-C3", "LEVE E PESADA"),
]

CODIGOS_OLHADOS = list(dict.fromkeys(
    [x[0] for x in PRODUTOS_CELULAS]
    + [x[0] for x in VEICULOS_CELULAS]
    + [x[0] for x in REMOVIDAS]
    + [x[0] for x in NOVAS]
))


def fmt(v) -> str:
    return "(vazio)" if v in (None, "") else antes_log(v) if limpo(v).lower() == "duvidoso" else str(v)


def veiculo(r) -> str:
    ini, fim = r[COL_V["ANO_INICIO"] - 1], r[COL_V["ANO_FIM"] - 1]
    ano = f"{ini or '?'}–{fim or '?'}" if ini or fim else "sem ano"
    return " ".join(limpo(x) for x in (r[1], r[2], r[3]) if limpo(x)) + f" {ano}"


def montar(wb, autorizacao: str) -> dict:
    wp, wv = wb["PRODUTOS"], wb["VEICULOS"]
    conferir_cabecalho(wp, CAB_PRODUTOS)
    conferir_cabecalho(wv, CAB_VEICULOS)

    erros, mud_p, mud_v = [], [], []
    cel_p, cel_v = set(), set()

    # 1. Conferir PRODUTOS
    for cod, n, col, antes, depois, fonte, item in PRODUTOS_CELULAS:
        c = COL_P[col]
        hoje = wp.cell(n, c).value
        if limpo(wp.cell(n, 1).value).upper() != cod or hoje != antes or hoje == depois:
            erros.append(f"{cod} PRODUTOS {n} {col}: hoje {hoje!r}, esperado {antes!r}")
            continue
        mud_p.append((cod, "PRODUTOS", n, col, hoje, depois, fonte, item, ""))
        cel_p.add((n, c))

    # 2. Conferir VEICULOS células
    for cod, n, col, antes, depois, fonte, item in VEICULOS_CELULAS:
        c = COL_V[col]
        hoje = wv.cell(n, c).value
        if limpo(wv.cell(n, 1).value).upper() != cod or hoje != antes or hoje == depois:
            erros.append(f"{cod} VEICULOS {n} {col}: hoje {hoje!r}, esperado {antes!r}")
            continue
        mud_v.append((cod, "VEICULOS", n, col, hoje, depois, fonte, item, veiculo([x.value for x in wv[n]])))
        cel_v.add((n, c))

    # 3. Conferir VEICULOS removidas
    for cod, n, esperado, fonte, item in REMOVIDAS:
        r = [x.value for x in wv[n]]
        hoje = tuple(r[COL_V[k] - 1] for k in ("FABRICANTE", "MODELO", "VERSAO", "ANO_INICIO", "ANO_FIM", "SITUACAO"))
        if limpo(r[0]).upper() != cod or hoje != esperado:
            erros.append(f"{cod} VEICULOS {n}: hoje {hoje}, esperado {esperado}")
            continue
        inteira = " | ".join(f"{k}={fmt(v)}" for k, v in zip(CAB_VEICULOS, r))
        mud_v.append((cod, "VEICULOS", n, "(linha inteira)", inteira, "(a linha sai)", fonte, item, veiculo(r)))

    # 4. Conferir rolamentos mantidos (Grupo B + C)
    linhas_p = {limpo(wp.cell(r, 1).value).upper(): r for r in range(2, wp.max_row + 1)}
    for cod, linha_esp in ROL_MANTIDOS:
        rp = linhas_p.get(cod)
        if not rp or limpo(wp.cell(rp, COL_P["LINHA"]).value) != linha_esp:
            erros.append(f"{cod} LINHA mantida: esperado {linha_esp!r}, achado {wp.cell(rp, COL_P['LINHA']).value if rp else None!r}")

    parar(erros)

    # Aplicar alterações em PRODUTOS e VEICULOS
    for cod, n, col, antes, depois, *_ in PRODUTOS_CELULAS:
        wp.cell(n, COL_P[col]).value = depois
    for cod, n, col, antes, depois, *_ in VEICULOS_CELULAS:
        wv.cell(n, COL_V[col]).value = depois

    # Montar LOG_CORRECOES
    fim = f"Autorização: {autorizacao}. {TAREFA} (v{NOVA}), {DATA}"
    log = []
    for cod, aba_n, n, col, antes, depois, fonte, item, _ in mud_p:
        tipo = "CORRECAO_APLICACAO" if col == "APLICACAO" else "CORRECAO_PRODUTO"
        log.append([tipo, aba_n, cod, None, f"{aba_n}: linha {n} {col} {antes_log(antes)} -> {antes_log(depois)}. Fonte: {fonte}. {fim}"])

    por_tipo: dict[tuple, dict] = {}
    for cod, _, n, col, antes, depois, fonte, item, vei in mud_v:
        tipo = "LINHA_REMOVIDA" if col == "(linha inteira)" else "CORRECAO_VEICULO"
        txt = f"sai (conteúdo inteiro: {antes})" if tipo == "LINHA_REMOVIDA" else f"{col} {antes_log(antes)} -> {antes_log(depois)}"
        linha = por_tipo.setdefault((cod, tipo), {}).setdefault((n, vei), {"txt": [], "fonte": []})
        linha["txt"].append(txt)
        linha["fonte"].append(fonte)
    for (cod, tipo), linhas in sorted(por_tipo.items()):
        txts = [x["txt"] for x in linhas.values()]
        comuns = [t for t in txts[0] if len(txts) > 1 and all(t in x for x in txts)]
        quais = ", ".join(f"{n} ({vei})" for n, vei in linhas)
        partes = [f"linhas {quais}: {', '.join(comuns)}"] if comuns else []
        partes += [f"linha {n}{'' if comuns else f' ({vei})'}: {', '.join(t for t in x['txt'] if t not in comuns)}"
                   for (n, vei), x in linhas.items() if any(t not in comuns for t in x["txt"])]
        fontes = dict.fromkeys(f for x in linhas.values() for f in x["fonte"])
        log.append([tipo, "VEICULOS", cod, None, f"VEICULOS: {'; '.join(partes)}. Fonte: {' | '.join(fontes)}. {fim}"])

    for cod, fab, mod, ver, ini, fim_ano, cil, fonte, item in NOVAS:
        anos = f"{ini}–{fim_ano}" if fim_ano else f"{ini} em diante"
        log.append(["VEICULO_NOVO", "VEICULOS", cod, None,
                    f"VEICULOS: linha nova no fim da aba, {fab} {mod}{' ' + ver if ver else ''} {anos}"
                    f"{f' ({cil})' if cil else ''}, ORIGEM '{ORIGEM_TEXTO}', separado. Fonte: {fonte}. {fim}"])

    ult = acrescentar_log(wb, log)
    lg = wb["LOG_CORRECOES"]
    if lg.auto_filter.ref:
        lg.auto_filter.ref = re.sub(r"\d+$", str(lg.max_row), lg.auto_filter.ref)

    leia_n = acrescentar_leia_me(wb, leia_me(autorizacao))

    removidas = sorted(n for _, n, *_ in REMOVIDAS)
    for n in reversed(removidas):
        wv.delete_rows(n)
    if wv.auto_filter.ref:
        wv.auto_filter.ref = re.sub(r"\d+$", str(wv.max_row), wv.auto_filter.ref)

    return {
        "mud": mud_p + mud_v,
        "celulas": {"PRODUTOS": cel_p, "VEICULOS": cel_v},
        "ult": ult,
        "leia_n": leia_n,
        "log": log,
        "removidas": set(removidas),
    }


def novas(wb) -> tuple[list[list], dict]:
    linhas = [[cod, fab, mod, ver, ini, fim, ORIGEM_TEXTO, SEPARADO, None, cil, None]
              for cod, fab, mod, ver, ini, fim, cil, *_ in NOVAS]
    return linhas, acrescentar_linhas(wb["VEICULOS"], linhas)


def leia_me(autorizacao: str) -> list[tuple]:
    n_cel_v = len(VEICULOS_CELULAS)
    n_lin_v = len({(c, n) for c, n, *_ in VEICULOS_CELULAS})
    return [
        (f"BASE BAP UNIFICADA v{NOVA} ({DATA})", None),
        ("Lista A e Rolamentos (T-0037)",
         f"Aprovado pelo Alexandre ({autorizacao}): {len(PRODUTOS_CELULAS)} células na PRODUTOS "
         f"(grafia e caixa em BCE3001, BOL40031, CXD13090, POL1678, FCB6266; LINHA MOTO em ROL6301-2RS e ROL6301-2RS-C3; "
         f"37 rolamentos dos Grupos B e C mantidos), {n_cel_v} células em {n_lin_v} linhas da VEICULOS "
         f"(CIL8528, ROL0015E, CXD13090, PIV5002, AMT7063), {len(REMOVIDAS)} linhas removidas "
         f"(Polo em 5 lâmpadas, JAC T5 em LAM2020, Triton 2020- em CIL8528, 22 linhas de modelos excluídos em 20 amortecedores) "
         f"e {len(NOVAS)} linhas novas (TAX10305 PEUGEOT 307 2001-2011; FCB6266 NISSAN Frontier 2002-2008). "
         f"Detalhes em LOG_CORRECOES."),
        ("Formato", f"Mesmas abas e colunas da v{ANTERIOR}. Antes e depois: dados/T-0037/v{NOVA}/antes_depois_v{NOVA}.xlsx."),
        (None, None),
    ]


def conferir(p1: Path, p2: Path, wb, r: dict, feitas: dict) -> tuple[list[str], dict, dict]:
    dif = comparar(p1, versao(ANTERIOR), r["celulas"], r["ult"], f"v{ANTERIOR}", leia_n=r["leia_n"],
                   removidas={"VEICULOS": r["removidas"]}, filtro_log_ate_o_fim=True)
    dif += texto_novo_difere(p1, wb, r["ult"], r["leia_n"])
    ult2 = openpyxl.load_workbook(p1, read_only=True)["LOG_CORRECOES"].max_row
    dif += comparar(p2, p1, {"VEICULOS": set()}, ult2, "etapa 1", novas_no_fim={"VEICULOS": len(NOVAS)})
    salva = openpyxl.load_workbook(p2)
    dif += [f"VEICULOS {salva['VEICULOS'].cell(n, c).coordinate}: valor da linha nova diferente"
            for (n, c), v in feitas.items() if salva["VEICULOS"].cell(n, c).value != v]
    d0 = contar_duvidoso(openpyxl.load_workbook(versao(ANTERIOR), read_only=True))
    d1 = contar_duvidoso(salva)
    dif += [f"{a}: 'duvidoso' subiu ({d0[a]} -> {d1[a]})" for a in d0 if d1[a] > d0[a]]
    return dif, d0, d1


def efeito_site(antes: dict, depois: dict) -> list[list]:
    saida = []
    for c in CODIGOS_OLHADOS:
        a, d = antes["produtos"].get(c, {}), depois["produtos"].get(c, {})
        for k in ("li", "a", "ve", "vo"):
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
        ("Tarefa", TAREFA, ""),
        ("Autorização", autorizacao, ""),
        ("Base de partida", f"v{ANTERIOR} (sha256 {sha(versao(ANTERIOR))})", ""),
        ("Códigos alterados", len(CODIGOS_OLHADOS), ", ".join(CODIGOS_OLHADOS)),
        ("Células trocadas (PRODUTOS)", len(PRODUTOS_CELULAS), ""),
        ("Células trocadas (VEICULOS)", len(VEICULOS_CELULAS), ""),
        ("Linhas removidas (VEICULOS)", len(REMOVIDAS), ""),
        ("Linhas novas (VEICULOS)", len(NOVAS), ""),
        ("Rolamentos Grupo B + C mantidos", len(ROL_MANTIDOS), "decisão T37C manter"),
        ("Linhas no LOG_CORRECOES", len(r["log"]), "; ".join(f"{k} {v}" for k, v in sorted(n_tipo.items()))),
        ("Linhas no LEIA-ME", r["leia_n"], ""),
        (f"Células com 'duvidoso', PRODUTOS (v{ANTERIOR} -> v{NOVA})", d0["PRODUTOS"], d1["PRODUTOS"]),
        (f"Células com 'duvidoso', VEICULOS (v{ANTERIOR} -> v{NOVA})", d0["VEICULOS"], d1["VEICULOS"]),
        (f"Produtos no site (gerar_site, v{ANTERIOR} -> v{NOVA})", total[0], total[1]),
    ]
    aba(wb, "RESUMO", ["ITEM", "VALOR / ANTES", "DEPOIS / OBS"], resumo)
    aba(wb, "MUDANCAS", ["CODIGO_BAP", "ABA", f"LINHA (v{ANTERIOR})", "COLUNA", "ANTES", "DEPOIS", "FONTE", "ITEM", f"VEICULO (v{ANTERIOR})"],
        [[cod, a, n, col, fmt(antes), fmt(depois), fonte, item, vei]
         for cod, a, n, col, antes, depois, fonte, item, vei in r["mud"]]
        + [[cod, "VEICULOS", "nova (fim da aba)", "(linha nova)", "(não existe)",
            f"{fab} | {mod} | {fmt(ver)} | {ini}–{fmt(fim)} | cil={fmt(cil)} | {ORIGEM_TEXTO} | {SEPARADO}", fonte, item, ""]
           for cod, fab, mod, ver, ini, fim, cil, fonte, item in NOVAS])
    aba(wb, "ROL_MANTIDOS", ["CODIGO_BAP", "LINHA_MANTIDA"], ROL_MANTIDOS)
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
        p1 = Path(tmp) / f"etapa1_{BASE.name}"
        p2 = Path(tmp) / BASE.name
        wb.save(p1)
        _, feitas = novas(wb)
        wb.save(p2)
        dif, d0, d1 = conferir(p1, p2, wb, r, feitas)
        parar(dif)
        if sha(BASE) != sha_antes:
            parar(["a base mudou durante a montagem"])
        g0 = gerar_site_copia(versao(ANTERIOR), Path(tmp) / f"gs{ANTERIOR}")
        g1 = gerar_site_copia(p2, Path(tmp) / f"gs{NOVA}")
        gravar_ad(r, efeito_site(g0, g1), arg.autorizacao, d0, d1, (g0["total"], g1["total"]))
        gravar(p2, versao(NOVA))

    print(f"  {AD.relative_to(RAIZ)}")
    print(f"  PRODUTOS: {len(PRODUTOS_CELULAS)} células; VEICULOS: {len(VEICULOS_CELULAS)} células, "
          f"-{len(REMOVIDAS)} linhas, +{len(NOVAS)} linhas; LOG_CORRECOES +{len(r['log'])}; LEIA-ME +{r['leia_n']}")
    print(f"  duvidoso {d0} -> {d1}; site {g0['total']} -> {g1['total']}")
    print(f"  sha256 v{ANTERIOR}: {sha_antes} -> v{NOVA}: {sha(BASE)}")


if __name__ == "__main__":
    main()
