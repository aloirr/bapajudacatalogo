// Testes do guardião de merge (modelo sem PO separado, 06/12/2026):
// - PR comum (sem caminho de governança): o gerente-projetos executa o merge direto com CI verde, SHA de 40 caracteres e squash;
// - PR com caminho de governança: exige recado do Alexandre publicado no main do repositório de recados;
// - merge pela integração do GitHub (guarda-merge-mcp.mjs) e pelo terminal (gh pr merge);
// - trava do clone de recados (guarda-donos.mjs e guarda-bash.mjs) e ponte do gerente-projetos.
// Rodar: node --test .claude/hooks/guarda-merge-mcp.test.mjs (sem rede; o gh é simulado por BAP_GH_SIMULADO e o
// repositório de recados é um repositório git falso numa pasta temporária, aceito por BAP_RECADOS_ORIGIN_SIMULADO).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  conferirMergeMcp, conferirMerge, decidirMerge, autorizacoesDeMerge, recadosPublicadosNoClone, lerRecadosDoGerente,
  motivosRecadoFalso, motivoConteudoForjado, motivoOriginDoClone, validarEntradaMergeMcp, avaliarRollup, consultarPrGh,
  errosDoCorpoDoSquash,
} from './guarda-merge-lib.mjs';
import { AGENTES_DO_TIME, DOMINIO_AUTOR, PONTE_DO_ALEXANDRE, reAutor } from '../../scripts/coord-lib.mjs';
import { ehCaminhoDeAnexo, ehAnexoNoClone, podeGravarAnexo } from './guarda-bash-lib.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..', '..');
const HOOK = join(AQUI, 'guarda-merge-mcp.mjs');
const HEAD = 'a'.repeat(40);
const OUTRO = 'b'.repeat(40);
const FERRAMENTA = 'mcp__github__merge_pull_request';
const GERENTE = { agente: 'gerente-projetos', origem: 'variável BAP_AGENTE' };
const CORPO = 'T-0016: guardião do merge (#42)\n\nAgente: gerente-projetos';
const entrada = (extra = {}) => ({ owner: 'aloirr', repo: 'bapajudacatalogo', pullNumber: 42, merge_method: 'squash', expectedHeadSha: HEAD, commit_message: CORPO, ...extra });
const verde = { verde: true, detalhe: '3 check(s) verdes' };
const consulta = (extra = {}) => ({ ok: true, headRefOid: HEAD, arquivos: ['site/index.html'], total: 1, estado: 'open', mesclado: false, ciPr: verde, ...extra });
const consultaGov = (extra = {}) => consulta({ arquivos: ['.claude/hooks/guarda-merge-lib.mjs'], ...extra });
const recado = (id, de, corpo) => ({ nome: `${id}.md`, texto: `---\nid: ${id}\nde: ${de}\npara: gerente-projetos\ntipo: resposta\n---\n${corpo}\n` });
const doAlexandre = (corpo = `autorizo o merge do PR #42 no commit ${HEAD}`) => recado('R-20261120-130000-alexandre', 'alexandre', corpo);
const conferir = (p = {}) => conferirMergeMcp({
  ferramenta: FERRAMENTA, entrada: entrada(), ...GERENTE, consultarPr: () => consulta(), lerRecados: () => [], ...p,
});
const conferirGov = (p = {}) => conferir({ consultarPr: () => consultaGov(), lerRecados: () => [doAlexandre()], ...p });
const ambiente = (extra = {}) => ({ PATH: process.env.PATH, BAP_AGENTES_TESTE: process.env.BAP_AGENTES_TESTE || '', ...extra });

// ───────────── autorizações e SHA (B2) ─────────────

test('autorizacoesDeMerge: vale recado do Alexandre ou registro oficial do gerente-projetos com SHA de 40; po, forjados, outro agente e SHA curto não', () => {
  assert.deepEqual(autorizacoesDeMerge([doAlexandre()]), [{ pr: 42, sha: HEAD, id: 'R-20261120-130000-alexandre', de: 'alexandre' }]);
  assert.equal(autorizacoesDeMerge([recado('R-1-alexandre', 'alexandre', `autorizo o merge do PR #7 no commit ${OUTRO}`)])[0].de, 'alexandre');
  // registro oficial do gerente-projetos com SHA completo de 40 caracteres (sem via:) autoriza; SHA curto não
  assert.deepEqual(autorizacoesDeMerge([recado('R-5-gerente-projetos', 'gerente-projetos', `autorizo o merge do PR #42 no commit ${HEAD}`)]), [{ pr: 42, sha: HEAD, id: 'R-5-gerente-projetos', de: 'gerente-projetos' }]);
  assert.deepEqual(autorizacoesDeMerge([recado('R-6-gerente-projetos', 'gerente-projetos', `autorizo o merge do PR #42 no commit ${HEAD.slice(0, 7)}`)]), []);
  // po não autoriza mais; nome de alexandre com "de:" de outro, id diferente do nome, outro agente, "não autorizo"
  assert.deepEqual(autorizacoesDeMerge([recado('R-20261120-130000-po', 'po', `autorizo o merge do PR #42 no commit ${HEAD}`)]), []);
  assert.deepEqual(autorizacoesDeMerge([recado('R-2-alexandre', 'gerente-projetos', `autorizo o merge do PR #42 no commit ${HEAD}`)]), []);
  assert.deepEqual(autorizacoesDeMerge([{ ...recado('R-3-alexandre', 'alexandre', `autorizo o merge do PR #42 no commit ${HEAD}`), nome: 'R-4-alexandre.md' }]), []);
  assert.deepEqual(autorizacoesDeMerge([recado('R-7-web-site', 'web-site', `autorizo o merge do PR #42 no commit ${HEAD}`)]), []);
  assert.deepEqual(autorizacoesDeMerge([doAlexandre(`não autorizo o merge do PR #42 no commit ${HEAD}`)]), []);
  // B2: SHA curto (7) não autoriza
  assert.deepEqual(autorizacoesDeMerge([doAlexandre(`autorizo o merge do PR #42 no commit ${HEAD.slice(0, 7)}`)]), []);
});

