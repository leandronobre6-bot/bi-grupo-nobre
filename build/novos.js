// build/novos.js - Reconstrói window.NOVOS e window.CLIENTES do comercial.html a partir da API Setti.
// NOVOS    = base de ALUNOS NOVOS: uma linha por aluno unico [primeira_compra, uf]. Denominador do CAC.
// CLIENTES = base de alunos para LTV/especialidades/UF: uma linha por aluno com pedidos, total, extensao/pos,
//            especialidades (bitmask) e ultima compra. Mesma puxada do Setti.
// Roda no GitHub Actions (o runner alcança o Setti; a nuvem do Claude nao).
//
// CACHE (pedido do provedor da API Advance / decisao do CEO 15/12/2026):
//   Nao varrer 60 meses do Setti a cada rodada. O historico antigo fica CACHEADO em data/novos_base.json
//   (chave do aluno em HMAC, nunca o dado original). As rodadas do dia a dia ("window") consultam so os
//   ultimos ~60 dias (mes atual + anterior). A varredura completa (DESDE_YM ate hoje) so roda "quando monta"
//   o cache (scope=full, agendado raro) para pegar o antigo e corrigir devolucoes/alteracoes velhas.
//
// MODO (env NOVOS_MODE): "dump" (so mostra numeros) | "apply" (reescreve/insere os blocos).
// ESCOPO (env NOVOS_SCOPE): "window" (PADRAO: cache + ultimos ~60 dias) | "full" (monta/atualiza o cache).
// Segredos (env): SETTI_KEY. Inicio do historico no full (env DESDE_YM): padrao 2022-01.
// Janela recorrente (env MESES): mes atual + N anteriores (padrao 1 = ~60 dias).
// REPO PUBLICO: o log do Actions e o data/ sao publicos. NUNCA imprimir/gravar nome/CPF/celular/e-mail/codigo de aluno.
//   O comprador so e usado em memoria como CHAVE para deduplicar; no cache guardamos so o HMAC da chave (irreversivel).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MODE = (process.env.NOVOS_MODE || 'dump').toLowerCase();
const SCOPE = (process.env.NOVOS_SCOPE || 'window').toLowerCase();
const SETTI_KEY = process.env.SETTI_KEY;
const DESDE_YM = process.env.DESDE_YM || '2022-01';
const MESES = Number(process.env.MESES || 1); // janela recorrente: mes atual + N anteriores
const SETTI = 'https://educacional24x7.com.br/advance4/api/v1';
const HTML = path.join(__dirname, '..', 'comercial.html');
const CACHE = path.join(__dirname, '..', 'data', 'novos_base.json');

const nn = v => (v && typeof v === 'object') ? (v.nome || v.descricao || v.nm || '') : (v == null ? '' : String(v));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const dig = s => String(s || '').replace(/\D/g, '');

// --- chave anonima do aluno: HMAC(chave, salt derivado da SETTI_KEY). Irreversivel, seguro em repo publico. ---
const SALT = SETTI_KEY ? crypto.createHmac('sha256', SETTI_KEY).update('novos-base-v1').digest('hex') : '';
const hkey = k => crypto.createHmac('sha256', SALT).update(k).digest('hex').slice(0, 32);

// --- Especialidades (mesmas 18 categorias, na mesma ordem = bit 2^indice) ---
const ESPECIALIDADES = ['Combos e bônus', 'Cuidados paliativos', 'Estética', 'Feridas, laser e estomaterapia',
  'Gestão e liderança', 'Neonatal e pediatria', 'Oncologia e hematologia', 'Outros', 'PICC e acessos vasculares',
  'Perícia e forense', 'Saúde da mulher e obstetrícia', 'Saúde do trabalhador', 'Saúde pública',
  'Sutura e procedimentos', 'Taxas e serviços', 'Terapia intensiva e cardiologia', 'USG e POCUS', 'Urgência e emergência'];
