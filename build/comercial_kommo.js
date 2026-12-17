// build/comercial_kommo.js - Reconstrói os blocos KF (funil), KV (vendedor) e KO (origem) do
// data/comercial.json DIRETO pela API oficial do Kommo. Roda no GitHub Actions, de 2 em 2 horas,
// SEM Windsor, SEM Google Drive e SEM depender do Claude ou de computador ligado.
//
// MODO (env COMERCIAL_KOMMO_MODE): "dump" (PADRAO: so mostra os numeros, NAO altera o BI) | "apply" (grava).
// Segredo (env): KOMMO_TOKEN. Janela de puxada (env KDIAS): leads criados nos ultimos N dias (padrao 45).
//
// KF = funil: {pipeline_name, stage_name, lead_status_id, lead_price(soma)} por etapa atual de cada funil.
// KV = vendedor: {user_name, lead_price(soma)} dos leads GANHOS (status 142), com nome padronizado (mapa).
// KO = origem (faturamento por origem do lead): {lead_source, lead_price(soma)} por origem, telefone mascarado.
//
// REPO PUBLICO: o log e publico. So lidamos com numeros e nomes de vendedor/funil/origem (origem tem telefone mascarado).

const fs = require('fs');
const path = require('path');
const S = require('./sanitize.js');

