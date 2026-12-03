# Manual do BI do Grupo Nobre

Documento de consulta com toda a estrutura do BI: onde mora, as páginas e abas, de onde vem cada número, quais robôs atualizam, como conferir e como consertar.
Mantido junto do código, no repositório. Sempre que a estrutura mudar, atualizar este arquivo.

Marca sempre "Grupo Nobre" (nunca "Nobre Educação"). Em português, sem travessão.
Última revisão deste manual: 2026-12-03 (auditoria aba por aba).

---

## 1. O que é e onde mora

- Dois painéis públicos (somente leitura, sem dado pessoal de cliente), hospedados no **GitHub Pages**, domínio **bi.nobreeducacao.com.br**.
- Repositório: **leandronobre6-bot/bi-grupo-nobre** (branch `main`). O que entra em `main` vai pro ar em 1 a 2 minutos.
- As duas páginas:
  - **BI Comercial** -> `comercial.html` (vendas, funil, Kommo, Principia, metas, marketing).
  - **BI Geral** -> `geral.html` (visão da empresa: todos os canais, site, redes, NobrePlay, Thinkr).
  - `index.html` é a porta de entrada que leva aos dois.
- Como o dado fica dentro da página: cada bloco é um `window.XXX = {...}` escrito direto no HTML (ex.: `window.MKT`, `window.VENDAS`, `window.BI`), ou um arquivo em `data/*.json` que a página lê sozinha a cada 60 segundos. `data/version.json` tem um número que, quando muda, faz a página recarregar sozinha.

## 2. Como o dado chega (arquitetura)

Há **três motores** alimentando o BI:

### A) Robôs na nuvem (GitHub Actions) — lado Comercial. NÃO dependem de computador.
Rodam sozinhos, de hora em hora, dentro do GitHub (servidor da nuvem), com as chaves de API guardadas nos *Secrets* do repositório. São a espinha dorsal do BI Comercial e estão **vivos e em dia**.

| Robô (workflow)       | Hora (min) | O que atualiza                                   | Fonte            |
|-----------------------|-----------|---------------------------------------------------|------------------|
| `setti_kommo.yml`     | :02       | Conciliação Setti x Kommo (SETTI_KOMMO)           | API Kommo/Setti  |
| `robo.yml`            | :07       | Conciliação Setti-Kommo                           | API              |
| `comercial_ativ.yml`  | :12       | Atividade e indicações (Kommo)                    | API Kommo        |
| `whatsapp_custo.yml`  | :14       | Custo da API oficial do WhatsApp (MKT.whatsapp_pago) | data/wa_custo.json |
| `redes.yml`           | :17       | Redes sociais (window.REDES)                      | APIs oficiais    |
| `pperdas.yml`         | :22       | Propostas Principia sem efetivação (PPERDAS)      | Drive/Principia  |
| `comercial_kommo.yml` | :27       | Funil/Vendedor/Origem (KF/KV/KO)                  | API Kommo        |
| `kfunil.yml`          | :32       | Análise de funil (KFUNIL)                         | API Kommo        |
| `vendas.yml`          | :37       | Vendas totais (window.VENDAS)                     | Setti            |
| `meta_ads.yml`        | :42       | Gasto Meta Ads (MKT.ads_mes)                      | API Meta         |
| `kommo_bi.yml`        | :47       | Bloco Kommo do BI (window.KOMMO)                  | API Kommo        |
| `novos.yml`           | :47       | Alunos novos (window.NOVOS)                       | Setti            |
| `comercial_ops.yml`   | :52       | Fila e follow-up (FILA/RETORNO)                   | API Kommo        |
| `agora.yml`           | :57       | Foto do funil agora (AGORA)                       | API Kommo        |

Todos aceitam disparo manual (`workflow_dispatch`), com `mode`: `dump` (só conferir) ou `apply` (atualizar). Código dos coletores em `build/`.