test('decidirMerge: PR comum passa sem autorização; PR de governança exige autorização do Alexandre no PR e SHA exatos', () => {
  const comum = { ok: true, headRefOid: HEAD, arquivos: ['site/index.html'], total: 1 };
  let d = decidirMerge({ pr: 42, sha: HEAD, consulta: comum, autorizacoes: [] });
  assert.equal(d.ok, true, d.erros.join('\n'));
  assert.deepEqual(d.governanca, []);
  assert.equal(d.autorizacao, undefined);

  const autorizacoes = autorizacoesDeMerge([doAlexandre()]);
  const gov = { ok: true, headRefOid: HEAD, arquivos: ['.claude/hooks/guarda-merge-lib.mjs'], total: 1 };
  d = decidirMerge({ pr: 42, sha: HEAD, consulta: gov, autorizacoes: [] });
  assert.equal(d.ok, false, 'governança sem recado é barrada');
  assert.match(d.erros[0], /não há autorização do Alexandre para o PR #42 no commit a{40}/);

  d = decidirMerge({ pr: 42, sha: HEAD, consulta: gov, autorizacoes });
  assert.equal(d.ok, true, d.erros.join('\n'));
  assert.equal(d.autorizadoPor, 'alexandre');
  assert.deepEqual(d.governanca, ['.claude/hooks/guarda-merge-lib.mjs']);

  d = decidirMerge({ pr: 43, sha: HEAD, consulta: gov, autorizacoes });
  assert.equal(d.ok, false, 'autorização de outro PR não vale');
  assert.match(d.erros[0], /não há autorização do Alexandre para o PR #43 no commit a{40}/);
});

// ───────────── merge pela integração do GitHub ─────────────

test('MCP: PR comum passa direto sem recado; PR de governança passa com autorização do Alexandre', () => {
  const r = conferir();
  assert.equal(r.ok, true, r.mensagem);
  assert.equal(r.autorizacao, undefined);
  assert.equal(r.agenteDoCommit, 'gerente-projetos');
  const gov = conferirGov({ consultarPr: () => consulta({ arquivos: ['.github/workflows/ci.yml'] }) });
  assert.equal(gov.ok, true, `governança passa com o Alexandre: ${gov.mensagem}`);
  assert.equal(gov.autorizadoPor, 'alexandre');
});

test('MCP (governança): sem autorização, autorização em outro SHA, em SHA curto, de outro PR ou erro nos recados → barrado', () => {
  let r = conferirGov({ lerRecados: () => [] });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /não há autorização do Alexandre para o PR #42/);
  assert.match(r.mensagem, /PR de governança: exige recado do Alexandre/, 'rodapé com a regra (REGRA_MERGE)');
  r = conferirGov({ lerRecados: () => [doAlexandre(`autorizo o merge do PR #42 no commit ${OUTRO}`)] });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /o PR mudou depois da aprovação/);
  r = conferirGov({ lerRecados: () => [doAlexandre(`autorizo o merge do PR #42 no commit ${HEAD.slice(0, 7)}`)] });
  assert.equal(r.ok, false, 'B2: autorização com SHA curto não vale');
  r = conferirGov({ lerRecados: () => [doAlexandre(`autorizo o merge do PR #41 no commit ${HEAD}`)] });
  assert.equal(r.ok, false);
  r = conferirGov({ lerRecados: () => { throw new Error('sem clone'); } });
  assert.equal(r.ok, false, 'leitura dos recados falhou = sem autorização');
});

test('MCP: sem expectedHeadSha, SHA curto ou head diferente do expectedHeadSha → barrado (sem expectedHeadSha nem consulta o GitHub)', () => {
  let consultou = false;
  const { expectedHeadSha, ...semSha } = entrada();
  let r = conferir({ entrada: semSha, consultarPr: () => { consultou = true; return consulta(); } });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /falta o expectedHeadSha/);
  assert.equal(consultou, false);
  r = conferir({ entrada: entrada({ expectedHeadSha: HEAD.slice(0, 7) }) });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /40 caracteres/);
  r = conferir({ consultarPr: () => consulta({ headRefOid: OUTRO }) });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /o PR mudou/);
  r = conferir({ entrada: entrada({ commit_message: `T-0016 x\n\nHead-SHA: ${OUTRO}\nAgente: gerente-projetos` }) });
  assert.equal(r.ok, false, 'Head-SHA da mensagem diferente do expectedHeadSha');
});

test('MCP: CI do PR vermelho ou rodando, PR fechado, GitHub sem resposta → barrado', () => {
  let r = conferir({ consultarPr: () => consulta({ ciPr: { verde: false, detalhe: 'vermelho (conferir: failure)' } }) });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /CI do PR #42 .* não está verde/);
  r = conferir({ consultarPr: () => consulta({ ciPr: { verde: false, detalhe: 'ainda rodando (conferir)' } }) });
  assert.equal(r.ok, false);
  r = conferir({ consultarPr: () => consulta({ estado: 'closed' }) });
  assert.equal(r.ok, false);
  r = conferir({ consultarPr: () => ({ ok: false, erro: 'gh não encontrado' }) });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /falha fechada/);
});

test('MCP: só o gerente-projetos, na sessão principal, com identidade confiável', () => {
  assert.equal(conferir({ subagente: true }).ok, false);
  assert.equal(conferir({ agente: 'web-site' }).ok, false);
  assert.equal(conferir({ agente: 'testes' }).ok, false);
  assert.equal(conferir({ agente: '' }).ok, false);
  assert.equal(conferir({ agente: 'alexandre', origem: 'variável BAP_AGENTE' }).ok, false);
  assert.equal(conferir({ origem: 'branch gerente-projetos/T-0016' }).ok, false);
  assert.equal(conferir({ origem: 'sessão local (agent_type)' }).ok, true);
});

test('MCP: parâmetros — squash obrigatório, repositório certo, nada de parâmetro estranho; auto-merge barrado; outra ferramenta passa', () => {
  assert.equal(conferir({ entrada: entrada({ merge_method: 'merge' }) }).ok, false);
  assert.equal(conferir({ entrada: entrada({ merge_method: undefined }) }).ok, false);
  assert.equal(conferir({ entrada: entrada({ repo: 'bapcentral' }) }).ok, false);
  assert.equal(conferir({ entrada: entrada({ admin: true }) }).ok, false);
  assert.equal(conferir({ entrada: entrada({ commit_title: 'T-0016: guardião (#42)' }) }).ok, true);
  assert.equal(conferir({ ferramenta: 'mcp__github__enable_pr_auto_merge' }).ok, false);
  assert.deepEqual(conferir({ ferramenta: 'mcp__github__pull_request_read' }), { ok: true, merge: false });
  assert.deepEqual(conferir({ ferramenta: 'mcp__canva__merge-designs' }), { ok: true, merge: false });
  assert.equal(validarEntradaMergeMcp(entrada()).sha, HEAD);
});