const MODE = (process.env.COMERCIAL_KOMMO_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KDIAS = Number(process.env.KDIAS || 45);
const KOMMO = 'https://gruponobre.kommo.com';
const DATA = path.join(__dirname, '..', 'data', 'comercial.json');

const WON = 142, LOST = 143;

// Funis de VENDA que entram no vendedor (KV) e na origem (KO) - mesmo conjunto do bloco Kommo do BI.
// (KF - funil - inclui todos os pipelines, como no dado atual.) Casamento por NOME do funil.
const FUNIS_VENDA = ['Comercial', 'Recuperação', 'Pós Graduação', 'Pós Presencial SP 2027', 'Leandro', 'Comercial Grupo Nobre', 'Comercial Bate Meta'];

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

// Mapa de padronizacao de nome de vendedor (item 4 - unificar no BI, sem mexer nas contas).
// A conta do Matheus no Kommo e so "Matheus"; no Setti/metas e "Matheus Gato". Aqui unifica.
const ALIAS = [
  { tem: ['matheus'], nome: 'Matheus Gato' },
];
function normVend(apiName) {
  const at = new Set(toks(apiName));
  if (at.size === 0) return 'Sem responsável';
  if (at.has('julio') || (at.has('leandro') && at.has('nobre'))) return 'Grupo Nobre';
  for (const a of ALIAS) { if (a.tem.every(t => at.has(t))) return a.nome; }
  return titulo(apiName);
}

// Canal de entrada do lead (item 5), nos 3 canais que o CEO confirmou: campanha paga (Meta Ads),
// organica (redes sociais) e disparo (API oficial). Melhor sinal disponivel: funil + utm/origem.
// Disparos entram pelo funil Disparos; paga x organica depende do utm (quase sempre vazio nos ganhos),
// entao o que nao tiver sinal fica "Nao identificado" (honesto, nao chuta).
function canalDoLead(funil, origem) {
  const f = String(funil || '').toLowerCase();
  const o = String(origem || '').toLowerCase();
  if (/disparo/.test(f)) return 'Disparo (API oficial)';
  if (/meta|facebook|\bfb\b|\bad\b|ads|campaign|cpc|paid|pago|instagram.?ad/.test(o)) return 'Campanha paga (Meta Ads)';
  if (/organic|org[aâ]nic|bio|instagram|\big\b|reels|story|perfil|redes/.test(o)) return 'Orgânica (redes)';
  if (origem != null && String(origem).trim() !== '') return 'Outros: ' + String(origem);
  return 'Não identificado';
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

// pipelines -> {id:{name, statuses:{status_id:name}}}
async function pipelines() {
  const j = await kget('/api/v4/leads/pipelines');
  const ps = (j._embedded && j._embedded.pipelines) || [];
  const out = {};
  for (const p of ps) {
    const st = {};
    const sts = (p._embedded && p._embedded.statuses) || [];
    for (const s of sts) st[s.id] = s.name;
    st[WON] = st[WON] || 'Venda ganha';
    st[LOST] = st[LOST] || 'Venda perdida';
    out[p.id] = { name: p.name, statuses: st };
  }
  return out;
}

// descobre o campo de ORIGEM do lead (lead_source). Prioriza nomes "Origem/Fonte/Canal" e "utm_source"
// acima de "utm_content" (que vem quase sempre vazio). Loga todos os candidatos pra conferencia.
function prioridadeOrigem(nome) {
  const n = String(nome || '').toLowerCase();
  if (/^origem|^fonte|^canal|lead.?source|origem do lead|fonte do lead/.test(n)) return 5;
  if (/utm_source/.test(n)) return 4;
  if (/utm_campaign/.test(n)) return 3;
  if (/origem|fonte|canal|source/.test(n)) return 2;
  if (/utm/.test(n)) return 1;
  return 0;
}
async function camposOrigemIds() {
  const j = await kget('/api/v4/leads/custom_fields?limit=250');
  const cfs = (j._embedded && j._embedded.custom_fields) || [];
  const cands = cfs.filter(c => prioridadeOrigem(c.name) > 0).sort((a, b) => prioridadeOrigem(b.name) - prioridadeOrigem(a.name));
  console.log('Campos candidatos a origem (ordem de prioridade): ' + JSON.stringify(cands.map(c => c.name)));
  // tenta cada um em ordem; o primeiro nao-vazio de cada lead vale como origem
  return cands.map(c => c.id);
}

function origemDoLead(l, cfIds) {
  const vals = (l.custom_fields_values || []);
  for (const id of cfIds) {
    const f = vals.find(v => v.field_id === id);
    if (f && f.values && f.values.length) {
      const v = f.values[0];
      const val = v && (v.value != null ? v.value : v);
      if (val != null && String(val).trim() !== '') return String(val);
    }
  }
  return null;
}

async function leadsDoFunil(pipeId, fromUnix) {
  const leads = [];
  for (let page = 1; page <= 80; page++) {
    const j = await kget(`/api/v4/leads?filter[pipeline_id][]=${pipeId}&filter[created_at][from]=${fromUnix}&with=custom_fields_values&page=${page}&limit=250`);
    const ls = (j._embedded && j._embedded.leads) || [];
    for (const l of ls) leads.push(l);
    if (ls.length < 250) break;
  }
  return leads;
}

async function main() {
  if (!TOKEN) throw new Error('Falta segredo KOMMO_TOKEN');
  console.log('== comercial_kommo (KF/KV/KO) == MODE=' + MODE + ' KDIAS=' + KDIAS);
  const fromUnix = Math.floor((Date.now() - KDIAS * 86400 * 1000) / 1000);

  // inicio do CICLO atual (15 a 14): ganhos contam por data de FECHAMENTO dentro do ciclo, como no BI.
  // ciclo 15 a 14, com excecoes da gestao (17/12/2026): ciclo de nov/2026 = 15/11 a 21/12; ciclo de dez/2026 = 22/12 a 14/01/2027
  const CICLO_EXC = { '2026-12': '2026-12-22' };
  const hojeS = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const cIni = ym => CICLO_EXC[ym] || ym + '-15';
  const ymAnt = ym => { let [y, m] = ym.split('-').map(Number); m--; if (m < 1) { m = 12; y--; } return y + '-' + String(m).padStart(2, '0'); };
  let cym = hojeS.slice(0, 7); if (hojeS < cIni(cym)) cym = ymAnt(cym);
  const ci = cIni(cym);
  const cicloIni = new Date(Date.UTC(+ci.slice(0, 4), +ci.slice(5, 7) - 1, +ci.slice(8, 10), 3, 0, 0)); // 00:00 BRT
  const cicloIniUnix = Math.floor(cicloIni.getTime() / 1000);
  console.log('Ciclo atual (ganhos por fechamento) a partir de: ' + cicloIni.toISOString());

  const users = await todosUsuarios();
  console.log('Usuarios do Kommo: ' + Object.keys(users).length);
  const pipes = await pipelines();
  console.log('Pipelines: ' + Object.values(pipes).map(p => p.name).join(', '));
  const cfIds = await camposOrigemIds();

  // agregadores
  const kf = {};   // chave pipeline||status_id -> {pipeline_name, stage_name, lead_status_id, lead_price}
  const kv = {};   // user_name(normalizado) -> lead_price (ganhos)
  const ko = {};   // lead_source -> lead_price
  let totLeads = 0, totGanhos = 0;

  for (const [pid, p] of Object.entries(pipes)) {
    const venda = FUNIS_VENDA.includes(p.name); // KV e KO so dos funis de venda; KF de todos
    const leads = await leadsDoFunil(pid, fromUnix);
    totLeads += leads.length;
    console.log(`Funil ${p.name} (${pid})${venda ? ' [venda]' : ''}: ${leads.length} leads`);
    for (const l of leads) {
      const price = Number(l.price) || 0;
      const sid = String(l.status_id);
      // KF: etapa atual (todos os funis)
      const kk = pid + '||' + sid;
      if (!kf[kk]) kf[kk] = { pipeline_name: p.name, stage_name: p.statuses[l.status_id] || ('status ' + sid), lead_status_id: sid, lead_price: 0 };
      kf[kk].lead_price += price;
      if (!venda) continue; // KV/KO so dos funis de venda
      // ganho conta so se FECHADO dentro do ciclo atual (como o BI)
      const fechado = Number(l.closed_at || 0);
      if (l.status_id === WON && fechado >= cicloIniUnix) {
        const vend = normVend(users[l.responsible_user_id] || '');
        kv[vend] = (kv[vend] || 0) + price;
        totGanhos++;
        // KO: faturamento por CANAL (melhor sinal disponivel: funil + utm/origem do lead)
        const canal = canalDoLead(p.name, origemDoLead(l, cfIds));
        ko[canal] = (ko[canal] || 0) + price;
      }
    }
  }

  // monta arrays no MESMO formato do data/comercial.json atual
  const KF = Object.values(kf).map(o => ({ pipeline_name: o.pipeline_name, stage_name: o.stage_name, lead_status_id: o.lead_status_id, lead_price: r2(o.lead_price) }));
  const KV = Object.entries(kv).map(([user_name, v]) => ({ user_name, lead_price: r2(v) }));
  // KO: mascara telefone na origem (mesma regra do sanitize) e ordena por valor desc
  const KO = Object.entries(ko)
    .map(([k, v]) => ({ lead_source: k === '\u0000null' ? null : S.maskPhones(k), lead_price: r2(v) }))
    .sort((a, b) => b.lead_price - a.lead_price);

  console.log(`Total leads: ${totLeads} | ganhos(142): ${totGanhos}`);
  console.log(`KF linhas: ${KF.length} | KV vendedores: ${KV.length} | KO origens: ${KO.length}`);
  console.log('KV (vendedor -> ganhos R$):');
  KV.sort((a, b) => b.lead_price - a.lead_price).forEach(r => console.log(`  ${r.user_name}: R$${r.lead_price}`));
  console.log('KO top 8 origens (faturamento por origem):');
  KO.slice(0, 8).forEach(r => console.log(`  ${r.lead_source == null ? '(sem origem)' : r.lead_source}: R$${r.lead_price}`));
  console.log('KF amostra 5:', JSON.stringify(KF.slice(0, 5)));

  if (KV.length === 0 && KF.length === 0) { console.error('ABORTA: KF e KV vazios; nao mexer.'); process.exit(1); }

  if (MODE !== 'apply') {
    console.log('MODO CONFERENCIA: nada foi alterado no BI. Para valer, rode com COMERCIAL_KOMMO_MODE=apply.');
    return;
  }

  // APPLY: substitui KF/KV/KO e SNAP_TS, preserva o resto (PRB, PAINEL, LEADS_CSV, LEADS_ID).
  // METAS: se existir data/metas.json no repo, usa (metas autonomas, sem depender do Claude/ArtifactData).
  const j = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  j.KF = KF; j.KV = KV; j.KO = KO; j.SNAP_TS = Date.now();
  const metasPath = path.join(__dirname, '..', 'data', 'metas.json');
  if (fs.existsSync(metasPath)) {
    try { const m = JSON.parse(fs.readFileSync(metasPath, 'utf8')); if (Array.isArray(m) && m.length) { j.METAS = m; console.log('METAS do repo: ' + m.length); } }
    catch (e) { console.log('AVISO: data/metas.json ilegivel, mantendo METAS atual.'); }
  }
  fs.writeFileSync(DATA, JSON.stringify(j));
  console.log('OK: data/comercial.json atualizado (KF/KV/KO via API Kommo + METAS do repo).');
}

main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
