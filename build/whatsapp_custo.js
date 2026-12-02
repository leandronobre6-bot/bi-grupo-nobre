// build/whatsapp_custo.js - Publica o custo do WhatsApp oficial (MKT.whatsapp_pago) a partir de data/wa_custo.json.
// A API do Meta/Kommo NAO expoe o custo (contas gerenciadas por BSP), entao o valor real vem da leitura do
// Gerenciador do WhatsApp (tarefa agendada 3x/semana) e eh guardado em data/wa_custo.json, em reais (BRL),
// somando as 2 contas oficiais. Este robo so transcreve esse JSON para o bloco MKT do comercial.html.
//
// MODOS (env WA_MODE):
//   "apply"  (PADRAO): reescreve MKT.whatsapp_pago a partir do JSON.
//   "set"    : grava WA_VALOR no mes WA_MES dentro do JSON e depois aplica. (usado pela tarefa 3x/semana)
//   "dump"   : so mostra o que faria.
// Sem segredo: le arquivo local do proprio repo.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.WA_MODE || 'apply').toLowerCase();
const HTML = path.join(__dirname, '..', 'comercial.html');
const JSONF = path.join(__dirname, '..', 'data', 'wa_custo.json');

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const agora = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);

function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}
function leJson() {
  try { return JSON.parse(fs.readFileSync(JSONF, 'utf8')); }
  catch { return { desde: '2026-10', moeda: 'BRL', fonte: 'Gerenciador do WhatsApp (leitura 3x/semana), soma das 2 contas oficiais', contas: ['Nobreplay (11 92559-1349)', 'Nobre Educacao (11 92515-8598)'], meses: {} }; }
}

function main() {
  const data = leJson();
  if (!data.meses) data.meses = {};
  const desde = data.desde || '2026-10';
  const moeda = data.moeda || 'BRL';

  if (MODE === 'set') {
    const mes = (process.env.WA_MES || '').trim();
    const valor = Number(String(process.env.WA_VALOR || '').replace(',', '.'));
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error('WA_MES invalido (use YYYY-MM): ' + mes);
    if (!isFinite(valor) || valor < 0) throw new Error('WA_VALOR invalido: ' + process.env.WA_VALOR);
    data.meses[mes] = r2(valor);
    data.atualizado = agora();
    fs.writeFileSync(JSONF, JSON.stringify(data, null, 2));
    console.log(`SET: ${mes} = ${moeda} ${r2(valor)} gravado em data/wa_custo.json`);
  }

  const meses = Object.keys(data.meses).filter(m => /^\d{4}-\d{2}$/.test(m)).sort();
  console.log('== whatsapp_custo == MODE=' + MODE + ' desde=' + desde + ' moeda=' + moeda);
  console.log('Custo por mes (do JSON):');
  meses.forEach(m => console.log('  ' + m + ': ' + moeda + ' ' + data.meses[m]));

  if (MODE === 'dump') { console.log('MODO CONFERENCIA: nada alterado.'); return; }

  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const M = carregaBloco(lines, 'MKT');
  // Preserva meses anteriores ao "desde" (historico antigo, qualquer moeda); substitui de "desde" em diante por BRL do JSON.
  const antigos = (M.obj.whatsapp_pago || []).filter(r => String(r[0]) < desde);
  const novas = meses.filter(m => m >= desde).map(m => [m, moeda, r2(data.meses[m])]);
  const novoArr = antigos.concat(novas).sort((a, b) => (String(a[0]) + a[1]).localeCompare(String(b[0]) + b[1]));
  const fonte = data.fonte || 'Gerenciador do WhatsApp (leitura manual 3x/semana)';
  // So reescreve se o conteudo mudou de verdade (evita commit/recarga a toa a cada rodada).
  const igual = JSON.stringify(M.obj.whatsapp_pago) === JSON.stringify(novoArr) && M.obj.wa_fonte === fonte;
  if (igual) { console.log('Sem mudanca no custo: nada reescrito.'); return; }
  M.obj.whatsapp_pago = novoArr;
  M.obj.wa_fonte = fonte;
  M.obj.wa_gerado = agora();
  lines[M.idx] = 'window.MKT=' + JSON.stringify(M.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: MKT.whatsapp_pago atualizado (' + M.obj.whatsapp_pago.length + ' linhas). wa_gerado=' + M.obj.wa_gerado);
}
main();
