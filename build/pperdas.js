// build/pperdas.js - Reconstrói window.PPERDAS (propostas do Principia sem efetivação) do comercial.html,
// lendo o bloco PAINEL ja anonimizado de data/comercial.json (atualizado de hora em hora pela tarefa do
// Principia). Propostas "sem efetivacao" = grupo != aprovado (carrinho, cancelado, aguardando, negado).
// Preserva os meses historicos que o PAINEL nao cobre e recalcula os meses presentes no PAINEL.
// Roda no GitHub Actions, de hora em hora, SEM segredo (so le arquivos do repo). MODO (env PPERDAS_MODE).
// REPO PUBLICO: PAINEL ja vem sem nome/telefone; aqui so saem numeros agregados por mes/vendedor/area.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.PPERDAS_MODE || 'dump').toLowerCase();
const HTML = path.join(__dirname, '..', 'comercial.html');
const DATA = path.join(__dirname, '..', 'data', 'comercial.json');

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
const mesDe = ms => { const d = new Date(Number(ms) - 3 * 3600 * 1000); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
// situacao legivel a partir do grupo da proposta
function situacaoDe(grupo, status) {
  const g = String(grupo || '').toLowerCase();
  if (g === 'cancelado') return 'Cancelado';
  if (g === 'carrinho') return 'No carrinho';
  if (g === 'aguardando') return 'Aguardando pagamento';
  if (g === 'negado') return 'Negado';
  return titulo(grupo || status || 'Em andamento');
}
// solucao = forma de pagamento escolhida
function solucaoDe(forma) {
  const f = String(forma || '').toLowerCase();
  if (!f || /ainda nao|nao escolheu|nao escolhida/.test(f)) return 'Sem escolha';
  return titulo(forma);
}
function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}

function main() {
  console.log('== PPERDAS (propostas Principia sem efetivacao) == MODE=' + MODE);
  if (!fs.existsSync(DATA)) { console.error('ABORTA: data/comercial.json nao existe.'); process.exit(1); }
  const dj = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  const painel = dj.PAINEL;
  const linhas = (painel && painel.linhas) || [];
  if (!linhas.length) { console.error('ABORTA: PAINEL sem linhas; nao mexer.'); process.exit(1); }
  console.log('PAINEL: ' + linhas.length + ' propostas | atualizado ' + (painel.atualizado_em || '?'));

  // meses presentes no PAINEL (serao recalculados); os demais do bloco antigo sao preservados
  const mesesPainel = new Set();
  const agg = {}; // mes|vend|area|situacao|solucao|ja -> {qtd, valor}
  let semEfet = 0;
  for (const l of linhas) {
    const mes = mesDe(l.ms); mesesPainel.add(mes);
    if (String(l.grupo || '').toLowerCase() === 'aprovado') continue; // so SEM efetivacao
    semEfet++;
    const vend = titulo(l.vendedor || 'Sem vendedor');
    const area = l.turma || l.curso || 'Outros';
    const situacao = situacaoDe(l.grupo, l.status);
    const solucao = solucaoDe(l.forma);
    const ja = 'Não';
    const k = [mes, vend, area, situacao, solucao, ja].join('|');
    const a = agg[k] = agg[k] || { qtd: 0, valor: 0 };
    a.qtd++; a.valor = r2(a.valor + (Number(l.valor) || 0));
  }
  const novasRows = Object.entries(agg).map(([k, a]) => { const [mes, vend, area, sit, sol, ja] = k.split('|'); return [mes, vend, area, sit, sol, ja, a.qtd, a.valor]; });
  console.log('Propostas sem efetivacao no PAINEL: ' + semEfet + ' | linhas agregadas: ' + novasRows.length + ' | meses: ' + [...mesesPainel].sort().join(','));

  if (MODE !== 'apply') {
    novasRows.slice(0, 8).forEach(r => console.log('  ' + r.join(' | ')));
    console.log('MODO CONFERENCIA: nada alterado. Para valer, PPERDAS_MODE=apply.');
    return;
  }
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const PP = carregaBloco(lines, 'PPERDAS');
  const antigas = (PP.obj.rows || []).filter(r => !mesesPainel.has(String(r[0]))); // preserva meses fora do PAINEL
  const rows = antigas.concat(novasRows).sort((a, b) => String(b[0]).localeCompare(String(a[0])) || b[6] - a[6]);
  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  PP.obj.rows = rows; PP.obj.gerado = carimbo;
  PP.obj.cols = ['mes', 'vendedor', 'area', 'situacao', 'solucao', 'ja_comprou', 'qtd', 'valor'];
  PP.obj.fonte = 'Painel do parceiro Principia (propostas sem efetivação), via bloco PAINEL automático. Meses recentes recalculados; históricos preservados.';
  lines[PP.idx] = 'window.PPERDAS=' + JSON.stringify(PP.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.PPERDAS reescrito (' + rows.length + ' linhas, ' + novasRows.length + ' recalculadas). gerado=' + carimbo);
}
main();
