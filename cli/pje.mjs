#!/usr/bin/env node
// pje — o PJe pelo terminal: baixa os autos, lista filas, etiquetas e processos,
// e põe ou retira etiqueta (com prévia).
//
//   pje login                        uma vez: abre o Chrome, você loga
//   pje baixar <cnj> [<cnj>...]      baixa; se já estiver em disco, só atualiza
//   pje filas | etiquetas | processos  o painel do PJe, com filtros
//   pje etiquetar "<etiqueta>" ...   PRÉVIA; grava no PJe só com `pje aplicar`
//   pje status                       a sessão está viva? o que já baixei?
//
// Zero dependências npm. Node 22+ (usa `fetch` e o `WebSocket` global).
//
// NÃO altera a extensão: `src/exportar.js` e `src/zip.js` são LIDOS, nunca
// modificados, e é daí que vem a garantia de que o pacote produzido aqui é o
// mesmo que o botão "Baixar .zip" do painel produz.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { criarCliente } from "./pje-http.mjs";
import { baixarProcesso, obterPeca, PjeExport } from "./baixador.mjs";
import { docsDe } from "./ficha.mjs";
import { processosNoDestino } from "./cache.mjs";
import { lerConfig, gravarConfig, CAMINHOS, DESTINO_PADRAO, apagarSessaoSalva, apagarPerfil } from "./config.mjs";
import { resolverSessao, salvar, descrever, juntarCookies, tentarDaAreaDeTransferencia } from "./sessao.mjs";
import { abrirChrome, Cdp, colherCookies, estadoDoSso } from "./chrome.mjs";
import { lerArgs, lerListaCnj, problemaDasOpcoes } from "./entrada.mjs";
import { abrirConexao, sessaoEfetiva, estadoDaSessao, fraseSemRede, fraseSemPermissaoDeGravar } from "./conexao.mjs";
import { ehWsl } from "./wsl.mjs";
import { jsonAscii } from "./saida.mjs";
import {
  SAIDA,
  cmdFilas,
  cmdEtiquetas,
  cmdProcessos,
  cmdProcesso,
  cmdPauta,
  cmdEtiquetar,
  cmdDesetiquetar,
  cmdDesfazer,
  cmdAplicar,
  cmdAplicarSemDesfazer,
  cmdSaidas,
  cmdMovimentar,
  cmdRegistro,
} from "./comandos-painel.mjs";

const sono = (ms) => new Promise((r) => setTimeout(r, ms));

// Códigos de saída, para quem encadeia comandos (e para o agente que lê):
//   0 tudo certo · 1 erro de uso · 2 sessão · 3 concluído COM falhas · 4 sem rede
// (`SAIDA` mora em comandos-painel.mjs; o `login` continua com 0/1/2 — o app
// desktop lê esses três.)

const AJUDA = `
pje — o PJe pelo terminal: baixa os autos, lista filas, etiquetas e processos,
e põe ou retira etiqueta.

SESSÃO
  pje login [url]         Abre o PJe numa janela do Chrome. Você faz o login
                          nela e as credenciais ficam guardadas. Na primeira
                          vez informe a url, ex.:
                            pje login https://pje.tjce.jus.br/pje1grau
                          Depois, basta  pje login  quando a sessão expirar.
  pje status              A sessão está viva? O que já foi baixado?
  pje logout              Apaga a sessão salva e o perfil do navegador.

AUTOS
  pje baixar <cnj>...     Baixa os processos. Rodar de novo no mesmo processo
                          busca SÓ o que apareceu depois.
  pje atualizar           O mesmo, para tudo que já está no destino (sem CNJ).
  pje sondar <cnj>...     Não baixa: mede quantas peças dá para pegar.
  pje processo <cnj>      A ficha curta: classe, órgão, fila e etiquetas.

PAINEL (só leem)
  pje filas               As filas do seu perfil, com quantos processos.
                            --busca <texto>   --etiqueta <nome>  (só as com ela)
  pje etiquetas           O cadastro de etiquetas da unidade (id e nome).
                            --busca <texto>   --fila <nome>  (as da fila, contadas)
  pje processos           Os processos de uma fila ou de uma etiqueta:
                            --fila <nome>  ou  --etiqueta <nome ou id>
                          Recortes (repita a opção para várias etiquetas):
                            --com <etq>       tem TODAS estas
                            --qualquer <etq>  tem ao menos uma destas
                            --sem <etq>       não tem nenhuma destas
                            --sem-etiqueta    sem etiqueta nenhuma (com --fila)
                            --busca <texto>   número, classe, assunto, etiqueta…
                            --classe <txt> --assunto <txt> --prioridade
                            --sigiloso | --nao-sigiloso   --parado-ha <dias>
                            --ordem chegada|movimento|cnj   --limite <n>
  pje pauta --de DD/MM/AAAA [--ate DD/MM/AAAA]
                          As audiências marcadas do seu órgão julgador.

ETIQUETAR (prévia primeiro; só  pje aplicar  grava no PJe)
  pje etiquetar "<etiqueta>" <cnj>...  |  --lista <arq>  |  --fila/--etiqueta + recortes
                          Confere cada processo e grava um PLANO com um id.
  pje desetiquetar "<etiqueta>" ...    O mesmo, para retirar. A de colega e a
                          automática ficam, salvo  --incluir-de-outros .
  pje aplicar <plano>     GRAVA no PJe o que a prévia mostrou (uma vez, até
                          1 hora depois), um processo por vez, conferindo.
  pje desfazer <operação> Prévia para tirar o que uma operação PÔS (só o que
                          ainda está em seu nome). Retirar não tem desfazer.
  pje registro            O que este computador já fez (etiquetas e movimentações).
  O nome da etiqueta é casado com o cadastro (sem acento, sem caixa). Nome que não
  existe é recusado, com as parecidas.

SEM DESFAZER (prévia primeiro; só  pje aplicar-sem-desfazer  grava)
  pje etiquetar "<nova>" ... --criar
                          Prévia de CRIAR a etiqueta no cadastro da unidade e pô-la
                          nos processos. Ela fica no cadastro mesmo se desfizer.
  pje saidas --fila <nome>
                          As saídas da tarefa da fila e se ela anda em lote.
  pje movimentar --fila <nome> --saida "<saída>" [recortes]
                          Prévia de MOVIMENTAR os processos da fila pela saída.
  pje aplicar-sem-desfazer <plano>
                          GRAVA um desses planos. O  pje aplicar  os recusa.

OPÇÕES GERAIS
  --lista <arquivo|->     Um CNJ por linha (# vira comentário), uma planilha
                          (.xlsx, .ods, .xls: os números saem de qualquer
                          coluna, com o dígito verificador conferido) ou  -  ,
                          a entrada padrão:  pje processos ... --cnjs | pje baixar --lista -
  --json                  Só JSON no stdout (em ASCII), para agente e script.
                          O que é para gente vai ao stderr.
  --cnjs                  Só os números, um por linha (processos).
  --csv [arquivo]         Planilha (processos, pauta), para o Excel.
  --destino <pasta>       Onde gravar os autos. Padrão: ${DESTINO_PADRAO}
  --zip                   Gera também o .zip, idêntico ao do painel.
  --forcar                Ignora o que já está em disco e rebaixa tudo.
  --concorrencia <n>      Peças buscadas em paralelo (padrão 3, teto 8).
  --limite <n>            No sondar: quantas peças testar (padrão 12).

SAÍDA
  0 tudo certo · 1 erro de uso · 2 sessão (rode pje login) · 3 concluído com
  falhas · 4 sem rede (num agente com sandbox: rode com acesso à rede).
  pje comandos --json     Esta ajuda em JSON, para agentes.

LOGIN
  Use  pje login . Se a tela de login ficar voltando depois de você entrar,
  feche o PJe aberto em outro navegador e logue de novo na janela.
  No WSL: faça o login no Windows (pje login no PowerShell), ou num Chrome do
  Linux. O pje do WSL usa a sessão mais recente dos dois lados.

  Alternativa, só se o CLI não conseguir abrir o Chrome (política corporativa
  que bloqueia a depuração remota, ou máquina sem Chrome):
  pje login --sessao-atual
                          Copia a sessão de um navegador onde você já está
                          logado (DevTools → Copy as cURL). O comando guia.

A sessão é uma CREDENCIAL AO PORTADOR: quem a tiver entra no PJe como você.
Ela fica em ${CAMINHOS.base}, fora do repositório. \`pje logout\` apaga.
`;

