// build/comercial_ops.js - Reconstrói os blocos operacionais do comercial.html pela API do Kommo:
//   window.FILA   (fila de leads abertos + SLA): rows de leads abertos parados, por vendedor/funil/etapa.
//   window.RETORNO (follow-up): por vendedor, leads ativos e quantos sem retorno ha 3/6/10/15/20/25 dias (cols: ativos,s3,s6,s15,s25,s10,s20).
// Roda no GitHub Actions, de 2 em 2 horas, SEM Windsor/Drive/Claude.
// MODO (env OPS_MODE): "dump" (PADRAO: so mostra, NAO altera) | "apply" (reescreve os blocos).
// Segredo: KOMMO_TOKEN. "Parado"/"sem retorno" medidos por updated_at do lead (mesmo criterio do bloco atual).
// REPO PUBLICO: o log e publico. So numeros e nomes de vendedor/funil; NUNCA nome/telefone de cliente.

const fs = require('fs');
const path = require('path');

const MODE = (process.env.OPS_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const HTML = path.join(__dirname, '..', 'comercial.html');
const WON = 142, LOST = 143;
// funis de venda (mesmos do bloco Kommo); fila/follow-up so dos leads abertos destes funis
const FUNIS_VENDA = ['Comercial', 'Recuperação', 'Pós Graduação', 'Pós Presencial SP 2027', 'Leandro', 'Comercial Grupo Nobre', 'Comercial Bate Meta'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const r1 = n => Math.round((Number(n) || 0) * 10) / 10;
const toks = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z]+/).filter(t => t.length > 1);
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
const ALIAS = [{ tem: ['matheus'], nome: 'Matheus Gato' }];
// Classe da fila (as 5 que o painel usa: aguardando, quente, medio, pos, follow), derivada do funil + etapa.
function classeFila(funil, etapa) {
  const f = String(funil || '').toLowerCase();
  const e = String(etapa || '').toLowerCase();
  if (/p[oó]s/.test(f)) return 'pos';
  if (/sem resposta|aguard|sem retorno|nao respon/.test(e)) return 'aguardando';
  if (/proposta|negocia|fechamento|quente|checkout|carrinho|pagamento|boleto|pix|cart[aã]o/.test(e)) return 'quente';
  if (/follow|retorno|disparo|recuper|reativa/.test(e) || /recupera/.test(f)) return 'follow';
  return 'medio';
}
function normVend(apiName) {
  const at = new Set(toks(apiName));
  if (at.size === 0) return 'Sem responsável';
  if (at.has('julio') || (at.has('leandro') && at.has('nobre'))) return 'Grupo Nobre';
  for (const a of ALIAS) if (a.tem.every(t => at.has(t))) return a.nome;
  return titulo(apiName);
}

async function kget(pathq) {
  let lastErr;
  for (let tent = 1; tent <= 5; tent++) {
    await sleep(tent === 1 ? 160 : 160 * tent); // backoff
    try {
      const r = await fetch(KOMMO + pathq, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } });
      if (r.status === 204) return { _s: 204, _embedded: {} };
      if (r.status === 429) { await sleep(2000); continue; } // rate limit
      const j = await r.json().catch(() => ({})); j._s = r.status; return j;
    } catch (e) { lastErr = e; } // fetch failed (rede): tenta de novo
  }
  throw lastErr || new Error('kget falhou: ' + pathq);
}
async function todosUsuarios() {
  const map = {};
  for (let page = 1; page <= 20; page++) {
    const j = await kget(`/api/v4/users?page=${page}&limit=250`);
    const us = (j._embedded && j._embedded.users) || [];
    for (const u of us) map[u.id] = u.name;
    if (us.length < 250) break;
  }
  return map;
}
async function pipelines() {
  const j = await kget('/api/v4/leads/pipelines');
  const ps = (j._embedded && j._embedded.pipelines) || [];
  const out = {};
  for (const p of ps) {
    const st = {}; const sts = (p._embedded && p._embedded.statuses) || [];
    for (const s of sts) st[s.id] = s.name;
    out[p.id] = { name: p.name, statuses: st };
  }
  return out;
}
// puxa TODOS os leads do funil (sem filtro de data) e filtra abertos no codigo
async function leadsDoFunil(pipeId) {
  const leads = [];
  for (let page = 1; page <= 200; page++) {
    let j;
    try { j = await kget(`/api/v4/leads?filter[pipeline_id][]=${pipeId}&page=${page}&limit=250`); }
    catch (e) { console.log(`  funil ${pipeId} parou na pagina ${page} (${e && e.message}); segue com o que ja veio`); break; }
    const ls = (j._embedded && j._embedded.leads) || [];
    for (const l of ls) leads.push(l);
    if (ls.length < 250) break;
  }
  return leads;
}
function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome + '=');
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}