const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const KW = [
  [0, /combo|bonus|black friday|natal premiad|esquenta|kit |10 habilita/],
  [14, /agendamento|aula particular|dependencia|estagio|fora do prazo|mais prazo|dentro do prazo|formacao de (turmas|grupos)|formacao grupos|2a via|reagendament|taxa|multa|inscricao pos|nobreplay stream/],
  [16, /\bpocus\b|ultrassonografia|ultrassom|usg beira leito|\busg\b/],
  [9, /pericia|forense|toxicolog/],
  [2, /estetica|cosmetolog|envelhecimento cutaneo|harmoniza|aromaterapia/],
  [3, /ferida|lesao|lesoes|curativo|estomatera|estomiz|ostom|ulcera|pe diabetico|cicatriz|cobertura|\bpele\b|desbridament|laser|pressao|vacuo|incontinencia/],
  [8, /\bpicc\b|acesso venoso|acessos? vascular|puncao|cateter(?!ismo card)|port.?a.?cath|intraosse|linha media|midline|hipodermoclise|jugular|terapia infusional|umbilical|\bavp\b/],
  [10, /obstetr|\bdiu\b|implanon|gestante|\bparto|partograma|cardiotocografia|perineal|aleitamento|saude da mulher|classificacao de risco em obst/],
  [5, /neonatal|pediatric|pediatria|recem.?nascid|prematuro|oncopediatria/],
  [6, /oncolog|hemato|cancer|quimioterap|radioterap/],
  [15, /\buti\b|terapia intensiva|intensivista|cardiolog|\bcardio|ecmo|ventilacao mecanica|hemodinamica|eletrocardiograma|\becg\b|gasometria|choque|paciente critico|paciente grave|drogas vasoativas|hemoterapia|dialise|coagulograma|interpretacao de exames|analgesia|sedacao|bloqueio neuromuscular|sondas, drenos/],
  [17, /urgencia|emergencia|trauma|pre.?hospitalar|suporte (avancado|basico) de vida|primeiros socorros|triagem|classificacao de risco(?!.*obst)|supraglotic|dispositivo intraosseo/],
  [13, /sutura|instrumentacao|prescricao de medicament/],
  [1, /paliativ/],
  [11, /trabalhador|ocupacional|ergonomia|e.?social|do trabalho|no trabalho|seguranca do trabalho|psicodinamica/],
  [12, /saude da familia|saude publica|\bnasf\b|atencao basica|vacin|imuniza|epidemiolog|vigilancia em saude|sistemas de saude/],
  [4, /gestao|gerenciament|lideranca|auditoria|compliance|qualidade|negociacao|logistica|supply|\bmba\b|administracao de medicament|educacao continuada|seguranca do paciente/]
];
function bitsCurso(nomeRaw) {
  const nome = semAcento(nomeRaw);
  let b = 0, achou = false;
  for (const [idx, re] of KW) { if (re.test(nome)) { b |= (1 << idx); achou = true; } }
  if ((b & (1 << 8)) && (b & (1 << 16)) && !/obst/.test(nome)) b &= ~(1 << 16);
  if (!achou) b |= (1 << 7); // Outros
  return b;
}