test('squash (R-20261120-131230-alexandre): o corpo tem a tarefa e um único "Agente: <dono>" do time no fim', () => {
  assert.deepEqual(errosDoCorpoDoSquash(CORPO, 'commit_message'), []);
  assert.deepEqual(errosDoCorpoDoSquash('T-0017: busca por veículo\nAgente: web-site', '--body'), [], 'um bloco só também vale');
  const casos = [
    [undefined, /falta o corpo do squash/],
    ['T-0016 sem trailer', /não termina com "Agente:/],
    ['sem tarefa\n\nAgente: gerente-projetos', /não cita a tarefa/],
    ['T-0016\n\nAgente: fulano', /não é do time/],
    ['T-0016\n\nAgente: web-site\nAgente: testes', /2 "Agente:"/],
  ];
  for (const [corpo, re] of casos) {
    const r = conferir({ entrada: entrada({ commit_message: corpo }) });
    assert.equal(r.ok, false, String(corpo));
    assert.match(r.mensagem, re);
  }
});

// ───────────── merge pelo terminal (gh pr merge): B2 e B3 ─────────────

const GH_MERGE = (sha = HEAD, corpo = '"T-0016: guardião\n\nAgente: gerente-projetos"') =>
  `gh pr merge 42 -R aloirr/bapajudacatalogo --squash --match-head-commit ${sha} --body ${corpo}`;
const conferirTerminal = (p = {}) => conferirMerge({
  comando: GH_MERGE(), ...GERENTE, consultarPr: () => consulta(), lerRecados: () => [], ...p,
});

test('terminal: SHA de 40, corpo do squash, CI verde e autorização → passa; SHA curto, sem --body, CI vermelho ou PR fechado → barrado', () => {
  let r = conferirTerminal();
  assert.equal(r.ok, true, r.mensagem);
  r = conferirTerminal({ comando: GH_MERGE(HEAD.slice(0, 7)) });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /não é o SHA completo/);
  r = conferirTerminal({ comando: GH_MERGE(HEAD, '"sem agente"') });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /não cita a tarefa/);
  r = conferirTerminal({ comando: `gh pr merge 42 -R aloirr/bapajudacatalogo --squash --match-head-commit ${HEAD}` });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /falta o corpo do squash \(--body\)/);
  r = conferirTerminal({ consultarPr: () => consulta({ ciPr: { verde: false, detalhe: 'vermelho (conferir: failure)' } }) });
  assert.equal(r.ok, false, 'B3: CI vermelho barra também no terminal');
  assert.match(r.mensagem, /não está verde/);
  r = conferirTerminal({ consultarPr: () => consulta({ estado: 'merged', mesclado: true }) });
  assert.equal(r.ok, false);
});

