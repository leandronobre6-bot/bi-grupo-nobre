// build/kommo_bi.js - Reconstrói window.KOMMO do comercial.html pela API do Kommo (Grupo Nobre).
// Roda no GitHub Actions. MODO (env KOMMO_BI_MODE): "dump" (PADRAO: so mostra, NAO altera) | "apply" (reescreve o bloco).
// Segredo (env): KOMMO_TOKEN (token de longa duracao). Janela (env KMESES): mes atual + N anteriores (padrao 1).
// Bloco: cols=[quinzena,vendedor,funil,novos,ganhos,valor_ganhos,perdidos]. Quinzena A=dia 1-14, B=dia 15+.
//   novos = leads criados na quinzena (por created_at); ganhos/perdidos por closed_at; valor_ganhos = soma do price dos ganhos.
//   vendedor = responsavel atual do lead, no padrao do BI (Leandro Nobre + Julio = "Grupo Nobre").
// REPO PUBLICO: o log e publico. NUNCA imprimir nome/telefone/CPF/e-mail de cliente (aqui so lidamos com numeros e nomes de vendedor/funil).

const fs = require('fs');
const path = require('path');

const MODE = (process.env.KOMMO_BI_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KMESES = Number(process.env.KMESES || 1);
const KOMMO = 'https://gruponobre.kommo.com';
const HTML = path.join(__dirname, '..', 'comercial.html');

// Funis de VENDA que entram no bloco (mesmo conjunto do bloco atual). Casamento por NOME do funil.
const FUNIS_BI = ['Comercial', 'Recuperação', 'Pós Graduação', 'Pós Presencial SP 2027', 'Leandro', 'Comercial Grupo Nobre'];
const WON = 142, LOST = 143;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const toks = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z]+/).filter(t => t.length > 1);
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());

async function kget(pathq) {
  await sleep(140); // ~7 req/s
  const r = await fetch(KOMMO + pathq, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } });
  if (r.status === 204) return { _s: 204, _embedded: {} };
  const j = await r.json().catch(() => ({})); j._s = r.status; return j;
}

function carregaBloco() {
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  let idx = -1;
  for (let i = 0; i < lines.length; i++) { if (lines[i].indexOf('window.KOMMO=') === 0) { idx = i; break; } }
  if (idx < 0) throw new Error("nao achei 'window.KOMMO=' em comercial.html");
  const obj = JSON.parse(lines[idx].replace(/^window\.KOMMO=/, '').replace(/;\s*$/, ''));
  return { lines, idx, obj };
}

// quinzena BRT a partir de um timestamp (segundos unix do Kommo)
function quinzena(unixSec) {
  if (!unixSec) return null;
  const d = new Date(Number(unixSec) * 1000 - 3 * 3600 * 1000); // BRT
  const y = d.getUTCFullYear(), m = String(d.getUTCMonth() + 1).padStart(2, '0'), dia = d.getUTCDate();
  return `${y}-${m}-${dia <= 14 ? 'A' : 'B'}`;
}
function ymDeQuinzena(q) { return q.slice(0, 7); }