function isoData(s) {
  s = String(s || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{2})-(\d{2})-(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return s.slice(0, 10);
}

const fmtDate = x => `${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')}/${x.getFullYear()}`;
const ymDe = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

// lista de meses {ini,fim,ym} de um YM inicial (inclusive) ate o mes atual
function janelasDesde(desdeYm) {
  const [ay, am] = desdeYm.split('-').map(Number);
  const hoje = new Date();
  const out = [];
  let y = ay, mo = am - 1;
  while (y < hoje.getFullYear() || (y === hoje.getFullYear() && mo <= hoje.getMonth())) {
    const ini = new Date(y, mo, 1), fim = new Date(y, mo + 1, 0);
    out.push({ ini: fmtDate(ini), fim: fmtDate(fim), ym: ymDe(ini) });
    mo++; if (mo > 11) { mo = 0; y++; }
  }
  return out;
}
// janela recorrente: mes atual + N anteriores
function janelaRecente(mesesAtras) {
  const hoje = new Date(); const out = [];
  for (let k = mesesAtras; k >= 0; k--) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - k, 1);
    const ini = new Date(d.getFullYear(), d.getMonth(), 1), fim = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    out.push({ ini: fmtDate(ini), fim: fmtDate(fim), ym: ymDe(ini) });
  }
  return out;
}
// meses de (ym exclusivo) ate hoje -> usado no window para cobrir de (cutoff+1) ate agora, sem buracos
function mesesApos(cutoffYm) {
  const [cy, cm] = cutoffYm.split('-').map(Number); // cm 1-12
  const hoje = new Date(); const out = [];
  let y = cy, mo = cm; // comeca no mes seguinte ao cutoff (cm ja e 1-based = proximo indice 0-based)
  while (y < hoje.getFullYear() || (y === hoje.getFullYear() && mo <= hoje.getMonth())) {
    const ini = new Date(y, mo, 1), fim = new Date(y, mo + 1, 0);
    out.push({ ini: fmtDate(ini), fim: fmtDate(fim), ym: ymDe(ini) });
    mo++; if (mo > 11) { mo = 0; y++; }
  }
  return out;
}
// ym do mes atual menos n meses
function cutoffPadrao(nAntes) {
  const hoje = new Date();
  const d = new Date(hoje.getFullYear(), hoje.getMonth() - nAntes, 1);
  return ymDe(d);
}

async function setti(ini, fim) {
  const u = `${SETTI}/educacional/pacotescurso/listar?cod_unidade=1&status=3,5&dt_fechamento_ini=${ini}&dt_fechamento_fim=${fim}`;
  const res = await fetch(u, { headers: { 'X-Api-Key': SETTI_KEY } });
  if (!res.ok) throw new Error('Setti HTTP ' + res.status + ' em ' + ini + '..' + fim);
  const j = await res.json();
  return j.data || [];
}

function chaveAluno(comp) {
  const cod = nn(comp.codigo); if (cod) return 'c:' + cod;
  const cpf = dig(comp.cpf); if (cpf.length >= 11) return 'd:' + cpf;
  const email = String(comp.email || '').trim().toLowerCase(); if (email) return 'e:' + email;
  const nome = String(comp.nome || '').trim().toLowerCase(); return nome ? 'n:' + nome : '';
}

// Agrega os pedidos de uma lista de janelas num mapa hkey->acumulador e no faturamento por mes.
async function agrega(janelas) {
  const aluno = new Map();
  const fatMes = {};
  let totPedidos = 0;
  for (const j of janelas) {
    let pedidos;
    try { pedidos = await setti(j.ini, j.fim); } catch (e) { console.error('ERRO Setti ' + j.ym + ': ' + e.message); throw e; }
    totPedidos += pedidos.length;
    for (const p of pedidos) {
      const comp = p.comprador || {};
      const data = isoData(p.dt_fechamento);
      if (!data) continue;
      const itens = p.itens || [];
      const matr = r2(p.vl_matricula);
      let valPed = 0, temValido = false;
      for (const it of itens) { valPed += r2(it.vl_curso) - r2(it.vl_acrescimo); if (!it.dt_devolucao) temValido = true; }
      valPed = r2(valPed - matr);
      if (!itens.length) temValido = true;
      const ymPed = data.slice(0, 7);
      fatMes[ymPed] = r2((fatMes[ymPed] || 0) + valPed);
      const kraw = chaveAluno(comp);
      if (!kraw || !temValido) continue;
      const k = hkey(kraw);
      const uf = nn((comp.endereco || {}).uf || comp.uf || '');
      let a = aluno.get(k);
      if (!a) { a = { pr: data, uf, ul: data, peds: new Set(), tt: 0, vx: 0, vp: 0, px: '', pp: '', b: 0 }; aluno.set(k, a); }
      if (data < a.pr) { a.pr = data; a.uf = uf; }
      if (data > a.ul) a.ul = data;
      a.peds.add(String(p.num_pedido || p.cod_pedido || (data + Math.random())));
      a.tt = r2(a.tt + valPed);
      for (const it of itens) {
        if (it.dt_devolucao) continue;
        a.b |= bitsCurso(nn(it.curso));
        const nat = nn(it.natureza);
        const vit = r2(r2(it.vl_curso) - r2(it.vl_acrescimo));
        if (nat === 'Extensão') { a.vx = r2(a.vx + vit); if (!a.px || data < a.px) a.px = data; }
        else if (nat === 'Pós graduação') { a.vp = r2(a.vp + vit); if (!a.pp || data < a.pp) a.pp = data; }
      }
    }
    if (pedidos.length) console.log('  ' + j.ym + ': ' + pedidos.length + ' pedidos | alunos unicos nesta puxada: ' + aluno.size);
  }
  return { aluno, fatMes, totPedidos };
}