// A mesma ajuda, para agente: o que cada comando faz, se escreve no PJe e as
// saídas. Um agente que não tem a skill aprende o CLI daqui.
const COMANDOS = {
  versao: 2,
  saidas: { 0: "ok", 1: "erro de uso", 2: "sessão: rode pje login", 3: "concluído com falhas", 4: "sem rede (sandbox?)" },
  json: "Com --json o stdout leva só JSON em ASCII ({ok:true,...} ou {ok:false, erro, motivo}); o resto vai ao stderr.",
  comandos: [
    { nome: "login", escreve: "sessão local", uso: "pje login [url]", nota: "abre uma janela do Chrome; a pessoa faz o login. Em segundo plano; espera até 10 min." },
    { nome: "status", escreve: false, uso: "pje status [--json]" },
    { nome: "logout", escreve: "apaga a sessão local", uso: "pje logout" },
    { nome: "baixar", escreve: "disco (destino)", uso: "pje baixar <cnj>... | --lista <arq|-> [--destino <pasta>] [--json]" },
    { nome: "atualizar", escreve: "disco (destino)", uso: "pje atualizar [--destino <pasta>]" },
    { nome: "sondar", escreve: false, uso: "pje sondar <cnj>..." },
    { nome: "processo", escreve: false, uso: "pje processo <cnj> [--json]" },
    { nome: "filas", escreve: false, uso: "pje filas [--busca <txt>] [--etiqueta <nome>] [--json]" },
    { nome: "etiquetas", escreve: false, uso: "pje etiquetas [--busca <txt>] [--fila <nome>] [--json]" },
    {
      nome: "processos",
      escreve: false,
      uso: "pje processos --fila <nome> | --etiqueta <nome|id> [--com <etq>]... [--qualquer <etq>]... [--sem <etq>]... [--sem-etiqueta] [--busca <txt>] [--classe <txt>] [--assunto <txt>] [--prioridade] [--sigiloso|--nao-sigiloso] [--parado-ha <dias>] [--ordem chegada|movimento|cnj] [--limite <n>] [--json|--cnjs|--csv [arq]]",
    },
    { nome: "pauta", escreve: false, uso: "pje pauta --de DD/MM/AAAA [--ate DD/MM/AAAA] [--json|--csv [arq]]" },
    { nome: "etiquetar", escreve: false, uso: 'pje etiquetar "<etiqueta>" <cnj>... | --lista <arq|-> | --fila/--etiqueta + recortes [--criar] [--json]', nota: "prévia: grava um PLANO e devolve o id; mostre ao usuário e espere o OK antes de aplicar. --criar só se o usuário pediu uma etiqueta NOVA" },
    { nome: "desetiquetar", escreve: false, uso: 'pje desetiquetar "<etiqueta>" ... [--incluir-de-outros] [--json]', nota: "prévia, como etiquetar" },
    { nome: "desfazer", escreve: false, uso: "pje desfazer <operação> [--json]", nota: "prévia para tirar o que a operação pôs" },
    { nome: "aplicar", escreve: "PJe", uso: "pje aplicar <plano> [--json]", nota: "grava pôr/retirar etiqueta (tem desfazer); só com o OK do usuário para aquela prévia" },
    { nome: "saidas", escreve: false, uso: "pje saidas --fila <nome> [--json]" },
    { nome: "movimentar", escreve: false, uso: "pje movimentar --fila <nome> --saida <saída> [recortes] [--json]", nota: "prévia de movimentar (SEM desfazer): só com pedido explícito do usuário" },
    { nome: "aplicar-sem-desfazer", escreve: "PJe, sem desfazer", uso: "pje aplicar-sem-desfazer <plano> [--json]", nota: "grava movimentar e criar etiqueta; só com o OK explícito do usuário para aquela prévia, sabendo que não volta" },
    { nome: "registro", escreve: false, uso: "pje registro [--operacao <id>] [--json]" },
  ],
};