test('terminal (B3): avaliarRollup e consultarPrGh leem o statusCheckRollup do gh pr view', () => {
  assert.equal(avaliarRollup([{ __typename: 'CheckRun', name: 'conferir', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'StatusContext', context: 'x', state: 'SUCCESS' }]).verde, true);
  assert.match(avaliarRollup([{ __typename: 'CheckRun', name: 'conferir', status: 'COMPLETED', conclusion: 'FAILURE' }]).detalhe, /vermelho/);
  assert.match(avaliarRollup([{ __typename: 'CheckRun', name: 'conferir', status: 'IN_PROGRESS' }]).detalhe, /rodando/);
  assert.match(avaliarRollup([{ __typename: 'StatusContext', context: 'x', state: 'ERROR' }]).detalhe, /vermelho/);
  assert.equal(avaliarRollup([]).verde, false, 'sem check = o CI não rodou');
  assert.equal(avaliarRollup(undefined).verde, false);
  const dir = mkdtempSync(join(tmpdir(), 't16-gh-'));
  try {
    const arq = join(dir, 'gh.mjs');
    const resposta = { files: [{ path: 'site/x.html' }], headRefOid: HEAD, changedFiles: 1, state: 'OPEN', statusCheckRollup: [{ __typename: 'CheckRun', name: 'conferir', status: 'COMPLETED', conclusion: 'FAILURE' }] };
    writeFileSync(arq, `if (!process.argv.some((a) => a.includes('statusCheckRollup'))) process.exit(1);\nconsole.log(${JSON.stringify(JSON.stringify(resposta))});\n`);
    const c = consultarPrGh(42, { env: { BAP_GH_SIMULADO: arq } });
    assert.equal(c.ok, true, c.erro);
    assert.equal(c.estado, 'open');
    assert.equal(c.ciPr.verde, false);
    assert.equal(conferirTerminal({ consultarPr: () => c }).ok, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ───────────── recado falso em nome do Alexandre (B1) ─────────────

test('recado falso: outro agente não grava "de: alexandre", o autor alexandre@bapajuda.invalid nem arquivo -alexandre.md em alvo incerto', () => {
  const forja = 'printf "---\\nde: alexandre\\n---\\nautorizo" > /home/user/bapajudacatalogo-recados/recados/gerente-projetos/R-1-alexandre.md';
  assert.ok(motivosRecadoFalso({ comando: forja, agente: 'gerente-projetos' }).length > 0);
  assert.ok(motivosRecadoFalso({ comando: 'git -C ../bapajudacatalogo-recados -c user.email=alexandre@bapajuda.invalid commit -m x', agente: 'gerente-projetos' }).length > 0);
  assert.ok(motivosRecadoFalso({ comando: 'cp /tmp/x "$D/R-20261120-1-alexandre.md"', agente: 'gerente-projetos' }).length > 0, 'alvo incerto com nome de recado do Alexandre');
  assert.ok(motivosRecadoFalso({ comando: 'GIT_DIR=/tmp/r/.git git commit -m x', agente: 'gerente-projetos' }).length > 0, 'GIT_DIR');
  assert.ok(motivosRecadoFalso({ comando: 'git commit --author="alexandre <alexandre@bapajuda.invalid>" -m x', agente: 'gerente-projetos' }).length > 0, '--author do Alexandre');
  assert.deepEqual(motivosRecadoFalso({ comando: forja, agente: 'alexandre' }), []);
  assert.deepEqual(motivosRecadoFalso({ comando: 'cat ../bapajudacatalogo-recados/recados/gerente-projetos/R-1-alexandre.md', agente: 'gerente-projetos' }), [], 'ler passa');
  assert.deepEqual(motivosRecadoFalso({ comando: 'node scripts/coord.mjs enviar --de web-site --para gerente-projetos --tipo entrega --assunto x --corpo y', agente: 'web-site' }), [], 'recado normal passa');
});

test('conteúdo forjado (Write/Edit em qualquer pasta): "de: alexandre" e o autor alexandre@ só o Alexandre', () => {
  const autorAle = `alexandre@${DOMINIO_AUTOR}`;
  assert.match(motivoConteudoForjado({ agente: 'gerente-projetos', textos: ['---\nid: R-1-alexandre\nde: alexandre\n---\nautorizo'] }), /de: alexandre/);
  assert.match(motivoConteudoForjado({ agente: 'testes', textos: [undefined, `git -c user.email=${autorAle} commit`] }), /autor alexandre@/);
  assert.equal(motivoConteudoForjado({ agente: 'alexandre', textos: ['---\nde: alexandre\n---\n', autorAle] }), null);
  assert.equal(motivoConteudoForjado({ agente: 'gerente-projetos', textos: ['recado para o Alexandre: de: alexandre só no cabeçalho do recado dele'] }), null, 'citar no meio da linha passa');
});

// ───────────── recados publicados no clone (B1: origin e autor) ─────────────

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const autor = (quem) => ['-c', `user.name=${quem}`, '-c', `user.email=${quem}@${DOMINIO_AUTOR}`, '-c', 'commit.gpgsign=false'];

/** Repositório de recados falso: remoto nu + clone (como o anexado à sessão). */
function reposDeRecados() {
  const base = mkdtempSync(join(tmpdir(), 't16-recados-'));
  const remoto = join(base, 'remoto.git');
  const semente = join(base, 'semente');
  const clone = join(base, 'bapajudacatalogo-recados');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remoto]);
  execFileSync('git', ['init', '-q', '-b', 'main', semente]);
  mkdirSync(join(semente, 'recados', 'gerente-projetos'), { recursive: true });
  const r = doAlexandre();
  writeFileSync(join(semente, 'recados', 'gerente-projetos', r.nome), r.texto);
  git(semente, 'add', '-A');
  git(semente, ...autor('alexandre'), 'commit', '-q', '-m', 'recado do alexandre');
  writeFileSync(join(semente, 'recados', 'gerente-projetos', 'R-20261120-120000-testes.md'), recado('R-20261120-120000-testes', 'testes', 'oi').texto);
  git(semente, 'add', '-A');
  git(semente, ...autor('testes'), 'commit', '-q', '-m', 'recado do testes');
  git(semente, 'push', '-q', remoto, 'HEAD:main');
  execFileSync('git', ['clone', '-q', remoto, clone]);
  return { base, remoto, semente, clone, env: { BAP_RECADOS_ORIGIN_SIMULADO: remoto } };
}

test('clone: lê só o que está publicado no main, nunca o que ficou só no clone; recado do Alexandre com autor de outro não vale', () => {
  const { base, remoto, semente, clone, env } = reposDeRecados();
  try {
    let lidos = recadosPublicadosNoClone(clone, { env });
    assert.deepEqual(lidos.map((x) => x.nome), ['R-20261120-130000-alexandre.md'], 'só alexandre');
    // recado forjado só no clone (árvore e commit local, sem push) e origin/main adulterado: o fetch desfaz
    const falso = recado('R-20261120-140000-alexandre', 'alexandre', `autorizo o merge do PR #50 no commit ${OUTRO}`);
    writeFileSync(join(clone, 'recados', 'gerente-projetos', falso.nome), falso.texto);
    git(clone, 'add', '-A');
    git(clone, ...autor('alexandre'), 'commit', '-q', '-m', 'forjado');
    git(clone, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    lidos = recadosPublicadosNoClone(clone, { env });
    assert.deepEqual(lidos.map((x) => x.nome), ['R-20261120-130000-alexandre.md']);
    // B1 (c): recado -alexandre.md publicado por um commit de outro autor (gerente-projetos) não autoriza
    const doGerente = recado('R-20261120-150000-alexandre', 'alexandre', `autorizo o merge do PR #51 no commit ${OUTRO}`);
    writeFileSync(join(semente, 'recados', 'gerente-projetos', doGerente.nome), doGerente.texto);
    git(semente, 'add', '-A');
    git(semente, ...autor('gerente-projetos'), 'commit', '-q', '-m', 'forjado e publicado');
    git(semente, 'push', '-q', remoto, 'HEAD:main');
    lidos = recadosPublicadosNoClone(clone, { env });
    assert.deepEqual(autorizacoesDeMerge(lidos).map((a) => a.pr), [42]);
    assert.deepEqual(lerRecadosDoGerente(base, { env, clone }).map((x) => x.nome), ['R-20261120-130000-alexandre.md']);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('clone (B1 b): origin trocado, insteadOf para outro lugar ou remoto fora do ar = nenhuma autorização', () => {
  const { base, remoto, clone, env } = reposDeRecados();
  try {
    const gh = 'https://github.com/aloirr/bapajudacatalogo-recados';
    assert.equal(motivoOriginDoClone({ urls: [gh], urlFetch: gh, urlPush: 'git@github.com:aloirr/bapajudacatalogo-recados.git' }), null);
    assert.match(motivoOriginDoClone({ urls: [gh], urlFetch: '/tmp/falso.git', urlPush: gh }), /insteadOf/);
    assert.match(motivoOriginDoClone({ urls: ['https://github.com/fulano/bapajudacatalogo-recados'] }), /não github.com/);
    // origin trocado para um repositório falso (cópia com o recado do Alexandre): recusado
    const falso = join(base, 'falso.git');
    execFileSync('git', ['clone', '-q', '--bare', remoto, falso]);
    git(clone, 'remote', 'set-url', 'origin', falso);
    assert.throws(() => recadosPublicadosNoClone(clone, { env }), /remote.origin.url/);
    assert.deepEqual(lerRecadosDoGerente(base, { env, clone }), []);
    // insteadOf: o remote.origin.url continua certo, mas a URL efetiva vai para o falso
    git(clone, 'remote', 'set-url', 'origin', remoto);
    git(clone, 'config', `url.${falso}.insteadOf`, remoto);
    assert.throws(() => recadosPublicadosNoClone(clone, { env }), /URL efetiva/);
    git(clone, 'config', '--unset', `url.${falso}.insteadOf`);
    assert.equal(recadosPublicadosNoClone(clone, { env }).length, 1);
    // remoto fora do ar
    rmSync(remoto, { recursive: true, force: true });
    assert.throws(() => recadosPublicadosNoClone(clone, { env }));
    assert.deepEqual(lerRecadosDoGerente(base, { env, clone }), []);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ───────────── os hooks de verdade ─────────────

/** Script que faz papel do gh (`gh api <caminho>`), com as respostas do PR, dos arquivos e dos check-runs. */
function ghSimulado(dir, { head = HEAD, conclusao = 'success', estado = 'open', arquivos = [{ filename: '.claude/hooks/guarda-merge-lib.mjs' }] } = {}) {
  const arq = join(dir, 'gh-simulado.mjs');
  const pr = { head: { sha: head }, state: estado, merged: false, changed_files: arquivos.length };
  const checks = { total_count: 2, check_runs: [{ name: 'conferir', status: 'completed', conclusion: conclusao }, { name: 'site', status: 'completed', conclusion: 'success' }] };
  writeFileSync(arq, `const c = process.argv[3] || '';
if (process.argv[2] !== 'api' || !c.startsWith('repos/aloirr/bapajudacatalogo/')) { console.error('inesperado: ' + process.argv.slice(2).join(' ')); process.exit(1); }
if (/\\/pulls\\/42$/.test(c)) console.log(${JSON.stringify(JSON.stringify(pr))});
else if (/\\/pulls\\/42\\/files/.test(c)) console.log(${JSON.stringify(JSON.stringify(arquivos))});
else if (/\\/check-runs/.test(c)) console.log(${JSON.stringify(JSON.stringify(checks))});
else { console.error('404'); process.exit(1); }
`);
  return arq;
}

function rodarHook(tool_input, { env = {}, gh = {}, entradaBruta } = {}) {
  const { base, clone, env: envClone } = reposDeRecados();
  try {
    const r = spawnSync(process.execPath, [HOOK], {
      input: entradaBruta ?? JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: FERRAMENTA, tool_input }),
      encoding: 'utf8',
      env: ambiente({ HOME: base, BAP_AGENTE: 'gerente-projetos', BAP_RECADOS_CLONE: clone, BAP_GH_SIMULADO: ghSimulado(base, gh), ...envClone, ...env }),
    });
    return { codigo: r.status, saida: r.stdout, erro: r.stderr };
  } finally { rmSync(base, { recursive: true, force: true }); }
}

test('hook MCP: PR de governança com autorização do Alexandre passa; PR comum passa sem autorização; CI vermelho e expectedHeadSha ausente saem com exit 2', () => {
  let r = rodarHook(entrada());
  assert.equal(r.codigo, 0, r.erro);
  assert.match(r.saida, /autorização R-20261120-130000-alexandre \(de alexandre\)/);
  r = rodarHook(entrada(), { gh: { arquivos: [{ filename: 'site/index.html' }] }, env: { BAP_RECADOS_CLONE: '/nao/existe' } });
  assert.equal(r.codigo, 0, r.erro);
  assert.match(r.saida, /PR comum \(sem caminho de governança\)/);
  r = rodarHook(entrada(), { env: { BAP_RECADOS_ORIGIN_SIMULADO: '/nao/existe' } });
  assert.equal(r.codigo, 2, 'governança sem recado é barrada');
  assert.match(r.erro, /não há autorização do Alexandre/);
  r = rodarHook(entrada(), { gh: { conclusao: 'failure' } });
  assert.equal(r.codigo, 2);
  assert.match(r.erro, /não está verde/);
  const { expectedHeadSha, ...semSha } = entrada();
  r = rodarHook(semSha);
  assert.equal(r.codigo, 2);
});

test('hook MCP: entrada ilegível e exceção no guardião saem com exit 2 (falha fechada); ferramenta que não é merge passa', () => {
  let r = rodarHook(null, { entradaBruta: '{isto não é json' });
  assert.equal(r.codigo, 2, 'entrada ilegível');
  assert.match(r.erro, /entrada do hook ilegível/);
  r = rodarHook(null, { entradaBruta: '' });
  assert.equal(r.codigo, 2, 'entrada vazia');
  // exceção: o hook sozinho, sem as bibliotecas ao lado (o import falha)
  const dir = mkdtempSync(join(tmpdir(), 't16-hook-'));
  try {
    mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
    copyFileSync(HOOK, join(dir, '.claude', 'hooks', 'guarda-merge-mcp.mjs'));
    const s = spawnSync(process.execPath, [join(dir, '.claude', 'hooks', 'guarda-merge-mcp.mjs')], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: FERRAMENTA, tool_input: entrada() }), encoding: 'utf8', env: ambiente(),
    });
    assert.equal(s.status, 2, s.stderr);
    assert.match(s.stderr, /erro no guardião/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const n = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'mcp__github__pull_request_read', tool_input: {} }),
    encoding: 'utf8', env: ambiente({ BAP_AGENTE: 'gerente-projetos', BAP_GH_SIMULADO: '/nao/existe.mjs' }),
  });
  assert.equal(n.status, 0, n.stderr);
});

/** Roda o guarda-donos ou o guarda-bash (PreToolUse) com a entrada e o ambiente dados (RD-0058c). */
function spawnGuarda(arquivo, entradaHook, env) {
  const r = spawnSync(process.execPath, [join(AQUI, arquivo)], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: RAIZ, session_id: 't16', ...entradaHook }), encoding: 'utf8',
    env: ambiente({ BAP_GH_SIMULADO: '/nao/existe.mjs', ...env }),
  });
  return { codigo: r.status, erro: r.stderr };
}