// converte o mapa (com Set de pedidos) para o formato enxuto do cache (pc = qtd de pedidos)
function mapParaCache(aluno) {
  const o = {};
  for (const [k, a] of aluno) o[k] = { pr: a.pr, uf: a.uf, ul: a.ul, pc: a.peds.size, tt: a.tt, vx: a.vx, vp: a.vp, px: a.px, pp: a.pp, b: a.b };
  return o;
}

// une a base congelada (cache: {hkey:{pr,uf,ul,pc,tt,vx,vp,px,pp,b}}) com o mapa da janela recente (Set de peds).
// frozen e janela sao DISJUNTOS por mes, entao somar e seguro (sem risco de contar pedido 2x).
function uneBases(frozen, aluno) {
  const out = new Map();
  const add = (k, src, pc) => {
    let a = out.get(k);
    if (!a) { out.set(k, { pr: src.pr, uf: src.uf, ul: src.ul, pc: pc, tt: src.tt, vx: src.vx, vp: src.vp, px: src.px, pp: src.pp, b: src.b }); return; }
    if (src.pr < a.pr) { a.pr = src.pr; a.uf = src.uf; }
    if (src.ul > a.ul) a.ul = src.ul;
    a.pc += pc; a.tt = r2(a.tt + src.tt); a.vx = r2(a.vx + src.vx); a.vp = r2(a.vp + src.vp);
    if (src.px && (!a.px || src.px < a.px)) a.px = src.px;
    if (src.pp && (!a.pp || src.pp < a.pp)) a.pp = src.pp;
    a.b |= src.b;
  };
  for (const k of Object.keys(frozen || {})) add(k, frozen[k], frozen[k].pc);
  for (const [k, a] of aluno) add(k, a, a.peds.size);
  return out;
}