// ---------------------------------------------------------------------------
// Sessão
// ---------------------------------------------------------------------------

// O cliente do download, com a sessão conferida. A falha é DITA com a causa
// certa (sem sessão, expirada ou SEM REDE — ver conexao.mjs) e devolve o código.
async function clienteOuFalhar(args, config, diz = console.log) {
  const c = await abrirConexao(args, config);
  if (c.falha) {
    if (args.json) console.log(jsonAscii({ ok: false, erro: c.falha, motivo: c.motivo }));
    else diz(c.falha);
    return { saida: c.saida };
  }
  return { cli: c.cli };
}

// ---------------------------------------------------------------------------
// pje login
// ---------------------------------------------------------------------------

// Aproveitar a sessão que já está aberta no navegador do usuário.
//
// O NOME DA OPÇÃO DIZ O RESULTADO, NÃO O MECANISMO. Ela se chamou `--clipboard`
// por um tempo, e isso era um defeito de UX: "clipboard" descreve o encanamento
// (a área de transferência) e esconde a única coisa que o usuário precisa saber
// — que NENHUMA sessão nova é criada. E é justamente isso que importa, porque o
// PJe não tolera duas sessões do mesmo usuário: o caminho que abre um navegador
// próprio compete com a que ele já tem; este convive.
//
// E o comando GUIA em vez de recusar. A primeira versão saía com um erro
// mandando fazer o "Copy as cURL" e rodar de novo — duas execuções para uma
// tarefa só. Agora ele explica e ESPERA, relendo a área de transferência até o
// usuário copiar. O nome fica honesto: ele de fato aproveita a sessão atual, e
// conduz o único passo manual que existe.
async function capturarSessaoAtual(urlBaseConhecida) {
  let s = tentarDaAreaDeTransferencia();
  if (!s) {
    console.log("Vou aproveitar a sessão que já está aberta no seu navegador.");
    console.log("(nenhuma sessão nova é criada — você não sai do PJe)");
    console.log("");
    console.log("No Chrome onde o PJe está aberto e logado:");
    console.log("  1. F12 para abrir o DevTools, aba Network");
    console.log("  2. F5 para recarregar a página");
    console.log("  3. botão direito numa requisição do tribunal (ex.: currentUser)");
    console.log("     -> Copy -> Copy as cURL");
    console.log("");
    console.log("Assim que você copiar, eu sigo sozinho. Esperando... (Ctrl+C cancela)");

    const TETO_MS = 5 * 60 * 1000;
    const inicio = Date.now();
    while (!s && Date.now() - inicio < TETO_MS) {
      await sono(1200);
      s = tentarDaAreaDeTransferencia();
    }
    if (!s) {
      console.log("");
      console.log("Passei 5 minutos esperando e não vi um \"Copy as cURL\" do PJe.");
      console.log("Se preferir, salve num arquivo e use:  pje login --curl arquivo.txt");
      return null;
    }
    console.log("  peguei.");
  }
  if (urlBaseConhecida && !s.urlBase) s.urlBase = urlBaseConhecida;
  return s;
}

// Conta ENTRADAS na tela de login — a passagem de outra página para ela —, e não
// as voltas do laço em que a janela está parada nela.
//
// A primeira versão fazia `++voltas` a cada poll de 1,5 s com a URL de login na
// tela. Bastava a pessoa levar 4,5 s para digitar o CPF e o CLI anunciava "a tela
// de login voltou algumas vezes" e sugeria outro caminho de login — num login
// NORMAL, que concluiu segundos depois (visto em uso real, 12/09/2026). Um aviso
// de loop que dispara sem loop ensina o usuário a desconfiar do caminho certo.
//
// Passar de uma tela do SSO para outra (CPF → senha → código) não é entrada: é o
// mesmo login avançando. URL vazia (about:blank) não muda o estado.
function detectorDeLoopDeLogin(ehTelaDeLogin) {
  let estavaNoLogin = false;
  let entradas = 0;
  return (url) => {
    if (!url) return entradas;
    const noLogin = ehTelaDeLogin(url);
    if (noLogin && !estavaNoLogin) entradas++;
    estavaNoLogin = noLogin;
    return entradas;
  };
}