### B) Tarefa na nuvem — Principia (de hora em hora)
Tarefa agendada `trig_011pomN9tSnaPLxSamy9Wsft` ("BI Grupo Nobre: Principia (nuvem, de hora em hora)"), minuto :46. Atualiza SÓ os blocos **PRB** e **PAINEL** da Principia (em `data/comercial.json` e no bloco DRIVE de `data/geral.json`), lendo do Google Drive. Passa a trava anti-PII (`build/check_pii.js`) antes de publicar. Está **viva e em dia**. É temporária, até a Principia virar robô no GitHub.

### C) Tarefa do computador Secretaria (07h03) — alimenta o BI Geral inteiro
Tarefa agendada `trig_01Ec6YyBngLFLDnaS6DsLEu9` ("atualização diária completa, 07h, computador Secretaria"). Usa o **Claude in Chrome do computador Secretaria** (deviceId 6d784dcb-003f-498c-9057-678adbacf3ee) para entrar em Setti, Kommo, Principia, NobrePlay, Thinkr, Magento, Google Analytics, redes e gerar o `window.BI` do Geral e partes do Comercial.
- **Depende do computador Secretaria ligado, online e com o Chrome conectado.**
- **Estado atual: PARADA desde 26/11.** As rodadas de 30/11, 01/12 e 02/12 duraram ~1 minuto sem atualizar (Chrome da Secretaria desconectado). Por isso o **BI Geral está congelado em 26/11 12:10**.

### Além desses, tarefas de apoio
- `trig_019zw7sob...` "Aviso dos BI ao CEO" (todo dia 09h10): confere os dois BI e avisa o Leandro. Já vem avisando sobre o Geral parado.
- `whatsapp_custo` também tem uma tarefa 3x/semana (`trig_0146cLHP...`, seg/qua/sex 08h40) que lê o custo real no Faturamento do Meta e dispara o `whatsapp_custo.yml`.

## 3. Mapa: aba -> dado -> fonte -> quem atualiza

### BI Comercial (`comercial.html`) — 13 abas, todas OK na auditoria de 03/12
Visão Geral, Vendedor, Kommo, Principia, Operacional Vendedor, Produto, Entrada Leads Site, Metas, Pagamento, Cancelamento, Cadastro de Metas, Marketing e Anúncios, Pendências.
- Vendas/pedidos/ticket: `window.VENDAS` (robô `vendas.yml`, Setti).
- Funil, vendedor, origem: `KF/KV/KO` em `data/comercial.json` (robô `comercial_kommo.yml`).
- Kommo (bloco): `window.KOMMO` (robô `kommo_bi.yml`).
- Marketing/anúncios: `window.MKT.ads_mes` (robô `meta_ads.yml`); custo WhatsApp `MKT.whatsapp_pago` (robô `whatsapp_custo.yml`).
- Principia: `PRB`/`PAINEL` (tarefa Principia nuvem).
- Metas: `METAS` em `data/comercial.json`.
- Painéis "ao vivo" (Kommo, Meta): na página pública leem o snapshot embutido; só mostram dado ao vivo de verdade quando a página roda dentro do claude.ai com os conectores ligados.

### BI Geral (`geral.html`) — 18 abas, todas OK na auditoria de 03/12
Resumo, Principia, Vendas Setti, Nobreplay, Kommo, WhatsApp API, Leads do site, Anúncios, Google ao vivo, Acessos ao site, Blog, Suporte Site, Instagram, Facebook, YouTube, TikTok, LinkedIn, Fontes.
- Quase tudo vem do `window.BI` (um único bloco gerado pela tarefa da Secretaria) + `data/geral.json` (WS: Analytics, Instagram, Facebook, TikTok, YouTube, Kommo; DRIVE: Principia).
- Principia dentro do Geral = fresca (tarefa nuvem). **O resto do Geral está parado em 26/11** até a Secretaria voltar.

## 4. Como conferir se está atualizado

- **BI Geral**: o selo "Atualizado em DD/MM/AAAA" no topo. Desde 03/12, se o bloco geral passar de 2 dias sem atualizar, o selo fica **vermelho** com "dados parados ha N dias" (auto-corrige quando voltar).
- **BI Comercial**: rodapé "Atualizado em ..." (vem do SNAP_TS de `data/comercial.json`).
- Pelos commits: `git log --oneline -20` mostra os robôs commitando ("Atualiza ... rodada automatica"). Se os horários recentes aparecem, os robôs estão rodando.
- Pela tarefa: `list_triggers` -> `last_run` de cada tarefa (SUCCEEDED e `finished_at` - `fired_at` > 1 min significa que fez trabalho; ~1 min = não fez nada / computador fora).

