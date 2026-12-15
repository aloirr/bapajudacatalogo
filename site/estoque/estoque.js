/* T-0034 / T-0061 · aba Estoque com paridade 1:1 da pesquisa de Produtos.
   A página não traz dado nenhum: tudo vem de GET /api/estoque (serviço de login), que confere o usuário e já corta as
   colunas (o vendedor nunca recebe custo, preço nem markup). Busca por placa (LGPD): chama o serviço de placas sem cookie
   e guarda a placa só em memória — nunca vai para a URL, localStorage, sessionStorage, console nem para /api/estoque. */
(function () {
  "use strict";
  const { api, bonito } = window.BAP;
  const F = window.BAPForm;
  const LIMITE = 50;
  const PLACAS_URL = "https://bapajudacatalogo-placas.onrender.com/veiculo";
  const PLACAS_TIMEOUT_MS = 75000;
  const PLACAS_ACORDANDO_MS = 5000;
  const PLACA_OK = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;
  const SEM_RASTRO = { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" };
  const MSG_PLACA = {
    400: "Placa inválida. Use o formato ABC1234 ou ABC1D23.",
    404: "Placa não encontrada.",
    429: "Muitas consultas, tente em alguns minutos.",
    outro: "Busca por placa indisponível agora; use a busca por código, descrição ou aplicação.",
  };
  const COMBUSTIVEL = /^(FLEX|TOTALFLEX|TOTAL|GASOLINA|ALCOOL|ÁLCOOL|DIESEL|GNV)$/;
  const VERSAO = /^(?:\d+[.,]\d+|\d+V|MSI|TSI|MPI|MPFI|TFSI|TDI|TURBO|AT|MT|CVT|AUT|MEC|CD|CS|CE|4X4|4X2)$/;
  const MONTADORAS = {
    GM: "CHEVROLET", "GENERAL MOTORS": "CHEVROLET", "CHEVROLET/GM": "CHEVROLET", "GM/CHEVROLET": "CHEVROLET",
    "CHEVROLET / GM": "CHEVROLET", "GM / CHEVROLET": "CHEVROLET", VW: "VOLKSWAGEN", VOLKS: "VOLKSWAGEN",
    MB: "MERCEDES-BENZ", MERCEDES: "MERCEDES-BENZ", "MERCEDES BENZ": "MERCEDES-BENZ", "M.BENZ": "MERCEDES-BENZ",
    "M. BENZ": "MERCEDES-BENZ", MBENZ: "MERCEDES-BENZ", CITROEN: "CITROËN",
    "HYUNDAI / KIA": "HYUNDAI/KIA", "HYUNDAI/KIA MOTORS": "HYUNDAI/KIA", "KIA/HYUNDAI": "HYUNDAI/KIA",
  };
  const GRUPOS_CAT = [
    { k: "linha", rot: "Linha", param: "li" },
    { k: "categoria", rot: "Categoria", param: "ca" },
    { k: "sistema", rot: "Sistema", param: "si" },
    { k: "familia", rot: "Família", param: "fa" },
  ];

  const semAcento = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const norm = (s) => semAcento(s).toUpperCase().replace(/\s+/g, " ").trim();
  const soPlaca = (s) => semAcento(s).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const inteiro = new Intl.NumberFormat("pt-BR");
  const real = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const dec = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt = (n) => inteiro.format(Number(n) || 0);
  const num = (v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
  const classeCampo = (campo) => "est-c-" + String(campo).toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const ehEstoque = (c) => String(c.campo).toLowerCase() === "estoque";

  function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null) continue;
        if (k === "className") node.className = v;
        else if (k === "textContent") node.textContent = v;
        else if (k === "checked") node.checked = !!v;
        else if (k === "disabled") node.disabled = !!v;
        else if (k === "hidden") node.hidden = !!v;
        else node.setAttribute(k, String(v));
      }
    }
    if (children) {
      for (const ch of Array.isArray(children) ? children : [children]) {
        if (ch == null || ch === false) continue;
        node.appendChild(typeof ch === "string" ? document.createTextNode(ch) : ch);
      }
    }
    return node;
  }

  function montadoraDoCatalogo(txt) {
    const s = norm(txt);
    if (MONTADORAS[s]) return MONTADORAS[s];
    const parte = s.split(/\s*\/\s*|\s+-\s+/)[0];
    return MONTADORAS[parte] || parte;
  }

  function nomeDoModelo(txt, montadora) {
    let s = norm(txt);
    if (s.includes("/")) s = s.slice(s.indexOf("/") + 1).trim();
    const mo = norm(montadora);
    if (mo && s.startsWith(mo + " ")) s = s.slice(mo.length + 1);
    const nome = [];
    for (const w of s.split(/[\s-]+/).filter(Boolean)) {
      if (VERSAO.test(w) || COMBUSTIVEL.test(w)) break;
      nome.push(w);
      if (nome.length === 2) break;
    }
    return nome.join(" ");
  }

  function veiculoDaPlaca(v) {
    v = v || {};
    const bruta = norm(v.montadora);
    const montadora = montadoraDoCatalogo(v.montadora);
    const lista = Array.isArray(v.modelo_lista) ? v.modelo_lista : String(v.modelo_lista || "").split(/\s*[;,|]\s*/);
    const limparNome = (x) => {
      let s = norm(x);
      for (const m of [bruta, montadora]) if (m && s.startsWith(m + " ")) s = s.slice(m.length + 1);
      return nomeDoModelo(s, montadora);
    };
    let nomes = [...new Set(lista.map(limparNome).filter(Boolean))];
    if (!nomes.length) nomes = [limparNome(v.modelo)].filter(Boolean);
    const modelo = nomes[0] || "";
    const ano = (String(v.ano || "").match(/\d{4}/) || [""])[0];
    const anoModelo = (String(v.ano_modelo || "").match(/\d{4}/) || [""])[0] || ano;
    let cil = String(v.motor || v.cilindradas || "").trim();
    if (/^\d{3,4}$/.test(cil)) cil = (Number(cil) / 1000).toFixed(1);
    let resto = norm(v.modelo);
    if (resto.includes("/")) resto = resto.slice(resto.indexOf("/") + 1).trim();
    for (const m of [bruta, montadora]) if (m && resto.startsWith(m + " ")) resto = resto.slice(m.length + 1);
    const base = new Set([modelo, ...lista.map((x) => norm(x))].join(" ").split(/\s+/).filter(Boolean));
    const versao = resto.split(/\s+/).filter((w) => w && !base.has(w) && w !== norm(cil) && !/^\d+[.,]\d+$/.test(w) && !COMBUSTIVEL.test(w)).join(" ");
    return {
      vm: montadora,
      vmo: modelo,
      va: anoModelo,
      vmt: /^\d+[.,]\d$/.test(cil) ? cil.replace(",", ".") : "",
      vv: norm(versao),
    };
  }

  async function consultarPlaca(placa) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), PLACAS_TIMEOUT_MS);
    try {
      let r;
      try {
        r = await fetch(PLACAS_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ placa }),
          signal: ctl.signal,
          ...SEM_RASTRO,
        });
      } catch {
        throw Object.assign(new Error("rede"), { status: 503 });
      }
      if (!r.ok) throw Object.assign(new Error("HTTP"), { status: [400, 404, 429].includes(r.status) ? r.status : 503 });
      try { return await r.json(); } catch { throw Object.assign(new Error("json"), { status: 503 }); }
    } finally {
      clearTimeout(t);
    }
  }

  const estado = {
    q: "",
    placaInput: "",
    placaConsultada: "",
    statusPlacaTxt: "",
    consultandoPlaca: false,
    vm: "", vmo: "", va: "", vmt: "", vv: "",
    filial: "",
    comEstoque: false,
    cats: { linha: new Set(), categoria: new Set(), sistema: new Set(), familia: new Set() },
    mvAberto: false,
  };

  let COLS = [], PRINC = [], EXTRAS = [];
  let FILIAIS = [];
  let ULTIMA_RESP = null;
  let LINHAS_ATUAIS = [];
  let MOTIVOS_ATUAIS = [];
  let totalAtual = 0;
  let pedido = 0;
  let placaPedido = 0;
  let erroAtual = null;
  let carregandoIni = true;
  let carregandoMais = false;
  let painelEstado = { aberto: false, focoId: "", scrollTop: 0 };
  let focoRetorno = null;
  let reRenderizando = false;

  const buscaTopoEl = document.getElementById("busca-topo");
  const paginaEl = document.getElementById("est-pagina");
  const posEl = document.getElementById("est-posicao");
  const dataEl = document.getElementById("est-data");
  const horaEl = document.getElementById("est-hora");

  function temFiltroAtivo() {
    return Boolean(
      estado.q.trim() || estado.placaInput.trim() || estado.placaConsultada || estado.statusPlacaTxt ||
      estado.vm || estado.filial || estado.comEstoque ||
      Object.values(estado.cats).some((s) => s.size > 0)
    );
  }

  function contarFiltrosBadge() {
    let n = 0;
    if (estado.filial) n++;
    if (estado.comEstoque) n++;
    for (const g of GRUPOS_CAT) n += estado.cats[g.k].size;
    return n;
  }

  function salvarEstadoPainel(focoId) {
    const dlg = paginaEl.querySelector("dialog.painel-c");
    const corpo = dlg ? dlg.querySelector(".painel-corpo") : null;
    const aberto = Boolean(dlg && dlg.open);
    painelEstado = {
      aberto,
      focoId: focoId || "",
      scrollTop: corpo ? corpo.scrollTop : 0,
    };
    if (!aberto && focoId) {
      focoRetorno = { sel: "#" + focoId, scrollY: window.scrollY };
    }
  }

  function montarQuery(desde) {
    const p = new URLSearchParams({ desde: String(desde), limite: String(LIMITE) });
    if (estado.q.trim()) p.set("q", estado.q.trim());
    if (estado.filial) p.set("filial", estado.filial);
    if (estado.comEstoque) p.set("com_estoque", "1");
    if (estado.vm) p.set("vm", estado.vm);
    if (estado.vmo) p.set("vmo", estado.vmo);
    if (estado.va) p.set("va", estado.va);
    if (estado.vmt) p.set("vmt", estado.vmt);
    if (estado.vv) p.set("vv", estado.vv);
    for (const g of GRUPOS_CAT) {
      for (const v of estado.cats[g.k]) p.append(g.param, v);
    }
    return p;
  }

  function renderCartaoBusca() {
    const isCelCurto = window.matchMedia("(max-width: 640px)").matches;
    const campoQ = el("input", {
      id: "campo-q", name: "q", type: "search", enterkeyhint: "search",
      placeholder: isCelCurto ? "Ex.: gol 2007" : "Ex.: gol 2007 amortecedor, AMT7115, PSL55, 15W40",
      value: estado.q,
    });
    campoQ.value = estado.q;
    const campoPlaca = el("input", {
      id: "campo-placa", type: "text", inputmode: "text", autocapitalize: "characters",
      autocomplete: "off", spellcheck: "false", maxlength: "8", enterkeyhint: "search",
      placeholder: "Ex.: ABC1D23", "aria-describedby": "status-placa", value: estado.placaInput,
    });
    campoPlaca.value = estado.placaInput;
    const statusPlaca = el("p", {
      className: "status-placa", id: "status-placa", role: "status", "aria-live": "polite",
      hidden: !estado.statusPlacaTxt, textContent: estado.statusPlacaTxt,
    });
    const btBuscar = el("button", { type: "submit", className: "bt", textContent: "Buscar", disabled: estado.consultandoPlaca });
    const btLimpar = el("button", {
      type: "button", className: "bt bt-neutro bt-limpar", id: "limpar-filtros",
      textContent: "Limpar filtros", hidden: !temFiltroAtivo(),
    });
    const syncLimpar = () => { btLimpar.hidden = !temFiltroAtivo(); };

    campoQ.addEventListener("input", () => { estado.q = campoQ.value; syncLimpar(); });
    campoPlaca.addEventListener("input", () => {
      campoPlaca.value = soPlaca(campoPlaca.value).slice(0, 7);
      estado.placaInput = campoPlaca.value;
      if (estado.statusPlacaTxt) {
        estado.statusPlacaTxt = "";
        statusPlaca.hidden = true;
        statusPlaca.textContent = "";
      }
      syncLimpar();
    });

    btLimpar.addEventListener("click", () => {
      placaPedido++;
      estado.consultandoPlaca = false;
      estado.q = "";
      estado.placaInput = "";
      estado.placaConsultada = "";
      estado.statusPlacaTxt = "";
      estado.vm = ""; estado.vmo = ""; estado.va = ""; estado.vmt = ""; estado.vv = "";
      estado.filial = "";
      estado.comEstoque = false;
      estado.mvAberto = false;
      estado.cats = { linha: new Set(), categoria: new Set(), sistema: new Set(), familia: new Set() };
      campoQ.value = "";
      campoPlaca.value = "";
      statusPlaca.hidden = true;
      statusPlaca.textContent = "";
      btBuscar.disabled = false;
      syncLimpar();
      carregar(false).then(() => {
        const qEl = document.getElementById("campo-q");
        if (qEl) qEl.focus();
      });
    });

    const form = el("form", { className: "form-busca", autocomplete: "off", role: "search", "aria-label": "Buscar no estoque" }, [
      el("div", { className: "bq-campo bq-q" }, [
        el("label", { className: "campo-rot", for: "campo-q", textContent: "Código, descrição ou aplicação" }),
        campoQ,
      ]),
      el("div", { className: "bq-campo bq-placa" }, [
        el("label", { className: "campo-rot", for: "campo-placa", textContent: "Placa do veículo" }),
        campoPlaca,
        statusPlaca,
      ]),
      el("div", { className: "bq-bt" }, [btBuscar, btLimpar]),
    ]);
    const cartao = el("section", { className: "cartao-busca", "aria-label": "Buscar no estoque" }, [form]);
    if (estado.consultandoPlaca) cartao.setAttribute("aria-busy", "true");

    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (estado.consultandoPlaca) return;
      estado.q = campoQ.value.trim();
      const pl = soPlaca(campoPlaca.value);
      if (!pl) {
        estado.statusPlacaTxt = "";
        statusPlaca.hidden = true;
        statusPlaca.textContent = "";
        syncLimpar();
        carregar(false);
        return;
      }
      if (!PLACA_OK.test(pl)) {
        estado.statusPlacaTxt = MSG_PLACA[400];
        statusPlaca.hidden = false;
        statusPlaca.textContent = estado.statusPlacaTxt;
        syncLimpar();
        campoPlaca.focus();
        return;
      }
      const idPed = ++placaPedido;
      estado.consultandoPlaca = true;
      estado.statusPlacaTxt = "Consultando…";
      btBuscar.disabled = true;
      cartao.setAttribute("aria-busy", "true");
      statusPlaca.hidden = false;
      statusPlaca.textContent = estado.statusPlacaTxt;
      syncLimpar();
      const acordando = setTimeout(() => {
        if (idPed === placaPedido) {
          estado.statusPlacaTxt = "Acordando o serviço, aguarde…";
          statusPlaca.textContent = estado.statusPlacaTxt;
        }
      }, PLACAS_ACORDANDO_MS);
      consultarPlaca(pl).then((v) => {
        if (idPed !== placaPedido) return;
        const ach = veiculoDaPlaca(v);
        if (!ach.vm && !ach.vmo) throw Object.assign(new Error("vazio"), { status: 404 });
        estado.placaConsultada = pl;
        estado.placaInput = "";
        estado.statusPlacaTxt = "";
        estado.vm = ach.vm; estado.vmo = ach.vmo; estado.va = ach.va; estado.vmt = ach.vmt; estado.vv = ach.vv;
        campoPlaca.value = "";
        statusPlaca.hidden = true;
        statusPlaca.textContent = "";
        syncLimpar();
        return carregar(false);
      }).catch((e) => {
        if (idPed !== placaPedido) return;
        estado.statusPlacaTxt = MSG_PLACA[e && e.status] || MSG_PLACA.outro;
        statusPlaca.hidden = false;
        statusPlaca.textContent = estado.statusPlacaTxt;
        syncLimpar();
      }).finally(() => {
        clearTimeout(acordando);
        if (idPed === placaPedido) {
          estado.consultandoPlaca = false;
          btBuscar.disabled = false;
          cartao.removeAttribute("aria-busy");
        }
      });
    });

    buscaTopoEl.replaceChildren(cartao);
  }

  function atualizarBotoesTopo() {
    const btLimpar = document.getElementById("limpar-filtros");
    if (btLimpar) btLimpar.hidden = !temFiltroAtivo();
    const campoQ = document.getElementById("campo-q");
    if (campoQ && document.activeElement !== campoQ && campoQ.value !== estado.q) campoQ.value = estado.q;
  }

  function formatarValor(c, val) {
    if (val === "" || val == null) return el("span", { className: "est-vazio", textContent: "—" });
    const n = num(val);
    if (ehEstoque(c)) {
      return n === 0
        ? el("span", { className: "tag", textContent: "Sem estoque" })
        : el("b", { textContent: Number.isFinite(n) ? fmt(n) : String(val) });
    }
    if (String(c.campo).toLowerCase() === "cod_produto") return el("b", { className: "est-cod", textContent: String(val) });
    if (!Number.isFinite(n)) return document.createTextNode(String(val));
    if (c.tipo === "dinheiro") return document.createTextNode(real.format(n));
    if (c.tipo === "markup") return document.createTextNode(dec.format(n));
    if (c.tipo === "numero") return document.createTextNode(fmt(n));
    return document.createTextNode(String(val));
  }

  function criarLinhaTr(l, motivo) {
    const tr = el("tr");
    const addCel = (c, extra) => {
      const cls = [
        c.tipo && c.tipo !== "texto" ? "est-num" : "",
        extra ? "est-extra" : "",
        classeCampo(c.campo),
      ].filter(Boolean).join(" ");
      const td = el("td", { className: cls, "data-rot": c.rotulo });
      if (String(c.campo).toLowerCase() === "descricao_produto") {
        td.appendChild(el("span", { className: "est-desc-txt", textContent: l[c.campo] == null ? "" : String(l[c.campo]) }));
        if (motivo) td.appendChild(el("span", { className: "est-casou", textContent: motivo }));
      } else {
        td.appendChild(formatarValor(c, l[c.campo]));
      }
      tr.appendChild(td);
    };
    PRINC.forEach((c) => addCel(c, false));
    EXTRAS.forEach((c) => addCel(c, true));
    if (EXTRAS.length) {
      const btMais = el("button", { type: "button", className: "bt est-bt-mais", "aria-expanded": "false", textContent: "+ Detalhes" });
      btMais.addEventListener("click", () => {
        const ab = tr.classList.toggle("aberta");
        btMais.setAttribute("aria-expanded", String(ab));
        btMais.textContent = ab ? "− Menos detalhes" : "+ Detalhes";
      });
      tr.appendChild(el("td", { className: "est-td-mais" }, [btMais]));
    }
    return tr;
  }

  function renderBarraFiltros(d) {
    const barra = el("div", { className: "barra-filtros", role: "group", "aria-label": "Filtros" });
    const fObj = d && d.filtros ? d.filtros : {};
    const comTotal = typeof fObj.com_estoque_total === "number" ? fObj.com_estoque_total : 0;

    // Grupo 1: Estoque (Filial + Somente com estoque)
    const nEst = (estado.filial ? 1 : 0) + (estado.comEstoque ? 1 : 0);
    const grupoEst = el("div", { className: "filtro", "data-k": "est" });
    const btEst = el("button", {
      className: "filtro-bt", type: "button", "aria-expanded": "true", "aria-controls": "filtro-est",
    }, [
      el("span", {}, ["Estoque", nEst ? el("b", { textContent: " (" + nEst + ")" }) : null]),
      el("span", { className: "seta", "aria-hidden": "true", textContent: "▾" }),
    ]);
    const listaEst = el("div", { className: "filtro-lista", id: "filtro-est", role: "group", "aria-label": "Estoque" });
    const selFilial = el("select", { id: "est-filial" });
    selFilial.appendChild(el("option", { value: "", textContent: "Todas as filiais" }));
    for (const f of FILIAIS) {
      const opt = el("option", { value: f.numero, textContent: f.nome ? f.nome + " · " + f.numero : f.numero });
      if (estado.filial === f.numero) opt.selected = true;
      selFilial.appendChild(opt);
    }
    selFilial.value = estado.filial;
    selFilial.addEventListener("change", () => {
      salvarEstadoPainel("est-filial");
      estado.filial = selFilial.value;
      carregar(false);
    });
    const selBloco = el("div", { className: "est-sel-bloco" }, [
      el("label", { for: "est-filial", textContent: "Filial" }),
      selFilial,
    ]);
    const cbCom = el("input", { type: "checkbox", id: "est-com", checked: estado.comEstoque });
    cbCom.addEventListener("change", () => {
      salvarEstadoPainel("est-com");
      estado.comEstoque = cbCom.checked;
      carregar(false);
    });
    const lblCom = el("label", {}, [
      cbCom,
      el("span", { textContent: "Somente com estoque" }),
      el("em", { textContent: fmt(comTotal) }),
    ]);
    listaEst.appendChild(selBloco);
    listaEst.appendChild(lblCom);
    btEst.addEventListener("click", () => {
      const ab = btEst.getAttribute("aria-expanded") === "true";
      listaEst.hidden = ab;
      btEst.setAttribute("aria-expanded", String(!ab));
    });
    grupoEst.appendChild(btEst);
    grupoEst.appendChild(listaEst);
    barra.appendChild(grupoEst);

    // Grupos do Catálogo (Linha, Categoria, Sistema, Família) vindos do universo
    for (const g of GRUPOS_CAT) {
      const itens = Array.isArray(fObj[g.k]) ? fObj[g.k] : [];
      if (!itens.length) continue;
      const box = el("div", { className: "filtro", "data-k": g.param });
      const marcN = estado.cats[g.k].size;
      const listaId = "filtro-" + g.param;
      const bt = el("button", {
        className: "filtro-bt", type: "button", "aria-expanded": "true", "aria-controls": listaId,
      }, [
        el("span", {}, [g.rot, marcN ? el("b", { textContent: " (" + marcN + ")" }) : null]),
        el("span", { className: "seta", "aria-hidden": "true", textContent: "▾" }),
      ]);
      const lista = el("div", { className: "filtro-lista", id: listaId, role: "group", "aria-label": g.rot });
      const opWrap = el("div", { className: "filtro-opcoes-wrap" });
      const opBox = el("div", { className: "filtro-opcoes" });
      itens.forEach((it, idx) => {
        const v = String(it.valor || "");
        const n = Number(it.n) || 0;
        const marc = estado.cats[g.k].has(v);
        const off = !n && !marc;
        const cbId = "est-cat-" + g.param + "-" + idx;
        const cb = el("input", { id: cbId, type: "checkbox", checked: marc, disabled: off, "aria-disabled": off ? "true" : null });
        cb.addEventListener("change", () => {
          salvarEstadoPainel(cbId);
          if (cb.checked) estado.cats[g.k].add(v);
          else estado.cats[g.k].delete(v);
          carregar(false);
        });
        opBox.appendChild(el("label", { className: off ? "off" : "" }, [
          cb,
          el("span", { textContent: bonito(v) }),
          el("em", { textContent: fmt(n) }),
        ]));
      });
      opWrap.appendChild(opBox);
      lista.appendChild(opWrap);
      bt.addEventListener("click", () => {
        const ab = bt.getAttribute("aria-expanded") === "true";
        lista.hidden = ab;
        bt.setAttribute("aria-expanded", String(!ab));
      });
      box.appendChild(bt);
      box.appendChild(lista);
      barra.appendChild(box);
    }
    return barra;
  }

  function renderFaixaVeiculo(d) {
    const isCelCurto = window.matchMedia("(max-width: 640px)").matches;
    const ve = (d && d.veiculos) || { marcas: [], modelos: [], anos: [], motores: [], versoes: [] };
    const mem = estado.placaConsultada;
    const secMv = el("section", { className: "meu-veiculo faixa-modelo" + (estado.mvAberto ? " aberto" : ""), "aria-label": "Veículo" });
    const resumoTxt = [
      estado.vm && bonito(estado.vm),
      estado.vmo && bonito(estado.vmo),
      estado.va,
      estado.vmt,
      estado.vv && bonito(estado.vv, true),
    ].filter(Boolean).join(" ");
    const btAlt = el("button", {
      type: "button", className: "mv-alterar",
      "aria-expanded": String(estado.mvAberto), "aria-controls": "mv-listas",
      textContent: resumoTxt ? "Alterar veículo" : "Escolher veículo",
    });
    btAlt.addEventListener("click", () => {
      estado.mvAberto = !estado.mvAberto;
      focoRetorno = {
        sel: estado.mvAberto ? "#mv-listas select:not([disabled]), .mv-alterar" : ".mv-alterar",
        scrollY: window.scrollY,
      };
      renderPagina();
    });
    const mvResumo = el("div", { className: "mv-resumo" }, [
      resumoTxt ? el("span", { className: "mv-resumo-txt", textContent: resumoTxt }) : null,
      btAlt,
    ]);
    const mvListas = el("div", { className: "mv-listas", id: "mv-listas" });
    const placaBox = el("div", { className: "mv-campo mv-campo-placa" }, [
      el("span", { id: "mv-placa-rot", textContent: "Placa" }),
      mem
        ? el("span", { className: "mv-placa-grande", "aria-labelledby": "mv-placa-rot" }, [
            el("b", { textContent: mem }),
            (() => {
              const bx = el("button", { type: "button", className: "mv-tirar", "aria-label": "Tirar a placa e o veículo", textContent: "✕" });
              bx.addEventListener("click", () => {
                focoRetorno = { sel: '#mv-listas select[data-k="vm"], #campo-placa', scrollY: window.scrollY };
                estado.placaConsultada = "";
                estado.vm = ""; estado.vmo = ""; estado.va = ""; estado.vmt = ""; estado.vv = "";
                carregar(false);
              });
              return bx;
            })(),
          ])
        : el("span", { className: "mv-placa-grande vazia", "aria-labelledby": "mv-placa-rot" }, [
            el("b", { "aria-hidden": "true", textContent: "—" }),
            el("span", { className: "vh", textContent: "nenhuma placa consultada" }),
          ]),
    ]);
    mvListas.appendChild(placaBox);

    const mkSelVei = (k, rot, todosRot, valorAtual, opcoes, ativo, fmtOp) => {
      const lbl = el("label", { className: "mv-campo" }, [el("span", { textContent: rot })]);
      if (mem) {
        const s = el("select", { "data-k": k, className: "travada", disabled: true });
        s.appendChild(el("option", { textContent: valorAtual ? fmtOp(valorAtual) : "—" }));
        lbl.appendChild(s);
        return lbl;
      }
      const listaOp = Array.isArray(opcoes) ? opcoes : [];
      const s = el("select", { "data-k": k, disabled: !(ativo && (listaOp.length || valorAtual)) });
      s.appendChild(el("option", { value: "", textContent: todosRot }));
      let temAtual = false;
      if (ativo) {
        for (const it of listaOp) {
          const val = String(it.valor || "");
          const txt = fmtOp(val) + (it.n > 0 ? " (" + fmt(it.n) + ")" : "");
          const o = el("option", { value: val, textContent: txt });
          if (norm(val) === norm(valorAtual) || (it.chave && norm(it.chave) === norm(valorAtual))) {
            o.selected = true;
            temAtual = true;
          }
          s.appendChild(o);
        }
        if (valorAtual && !temAtual) {
          const o = el("option", { value: valorAtual, textContent: fmtOp(valorAtual) });
          o.selected = true;
          s.appendChild(o);
        }
      }
      s.addEventListener("change", () => {
        focoRetorno = { sel: '#mv-listas select[data-k="' + k + '"]', scrollY: window.scrollY };
        if (k === "vm") { estado.vm = s.value; estado.vmo = ""; estado.va = ""; estado.vmt = ""; estado.vv = ""; }
        else if (k === "vmo") { estado.vmo = s.value; estado.va = ""; estado.vmt = ""; estado.vv = ""; }
        else if (k === "va") { estado.va = s.value; estado.vmt = ""; estado.vv = ""; }
        else if (k === "vmt") { estado.vmt = s.value; estado.vv = ""; }
        else if (k === "vv") { estado.vv = s.value; }
        carregar(false);
      });
      lbl.appendChild(s);
      return lbl;
    };

    mvListas.appendChild(mkSelVei("vm", "Marca", isCelCurto ? "Todas" : "Todas as marcas", estado.vm, ve.marcas, true, bonito));
    mvListas.appendChild(mkSelVei("vmo", "Modelo", isCelCurto ? "Todos" : "Todos os modelos", estado.vmo, ve.modelos, !!estado.vm, bonito));
    mvListas.appendChild(mkSelVei("va", "Ano", isCelCurto ? "Todos" : "Todos os anos", estado.va, ve.anos, !!estado.vmo, (x) => x));
    mvListas.appendChild(mkSelVei("vmt", "Motor", isCelCurto ? "Todos" : "Todos os motores", estado.vmt, ve.motores, !!estado.va, (x) => x));
    mvListas.appendChild(mkSelVei("vv", "Versão", isCelCurto ? "Todas" : "Todas as versões", estado.vv, ve.versoes, !!estado.va, (x) => bonito(x, true)));

    if (estado.mvAberto) { secMv.appendChild(mvResumo); secMv.appendChild(mvListas); }
    else { secMv.appendChild(mvListas); secMv.appendChild(mvResumo); }
    return secMv;
  }

  function renderEtiquetas() {
    const wrap = el("div", { className: "etiquetas", role: "group", "aria-label": "Filtros da pesquisa" });
    const itens = [];
    if (estado.q.trim()) itens.push({ txt: "“" + estado.q.trim() + "”", fn: () => { estado.q = ""; } });
    if (estado.filial) {
      const f = FILIAIS.find((x) => x.numero === estado.filial);
      itens.push({ txt: "Filial: " + (f && f.nome ? f.nome + " · " + f.numero : estado.filial), fn: () => { estado.filial = ""; } });
    }
    if (estado.comEstoque) itens.push({ txt: "Somente com estoque", fn: () => { estado.comEstoque = false; } });
    for (const g of GRUPOS_CAT) {
      for (const v of estado.cats[g.k]) {
        itens.push({ txt: g.rot + ": " + bonito(v), fn: () => { estado.cats[g.k].delete(v); } });
      }
    }
    if (!itens.length) {
      wrap.hidden = true;
      return wrap;
    }
    for (const it of itens) {
      const bx = el("button", { type: "button", "aria-label": "Tirar " + it.txt, textContent: "✕" });
      bx.addEventListener("click", () => {
        focoRetorno = { sel: ".etiquetas .etq button, #campo-q", scrollY: window.scrollY };
        it.fn();
        carregar(false);
      });
      wrap.appendChild(el("span", { className: "etq" }, [el("span", { textContent: it.txt }), bx]));
    }
    return wrap;
  }

  function atualizarDicasRolagem(raiz) {
    for (const wrap of raiz.querySelectorAll(".filtro-opcoes-wrap")) {
      const box = wrap.querySelector(".filtro-opcoes");
      if (!box) continue;
      const sync = () => {
        wrap.classList.toggle("tem-mais", box.scrollHeight > box.clientHeight + 2 && box.scrollTop + box.clientHeight < box.scrollHeight - 2);
      };
      sync();
      box.addEventListener("scroll", sync, { passive: true });
    }
  }

  function renderPagina() {
    atualizarBotoesTopo();
    reRenderizando = true;
    paginaEl.replaceChildren();
    reRenderizando = false;

    if (erroAtual) {
      const padrao = "Não foi possível carregar o estoque.";
      const msg = erroAtual.status === 404 || erroAtual.status === 503 ? F.erroDe(erroAtual, padrao) : padrao;
      const caixaHost = el("div");
      const btTentar = el("button", { type: "button", className: "bt", id: "est-tentar", textContent: "Tentar de novo" });
      btTentar.addEventListener("click", () => carregar(false));
      paginaEl.appendChild(el("div", { className: "est-erro" }, [caixaHost, btTentar]));
      F.caixa(caixaHost, "erro", F.frase(msg));
      return;
    }

    if (carregandoIni && !ULTIMA_RESP) {
      paginaEl.appendChild(el("div", { className: "carregando est-lista-carregando", textContent: "Carregando o estoque…" }));
      return;
    }

    const d = ULTIMA_RESP;
    const isCel = window.matchMedia("(max-width: 900px)").matches;
    paginaEl.appendChild(renderFaixaVeiculo(d));
    paginaEl.appendChild(renderEtiquetas());

    const barra = renderBarraFiltros(d);
    const grade = el("div", { className: "res-grade" });
    const conteudo = el("div", { className: "res-conteudo" });

    const nBadge = contarFiltrosBadge();
    const resTopo = el("div", { className: "res-topo" }, [
      el("h2", { textContent: temFiltroAtivo() ? "Resultados" : "Todos os itens" }),
    ]);

    let dlgPainel = null;
    if (isCel) {
      const btFiltrar = el("button", {
        type: "button", className: "bt bt-claro bt-mini bt-filtrar", id: "bt-filtrar-cel",
        "aria-haspopup": "dialog", textContent: "Filtrar" + (nBadge ? " (" + nBadge + ")" : ""),
      });
      const fecharPainel = () => {
        painelEstado = { aberto: false, focoId: "", scrollTop: 0 };
        if (dlgPainel && dlgPainel.open) dlgPainel.close();
        btFiltrar.focus({ preventScroll: true });
      };
      dlgPainel = el("dialog", { className: "painel-c", "aria-labelledby": "painel-c-tit" }, [
        el("div", { className: "painel-cab" }, [
          el("b", { id: "painel-c-tit", tabindex: "-1", textContent: "Filtrar" }),
          (() => {
            const x = el("button", { type: "button", className: "painel-x", "aria-label": "Fechar", textContent: "✕" });
            x.addEventListener("click", fecharPainel);
            return x;
          })(),
        ]),
        el("div", { className: "painel-corpo" }, [barra]),
        el("div", { className: "painel-pe" }, [
          (() => {
            const ok = el("button", {
              type: "button", className: "bt painel-ok",
              textContent: "Ver " + fmt(totalAtual) + (totalAtual === 1 ? " item" : " itens"),
            });
            ok.addEventListener("click", fecharPainel);
            return ok;
          })(),
        ]),
      ]);
      dlgPainel.addEventListener("click", (ev) => { if (ev.target === dlgPainel) fecharPainel(); });
      dlgPainel.addEventListener("cancel", (ev) => {
        ev.preventDefault();
        fecharPainel();
      });
      dlgPainel.addEventListener("close", () => {
        if (!reRenderizando) {
          painelEstado = { aberto: false, focoId: "", scrollTop: 0 };
          btFiltrar.focus({ preventScroll: true });
        }
      });
      btFiltrar.addEventListener("click", (ev) => {
        if (!dlgPainel.open) {
          painelEstado = { aberto: true, focoId: ev.detail === 0 ? "" : "painel-c-tit", scrollTop: 0 };
          dlgPainel.showModal();
          atualizarDicasRolagem(dlgPainel);
          if (ev.detail > 0) document.getElementById("painel-c-tit")?.focus({ preventScroll: true });
        }
      });
      resTopo.appendChild(btFiltrar);
      paginaEl.appendChild(dlgPainel);
    } else {
      grade.appendChild(el("aside", { className: "lado-filtros", "aria-label": "Filtros" }, [
        el("p", { className: "lado-sub", textContent: "Filtros" }),
        barra,
      ]));
    }

    resTopo.appendChild(el("span", {
      className: "total", id: "est-total", "aria-live": "polite",
      textContent: totalAtual ? fmt(LINHAS_ATUAIS.length) + " de " + fmt(totalAtual) : "",
    }));
    conteudo.appendChild(resTopo);

    if (carregandoIni) {
      conteudo.appendChild(el("div", { className: "carregando est-lista-carregando", textContent: "Carregando o estoque…" }));
    } else if (!LINHAS_ATUAIS.length) {
      const fAtual = estado.filial ? FILIAIS.find((x) => x.numero === estado.filial) : null;
      const onde = fAtual ? (fAtual.nome || fAtual.numero) : estado.filial;
      const msg = estado.q.trim()
        ? "Nada encontrado para “" + estado.q.trim() + "”" + (onde ? " em " + onde : "") + "."
        : "Nenhum item encontrado com os filtros escolhidos.";
      conteudo.appendChild(el("div", { className: "est-aviso-vazio" }, [
        el("b", { textContent: msg }),
        el("p", { textContent: "Confira o código, a referência ou limpe um dos filtros selecionados." }),
      ]));
    } else {
      const tabela = el("table", { className: "us est" }, [
        el("caption", { className: "vh", textContent: "Estoque" }),
      ]);
      const theadTr = el("tr");
      for (const c of COLS) {
        theadTr.appendChild(el("th", {
          scope: "col",
          className: c.tipo && c.tipo !== "texto" ? "est-num" : "",
          textContent: c.rotulo,
        }));
      }
      tabela.appendChild(el("thead", {}, [theadTr]));
      const tbody = el("tbody");
      LINHAS_ATUAIS.forEach((l, i) => tbody.appendChild(criarLinhaTr(l, MOTIVOS_ATUAIS[i] || "")));
      tabela.appendChild(tbody);
      conteudo.appendChild(el("div", { className: "est-rolar", tabindex: "0", role: "region", "aria-label": "Tabela de estoque" }, [tabela]));

      if (LINHAS_ATUAIS.length < totalAtual) {
        const faltam = Math.min(LIMITE, Math.max(0, totalAtual - LINHAS_ATUAIS.length));
        const btMais = el("button", {
          type: "button", className: "bt bt-claro", id: "est-mais-bt",
          disabled: carregandoMais,
          textContent: carregandoMais ? "Carregando…" : "Mostrar mais " + fmt(faltam),
        });
        btMais.addEventListener("click", () => carregar(true));
        conteudo.appendChild(el("div", { className: "est-mais", id: "est-mais" }, [btMais]));
      }
    }

    grade.appendChild(conteudo);
    paginaEl.appendChild(grade);
    atualizarDicasRolagem(paginaEl);

    if (dlgPainel && painelEstado.aberto) {
      if (!dlgPainel.open) dlgPainel.showModal();
      atualizarDicasRolagem(dlgPainel);
      const corpo = dlgPainel.querySelector(".painel-corpo");
      if (corpo && painelEstado.scrollTop) corpo.scrollTop = painelEstado.scrollTop;
      const alvoFoco = painelEstado.focoId
        ? document.getElementById(painelEstado.focoId)
        : document.getElementById("painel-c-tit");
      if (alvoFoco) alvoFoco.focus({ preventScroll: true });
    } else if (focoRetorno) {
      const { sel, scrollY } = focoRetorno;
      focoRetorno = null;
      if (typeof scrollY === "number" && scrollY > 0) window.scrollTo(0, scrollY);
      const alvo = document.querySelector(sel);
      if (alvo && !alvo.disabled) alvo.focus({ preventScroll: true });
    }
  }

  function atualizarPosicao(p) {
    if (!p || !p.data) return;
    dataEl.textContent = p.data;
    horaEl.textContent = p.hora || "";
    posEl.hidden = false;
  }

  function atualizarColunas(cols) {
    COLS = Array.isArray(cols) ? cols.filter((c) => c && c.campo) : [];
    const i = COLS.findIndex(ehEstoque);
    PRINC = i < 0 ? COLS : COLS.slice(0, i + 1);
    EXTRAS = i < 0 ? [] : COLS.slice(i + 1);
    document.body.classList.toggle("est-larga", COLS.length > 8);
  }

  async function carregar(continuar) {
    const n = ++pedido;
    erroAtual = null;
    if (continuar) {
      carregandoMais = true;
      const btM = document.getElementById("est-mais-bt");
      if (btM) { btM.disabled = true; btM.textContent = "Carregando…"; }
    } else {
      carregandoIni = true;
      if (!ULTIMA_RESP) renderPagina();
    }
    const r = await api("GET", "/api/estoque?" + montarQuery(continuar ? LINHAS_ATUAIS.length : 0).toString());
    if (n !== pedido) return;
    carregandoIni = false;
    carregandoMais = false;
    const d = r.dados;
    if (r.status !== 200 || !d || !Array.isArray(d.linhas)) {
      erroAtual = r;
      renderPagina();
      return;
    }
    atualizarPosicao(d.posicao);
    if (Array.isArray(d.filiais) && d.filiais.length) FILIAIS = d.filiais;
    atualizarColunas(d.colunas);
    ULTIMA_RESP = d;
    totalAtual = Number(d.total) || 0;
    const novosMotivos = Array.isArray(d.motivos) ? d.motivos : [];
    if (continuar) {
      const tbody = paginaEl.querySelector("table.est tbody");
      d.linhas.forEach((l, i) => {
        LINHAS_ATUAIS.push(l);
        MOTIVOS_ATUAIS.push(novosMotivos[i] || "");
        if (tbody) tbody.appendChild(criarLinhaTr(l, novosMotivos[i] || ""));
      });
      if (!d.linhas.length) totalAtual = LINHAS_ATUAIS.length;
      const totEl = document.getElementById("est-total");
      if (totEl) totEl.textContent = totalAtual ? fmt(LINHAS_ATUAIS.length) + " de " + fmt(totalAtual) : "";
      const maisWrap = document.getElementById("est-mais");
      const btM = document.getElementById("est-mais-bt");
      if (LINHAS_ATUAIS.length >= totalAtual) {
        if (maisWrap) maisWrap.hidden = true;
      } else if (btM) {
        btM.disabled = false;
        btM.textContent = "Mostrar mais " + fmt(Math.min(LIMITE, totalAtual - LINHAS_ATUAIS.length));
      }
      return;
    }
    LINHAS_ATUAIS = d.linhas.slice();
    MOTIVOS_ATUAIS = d.linhas.map((_, i) => novosMotivos[i] || "");
    renderPagina();
  }

  window.matchMedia("(max-width: 900px)").addEventListener("change", () => {
    painelEstado = { aberto: false, focoId: "", scrollTop: 0 };
    renderPagina();
  });
  window.matchMedia("(max-width: 640px)").addEventListener("change", () => {
    const campoQ = document.getElementById("campo-q");
    if (campoQ) {
      campoQ.placeholder = window.matchMedia("(max-width: 640px)").matches
        ? "Ex.: gol 2007"
        : "Ex.: gol 2007 amortecedor, AMT7115, PSL55, 15W40";
    }
  });

  renderCartaoBusca();
  carregar(false);
})();