async function cmdLogin(args, config) {
  // Caminho que REAPROVEITA a sessão. Nunca sai do produto: é imune ao controle
  // de simultaneidade do PJe e funciona onde a depuração remota é bloqueada por
  // política corporativa.
  const querSessaoAtual = args["sessao-atual"] || args.clipboard; // `--clipboard`: nome antigo
  if (querSessaoAtual || args.curl) {
    const s = args.curl
      ? resolverSessao(args, config)
      : await capturarSessaoAtual(config.base);
    if (!s) return SAIDA.SESSAO;

    const cli = criarCliente(s);
    if (!(await cli.autenticado())) {
      console.log("");
      console.log("Peguei uma sessão, mas o PJe não a reconhece.");
      console.log("Quase sempre é a requisição errada — um CDN ou um recurso de");
      console.log("extensão, que não carregam o cookie do tribunal. Escolha uma cujo");
      console.log("endereço seja do PJe (currentUser, tarefas, etiquetas) e repita.");
      return SAIDA.SESSAO;
    }
    const guardada = { ...s, capturadaEm: new Date().toISOString() };
    salvar(guardada);
    gravarConfig({ base: s.urlBase });
    console.log("");
    console.log("Pronto. " + descrever(guardada));
    console.log("Agora é só:  pje baixar <numero do processo>");
    return SAIDA.OK;
  }

  const urlBase = args._[0] || args.base || config.base;
  if (!urlBase) {
    console.log("Na primeira vez preciso saber o endereço do seu PJe:");
    console.log("  pje login https://pje.tjce.jus.br/pje1grau");
    console.log("");
    console.log("É o que está na barra de endereços até o primeiro pedaço do caminho.");
    return SAIDA.USO;
  }

  // Valida o formato ANTES de abrir o navegador: errar a URL e descobrir depois
  // de uma janela aberta e um login digitado é o pior instante possível.
  const cliTeste = criarCliente({ urlBase, cookie: "x=1" });
  const host = cliTeste.ctx.host;

  console.log("Abrindo o Chrome num perfil dedicado...");
  console.log("(é um perfil separado do seu Chrome normal — o Chrome 136+ não");
  console.log(" permite depuração remota no perfil padrão)");

  let chrome;
  try {
    chrome = await abrirChrome({
      perfil: CAMINHOS.perfil,
      url: urlBase,
      chrome: args.chrome || config.chrome,
      headless: !!args.headless,
    });
  } catch (e) {
    // No WSL sem Chrome do Linux o caminho mais curto é o Windows: o `pje` daqui
    // usa a sessão de lá sozinho (a mais recente das duas — ver wsl.mjs).
    if (ehWsl() && /não achei o Chrome/i.test(String(e && e.message))) {
      console.log("Não há Chrome do Linux neste WSL.");
      console.log("");
      console.log("O caminho mais curto: faça o login pelo WINDOWS (PowerShell):");
      console.log("  pje login " + urlBase);
      console.log("e volte aqui: o pje do WSL usa a sessão do Windows sozinho.");
      console.log("");
      console.log("Ou instale o Chrome do Linux no WSL:  https://www.google.com/chrome/");
      return SAIDA.SESSAO;
    }
    throw e;
  }
  if (chrome.reusado) console.log("Reusando a janela que já estava aberta.");

  const cdp = await Cdp.conectar(chrome.versao.webSocketDebuggerUrl);

  console.log("");
  console.log("Faça o login no PJe na janela que abriu. Estou esperando...");
  console.log("(Ctrl+C cancela)");

  // ENQUANTO VOCÊ LOGA, NÃO SE TOCA NO PJe.
  //
  // A primeira versão validava a sessão a cada 1,5 s — isto é, disparava
  // `isAuthenticated`/`currentUser` de um segundo cliente, com o mesmo
  // JSESSIONID, no meio do handshake do SSO. O PJe controla simultaneidade de
  // sessão, e requisição paralela durante a autenticação é justamente o que
  // pode reiniciar o fluxo: o usuário digitava CPF, senha e o código do
  // autenticador, e voltava para a tela de login, em loop.
  //
  // Agora a espera é passiva: só CDP (que fala com o NAVEGADOR, não com o
  // tribunal), e a validação acontece no máximo a cada 10 s — e só quando o
  // navegador já saiu da tela de login.
  const TETO_MS = 10 * 60 * 1000;
  const ESPACO_VALIDACAO_MS = 10000;
  const inicio = Date.now();
  let ultimaValidacao = 0;
  let urlAnterior = "";
  let avisouLoop = false;
  let avisouLeituraLenta = false;

  const ehTelaDeLogin = (u) =>
    /\/(auth|sso|login|realms)\b/i.test(u) || /openid-connect/i.test(u);
  const entradasNoLogin = detectorDeLoopDeLogin(ehTelaDeLogin);

  try {
    while (Date.now() - inicio < TETO_MS) {
      await sono(1500);

      // Mostra para onde o navegador foi. É o que torna um loop de login
      // VISÍVEL em vez de o comando parecer travado.
      let urls = [];
      try {
        const { targetInfos } = await cdp.enviar("Target.getTargets");
        urls = (targetInfos || []).filter((t) => t.type === "page").map((t) => t.url);
      } catch {
        console.log("\n  A janela do navegador foi fechada. Nada foi guardado.");
        return SAIDA.SESSAO;
      }
      const atual = urls.find((u) => u && u !== "about:blank") || "";
      if (atual && atual !== urlAnterior) {
        urlAnterior = atual;
        console.log("  ." + " navegando: " + atual.slice(0, 88));
      }

      // DETECTAR O LOOP E EXPLICÁ-LO, em vez de deixar o usuário concluir que
      // não funcionou. Voltar à tela de login depois de já ter passado por ela
      // é o sintoma; dizer o motivo na hora é o que evita a terceira tentativa
      // inútil.
      // Três ENTRADAS = a primeira mais dois retornos depois de sair dela.
      if (entradasNoLogin(atual) >= 3 && !avisouLoop) {
        avisouLoop = true;
        console.log("");
        console.log("  A tela de login voltou depois de você entrar.");
        console.log("  Uma causa possível é o PJe estar aberto e logado em OUTRO navegador:");
        console.log("  ele controla sessões simultâneas do mesmo usuário.");
        console.log("  Feche o PJe no outro navegador (ou saia da conta lá) e faça o login");
        console.log("  de novo NESTA janela. Eu continuo esperando.");
        console.log("");
      }
      if (atual && ehTelaDeLogin(atual)) continue;

      // NUMA ESPERA LONGA, NENHUMA CHAMADA ISOLADA PODE SER FATAL.
      //
      // Estas duas estavam NUAS dentro do `try { while } finally`, e um
      // `finally` não engole exceção: ele fechava o CDP e deixava o erro subir,
      // matando o comando. Relatado no WSL: `Storage.getCookies` pendurou aos
      // 12 s e o "estou esperando dez minutos" acabou ANTES de o usuário digitar
      // o CPF — a janela seguiu aberta, ele logou nela, e o CLI já tinha morrido.
      //
      // A paciência estava no `while` e era desfeita por um `await` sem guarda
      // três linhas abaixo. Mesma regra de "falha de download não derruba o
      // turno": o que falha nesta volta pode dar certo na próxima, e dar certo
      // na próxima é literalmente o que este laço existe para fazer.
      let cookies, sso;
      try {
        cookies = await colherCookies(cdp, host);
        // Ter o JSESSIONID NÃO é estar logado: ele nasce no primeiro acesso.
        // Quem atesta o login concluído é o cookie do Keycloak.
        sso = cookies.has("JSESSIONID") ? await estadoDoSso(cdp) : null;
      } catch (e) {
        // Dito UMA vez, e não a cada 1,5 s: repetir a cada volta viraria ruído
        // que esconde a instrução de logar, que é o que o usuário precisa ler.
        if (!avisouLeituraLenta) {
          avisouLeituraLenta = true;
          console.log("  (o navegador demorou a responder a leitura dos cookies —");
          console.log("   sigo tentando; pode continuar o login normalmente)");
        }
        continue;
      }
      if (!cookies.has("JSESSIONID")) continue;
      if (!sso || !sso.concluido) continue;
      if (Date.now() - ultimaValidacao < ESPACO_VALIDACAO_MS) continue;
      ultimaValidacao = Date.now();

      const sessao = {
        urlBase,
        cookie: juntarCookies(cookies),
        userAgent: (chrome.versao["User-Agent"] || "").replace(/Headless/g, "") || null,
        extras: {},
        origem: "login",
      };
      const cli = criarCliente(sessao);
      if (await cli.autenticado()) {
        // CONFIRMA DE NOVO, alguns segundos depois. Uma sessao derrubada pelo
        // controle de simultaneidade chega a valer por instantes, e gravar esse
        // instante fazia o `pje login` anunciar sucesso para uma sessao que
        // morria em seguida — com a falha aparecendo so no comando seguinte,
        // sem ligacao aparente com o login.
        await sono(4000);
        if (!(await cli.autenticado())) {
          console.log("  a sessao valeu por um instante e caiu; continuo esperando...");
          continue;
        }
        sessao.capturadaEm = new Date().toISOString();
        salvar(sessao);
        gravarConfig({ base: urlBase, chrome: chrome.exe });
        console.log("");
        console.log("Pronto. " + descrever(sessao));
        console.log("Pode fechar a janela do navegador (o login fica guardado).");
        console.log("");
        console.log("Agora:  pje baixar 0000000-00.0000.0.00.0000");
        return SAIDA.OK;
      }
    }
  } finally {
    cdp.fechar();
  }

  console.log("");
  console.log("Passei 10 minutos esperando e a sessão não ficou válida.");
  console.log("");
  console.log("Se o login ficou em LOOP (pede CPF, senha, código e volta ao início),");
  console.log("provavelmente a página que abri não é a que você usa. Tente apontar a");
  console.log("sua tela de entrada:");
  // Posicional, e não `--abrir`: esta dica já mandou usar `--abrir URL`, e o
  // login só lê a URL da posição (`args._[0]`) ou de `--base` — a flag caía em
  // `args.abrir`, ninguém a lia, e o comando reabria a MESMA página de antes.
  console.log("  pje login https://ENDERECO-QUE-VOCE-USA");
  console.log("");
  console.log("Se o Chrome desta máquina não puder ser controlado pelo CLI (política");
  console.log("corporativa), há um caminho alternativo em `pje ajuda`.");
  return SAIDA.SESSAO;
}