// vendedor no padrao do BI: casa o nome do usuario do Kommo com a lista do bloco; Leandro Nobre/Julio -> "Grupo Nobre"
function normVend(apiName, base) {
  const at = new Set(toks(apiName));
  if (at.size === 0) return 'Sem responsável';
  if (at.has('julio') || (at.has('leandro') && at.has('nobre'))) return 'Grupo Nobre';
  let best = null, bl = -1;
  for (const s of base) { if (s === 'Grupo Nobre') continue; const st = toks(s); if (st.length && st.every(t => at.has(t)) && st.length > bl) { best = s; bl = st.length; } }
  return best || titulo(apiName);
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

async function pipelinesPorNome() {
  const j = await kget('/api/v4/leads/pipelines');
  const ps = (j._embedded && j._embedded.pipelines) || [];
  const out = {};
  for (const p of ps) out[p.id] = p.name;
  return out;
}

// Puxa por DATA DE CRIACAO (enxuto; o filtro por updated_at traz quase tudo porque os robos tocam todos os leads).
// Usa uma janela de criacao mais larga (pullUnix) para pegar leads criados antes mas FECHADOS dentro da janela do bloco.
async function leadsDoFunil(pipeId, pullUnix) {
  const leads = [];
  for (let page = 1; page <= 60; page++) {
    const j = await kget(`/api/v4/leads?filter[pipeline_id][]=${pipeId}&filter[created_at][from]=${pullUnix}&page=${page}&limit=250`);
    const ls = (j._embedded && j._embedded.leads) || [];
    for (const l of ls) leads.push(l);
    if (ls.length < 250) break;
  }
  return leads;
}

async function main() {
  if (!TOKEN) throw new Error('Falta segredo KOMMO_TOKEN');
  console.log('== KOMMO (bloco do BI) == MODE=' + MODE + ' KMESES=' + KMESES);
  const { lines, idx, obj } = carregaBloco();
  const vendBase = [...new Set(obj.rows.map(r => r[1]))];

  // JANELA DE ESCRITA: reconstroi as quinzenas de (mes atual - KMESES) ate hoje.
  const hoje = new Date(Date.now() - 3 * 3600 * 1000);
  const ini = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - KMESES, 1, 3, 0, 0)); // 00:00 BRT
  const ymMin = `${ini.getUTCFullYear()}-${String(ini.getUTCMonth() + 1).padStart(2, '0')}`;
  // JANELA DE PUXADA (por data de criacao): mais larga, para pegar leads criados antes mas fechados dentro da janela de escrita.
  const pullIni = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() - (KMESES + 3), 1, 3, 0, 0));
  const pullUnix = Math.floor(pullIni.getTime() / 1000);
  console.log('Janela de escrita: quinzenas a partir de ' + ymMin + ' | puxada por created_at >= ' + pullIni.toISOString());

  const users = await todosUsuarios();
  console.log('Usuarios do Kommo: ' + Object.keys(users).length);
  const pipes = await pipelinesPorNome();
  const alvos = Object.entries(pipes).filter(([id, nome]) => FUNIS_BI.includes(nome));
  console.log('Funis encontrados: ' + JSON.stringify(alvos.map(([id, n]) => n)));
  const faltando = FUNIS_BI.filter(n => !alvos.some(([id, nn]) => nn === n));
  if (faltando.length) console.log('AVISO: funis do bloco nao achados na conta: ' + JSON.stringify(faltando));

  // agrega: chave `${quinzena}|${vendedor}|${funil}` -> {novos,ganhos,valor,perdidos}
  const agg = {};
  const bump = (q, vend, fun, campo, val) => {
    if (!q || ymDeQuinzena(q) < ymMin) return; // so quinzenas da janela
    const k = q + '|' + vend + '|' + fun;
    if (!agg[k]) agg[k] = { q, vend, fun, novos: 0, ganhos: 0, valor: 0, perdidos: 0 };
    agg[k][campo] += val;
  };
  let totLeads = 0;
  for (const [pid, fnome] of alvos) {
    const leads = await leadsDoFunil(pid, pullUnix);
    totLeads += leads.length;
    console.log(`Funil ${fnome} (${pid}): ${leads.length} leads criados na janela de puxada`);
    for (const l of leads) {
      const vend = normVend(users[l.responsible_user_id] || '', vendBase);
      const qCri = quinzena(l.created_at);
      if (qCri) bump(qCri, vend, fnome, 'novos', 1);
      if (l.status_id === WON) { const q = quinzena(l.closed_at || l.updated_at); bump(q, vend, fnome, 'ganhos', 1); bump(q, vend, fnome, 'valor', Number(l.price) || 0); }
      else if (l.status_id === LOST) { const q = quinzena(l.closed_at || l.updated_at); bump(q, vend, fnome, 'perdidos', 1); }
    }
  }
  const novasRows = Object.values(agg).map(a => [a.q, a.vend, a.fun, a.novos, a.ganhos, r2(a.valor), a.perdidos]);
  console.log(`Total leads: ${totLeads} | linhas novas (quinzenas da janela): ${novasRows.length}`);

  // CONFERENCIA: compara com o bloco atual nas MESMAS quinzenas
  const chave = r => r[0] + '|' + r[1] + '|' + r[2];
  const antigasJanela = obj.rows.filter(r => ymDeQuinzena(r[0]) >= ymMin);
  const preservadas = obj.rows.filter(r => ymDeQuinzena(r[0]) < ymMin);
  console.log(`Linhas atuais: ${obj.rows.length} | preservadas (fora da janela): ${preservadas.length} | na janela (serao trocadas): ${antigasJanela.length}`);
  const mapNovo = new Map(novasRows.map(r => [chave(r), r]));
  // totais por quinzena para o CEO conferir
  const porQz = {};
  for (const r of novasRows) { const q = r[0]; if (!porQz[q]) porQz[q] = { novos: 0, ganhos: 0, valor: 0, perdidos: 0 }; porQz[q].novos += r[3]; porQz[q].ganhos += r[4]; porQz[q].valor += r[5]; porQz[q].perdidos += r[6]; }
  console.log('Totais por quinzena (novas):');
  for (const q of Object.keys(porQz).sort()) { const t = porQz[q]; console.log(`  ${q}: novos=${t.novos} ganhos=${t.ganhos} valor=R$${r2(t.valor)} perdidos=${t.perdidos}`); }
  console.log('Amostra 4 linhas novas:', JSON.stringify(novasRows.slice(0, 4)));

  if (novasRows.length === 0) { console.error('ABORTA: 0 linhas novas; nao mexer no bloco.'); process.exit(1); }

  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada foi alterado. Para valer, rode com KOMMO_BI_MODE=apply.'); return; }

  // APPLY
  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); // hoje BRT YYYY-MM-DD
  obj.rows = preservadas.concat(novasRows).sort((a, b) => (a[0] + a[1] + a[2]).localeCompare(b[0] + b[1] + b[2]));
  obj.gerado = carimbo;
  obj.fonte = 'Kommo (gruponobre.kommo.com), API oficial (GitHub Actions, de hora em hora). Funis: ' + FUNIS_BI.join(', ') + '. Historico anterior preservado.';
  if (!Array.isArray(obj.rows) || obj.rows.length < 50) { console.error('ABORTA: bloco novo suspeito (rows<50).'); process.exit(1); }
  lines[idx] = 'window.KOMMO=' + JSON.stringify(obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log(`OK: window.KOMMO reescrito. rows totais=${obj.rows.length} (novas=${novasRows.length}). gerado=${carimbo}`);
}

main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
