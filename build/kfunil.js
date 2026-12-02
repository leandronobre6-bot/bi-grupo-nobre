// build/kfunil.js - Reconstrói window.KFUNIL (análise de funil por etapa) do comercial.html pela API do Kommo.
// Dimensões: funil (conversão por nível), perdas (motivos), origem, horario, parados, ciclo, velocidade, icp.
// Base: leads dos funis de venda criados nos últimos DIAS dias (padrão 220 ~ desde maio), estado atual + datas.
// Roda no GitHub Actions, de hora em hora. MODO (env KF_MODE): "dump" (PADRAO) | "apply". Segredo: KOMMO_TOKEN.
// REPO PUBLICO: so numeros, nomes de vendedor/funil/etapa/origem/motivo; NUNCA nome/telefone/texto de cliente.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.KF_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const HTML = path.join(__dirname, '..', 'comercial.html');
const DIAS = Number(process.env.KF_DIAS || 220);
const WON = 142, LOST = 143;
const FUNIS_VENDA = ['Comercial', 'Recuperação', 'Pós Graduação', 'Pós Presencial SP 2027', 'Leandro', 'Comercial Grupo Nobre', 'Comercial Bate Meta'];
const NIVEIS = ['Lead', 'MQL (Data e Local)', 'Contato (Proposta e negociação)', 'Inscrição (Link enviado e PG)', 'Ganho no Kommo'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const toks = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z]+/).filter(t => t.length > 1);
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
const sa = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const ALIAS = [{ tem: ['matheus'], nome: 'Matheus Gato' }];
function normVend(apiName) {
  const at = new Set(toks(apiName));
  if (at.size === 0) return 'Sem responsável';
  if (at.has('julio') || (at.has('leandro') && at.has('nobre'))) return 'Grupo Nobre';
  for (const a of ALIAS) if (a.tem.every(t => at.has(t))) return a.nome;
  return titulo(apiName);
}
async function kget(pathq) {
  let lastErr;
  for (let t = 1; t <= 5; t++) {
    await sleep(t === 1 ? 160 : 160 * t);
    try {
      const r = await fetch(KOMMO + pathq, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } });
      if (r.status === 204) return { _embedded: {} };
      if (r.status === 429) { await sleep(2000); continue; }
      const j = await r.json().catch(() => ({})); j._s = r.status; return j;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('kget falhou: ' + pathq);
}
async function usuarios() { const m = {}; for (let p = 1; p <= 20; p++) { const j = await kget(`/api/v4/users?page=${p}&limit=250`); const us = (j._embedded && j._embedded.users) || []; for (const u of us) m[u.id] = u.name; if (us.length < 250) break; } return m; }
async function pipelines() {
  const j = await kget('/api/v4/leads/pipelines'); const ps = (j._embedded && j._embedded.pipelines) || []; const out = {};
  for (const p of ps) { const st = {}; const sts = (p._embedded && p._embedded.statuses) || []; for (const s of sts) st[s.id] = s.name; out[p.id] = { name: p.name, statuses: st }; }
  return out;
}
async function lossReasons() { const m = {}; for (let p = 1; p <= 20; p++) { const j = await kget(`/api/v4/leads/loss_reasons?page=${p}&limit=250`); const rs = (j._embedded && j._embedded.loss_reasons) || []; for (const r of rs) m[r.id] = r.name; if (rs.length < 250) break; } return m; }
function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}
// nivel (0..3) de uma etapa pelo nome; Ganho (4) vem do status 142
function nivelEtapa(nome) {
  const e = sa(nome);
  if (/link|inscri|pagamento|\bpg\b|checkout|boleto|pix|cartao|carrinho/.test(e)) return 3;
  if (/proposta|negocia|objec|contato|fechamento|quente/.test(e)) return 2;
  if (/data e local|\bmql\b|qualific|agendad|data|local/.test(e)) return 1;
  return 0; // Lead / novo / sem resposta / etc
}
// origem agrupada
function grupoOrigem(src) {
  const s = sa(src);
  if (!s || s === 'sem origem') return 'Sem origem';
  if (/instagram|insta/.test(s)) return 'Instagram';
  if (/facebook|\bfb\b|face/.test(s)) return 'Facebook';
  if (/whatsapp api|api oficial|cloud api/.test(s)) return 'WhatsApp API';
  if (/whatsapp|wpp/.test(s)) return 'WhatsApp vendedores';
  if (/site|ver preco|extensao|compra|organic/.test(s)) return 'Site';
  if (/campanha|disparo|cobranca|recupera/.test(s)) return 'Campanhas e disparos';
  if (/import|integra|planilha/.test(s)) return 'Integrações e importação';
  return 'Sem origem';
}
// categoria ICP a partir do motivo de perda
function icpCat(motivo) {
  const m = sa(motivo);
  if (/dinheiro|caro|preco|valor|financ|parcel/.test(m)) return ['Objeção', 'Sem dinheiro'];
  if (/momento|agora|depois|adiou|futuro/.test(m)) return ['Momento de compra', 'Não está no momento'];
  if (/curso|area|busca|interesse|outro curso/.test(m)) return ['Área de interesse', 'Não é o curso que busca'];
  if (/publico|enfermeir|formacao|tecnic|estudante/.test(m)) return ['Formação', 'Fora do público'];
  if (/respond|parou|sumiu|contato|numero|invalid/.test(m)) return ['Objeção', 'Parou de responder'];
  return null;
}
function origemLead(l) {
  const cfs = l.custom_fields_values || [];
  for (const c of cfs) { if (/origem|fonte|source|utm|canal/i.test(c.field_name || '')) { const v = c.values && c.values[0] && c.values[0].value; if (v) return String(v); } }
  const tags = (l._embedded && l._embedded.tags) || [];
  if (tags.length) return String(tags[0].name || '');
  return '';
}
const d2 = n => Math.round((Number(n) || 0) * 100) / 100;
const ymBRT = sec => { const d = new Date(sec * 1000 - 3 * 3600 * 1000); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
const quinzBRT = sec => { const d = new Date(sec * 1000 - 3 * 3600 * 1000); const ym = d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); return ym + (d.getUTCDate() <= 15 ? '-A' : '-B'); };