// ---------------------------------------------------------------------------
// pje baixar / atualizar
// ---------------------------------------------------------------------------

function fmtBytes(n) {
  if (!n) return "0 B";
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
  if (n >= 1024) return Math.round(n / 1024) + " KB";
  return n + " B";
}

// Uma linha, só números, para quem precisa saber o que a rede fez: quantas idas,
// quantas repetidas e por quê, quanto se esperou, a concorrência que o portão
// usou. É a evidência do próximo "por que esta peça não veio".
function linhaDoDiagnostico(d) {
  const partes = [];
  if (d.requisicoes != null) partes.push(d.requisicoes + " requisições");
  const rets = Object.entries(d.retentativas || {});
  const nRet = rets.reduce((a, [k, v]) => a + (k === "casca" ? 0 : v), 0);
  if (nRet) {
    partes.push(
      nRet + " repetida(s) (" +
        rets.filter(([k]) => k !== "casca").map(([k, v]) => (k === "rede" ? "rede" : "HTTP " + k) + " ×" + v).join(", ") +
        ")"
    );
  }
  if (d.retentativas && d.retentativas.casca) {
    partes.push(d.retentativas.casca + " casca(s) repescada(s), " + (d.cascasRecuperadas || 0) + " recuperada(s)");
  }
  if (d.esperaMs) partes.push("espera " + Math.round(d.esperaMs / 1000) + " s");
  if (d.concorrencia) partes.push("concorrência " + (d.concorrencia.inicio ?? "?") + "→" + d.concorrencia.final);
  partes.push(Math.round(d.ms / 1000) + " s");
  return "rede: " + partes.join(" · ");
}

