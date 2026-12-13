/* Botão do canto (T-0022): a conta de quem entrou no catálogo, lida de GET /api/eu (serviço de login).
   Mostra a logo da empresa (ou um avatar circular com as iniciais, sem logo ou com 404), o nome e a empresa; aberto, "Trocar senha" e "Sair" e,
   para o admin, o grupo Administração ("Criar usuários" e "Catálogos, materiais e treinamentos").
   Com "estoque: true" no /api/eu (o admin sempre; T-0034), o "Estoque" entra no alto do menu da conta, fora do grupo
   Administração, e no menu de cima.
   A segurança é toda do servidor: o navegador não decide acesso e aqui não há segredo. Sem o serviço (site aberto com
   http.server, /api/eu responde 404), o botão não aparece e o catálogo funciona como antes.
   Um 401 (sessão vencida: ela vale 5 h desde o login) leva a /entrar?expirou=1, com a volta para a mesma tela: quem cuida
   dele é o BAP.api (/entrar/comum.js, que vem antes). */
(function () {
  "use strict";
  const { esc, api } = window.BAP;
  const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    usuarios: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M19 8v6M16 11h6"/>'),
    pdf: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M12 12v6M9 15l3 3 3-3"/>'),
    upload: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>'),
    estoque: svg('<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>'),
    historico: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    chave: svg('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>'),
    sair: svg('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>'),
  };
  const SETA = window.BAP.seta("conta-seta"); // o chevron comum (/entrar/comum.js)

  // o aviso do site todo (o catálogo também usa): entra vazio, com role="status", e o texto vem depois (assim o leitor
  // de tela anuncia); com uma janela aberta (showModal), ele entra nela, senão ficaria escondido atrás. Quem fecha a
  // janela depois de uma ação chama o aviso só depois de fechar. ancora (opcional): o elemento em que o aviso entra, para
  // ficar logo acima dele (a barra de botões do produto, T-0045), onde quer que ele esteja na tela
  function toast(msg, ancora) {
    const t = document.createElement("div");
    t.className = "toast"; t.setAttribute("role", "status");
    (ancora || document.querySelector("dialog[open]") || document.body).appendChild(t);
    setTimeout(() => { t.textContent = msg; }, 50);
    setTimeout(() => t.remove(), 3200);
  }

  // GET /api/eu: os dados da conta (200) ou nada (sem o serviço: 404); o 401 o BAP.api leva ao login
  async function lerEu() {
    const r = await api("GET", "/api/eu");
    return r.status === 200 && r.dados && typeof r.dados === "object" && r.dados.usuario ? r.dados : null;
  }
  const EU = lerEu();

  // confere a sessão quando uma foto falha ou o horário dela passou (uma vez a cada 15 s, no máximo)
  let ultima = 0;
  function conferir(forcar) {
    const agora = Date.now();
    if (!forcar && agora - ultima < 15000) return;
    ultima = agora;
    api("GET", "/api/eu"); // o 401 leva ao login
  }

  function iniciaisNome(nome, usuario) {
    const limpo = String(nome || usuario || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const partes = limpo
      .split(/\s+/)
      .map((p) => p.replace(/[^A-Za-z0-9]/g, ""))
      .filter((p) => p && !/^(de|da|do|das|dos|e)$/i.test(p));
    if (partes.length >= 2) return (partes[0][0] + partes[1][0]).toUpperCase();
    const base = (partes[0] || limpo.replace(/[^A-Za-z0-9]/g, "")).toUpperCase();
    return base.slice(0, 2) || "US";
  }

  function avatarHtml(eu, alt, grande) {
    const ini = esc(iniciaisNome(eu.nome, eu.usuario));
    const cls = grande ? "conta-avatar conta-avatar-g" : "conta-avatar";
    if (!eu.temLogo) return `<span class="${cls}" aria-hidden="true">${ini}</span>`;
    return `<span class="conta-logo"><img src="/api/eu/logo" alt="${esc(alt)}" data-ini="${ini}" data-cls="${cls}" onerror="var p=this.parentElement;if(p){var s=document.createElement('span');s.className=this.dataset.cls;s.setAttribute('aria-hidden','true');s.textContent=this.dataset.ini;p.replaceWith(s);}"></span>`;
  }

  function montar(eu) {
    const caixa = document.getElementById("conta");
    if (!caixa || eu.trocarSenha) return; // na troca obrigatória não há menu: a página só tem o "Sair"
    const aqui = location.pathname.replace(/\/+$/, "") || "/";
    const item = (href, ic, txt) => `<li><a href="${href}"${aqui === href ? ' aria-current="page"' : ""}>${ic}${txt}</a></li>`;
    const altLogo = eu.temLogo ? "Logo da " + (eu.empresa || eu.nome) : "";
    const cnpjCliente = window.BAP.normCnpj ? window.BAP.normCnpj(eu.cnpj_cliente || eu.cnpj || "") : "";
    const cnpjFmt = eu.cnpj_formatado || (cnpjCliente && window.BAP.formatarCnpj ? window.BAP.formatarCnpj(cnpjCliente) : "");
    const qtdHist = Number(eu.historico_itens) || 0;
    const rotHist = qtdHist > 0 ? `Meu histórico de compras (${qtdHist})` : "Meu histórico de compras";
    const itemHist = cnpjCliente
      ? `<li><button type="button" class="conta-hist">${IC.historico}${esc(rotHist)}</button></li>`
      : "";
    caixa.innerHTML = `
      <button type="button" class="conta-bt" aria-expanded="false" aria-controls="conta-menu">
        ${avatarHtml(eu, "", false)}
        <span class="conta-nome"><b>${esc(eu.nome)}</b><small>${esc(eu.empresa)}</small><span class="vh"> · menu da conta</span></span>
        ${SETA}
      </button>
      <div class="conta-menu" id="conta-menu" hidden>
        <div class="conta-cab">${avatarHtml(eu, altLogo, true)}<div><b>${esc(eu.nome)}</b><span>${esc(eu.empresa)}</span>${cnpjFmt ? `<span>CNPJ: ${esc(cnpjFmt)}</span>` : ""}<span>Usuário: ${esc(eu.usuario)}</span>${eu.admin ? '<span class="tag tag-escura">Admin</span>' : ""}</div></div>
        <ul>
          ${itemHist}
          ${eu.estoque === true ? item("/estoque", IC.estoque, "Estoque") : ""}
          ${(itemHist || eu.estoque === true) ? '<li class="sep" role="separator"></li>' : ""}
          ${eu.admin ? `<li class="rot-grupo" aria-hidden="true">Administração</li>
          ${item("/admin/dados", IC.upload, "Upload de dados")}
          ${item("/admin/usuarios", IC.usuarios, "Criar usuários")}
          ${item("/admin/pdfs", IC.pdf, "Catálogos, materiais e treinamentos")}
          <li class="sep" role="separator"></li>` : ""}
          ${item("/trocar-senha", IC.chave, "Trocar senha")}
          <li><button type="button" class="sair">${IC.sair}Sair</button></li>
        </ul>
      </div>`;
    caixa.hidden = false;
    document.body.classList.add("logado");
    // "Estoque" e (para admin) "Upload de dados" no menu de cima, antes do "Sobre a BAP"
    const nav = document.querySelector(".topo .menu");
    if (eu.estoque === true && nav && !nav.querySelector(".menu-estoque")) {
      const a = Object.assign(document.createElement("a"), { href: "/estoque", className: "menu-estoque", textContent: "Estoque" });
      if (aqui === "/estoque") a.setAttribute("aria-current", "page");
      nav.insertBefore(a, nav.lastElementChild);
    }
    if (eu.admin === true && nav && !nav.querySelector(".menu-dados")) {
      const a = Object.assign(document.createElement("a"), { href: "/admin/dados", className: "menu-dados", textContent: "Upload de dados" });
      if (aqui === "/admin/dados") a.setAttribute("aria-current", "page");
      nav.insertBefore(a, nav.lastElementChild);
    }

    const bt = caixa.querySelector(".conta-bt");
    const menu = caixa.querySelector(".conta-menu");
    const abrir = (sim) => { bt.setAttribute("aria-expanded", sim ? "true" : "false"); menu.hidden = !sim; };
    bt.addEventListener("click", () => abrir(bt.getAttribute("aria-expanded") !== "true"));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { abrir(false); bt.focus(); } });
    document.addEventListener("click", (e) => { if (!menu.hidden && !e.target.closest("#conta")) abrir(false); });
    caixa.addEventListener("focusout", (e) => { if (!menu.hidden && e.relatedTarget && !caixa.contains(e.relatedTarget)) abrir(false); });
    window.addEventListener("hashchange", () => abrir(false));
    const btHist = caixa.querySelector(".conta-hist");
    if (btHist) {
      btHist.addEventListener("click", () => {
        abrir(false);
        if (window.BAPOrcamento && typeof window.BAPOrcamento.abrirModalHistorico === "function") {
          window.BAPOrcamento.abrirModalHistorico();
        } else {
          location.href = "/#/busca?abrir=historico";
        }
      });
    }
    caixa.querySelector(".sair").addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      await api("POST", "/api/sair"); // sem rede, o cookie vence sozinho
      location.replace("/entrar");
    });

    // a sessão vence 5 h depois do login (2 a): no horário, confere e leva ao login
    const fim = Date.parse(eu.expiraEm);
    if (fim) {
      setTimeout(() => conferir(true), Math.max(0, fim - Date.now()) + 1500);
      document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() > fim) conferir(true); });
    }
    // uma foto que falha pode ser a sessão vencida (401): o "Foto em breve" não pode enganar
    document.addEventListener("error", (e) => { if (e.target && e.target.tagName === "IMG") conferir(false); }, true);
  }
  EU.then((eu) => { if (eu) montar(eu); });

  // aviso deixado pela página anterior (ex.: "Senha trocada.")
  try {
    const aviso = sessionStorage.getItem("bap-aviso");
    if (aviso) { sessionStorage.removeItem("bap-aviso"); toast(aviso); }
  } catch (e) { /* sem sessionStorage */ }

  // o botão verde do rodapé (op4e) volta ao topo; o foco vai para o conteúdo
  document.addEventListener("click", (ev) => {
    if (!ev.target.closest(".rodape-topo")) return;
    window.scrollTo({ top: 0 }); // suave ou direto pelo scroll-behavior do CSS (reduce)
    const app = document.getElementById("app");
    if (app) app.focus({ preventScroll: true });
  });

  window.BAPConta = { eu: EU, toast, IC };
})();