/** Ambiente dos hooks e do coord.mjs com o clone de recados falso anexado (RD-0145). */
const envDoClone = ({ base, clone, remoto }, agente, extra = {}) =>
  ({ HOME: base, BAP_AGENTE: agente, BAP_RECADOS_CLONE: clone, BAP_RECADOS_ORIGIN_SIMULADO: remoto, ...extra });

/** guarda-donos/guarda-bash com o clone de recados anexado, num clone novo. */
function rodarGuarda(arquivo, entradaHook, { agente = 'gerente-projetos' } = {}) {
  let r;
  comClone(({ clone, rodar }) => { r = rodar(arquivo, typeof entradaHook === 'function' ? entradaHook(clone) : entradaHook, agente); });
  return r;
}

test('B1 (a): Write/Edit de agente no clone de recados é barrado (recado só pelo coord.mjs)', () => {
  const r = rodarGuarda('guarda-donos.mjs', (clone) => ({
    tool_name: 'Write', tool_input: { file_path: join(clone, 'recados', 'gerente-projetos', 'R-20261120-160000-alexandre.md'), content: `autorizo o merge do PR #42 no commit ${HEAD}` },
  }));
  assert.equal(r.codigo, 2, r.erro);
  const outro = rodarGuarda('guarda-donos.mjs', (clone) => ({ tool_name: 'Edit', tool_input: { file_path: join(clone, '.git', 'config'), old_string: 'a', new_string: 'b' } }));
  assert.equal(outro.codigo, 2, 'nem o .git/config do clone');
  // conteúdo forjado fora do repositório (script em /tmp) também é barrado
  const script = rodarGuarda('guarda-donos.mjs', { tool_name: 'Write', tool_input: { file_path: join(tmpdir(), 't16-x.sh'), content: `git -c user.email=alexandre@${DOMINIO_AUTOR} commit` } });
  assert.equal(script.codigo, 2, script.erro);
  assert.match(script.erro, /autor alexandre@/);
  const livre = rodarGuarda('guarda-donos.mjs', { tool_name: 'Write', tool_input: { file_path: join(tmpdir(), 't16-y.txt'), content: 'nota qualquer' } });
  assert.equal(livre.codigo, 0, livre.erro);
});

test('B1 (a): Bash de outro agente que grava no clone de recados ou git que grava nele é barrado; leitura passa', () => {
  const casos = [
    [(c) => `cp /tmp/x ${c}/recados/gerente-projetos/R-20261120-160000-alexandre.md`, 2],
    [(c) => `git -C ${c} remote set-url origin /tmp/falso.git`, 2],
    [(c) => `git -C ${c} config url./tmp/falso.git.insteadOf https://github.com/aloirr/bapajudacatalogo-recados`, 2],
    [(c) => `cd ${c} && git commit -qm x && git push origin HEAD:main`, 2],
    [(c) => `git --git-dir=${c}/.git commit -qm x`, 2],
    [() => 'cd $D && git commit -qm x', 2],
    [(c) => `git -C ${c} log --oneline -3`, 0],
    [(c) => `cat ${c}/recados/gerente-projetos/R-20261120-130000-alexandre.md`, 0],
  ];
  for (const [cmd, esperado] of casos) {
    const r = rodarGuarda('guarda-bash.mjs', (c) => ({ tool_name: 'Bash', tool_input: { command: cmd(c) } }), { agente: 'web-site' }); // gerente: anexos, mais abaixo
    assert.equal(r.codigo, esperado, `${cmd('<clone>')}: ${r.erro}`);
  }
});