async function main() {
  if (!TOKEN) throw new Error('Falta segredo KOMMO_TOKEN');
  console.log('== comercial_ops (FILA/RETORNO) == MODE=' + MODE);
  const agora = Date.now();
  const users = await todosUsuarios();
  const pipes = await pipelines();
  const alvos = Object.entries(pipes).filter(([id, p]) => FUNIS_VENDA.includes(p.name));
  console.log('Funis de venda: ' + alvos.map(([id, p]) => p.name).join(', '));

  const filaRows = [];
  const ret = {}; // vendedor -> {ativos, s3, s6, s15, s25}
  let totalAbertos = 0;
  for (const [pid, p] of alvos) {
    const leads = await leadsDoFunil(pid);
    const etq = {};
    for (const l of leads) {
      if (l.status_id === WON || l.status_id === LOST) continue; // so abertos
      if (p.name === 'Comercial') { const e0 = p.statuses[l.status_id] || l.status_id; etq[e0] = (etq[e0] || 0) + 1; }
      totalAbertos++;
      const vend = normVend(users[l.responsible_user_id] || '');
      const etapa = p.statuses[l.status_id] || ('status ' + l.status_id);
      const upd = Number(l.updated_at || l.created_at || 0) * 1000;
      const horasParado = upd ? r1((agora - upd) / 3600000) : 0;
      const dias = horasParado / 24;
      const price = Number(l.price) || 0;
      filaRows.push([vend, l.id, p.name, etapa, 0, horasParado, horasParado, price, classeFila(p.name, etapa)]);
      if (/^(sem resposta|ba[uú])$/i.test(String(etapa).trim())) continue; // SEM RESPOSTA e Baú nao contam como ativos (decisao do CEO 18/12/2026)
      if (p.name !== 'Comercial') continue; // RETORNO (abertos e sem retorno) e so do funil Comercial (decisao de 17/12/2026)
      if (!ret[vend]) ret[vend] = { ativos: 0, s3: 0, s6: 0, s15: 0, s25: 0, s10: 0, s20: 0 };
      ret[vend].ativos++;
      if (dias >= 3) ret[vend].s3++;
      if (dias >= 6) ret[vend].s6++;
      if (dias >= 15) ret[vend].s15++;
      if (dias >= 25) ret[vend].s25++;
      if (dias >= 10) ret[vend].s10++;
      if (dias >= 20) ret[vend].s20++;
    }
    if (p.name === 'Comercial') console.log('Comercial, abertos por etapa: ' + JSON.stringify(etq));
  }
  // FILA = lista ACIONAVEL (nao o backlog morto inteiro): leads com valor, parados ate 30 dias.
  // Equilibrada por vendedor (ate 130 por vendedor, os mais parados primeiro) para cada painel ter dados
  // sem inchar o HTML. O backlog completo aparece agregado no RETORNO.
  const candidatos = filaRows
    .filter(r => (Number(r[7]) || 0) > 0 && r[5] >= 1 && r[5] <= 720)
    .sort((a, b) => b[5] - a[5]);
  const porVend = {};
  const filaAcionavel = [];
  for (const r of candidatos) { const v = r[0]; porVend[v] = (porVend[v] || 0) + 1; if (porVend[v] <= 130) filaAcionavel.push(r); }
  // distribuicao de classes (conferencia)
  const distCl = {}; filaAcionavel.forEach(r => distCl[r[8]] = (distCl[r[8]] || 0) + 1);
  console.log('FILA acionavel classes: ' + JSON.stringify(distCl));
  // fila completa ordenada (para totais)
  filaRows.sort((a, b) => b[5] - a[5]);
  const retRows = Object.entries(ret).map(([v, o]) => [v, o.ativos, o.s3, o.s6, o.s15, o.s25, o.s10, o.s20]).sort((a, b) => b[1] - a[1]);

  console.log('Leads abertos nos funis de venda: ' + totalAbertos);
  console.log('RETORNO (follow-up) por vendedor [ativos, sem_retorno 3/6/15/25 dias]:');
  retRows.forEach(r => console.log(`  ${r[0]}: ativos=${r[1]} | 3d=${r[2]} 6d=${r[3]} 15d=${r[4]} 25d=${r[5]}`));
  const paradoMais7 = filaRows.filter(r => r[5] >= 168).length;
  console.log(`FILA: ${filaRows.length} leads abertos; ${paradoMais7} parados ha mais de 7 dias. Top 3 parados (h): ` + filaRows.slice(0, 3).map(r => r[0] + ' ' + r[5] + 'h ' + r[2]).join(' | '));

  if (totalAbertos === 0) { console.error('ABORTA: 0 leads abertos; nao mexer.'); process.exit(1); }
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, OPS_MODE=apply.'); return; }

  // APPLY: reescreve FILA.rows/totais/gerado e RETORNO.rows/gerado, preservando o resto (sla, regras)
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const carimbo = new Date(agora - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  const F = carregaBloco(lines, 'FILA');
  F.obj.rows = filaAcionavel; F.obj.gerado = carimbo;
  F.obj.totais = { abertos: filaRows.length, acionaveis: filaAcionavel.length, parado_7d: paradoMais7, valor: r1(filaAcionavel.reduce((s, r) => s + (Number(r[7]) || 0), 0)) };
  lines[F.idx] = 'window.FILA=' + JSON.stringify(F.obj) + ';';
  const R = carregaBloco(lines, 'RETORNO');
  R.obj.rows = retRows; R.obj.gerado = carimbo;
  R.obj.cols = ['vendedor','ativos','sem_retorno_3','sem_retorno_6','sem_retorno_15','sem_retorno_25','sem_retorno_10','sem_retorno_20'];
  R.obj.regra = 'Leads abertos no funil Comercial por vendedor e dias desde a última mensagem enviada por uma pessoa da equipe (robô e disparo não contam). Atualiza de 2 em 2 horas.';
  lines[R.idx] = 'window.RETORNO=' + JSON.stringify(R.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.FILA e window.RETORNO reescritos. gerado=' + carimbo);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