function escreveBlocos(merged, fatMesAll, fonteTxt) {
  const alunos = [...merged.values()];
  const rowsNovos = alunos.map(a => [a.pr, a.uf]).sort((x, y) => x[0].localeCompare(y[0]));
  const rowsCli = alunos.map(a => [a.pr, a.uf, a.pc, r2(a.tt), r2(a.vx), r2(a.vp), a.px || '', a.pp || '', a.b, a.ul])
    .sort((x, y) => x[0].localeCompare(y[0]));

  const novosMes = {};
  for (const r of rowsNovos) { const ym = r[0].slice(0, 7); novosMes[ym] = (novosMes[ym] || 0) + 1; }
  console.log('Alunos unicos: ' + alunos.length);
  const meses = Object.keys(novosMes).sort().slice(-8);
  console.log('Alunos novos / faturamento por mes (ultimos 8):');
  for (const m of meses) console.log('  ' + m + ': novos=' + (novosMes[m] || 0) + ' | faturamento=R$' + r2(fatMesAll[m] || 0));
  const dist = ESPECIALIDADES.map(() => 0);
  for (const a of alunos) for (let i = 0; i < 18; i++) if (a.b & (1 << i)) dist[i]++;
  console.log('Especialidades (alunos com o bit):');
  ESPECIALIDADES.forEach((nm, i) => console.log('  ' + String(i).padStart(2) + ' ' + nm.padEnd(34) + dist[i]));

  if (alunos.length < 100) { console.error('ABORTA: so ' + alunos.length + ' alunos (<100); nao gravar.'); process.exit(1); }
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, NOVOS_MODE=apply.'); return false; }

  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  const objNovos = {
    gerado: carimbo,
    obs: 'Uma linha por aluno unico (chave = codigo/CPF/e-mail/nome do Setti, usada so para deduplicar e NUNCA guardada; no cache guardamos so o HMAC). Data da primeira compra fechada sem devolucao. Denominador do CAC.',
    fonte: fonteTxt,
    cols: ['primeira_compra', 'uf'], rows: rowsNovos, total_alunos: rowsNovos.length, novos_mes: novosMes, faturamento_mes: fatMesAll
  };
  const objCli = {
    gerado: carimbo,
    obs: 'Uma linha por aluno (dedup por codigo/CPF/e-mail/nome do Setti, sem guardar nenhum). So pedidos fechados sem devolucao. Via API Setti.',
    especialidades: ESPECIALIDADES,
    cols: ['primeira_compra', 'uf', 'pedidos', 'total', 'valor_extensao', 'valor_pos', 'primeira_extensao', 'primeira_pos', 'especialidades_bits', 'ultima_compra'],
    rows: rowsCli
  };
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  let iN = -1, iC = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('window.NOVOS=') === 0) iN = i;
    if (lines[i].indexOf('window.CLIENTES=') === 0) iC = i;
  }
  const linhaN = 'window.NOVOS=' + JSON.stringify(objNovos) + ';';
  const linhaC = 'window.CLIENTES=' + JSON.stringify(objCli) + ';';
  if (iC >= 0) lines[iC] = linhaC; else throw new Error('nao achei window.CLIENTES para reescrever');
  if (iN >= 0) lines[iN] = linhaN;
  else { const pos = (iC >= 0 ? iC : lines.length - 1) + 1; lines.splice(pos, 0, linhaN); }
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.NOVOS (' + rowsNovos.length + ') e window.CLIENTES (' + rowsCli.length + ') atualizados. gerado=' + carimbo);
  return true;
}