// ───────────── CI (RD-0024) ─────────────

test('ci.yml: BAP_AGENTES_TESTE é a mesma lista de AGENTES_DO_TIME (coord-lib.mjs)', () => {
  const ci = readFileSync(join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8');
  const linha = ci.match(/BAP_AGENTES_TESTE:\s*(\S+)/);
  assert.ok(linha, 'BAP_AGENTES_TESTE no ci.yml');
  assert.deepEqual(linha[1].split(','), AGENTES_DO_TIME);
});

// ───────────── T-0016c: só success é verde ─────────────

test('CI verde = só success (T-0016c): neutral e skipped barram no terminal e no MCP', () => {
  for (const conclusao of ['NEUTRAL', 'SKIPPED']) {
    const rollup = avaliarRollup([{ __typename: 'CheckRun', name: 'conferir', status: 'COMPLETED', conclusion: conclusao }]);
    assert.equal(rollup.verde, false, conclusao);
    assert.equal(conferirTerminal({ consultarPr: () => consulta({ ciPr: rollup }) }).ok, false, `terminal ${conclusao}`);
  }
  for (const conclusao of ['neutral', 'skipped']) {
    const r = rodarHook(entrada(), { gh: { conclusao } });
    assert.equal(r.codigo, 2, `MCP ${conclusao}`);
    assert.match(r.erro, /não está verde/);
  }
});

// ───────────── T-0016c: anexos do gerente-projetos no clone ─────────────

/** Clone de recados falso + hooks rodando sobre ele (origin aceito por BAP_RECADOS_ORIGIN_SIMULADO). */
function comClone(fn) {
  const { base, remoto, clone } = reposDeRecados();
  const rodar = (arquivo, entradaHook, agente = 'gerente-projetos') => spawnGuarda(arquivo, entradaHook, envDoClone({ base, clone, remoto }, agente));
  const bash = (command, agente) => rodar('guarda-bash.mjs', { tool_name: 'Bash', tool_input: { command } }, agente);
  try { fn({ base, remoto, clone, rodar, bash }); } finally { rmSync(base, { recursive: true, force: true }); }
}
const ANEXO = 'recados/anexos/T-0016/print.png';

test('anexos: o gerente-projetos copia e publica em recados/anexos/** (Write, mkdir, cp, add, commit, pull, push)', () => {
  const agente = 'gerente-projetos';
  comClone(({ clone, rodar, bash }) => {
    let r = rodar('guarda-donos.mjs', { tool_name: 'Write', tool_input: { file_path: join(clone, 'recados', 'anexos', 'T-0016', 'nota.txt'), content: 'print do site' } }, agente);
    assert.equal(r.codigo, 0, `${agente} Write: ${r.erro}`);
    r = bash(`mkdir -p ${clone}/recados/anexos/T-0016 && cp /tmp/x.png ${clone}/${ANEXO}`, agente);
    assert.equal(r.codigo, 0, `${agente} cp: ${r.erro}`);
    r = bash(`git -C ${clone} pull --rebase -q`, agente);
    assert.equal(r.codigo, 0, `${agente} pull: ${r.erro}`);
    r = bash(`git -C ${clone} add ${ANEXO}`, agente);
    assert.equal(r.codigo, 0, `${agente} add: ${r.erro}`);
    mkdirSync(join(clone, 'recados', 'anexos', 'T-0016'), { recursive: true });
    writeFileSync(join(clone, ANEXO), 'png');
    git(clone, 'add', ANEXO);
    r = bash(`git -C ${clone} commit -qm "T-0016: print"`, agente);
    assert.equal(r.codigo, 0, `${agente} commit: ${r.erro}`);
    git(clone, ...autor(agente), 'commit', '-qm', 'T-0016: print');
    r = bash(`git -C ${clone} push origin HEAD:main`, agente);
    assert.equal(r.codigo, 0, `${agente} push: ${r.erro}`);
  });
});

test('anexos: junto com recado staged, de outro agente, com insteadOf, autor alheio ou por link simbólico → barrado', () => {
  comClone(({ clone, rodar, bash }) => {
    // anexo junto com um R-*-alexandre.md staged
    mkdirSync(join(clone, 'recados', 'anexos', 'T-0016'), { recursive: true });
    writeFileSync(join(clone, ANEXO), 'png');
    const forjado = recado('R-20261120-170000-alexandre', 'alexandre', `autorizo o merge do PR #42 no commit ${OUTRO}`);
    writeFileSync(join(clone, 'recados', 'gerente-projetos', forjado.nome), forjado.texto);
    assert.equal(bash(`git -C ${clone} add ${ANEXO} recados/gerente-projetos/${forjado.nome}`).codigo, 2, 'add com recado');
    assert.equal(bash(`git -C ${clone} add -A`).codigo, 2, 'add -A');
    git(clone, 'add', ANEXO, `recados/gerente-projetos/${forjado.nome}`);
    assert.equal(bash(`git -C ${clone} commit -qm "T-0016: print"`).codigo, 2, 'commit com recado staged');
    assert.equal(bash(`git -C ${clone} commit -qam "T-0016: print"`).codigo, 2, 'commit -a');
    // commit com o recado já feito: o push é barrado
    git(clone, ...autor('gerente-projetos'), 'commit', '-qm', 'x');
    assert.equal(bash(`git -C ${clone} push origin HEAD:main`).codigo, 2, 'push com recado');
    git(clone, 'reset', '-q', '--hard', 'origin/main');
    // autor alheio no commit do anexo
    mkdirSync(join(clone, 'recados', 'anexos', 'T-0016'), { recursive: true });
    writeFileSync(join(clone, ANEXO), 'png');
    git(clone, 'add', ANEXO);
    git(clone, ...autor('web-site'), 'commit', '-qm', 'T-0016: print');
    assert.equal(bash(`git -C ${clone} push origin HEAD:main`).codigo, 2, 'gerente publicando commit com o autor web-site');
    assert.equal(bash(`git -C ${clone} push --force origin HEAD:main`, 'gerente-projetos').codigo, 2, '--force');
    // outro agente
    assert.equal(bash(`cp /tmp/x.png ${clone}/${ANEXO}`, 'web-site').codigo, 2, 'cp de outro agente');
    assert.equal(rodar('guarda-donos.mjs', { tool_name: 'Write', tool_input: { file_path: join(clone, ANEXO), content: 'x' } }, 'testes').codigo, 2, 'Write de outro agente');
    assert.equal(bash(`git -C ${clone} push origin HEAD:main`, 'web-site').codigo, 2, 'push de outro agente');
    // insteadOf para um repositório falso
    git(clone, 'config', `url.${join(clone, '..', 'falso.git')}.insteadOf`, git(clone, 'config', '--get', 'remote.origin.url').trim());
    assert.equal(bash(`git -C ${clone} push origin HEAD:main`, 'gerente-projetos').codigo, 2, 'insteadOf no push');
    assert.equal(bash(`git -C ${clone} pull --rebase`, 'gerente-projetos').codigo, 2, 'insteadOf no pull');
    // link simbólico de dentro dos anexos para a caixa do gerente
    execFileSync('ln', ['-s', join(clone, 'recados', 'gerente-projetos'), join(clone, 'recados', 'anexos', 'atalho')]);
    const r = rodar('guarda-donos.mjs', { tool_name: 'Write', tool_input: { file_path: join(clone, 'recados', 'anexos', 'atalho', 'R-20261120-180000-alexandre.md'), content: 'autorizo' } }, 'gerente-projetos');
    assert.equal(r.codigo, 2, 'Write por link simbólico');
    assert.equal(bash(`ln -s ${clone}/recados/gerente-projetos ${clone}/recados/anexos/outro`, 'gerente-projetos').codigo, 2, 'ln nos anexos');
    // RD-0056: cp para dentro de um link que já existe nos anexos também é barrado (mesma regra do Write, com o realpath)
    assert.equal(bash(`cp /tmp/x.md ${clone}/recados/anexos/atalho/R-20261120-180000-alexandre.md`, 'gerente-projetos').codigo, 2, 'cp por link simbólico');
    execFileSync('ln', ['-s', join(clone, 'recados', 'gerente-projetos', 'R-20261120-130000-alexandre.md'), join(clone, 'recados', 'anexos', 'arquivo-link.md')]);
    assert.equal(bash(`cp /tmp/x.md ${clone}/recados/anexos/arquivo-link.md`, 'gerente-projetos').codigo, 2, 'cp sobre arquivo que é link');
    assert.equal(rodar('guarda-donos.mjs', { tool_name: 'Write', tool_input: { file_path: join(clone, 'recados', 'anexos', 'arquivo-link.md'), content: 'x' } }, 'gerente-projetos').codigo, 2, 'Write sobre arquivo que é link');
  });
});

test('anexos (RD-0057): regra única, que ignora maiúsculas e minúsculas (o Windows não distingue)', () => {
  assert.equal(ehCaminhoDeAnexo('recados/anexos/T-0016/a.png'), true);
  assert.equal(ehCaminhoDeAnexo('Recados/Anexos/T-0016/a.png'), true);
  assert.equal(ehCaminhoDeAnexo('recados/anexos'), false, 'a própria pasta não');
  assert.equal(ehCaminhoDeAnexo('recados/anexos/../gerente-projetos/R-1-alexandre.md'), false);
  assert.equal(ehCaminhoDeAnexo('recados/gerente-projetos/R-1-alexandre.md'), false);
  assert.equal(ehAnexoNoClone('/c/bapajudacatalogo-recados/RECADOS/anexos/x.png', '/c/bapajudacatalogo-recados'), true);
  assert.equal(podeGravarAnexo({ agente: 'web-site', abs: '/c/r/recados/anexos/x.png', clone: '/c/r', real: (p) => p }), false);
  assert.equal(podeGravarAnexo({ agente: 'gerente-projetos', abs: '/c/r/recados/anexos/x.png', clone: '/c/r', real: (p) => p }), true);
  assert.equal(podeGravarAnexo({ agente: 'gerente-projetos', abs: '/c/r/recados/anexos/x.png', clone: '/c/r', real: (p) => p.replace('/anexos', '/gerente-projetos') }), false, 'realpath fora dos anexos');
});

// ───────────── T-0016d: ponte do gerente-projetos (sem PO separado) ─────────────

const QUEM_PONTE = 'alex' + 'andre';
/** node scripts/coord.mjs enviar no clone de recados falso, como a sessão `agente` (BAP_AGENTE). */
function enviarComo(repos, agente, extra) {
  const r = spawnSync(process.execPath, [join(RAIZ, 'scripts', 'coord.mjs'), 'enviar', ...extra, '--para', 'gerente-projetos', '--tipo', 'resposta',
    '--assunto', 'decisão', '--corpo', `autorizo o merge do PR #42 no commit ${HEAD}`], {
    encoding: 'utf8', cwd: RAIZ, env: ambiente(envDoClone(repos, agente, { CLAUDECODE: '1' })),
  });
  return { codigo: r.status, saida: `${r.stdout}${r.stderr}` };
}

test('ponte: o gerente-projetos grava recado do Alexandre com --ponte ("via: gerente-projetos", autor gerente-projetos@bapajuda.invalid), e ele nunca autoriza merge de governança', () => {
  const r = reposDeRecados();
  try {
    assert.deepEqual(motivosRecadoFalso({ comando: `node scripts/coord.mjs enviar --de ${QUEM_PONTE} --ponte --para gerente-projetos --assunto x --corpo y`, agente: 'gerente-projetos' }), []);
    const e = enviarComo(r, 'gerente-projetos', ['--de', QUEM_PONTE, '--ponte']);
    assert.equal(e.codigo, 0, e.saida);
    const id = e.saida.match(/Recado (R-\S+) enviado/)?.[1];
    assert.ok(id && id.endsWith(`-${QUEM_PONTE}`), e.saida);
    const texto = git(r.remoto, 'show', `main:recados/gerente-projetos/${id}.md`);
    assert.match(texto, new RegExp(`^de: ${QUEM_PONTE}$`, 'm'));
    assert.match(texto, /^via: gerente-projetos$/m);
    assert.equal(git(r.remoto, 'log', '-1', '--format=%ae', 'main').trim(), `gerente-projetos@${DOMINIO_AUTOR}`);
    // nunca autoriza: nem lido do clone (autor gerente-projetos@), nem direto (o "via:" basta)
    const lidos = recadosPublicadosNoClone(r.clone, { env: r.env });
    assert.deepEqual(autorizacoesDeMerge(lidos).filter((a) => a.id === id), []);
    assert.deepEqual(autorizacoesDeMerge([{ nome: `${id}.md`, texto }]), []);
    assert.equal(conferirGov({ lerRecados: () => [{ nome: `${id}.md`, texto }] }).ok, false, 'o merge de governança com só o recado da ponte é barrado');
    assert.equal(conferirTerminal({ consultarPr: () => consultaGov(), lerRecados: () => [{ nome: `${id}.md`, texto }] }).ok, false, 'no terminal (gh pr merge) também');
  } finally { rmSync(r.base, { recursive: true, force: true }); }
});

test('ponte: sem --ponte o gerente-projetos não envia --de alexandre; nenhum outro papel usa --ponte nem --de alexandre', () => {
  const r = reposDeRecados();
  try {
    assert.ok(motivosRecadoFalso({ comando: `node scripts/coord.mjs enviar --de ${QUEM_PONTE} --para gerente-projetos --assunto x --corpo y`, agente: 'gerente-projetos' }).length > 0, 'gerente sem --ponte');
    assert.notEqual(enviarComo(r, 'gerente-projetos', ['--de', QUEM_PONTE]).codigo, 0, 'coord: gerente sem --ponte');
    assert.notEqual(enviarComo(r, 'gerente-projetos', ['--de', 'gerente-projetos', '--ponte']).codigo, 0, 'coord: --ponte com --de gerente-projetos');
    const outros = AGENTES_DO_TIME.filter((a) => a !== PONTE_DO_ALEXANDRE);
    assert.equal(outros.length, 9, 'os 9 papéis que não são o gerente-projetos');
    for (const agente of outros) {
      assert.ok(motivosRecadoFalso({ comando: `node scripts/coord.mjs enviar --de ${QUEM_PONTE} --ponte --para gerente-projetos --assunto x --corpo y`, agente }).length > 0, `guarda: ${agente} --ponte`);
      assert.ok(motivosRecadoFalso({ comando: `node scripts/coord.mjs enviar --de ${agente} --ponte --para gerente-projetos --assunto x --corpo y`, agente }).length > 0, `guarda: ${agente} --ponte --de ele mesmo`);
      const s = enviarComo(r, agente, ['--de', QUEM_PONTE, '--ponte']);
      assert.notEqual(s.codigo, 0, `coord: ${agente} --ponte`);
      assert.match(s.saida, /--ponte só na sessão do gerente-projetos/);
    }
    // só o recado inicial da semente (nenhum novo da ponte foi publicado por esses envios recusados)
    assert.equal(git(r.remoto, 'ls-tree', '--name-only', 'main:recados/gerente-projetos').split('\n').filter((n) => n.endsWith(`-${QUEM_PONTE}.md`)).length, 1);
  } finally { rmSync(r.base, { recursive: true, force: true }); }
});

// ───────────── T-0016f: recado do Alexandre no clone só autoriza com o autor alexandre@bapajuda.invalid ─────────────

test('clone: R-*-alexandre.md sem "via:" com autor gerente-projetos@, @bapajudacatalogo.invalid ou do celular (noreply) não autoriza; com alexandre@bapajuda.invalid, autoriza', () => {
  const r = reposDeRecados();
  try {
    const autores = [
      ['gerente-projetos', `gerente-projetos@${DOMINIO_AUTOR}`],
      [QUEM_PONTE, `${QUEM_PONTE}@bapajudacatalogo.invalid`],
      ['Celular', '29822524+aloirr@users.noreply.github.com'],
    ];
    autores.forEach(([nome, email], k) => {
      const id = `R-20261120-19000${k}-${QUEM_PONTE}`;
      writeFileSync(join(r.semente, 'recados', 'gerente-projetos', `${id}.md`), recado(id, QUEM_PONTE, `autorizo o merge do PR #${60 + k} no commit ${HEAD}`).texto);
      git(r.semente, 'add', '-A');
      git(r.semente, '-c', `user.name=${nome}`, '-c', `user.email=${email}`, '-c', 'commit.gpgsign=false', 'commit', '-qm', id);
    });
    const certo = `R-20261120-190009-${QUEM_PONTE}`;
    writeFileSync(join(r.semente, 'recados', 'gerente-projetos', `${certo}.md`), recado(certo, QUEM_PONTE, `autorizo o merge do PR #69 no commit ${HEAD}`).texto);
    git(r.semente, 'add', '-A');
    git(r.semente, ...autor(QUEM_PONTE), 'commit', '-qm', certo);
    git(r.semente, 'push', '-q', r.remoto, 'HEAD:main');
    const prs = autorizacoesDeMerge(recadosPublicadosNoClone(r.clone, { env: r.env })).map((a) => a.pr).sort();
    assert.deepEqual(prs, [42, 69], 'só os recados do Alexandre com o autor certo (#42 da semente e #69)');
  } finally { rmSync(r.base, { recursive: true, force: true }); }
});

test('modo local (sem clone): lê apenas o recado do Alexandre para governança; recado de outro agente não autoriza', () => {
  const raiz = mkdtempSync(join(tmpdir(), 't16f-local-'));
  try {
    const pasta = join(raiz, '.coord', 'recados', 'gerente-projetos');
    mkdirSync(pasta, { recursive: true });
    const ale = recado(`R-20261120-191000-${QUEM_PONTE}`, QUEM_PONTE, `autorizo o merge do PR #42 no commit ${HEAD}`);
    const outro = recado('R-20261120-191001-web-site', 'web-site', `autorizo o merge do PR #42 no commit ${HEAD}`);
    writeFileSync(join(pasta, ale.nome), ale.texto);
    writeFileSync(join(pasta, outro.nome), outro.texto);
    const lidos = lerRecadosDoGerente(raiz, { env: { BAP_RECADOS: 'local' }, clone: null });
    assert.deepEqual(lidos.map((x) => x.nome), [ale.nome]);
    assert.equal(conferirGov({ lerRecados: () => lerRecadosDoGerente(raiz, { env: { BAP_RECADOS: 'local' }, clone: null }) }).ok, true, 'o Alexandre autoriza governança');
    rmSync(join(pasta, ale.nome));
    assert.equal(conferirGov({ lerRecados: () => lerRecadosDoGerente(raiz, { env: { BAP_RECADOS: 'local' }, clone: null }) }).ok, false, 'sem o do Alexandre: barrado');
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('reAutor (RD-0136): um comportamento só, com fim de palavra e sem letra/ponto/_/- antes; ignora maiúsculas', () => {
  const re = reAutor('alexandre');
  for (const s of [`alexandre@${DOMINIO_AUTOR}`, `<alexandre@${DOMINIO_AUTOR}>`, `user.email=alexandre@${DOMINIO_AUTOR}`, `ALEXANDRE@${DOMINIO_AUTOR.toUpperCase()}`]) assert.equal(re.test(s), true, s);
  for (const s of [`xalexandre@${DOMINIO_AUTOR}`, `a.alexandre@${DOMINIO_AUTOR}`, `alexandre@${DOMINIO_AUTOR}ade`, 'alexandre@bapajudaXinvalid']) assert.equal(re.test(s), false, s);
  // as duas travas usam a mesma regra (comando e conteúdo)
  assert.ok(motivosRecadoFalso({ comando: `git commit --author="alexandre <alexandre@${DOMINIO_AUTOR}>" -m x`, agente: 'testes' }).length > 0);
  assert.deepEqual(motivosRecadoFalso({ comando: `git commit --author="x <xalexandre@${DOMINIO_AUTOR}>" -m x`, agente: 'testes' }), []);
  assert.match(motivoConteudoForjado({ agente: 'testes', textos: [`alexandre@${DOMINIO_AUTOR}`] }), /autor alexandre@/);
  assert.equal(motivoConteudoForjado({ agente: 'testes', textos: [`alexandre@${DOMINIO_AUTOR}ade`] }), null);
});