async function cmdBaixar(args, config, { todos = false } = {}) {
  // Com --json o stdout é SÓ o JSON do fim: tudo o que é para gente vai ao stderr.
  const console = args.json ? { log: (...a) => globalThis.console.error(...a) } : globalThis.console;
  const tela = args.json ? process.stderr : process.stdout;
  const { cli, saida } = await clienteOuFalhar(args, config, console.log);
  if (!cli) return saida;

  const destino = args.destino || config.destino || "autos";
  let cnjs = lerListaCnj(args, console.log);

  // Erro de uso: no --json, também em JSON no stdout (quem lê o stdout não fica sem nada).
  const usoErrado = (frase) => {
    if (args.json) globalThis.console.log(jsonAscii({ ok: false, erro: frase, motivo: "uso" }));
    else console.log(frase);
    return SAIDA.USO;
  };

  if (todos) {
    const achados = processosNoDestino(destino);
    if (!achados.length) return usoErrado("Não há nenhum processo baixado em " + destino + ".\nBaixe o primeiro com:  pje baixar <numero>");
    const ja = new Set(cnjs);
    for (const a of achados) if (!ja.has(a.cnj)) cnjs.push(a.cnj);
  }

  if (!cnjs.length) {
    return usoErrado("Informe ao menos um processo:\n  pje baixar 0000000-00.0000.0.00.0000\n  pje baixar --lista processos.txt");
  }

  // A pasta é conferida ANTES do primeiro download: sem permissão de gravar (o
  // sandbox do Codex só deixa a pasta do projeto — EPERM, medido), cada processo
  // falharia com um erro de disco que não diz o que fazer.
  try {
    fs.mkdirSync(destino, { recursive: true });
    const sonda = path.join(destino, ".pje-gravacao-" + process.pid);
    fs.writeFileSync(sonda, "");
    fs.unlinkSync(sonda);
  } catch (e) {
    const frase = fraseSemPermissaoDeGravar(path.resolve(destino), (e && e.code) || "erro");
    if (args.json) globalThis.console.log(jsonAscii({ ok: false, erro: frase, motivo: "sem-permissao", codigo: e && e.code }));
    else console.log(frase);
    return SAIDA.USO;
  }

  console.log(
    "Tribunal " + (cli.ctx.sigla || cli.ctx.host) + " · " + cli.ctx.grau +
    " · destino " + path.resolve(destino)
  );
  console.log(cnjs.length + " processo(s)\n");

  const relatorio = [];
  let houveFalha = false;

  for (const cnj of cnjs) {
    tela.write(cnj + "\n");
    try {
      const r = await baixarProcesso(cli, cnj, {
        destinoRaiz: destino,
        forcar: !!args.forcar,
        concorrencia: Number(args.concorrencia) || config.concorrencia || 3,
        zip: !!args.zip,
        onProgresso: (feitas, total) => {
          if (total) tela.write("\r  baixando " + feitas + "/" + total + "   ");
        },
      });
      tela.write("\r" + " ".repeat(40) + "\r");

      if (r.jaEmDisco && !r.novas) {
        console.log("  nada novo (" + r.jaEmDisco + " peças já em disco)");
      } else {
        console.log(
          "  " + r.resumo.ok + " peças · " + r.resumo.paginas + " páginas · " +
          fmtBytes(r.resumo.bytes) +
          (r.baixadas ? " · " + r.baixadas + " baixadas" : "") +
          (r.reusadas ? " · " + r.reusadas + " do disco" : "")
        );
      }
      // Gravação de áudio/vídeo não é falha: é LISTADA de propósito (vai no
      // `midias.json`), e se ouve no PJe. Contá-la como "não entrou" marcaria
      // como problema todo processo com audiência gravada.
      const nMidias = (r.midias || []).length;
      if (nMidias) {
        console.log("  " + nMidias + " gravação(ões) de áudio/vídeo listadas, não baixadas — ouça no PJe");
      }
      if (r.resumo.falhas > nMidias) {
        houveFalha = true;
        const partes = [];
        if (r.cascas.length) partes.push(r.cascas.length + " precisam ser abertas no PJe");
        if (r.naoServiveis.length) partes.push(r.naoServiveis.length + " sem download (404)");
        if (r.semPermissao.length) partes.push(r.semPermissao.length + " recusadas pelo PJe (403)");
        console.log(
          "  " + (r.resumo.falhas - nMidias) + " não entraram" +
          (partes.length ? ": " + partes.join(", ") : "")
        );
      }
      if (r.diagnostico) console.log("  " + linhaDoDiagnostico(r.diagnostico));
      if (r.orfaos) console.log("  " + r.orfaos + " arquivo(s) de numeração antiga removidos");
      if (r.zip) console.log("  zip: " + r.zip);
      relatorio.push(r);

      if (r.sessaoMorreu) {
        console.log("\n  A sessão do PJe caiu no meio. Rode `pje login` e repita —");
        console.log("  o que já baixou está no disco e não será baixado de novo.");
        if (args.json) globalThis.console.log(jsonDoBaixar(relatorio, destino, "A sessão do PJe caiu no meio: rode pje login e repita."));
        return SAIDA.SESSAO;
      }
    } catch (e) {
      houveFalha = true;
      console.log("  FALHOU: " + (e && e.message ? e.message : e));
      relatorio.push({ cnj, erro: String((e && e.message) || e) });
    }
  }

  // As duas listas sao SEPARADAS porque a saida de cada uma e outra: a casca se
  // resolve abrindo a peca no PJe; o 404 nao se resolve por aqui nem pela
  // extensao — a rota simplesmente nao serve aquele documento.
  const com403 = relatorio.filter((r) => r.semPermissao && r.semPermissao.length);
  if (com403.length) {
    console.log("\n" + "-".repeat(64));
    console.log("PEÇAS QUE O PJe NÃO ENTREGA (HTTP 403)");
    console.log("O servidor reconheceu a sessão e recusou ESTES documentos. Não é falha");
    console.log("de rede nem de rota — o 403 se repete com e sem os cabeçalhos do PJe,");
    console.log("nas duas rotas e com retry —, e o painel da extensão também não os pega.");
    console.log("");
    console.log("O caso típico é DOCUMENTO CANCELADO: na linha do tempo do PJe ele");
    console.log("aparece com o título riscado, e o PJe não serve o arquivo. Quando é");
    console.log("isso, a ausência no pacote está CORRETA — documento cancelado não");
    console.log("integra o que vale nos autos.");
    for (const r of com403) {
      console.log("");
      console.log("  " + r.cnj + ": " + r.semPermissao.join(", "));
      if (r.pistasCancelamento && r.pistasCancelamento.length) {
        console.log("  movimentações de cancelamento neste processo:");
        for (const p of r.pistasCancelamento.slice(0, 6)) {
          console.log("    · " + p.slice(0, 110));
        }
      }
    }
  }

  const com404 = relatorio.filter((r) => r.naoServiveis && r.naoServiveis.length);
  if (com404.length) {
    console.log("\n" + "-".repeat(64));
    console.log("PEÇAS QUE O DOWNLOAD DIRETO NÃO ALCANÇOU (HTTP 404)");
    console.log("Elas constam da lista do processo. Tentei abrir cada uma na sessão do");
    console.log("navegador e baixar de novo — o que sobrou aqui resistiu a isso.\n");
    for (const r of com404) console.log("  " + r.cnj + ": " + r.naoServiveis.join(", "));
  }

  const comCasca = relatorio.filter((r) => r.cascas && r.cascas.length);
  if (comCasca.length) {
    console.log("\n" + "-".repeat(64));
    console.log("PEÇAS QUE EXIGEM ABRIR O PROCESSO NO NAVEGADOR");
    console.log("O PJe só materializa a peça depois que ela é aberta na sessão — é");
    console.log("estado no servidor, e nenhuma rota contorna. Abra o processo no PJe");
    console.log("e rode este comando de novo: só o que falta será buscado.\n");
    for (const r of comCasca) console.log("  " + r.cnj + ": " + r.cascas.join(", "));
  }

  if (args.json) globalThis.console.log(jsonDoBaixar(relatorio, destino, null));
  return houveFalha ? SAIDA.PARCIAL : SAIDA.OK;
}