function lerCache() {
  try { return JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { return null; }
}

async function main() {
  if (!SETTI_KEY) throw new Error('Falta segredo SETTI_KEY');
  console.log('== NOVOS/CLIENTES (Setti -> BI) == MODE=' + MODE + ' SCOPE=' + SCOPE);

  if (SCOPE === 'full') {
    // ---- MONTA/ATUALIZA o cache: varre todo o historico UMA vez (so quando monta) ----
    // Separa por DATA DO PEDIDO: congelado = meses ate o cutoff; recente = janela de ~60 dias.
    // (um aluno com compras dos dois lados tem a parte antiga no congelado e a recente na janela; somadas nos blocos,
    //  mas o cache guarda so a parte antiga, para o window nao recontar as recentes = sem dupla contagem.)
    const cutoff = cutoffPadrao(MESES + 1);
    const todos = janelasDesde(DESDE_YM);
    const frozenJan = todos.filter(j => j.ym <= cutoff);
    const recenteJan = mesesApos(cutoff); // = mes atual + MESES anteriores (logo apos o full)
    console.log('FULL: congela ' + frozenJan[0].ym + '..' + cutoff + ' (' + frozenJan.length + ' meses) + recente ' + recenteJan.map(j => j.ym).join(','));
    const rf = await agrega(frozenJan);
    const rr = await agrega(recenteJan);
    const cacheObj = { v: 1, gerado: new Date().toISOString(), cutoffYm: cutoff, alunos: mapParaCache(rf.aluno), fatMes: rf.fatMes };
    const merged = uneBases(cacheObj.alunos, rr.aluno);
    const fatMesAll = Object.assign({}, rf.fatMes, rr.fatMes);
    const escreveu = escreveBlocos(merged, fatMesAll, 'API Setti Advance (GitHub Actions): base completa desde ' + DESDE_YM + ' (rebuild do cache), status Fechado (3,5).');
    if (escreveu) { // so grava o cache quando de fato aplicou (dump nao mexe em nada)
      fs.mkdirSync(path.dirname(CACHE), { recursive: true });
      fs.writeFileSync(CACHE, JSON.stringify(cacheObj));
      console.log('Cache gravado: cutoff<=' + cutoff + ' | alunos congelados=' + Object.keys(cacheObj.alunos).length + ' | recentes=' + rr.aluno.size);
    }
    return;
  }

  // ---- WINDOW (padrao): cache + ESTRITAMENTE os ultimos ~60 dias ----
  const cache = lerCache();
  if (!cache || !cache.alunos || !cache.cutoffYm) {
    console.error('SEM CACHE: rode primeiro com NOVOS_SCOPE=full para montar data/novos_base.json. Nada alterado.');
    process.exit(1);
  }
  // janela recorrente = mes atual + MESES anteriores (= ~60 dias). SEMPRE so isso vai a API no dia a dia.
  const recorrente = janelaRecente(MESES);
  const winStart = recorrente[0].ym; // primeiro mes da janela de 60 dias

  // FOLD: meses que ja sairam da janela de 60 dias mas ainda nao estao congelados (cutoff < ym < winStart).
  // Acontece so na virada de mes: consulta esse(s) mes(es) UMA vez, congela no cache e avanca o cutoff.
  let frozen = cache.alunos;
  let fatFrozen = Object.assign({}, cache.fatMes);
  let cutoff = cache.cutoffYm;
  const fold = mesesApos(cache.cutoffYm).filter(j => j.ym < winStart);
  if (fold.length) {
    console.log('FOLD (congelando mes que saiu da janela de 60 dias): ' + fold.map(j => j.ym).join(', '));
    const rf = await agrega(fold);
    const novoFrozenMap = uneBases(frozen, rf.aluno);     // soma seguro (meses disjuntos)
    frozen = {}; for (const [k, a] of novoFrozenMap) frozen[k] = a;
    for (const [m, v] of Object.entries(rf.fatMes)) fatFrozen[m] = v;
    cutoff = fold[fold.length - 1].ym;                     // avanca o cutoff ate o mes anterior a janela
    if (MODE === 'apply') {
      fs.writeFileSync(CACHE, JSON.stringify({ v: 1, gerado: new Date().toISOString(), cutoffYm: cutoff, alunos: frozen, fatMes: fatFrozen }));
      console.log('Cache avancado: cutoff<=' + cutoff + ' | alunos congelados=' + Object.keys(frozen).length);
    }
  }

  console.log('WINDOW: congelado<=' + cutoff + ' | consulta ' + recorrente.length + ' meses (' + recorrente[0].ym + '..' + recorrente[recorrente.length - 1].ym + ')');
  const { aluno, fatMes } = await agrega(recorrente);
  const merged = uneBases(frozen, aluno);
  const fatMesAll = Object.assign({}, fatFrozen, fatMes);
  // sanity: nunca menos alunos que o congelado
  if (merged.size < Object.keys(frozen).length) { console.error('ABORTA: base unida (' + merged.size + ') < congelado (' + Object.keys(frozen).length + ').'); process.exit(1); }
  escreveBlocos(merged, fatMesAll, 'API Setti Advance (GitHub Actions): historico em cache + ultimos ~60 dias ao vivo, status Fechado (3,5).');
}

if (require.main === module) {
  main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
} else {
  module.exports = { bitsCurso, ESPECIALIDADES };
}