## 5. Como consertar

- **Um robô do Comercial não rodou**: dispare manual:
  ```
  echo '{"ref":"main","inputs":{"mode":"apply"}}' | gh api -X POST \
    "repos/leandronobre6-bot/bi-grupo-nobre/actions/workflows/NOME.yml/dispatches" --input -
  ```
  (troque NOME. Ver falhas em Actions do GitHub.)
- **Custo WhatsApp de um mês**:
  ```
  echo '{"ref":"main","inputs":{"mode":"set","mes":"AAAA-MM","valor":"TOTAL_EM_REAIS"}}' | gh api -X POST \
    "repos/leandronobre6-bot/bi-grupo-nobre/actions/workflows/whatsapp_custo.yml/dispatches" --input -
  ```
- **BI Geral parado**: é a tarefa da Secretaria. Ligar o computador Secretaria, abrir o Claude desktop e conectar o Claude in Chrome (sessões de Setti/Kommo logadas). Enquanto a Secretaria ficar fora, o Geral não atualiza sozinho. Alternativa de fundo: migrar os blocos do Geral para robôs na nuvem (precisa das chaves/tokens de NobrePlay, Thinkr, Magento e de um caminho de API pro Setti) — decisão do Leandro.
- **Publicar à mão (push)**: o push normal falha pela negociação HTTP/2 do proxy; use sempre:
  ```
  git -c http.version=HTTP/1.1 push origin HEAD:main
  ```
  Se for rejeitado por estar atrás (os robôs também commitam): `git fetch origin -q && git rebase origin/main` e tente de novo.
- **Forçar recarregar as páginas** dos usuários: subir `data/version.json` com um número novo.

## 6. Regras de ouro

1. **Nunca deixar dado velho passar batido.** Se uma fonte falhar, pedir login ou travar, avisar o Leandro na hora, dizendo o que travou e os números que já tinha. Nunca inventar valor.
2. **Sem PII no BI.** Nunca nome, telefone, e-mail ou CPF de cliente nas páginas; só números somados, nº de pedido e nº de lead. A trava `build/check_pii.js` roda antes de publicar snapshots.
3. **Kommo com cuidado**: no máximo 5 requisições por segundo, uma de cada vez, pausa de 200 ms. Erro 429 = pare 60 s e siga mais devagar. Erro 403 / IP bloqueado = PARE tudo e avise.
4. **Setti**: só uma aba; abrir outra derruba a sessão.
5. **Nunca** digitar senha nem resolver captcha em tarefa automática: avisar o Leandro.
6. Mexer só nos arquivos de dado; não alterar a estrutura das páginas sem necessidade. Não apagar histórico.

## 7. Estado atual (03/12/2026)

- **BI Comercial: vivo e em dia.** 13 abas conferidas, sem erro. Robôs da nuvem rodando de hora em hora.
- **Custo do WhatsApp (corrigido em 03/12)**: o KPI "Custo API Oficial" e a tabela de detalhe agora usam o total real mensal (`whatsapp_pago`, leitura 3x/semana do Faturamento do Meta), igual ao card "Investimento". Novembro mostra R$ 3.921,44. (Antes usavam `wa_pag`, cobrança por cobrança, parado em 05/11.)
- **BI Geral: parado desde 26/11 12:10** (só a Principia dentro dele está fresca). Causa: tarefa da Secretaria (07h03) sem efeito porque o Chrome da Secretaria está desconectado. Selo vermelho de alerta já avisa na página. **Depende do Leandro**: religar/conectar a Secretaria, ou autorizar migrar o Geral para robôs na nuvem.
- **Falhas de JS corrigidas na auditoria de 03/12**: Comercial > Marketing (painel de anúncios ao vivo lia `sec.hidden` com `sec` null); Geral > Acessos ao site (gráfico de linha gerava `cy=NaN` com série vazia). Ambas corrigidas e a função de linha foi blindada contra NaN.