// O resumo do `baixar --json`: uma entrada por processo, com a pasta ABSOLUTA e o
// que ficou de fora por motivo — o que o agente precisa para relatar sem ler o log.
function jsonDoBaixar(relatorio, destino, interrompida) {
  return jsonAscii({
    ok: !interrompida,
    destino: path.resolve(destino),
    interrompida,
    processos: relatorio.map((r) => ({
      cnj: r.cnj,
      // `r.pasta` JÁ traz o destino (`path.join(destinoRaiz, …)`): resolver contra
      // o destino de novo dobraria o caminho relativo (`autos/autos/processo-…`).
      pasta: r.pasta ? path.resolve(r.pasta) : null,
      erro: r.erro || null,
      pecas: r.resumo ? r.resumo.ok : 0,
      paginas: r.resumo ? r.resumo.paginas : null,
      falhas: r.resumo ? r.resumo.falhas - (r.midias || []).length : null,
      baixadas: r.baixadas ?? null,
      reusadas: r.reusadas ?? null,
      midias: (r.midias || []).length,
      abrirNoPje: r.cascas || [],
      semDownload404: r.naoServiveis || [],
      recusadas403: r.semPermissao || [],
      zip: r.zip || null,
    })),
  });
}

// ---------------------------------------------------------------------------
// pje sondar
// ---------------------------------------------------------------------------

async function cmdSondar(args, config) {
  const { cli, saida } = await clienteOuFalhar(args, config);
  if (!cli) return saida;

  const cnjs = lerListaCnj(args);
  if (!cnjs.length) {
    console.log("Informe ao menos um processo:  pje sondar 0000000-00.0000.0.00.0000");
    return SAIDA.USO;
  }

  console.log("SONDA — nada é baixado para o disco.");
  console.log("  " + JSON.stringify(await cli.statusInfo()) + "\n");

  const limite = Number(args.limite) || 12;
  let ok = 0;
  let casca = 0;

  for (const cnj of cnjs) {
    console.log(cnj);
    let id;
    try {
      id = await cli.idPorCnj(cnj);
    } catch (e) {
      console.log("  CNJ -> id: FALHOU: " + e.message);
      continue;
    }
    const docs = docsDe(await cli.documentos(id));
    const movs = await cli.movimentacoes(id).catch(() => null);
    console.log(
      "  id " + id + " · " + docs.length + " documentos · " +
      (movs ? movs.length + " movimentações" : "movimentações: falhou")
    );

    const conta = { pdf: 0, texto: 0, imagem: 0, casca: 0, erro: 0 };
    for (const d of docs.slice(0, limite)) {
      const r = await obterPeca(cli, id, d.id);
      if (r.ok) {
        conta[r.corpo.kind === "pdf" ? "pdf" : r.corpo.kind === "img" ? "imagem" : "texto"]++;
        ok++;
      } else if (r.casca) {
        conta.casca++;
        casca++;
      } else conta.erro++;
      await sono(120);
    }
    console.log(
      "  amostra de " + Math.min(limite, docs.length) + ": PDF " + conta.pdf +
      " · texto " + conta.texto + " · imagem " + conta.imagem +
      " · CASCA " + conta.casca + " · erro " + conta.erro
    );
  }

  const testadas = ok + casca;
  console.log("\n" + "-".repeat(64));
  if (!testadas) console.log("Nenhuma peça testada.");
  else {
    const pct = Math.round((casca / testadas) * 100);
    console.log(ok + " de " + testadas + " peças com conteúdo útil · " + pct + "% de casca");
    console.log(pct <= 15
      ? "Fração baixa: o CLI resolve sozinho."
      : "Fração alta: boa parte precisa ser aberta no navegador antes.");
  }
  return SAIDA.OK;
}

// ---------------------------------------------------------------------------
// pje status / logout
// ---------------------------------------------------------------------------