async function main() {
  if (!TOKEN) throw new Error('Falta segredo KOMMO_TOKEN');
  console.log('== KFUNIL == MODE=' + MODE + ' DIAS=' + DIAS);
  const users = await usuarios();
  const pipes = await pipelines();
  const lreas = await lossReasons();
  const alvos = Object.entries(pipes).filter(([id, p]) => FUNIS_VENDA.includes(p.name));
  console.log('Funis: ' + alvos.map(([id, p]) => p.name).join(', '));
  // mostra o mapa etapa->nivel para conferencia
  for (const [id, p] of alvos) { const mp = Object.values(p.statuses).map(n => n + '=>' + nivelEtapa(n)); console.log('  ' + p.name + ': ' + mp.join(' | ')); }

  const fromSec = Math.floor((Date.now() - DIAS * 86400 * 1000) / 1000);
  // acumuladores
  const funil = {};      // periodo|funil|vend -> [n0..n4]
  const perdas = {};     // mes|funil|vend|motivo -> qtd
  const origem = {};     // mes|funil|grupo|sub -> [n0(entrou),n1(ganhou),valor]
  const horario = {};    // dow|hora -> [leads, ganhos, ?]
  const parados = {};    // funil|vend|faixaDias -> qtd (abertos)
  const ciclo = {};      // mes|tipo|faixa -> [qtd, somaDias]
  const veloc = {};      // mes|funil|nivel -> [qtd, somaHoras]
  const icp = {};        // mes|cat|sub -> [qtd, g, 0, perdidos]
  let total = 0, ganhosTot = 0, perdidosTot = 0;

  for (const [pid, p] of alvos) {
    for (let page = 1; page <= 200; page++) {
      let j;
      try { j = await kget(`/api/v4/leads?filter[pipeline_id][]=${pid}&filter[created_at][from]=${fromSec}&page=${page}&limit=250`); }
      catch (e) { console.log('  ' + p.name + ' parou pag ' + page); break; }
      const ls = (j._embedded && j._embedded.leads) || [];
      for (const l of ls) {
        total++;
        const funilNome = p.name;
        const vend = normVend(users[l.responsible_user_id] || '');
        const created = Number(l.created_at || 0);
        const per = quinzBRT(created), mes = ymBRT(created);
        const won = l.status_id === WON, lost = l.status_id === LOST;
        const etapaNome = p.statuses[l.status_id] || '';
        const nivelAtual = won ? 4 : (lost ? 0 : nivelEtapa(etapaNome));
        // funil: conta 1 em cada nivel <= furthest
        const fk = per + '|' + funilNome + '|' + vend;
        const arr = funil[fk] = funil[fk] || [0, 0, 0, 0, 0];
        const furthest = won ? 4 : nivelAtual;
        for (let k = 0; k <= furthest; k++) arr[k]++;
        // horario (dia da semana x hora da criacao)
        const dt = new Date(created * 1000 - 3 * 3600 * 1000);
        const dow = dt.getUTCDay(), hora = dt.getUTCHours();
        const hk = dow + '|' + hora; const ha = horario[hk] = horario[hk] || [0, 0, 0];
        ha[0]++; if (won) ha[1]++;
        // origem
        const org = grupoOrigem(origemLead(l)); const sub = origemLead(l) || '';
        const ok = mes + '|' + funilNome + '|' + org + '|' + (sub ? sub.slice(0, 40) : '');
        const oa = origem[ok] = origem[ok] || [0, 0, 0]; oa[0]++; if (won) { oa[1]++; oa[2] = d2(oa[2] + (Number(l.price) || 0)); }
        if (won) {
          ganhosTot++;
          const closed = Number(l.closed_at || l.updated_at || created);
          const dias = Math.max(0, (closed - created) / 86400);
          const fx = dias < 1 ? '0' : dias <= 1 ? '1' : dias <= 3 ? '2-3' : dias <= 7 ? '4-7' : dias <= 14 ? '8-14' : dias <= 30 ? '15-30' : '31+';
          const ck = mes + '|Curso curto|' + fx; const ca = ciclo[ck] = ciclo[ck] || [0, 0]; ca[0]++; ca[1] = d2(ca[1] + dias);
          const horas = Math.max(0, (closed - created) / 3600);
          const vk = mes + '|' + funilNome + '|4'; const va = veloc[vk] = veloc[vk] || [0, 0]; va[0]++; va[1] = d2(va[1] + horas);
        }
        if (lost) {
          perdidosTot++;
          const motivo = lreas[l.loss_reason_id] || 'Sem motivo';
          const pk = mes + '|' + funilNome + '|' + vend + '|' + motivo; perdas[pk] = (perdas[pk] || 0) + 1;
          const ic = icpCat(motivo);
          if (ic) { const ik = mes + '|' + ic[0] + '|' + ic[1]; const ia = icp[ik] = icp[ik] || [0, 0, 0, 0]; ia[0]++; ia[3]++; }
        }
        if (!won && !lost) {
          const upd = Number(l.updated_at || created); const dias = (Date.now() / 1000 - upd) / 86400;
          const fx = dias < 1 ? '0' : dias <= 3 ? '1-3' : dias <= 7 ? '4-7' : dias <= 15 ? '8-15' : dias <= 30 ? '15-30' : dias <= 60 ? '31-60' : '61+';
          const pk = funilNome + '|' + vend + '|' + fx; parados[pk] = (parados[pk] || 0) + 1;
        }
      }
      if (ls.length < 250) break;
    }
  }
  console.log(`Leads: ${total} | ganhos ${ganhosTot} | perdidos ${perdidosTot}`);

  // monta arrays no formato do bloco
  const funilRows = Object.entries(funil).map(([k, a]) => { const [per, fun, v] = k.split('|'); return [per, fun, v, a[0], a[1], a[2], a[3], a[4]]; }).sort((a, b) => (b[0] + b[1]).localeCompare(a[0] + a[1]) || b[3] - a[3]);
  const perdasRows = Object.entries(perdas).map(([k, q]) => { const [mes, fun, v, mot] = k.split('|'); return [mes, fun, v, mot, 0, q]; }).sort((a, b) => b[5] - a[5]);
  const origemRows = Object.entries(origem).map(([k, a]) => { const [mes, fun, g, sub] = k.split('|'); return [mes, fun, g, sub, a[0], a[1], a[2]]; }).sort((a, b) => b[4] - a[4]);
  const horarioRows = Object.entries(horario).map(([k, a]) => { const [dow, h] = k.split('|'); return [Number(dow), Number(h), a[0], a[1], a[2]]; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const paradosRows = Object.entries(parados).map(([k, q]) => { const [fun, v, fx] = k.split('|'); return [fun, v, 0, fx, q, 0]; }).sort((a, b) => b[4] - a[4]);
  const cicloRows = Object.entries(ciclo).map(([k, a]) => { const [mes, tipo, fx] = k.split('|'); return [mes, tipo, fx, a[0], Math.round(a[1])]; }).sort((a, b) => a[0].localeCompare(b[0]));
  const velocRows = Object.entries(veloc).map(([k, a]) => { const [mes, fun, nv] = k.split('|'); return [mes, fun, Number(nv), a[0], Math.round(a[1])]; }).sort((a, b) => a[0].localeCompare(b[0]));
  const icpRows = Object.entries(icp).map(([k, a]) => { const [mes, cat, sub] = k.split('|'); return [mes, cat, sub, a[0], a[1], a[2], a[3]]; }).sort((a, b) => b[3] - a[3]);

  console.log('Linhas: funil=' + funilRows.length + ' perdas=' + perdasRows.length + ' origem=' + origemRows.length + ' horario=' + horarioRows.length + ' parados=' + paradosRows.length + ' ciclo=' + cicloRows.length + ' veloc=' + velocRows.length + ' icp=' + icpRows.length);

  if (total < 50) { console.error('ABORTA: poucos leads (' + total + '); nao mexer.'); process.exit(1); }
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, KF_MODE=apply.'); return; }

  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  const KF = carregaBloco(lines, 'KFUNIL');
  KF.obj.gerado = carimbo; KF.obj.eventos_desde = new Date(fromSec * 1000 - 3 * 3600 * 1000).toISOString().slice(0, 10);
  KF.obj.niveis = NIVEIS; KF.obj.funil = funilRows; KF.obj.perdas = perdasRows; KF.obj.ciclo = cicloRows;
  KF.obj.velocidade = velocRows; KF.obj.parados = paradosRows; KF.obj.icp = icpRows; KF.obj.origem = origemRows; KF.obj.horario = horarioRows;
  lines[KF.idx] = 'window.KFUNIL=' + JSON.stringify(KF.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.KFUNIL reescrito. gerado=' + carimbo);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