async function cmdStatus(args, config) {
  // Com --json, só o JSON no stdout.
  const diz = args.json ? () => {} : (...a) => console.log(...a);
  const destino = args.destino || config.destino || "autos";
  diz("Config:  " + CAMINHOS.config);
  diz("  base ......... " + (config.base || "(não definida — rode `pje login`)"));
  diz("  destino ...... " + path.resolve(destino));
  diz("  concorrência . " + (config.concorrencia || 3));

  // `estado`: viva | expirada | sem-rede | nenhuma. "Sem rede" NUNCA é dito como
  // "expirada": no sandbox do Codex a conexão é barrada (EACCES), e mandar a
  // pessoa refazer o login não resolveria nada (ver conexao.mjs).
  const s = sessaoEfetiva({}, config);
  const sessao = { estado: "nenhuma", capturadaEm: (s && s.capturadaEm) || null, deOnde: (s && s.deOnde) || null, base: (s && s.urlBase) || null };
  diz("\nSessão:  " + descrever(s));
  if (s && s.deOnde === "windows") diz("  origem ....... a do Windows (" + s.arquivoDoWindows + "), a mais recente — só lida");
  let servidor = null;
  if (s && s.cookie) {
    try {
      const cli = criarCliente(s);
      const est = await estadoDaSessao(cli);
      sessao.estado = est.estado;
      if (est.codigo) sessao.codigo = est.codigo;
      if (est.estado === "viva") {
        diz("  estado ....... VIVA");
        const info = await cli.statusInfo().catch(() => null);
        if (info) {
          servidor = { tribunal: info.tribunal, instancia: info.instancia, versao: info.version };
          diz("  servidor ..... " + info.tribunal + " · " + info.instancia + " · v" + info.version);
        }
      } else if (est.estado === "sem-rede") {
        diz("  estado ....... NÃO CONFERIDO: sem acesso ao PJe (" + (est.codigo || "rede") + ")\n");
        diz(fraseSemRede(est.codigo).replace(/^/gm, "  "));
      } else diz("  estado ....... expirada — rode `pje login`");
    } catch (e) {
      sessao.estado = "erro";
      sessao.erro = e.message;
      diz("  estado ....... não deu para conferir: " + e.message);
    }
  }
  if (ehWsl() && (!s || sessao.estado !== "viva")) {
    diz("  (no WSL vale a sessão mais recente: daqui ou do Windows — logar de qualquer lado serve)");
  }

  const achados = processosNoDestino(destino);
  diz("\nProcessos em " + path.resolve(destino) + ": " + achados.length);
  const processos = [];
  for (const a of achados) {
    let pecas = null;
    let geradoEm = null;
    try {
      const idx = JSON.parse(fs.readFileSync(path.join(destino, a.pasta, "indice.json"), "utf8"));
      pecas = (idx.pecas || []).length;
      geradoEm = idx.geradoEm || null;
    } catch {
      /* índice ilegível: mostra o que dá */
    }
    processos.push({ cnj: a.cnj, pasta: path.resolve(destino, a.pasta), pecas, geradoEm });
  }
  for (const p of processos.slice(0, 30)) {
    diz("  " + p.cnj + "  " + (p.pecas === null ? "?" : p.pecas + " peças · " + new Date(p.geradoEm).toLocaleDateString("pt-BR")));
  }
  if (processos.length > 30) diz("  ... e mais " + (processos.length - 30));
  if (args.json) {
    console.log(jsonAscii({ ok: true, base: config.base || null, destino: path.resolve(destino), sessao, servidor, wsl: ehWsl(), processos }));
  }
  return SAIDA.OK;
}

function cmdLogout() {
  const s = apagarSessaoSalva();
  const p = apagarPerfil();
  console.log(s ? "Sessão apagada." : "Não havia sessão guardada.");
  console.log(p ? "Perfil do navegador apagado." : "Não havia perfil.");
  // A do Windows NUNCA é apagada daqui (wsl.mjs): ela é do outro lado.
  if (ehWsl()) console.log("A sessão do Windows, se houver, continua lá: saia por  pje logout  no Windows.");
  console.log("\nNo navegador, o login do PJe em si continua válido até você sair de lá.");
  return SAIDA.OK;
}

// ---------------------------------------------------------------------------

async function principal() {
  const bruto = process.argv.slice(2);
  const comando = bruto[0] && !bruto[0].startsWith("-") ? bruto.shift() : null;
  const args = lerArgs(bruto);
  const config = lerConfig();

  if (args.ajuda || args.help || args.h || comando === "ajuda" || !comando) {
    console.log(AJUDA);
    return comando ? SAIDA.OK : SAIDA.USO;
  }

  // Opção que o comando não conhece é RECUSADA (entrada.mjs, `OPCOES`). O `login`
  // fica de fora: as opções dele são contrato com o app desktop.
  const problema = problemaDasOpcoes(comando, args);
  if (problema) {
    console.log(args.json ? jsonAscii({ ok: false, erro: problema, motivo: "uso" }) : problema);
    return SAIDA.USO;
  }

  switch (comando) {
    case "login": return cmdLogin(args, config);
    case "baixar": return cmdBaixar(args, config);
    case "atualizar": return cmdBaixar(args, config, { todos: true });
    case "sondar": return cmdSondar(args, config);
    case "status": return cmdStatus(args, config);
    case "logout": return cmdLogout();
    case "processo": return cmdProcesso(args, config);
    case "filas": return cmdFilas(args, config);
    case "etiquetas": return cmdEtiquetas(args, config);
    case "processos": return cmdProcessos(args, config);
    case "pauta": return cmdPauta(args, config);
    case "etiquetar": return cmdEtiquetar(args, config);
    case "desetiquetar": return cmdDesetiquetar(args, config);
    case "desfazer": return cmdDesfazer(args, config);
    case "aplicar": return cmdAplicar(args, config);
    case "aplicar-sem-desfazer": return cmdAplicarSemDesfazer(args, config);
    case "saidas": return cmdSaidas(args, config);
    case "movimentar": return cmdMovimentar(args, config);
    case "registro": return cmdRegistro(args);
    case "comandos":
      console.log(args.json ? jsonAscii(COMANDOS) : COMANDOS.comandos.map((c) => c.uso + (c.escreve ? "   [escreve: " + c.escreve + "]" : "")).join("\n"));
      return SAIDA.OK;
    default:
      console.log("Não conheço o comando `" + comando + "`.");
      console.log(AJUDA);
      return SAIDA.USO;
  }
}

// Só roda quando invocado direto. Importado (pelos testes), o módulo apenas
// expõe as funções — sem esta guarda, um `import` dispararia o CLI inteiro.
const invocadoDireto =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invocadoDireto) {
  principal()
    .then((c) => process.exit(c || 0))
    .catch((e) => {
      console.error("\nErro: " + (e && e.message ? e.message : e));
      process.exit(SAIDA.USO);
    });
}

export { lerArgs, lerListaCnj, PjeExport, SAIDA };
