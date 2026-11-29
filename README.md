<p align="center">
  <img src="docs/logo.png" alt="TecJustiça" width="104">
</p>

<h1 align="center">pje</h1>

<p align="center">
  <em>Os autos e o painel do PJe no terminal, prontos para o Claude Code e o Codex</em>
</p>

<p align="center">
  <img alt="Windows, WSL e Linux" src="https://img.shields.io/badge/Windows%20%7C%20WSL%20%7C%20Linux-0F172A?style=flat-square">
  <img alt="Skill para o Claude Code" src="https://img.shields.io/badge/Claude%20Code-skill%20inclu%C3%ADda-2563EB?style=flat-square">
  <img alt="Skill para o Codex" src="https://img.shields.io/badge/Codex-skill%20inclu%C3%ADda-2563EB?style=flat-square">
  <img alt="Testado no TJCE" src="https://img.shields.io/badge/testado-TJCE-0F172A?style=flat-square">
  <a href="LICENSE"><img alt="Licença AGPL-3.0" src="https://img.shields.io/badge/licen%C3%A7a-AGPL--3.0-0F172A?style=flat-square"></a>
</p>

<p align="center">
  <a href="#instalar">Instalar</a> ·
  <a href="#usar-com-o-claude-code-ou-o-codex">Usar com o Claude Code ou o Codex</a> ·
  <a href="#filas-etiquetas-e-processos">Filas e etiquetas</a> ·
  <a href="#o-que-vem-na-pasta">O que vem na pasta</a> ·
  <a href="#seu-login-e-seus-dados">Seu login e seus dados</a> ·
  <a href="#problemas-comuns">Problemas comuns</a>
</p>

O `pje` entra no PJe com **o seu login** e baixa as peças de um processo — ou de uma planilha
de processos — para uma pasta no seu computador, uma peça por arquivo, na ordem dos autos.
Com a skill que vem junto, o **Claude Code** e o **Codex** leem essas peças, inclusive as
digitalizadas, e respondem dizendo de onde tiraram cada afirmação: a peça, o id e a folha.

E ele traz o **painel do PJe** para o terminal: as suas filas, as etiquetas da unidade, os
processos de cada uma com filtros (sem etiqueta, parados há N dias, por classe…), a pauta de
audiências — e **põe ou retira etiqueta** em lote, sempre com uma prévia antes. Com uma
confirmação à parte, porque não têm volta, ele também **movimenta processos** de uma fila e
**cria etiquetas**.

<p align="center">
  <img src="docs/capa.png" alt="Ilustração com dados fictícios: a capa de uns autos, a pasta com as peças numeradas na ordem do processo e uma resposta do Claude Code que cita a Petição Inicial, id 1000001, folha 4" width="860">
</p>

## Instalar

### Windows

Abra o **PowerShell** (menu Iniciar → digite *PowerShell*) e cole esta linha:

```powershell
irm https://raw.githubusercontent.com/marcosmarf27/pje-cli/main/instalar.ps1 | iex
```

Não precisa de administrador, e tudo fica dentro do seu perfil. Quando terminar, **feche e abra
o terminal e o Claude Code (ou o Codex)**: o comando novo só aparece nos programas abertos
depois da instalação.

<p align="center">
  <img src="docs/instalacao.png" alt="A instalação no Windows PowerShell: Node.js, o código do pje, o comando pje, a skill do Claude Code e do Codex e o leitor de PDF, terminando em Pronto" width="860">
</p>

<details>
<summary><b>O que o instalador faz, passo a passo</b></summary>

| Passo | O que acontece |
|---|---|
| Node.js | Usa o da máquina. Se não houver a versão 22, baixa um **Node portátil** para a pasta do `pje`, conferido pelo SHA-256 oficial. |
| Código | Baixa este repositório para `%LOCALAPPDATA%\tecjustica-pje\app`. |
| Comando `pje` | Cria o comando e o põe no PATH do seu usuário (nunca no da máquina). |
| Skill | Copia a skill `pje-autos` para `%USERPROFILE%\.claude\skills` (onde o Claude Code a encontra) e para `%USERPROFILE%\.agents\skills` (onde o Codex a encontra). |
| Leitor de PDF | Instala o **Poppler**, que o Claude Code usa para ler PDF com mais de 10 páginas (versão fixa, SHA-256 conferido). Se a rede bloquear, o resto continua funcionando. |

Rodar a mesma linha de novo **atualiza**: a sessão do PJe e o que você já baixou ficam.

</details>

### WSL ou Linux

```sh
curl -fsSL https://raw.githubusercontent.com/marcosmarf27/pje-cli/main/instalar.sh | sh
```

Instala o `pje` e a skill sem `sudo`, e avisa o que falta e precisa de `sudo`: o Poppler
(`sudo apt install -y poppler-utils`) e, para a janela de login, um **Chrome do Linux** (o do
Windows não serve ao WSL). Testado no Ubuntu do WSL; no macOS ainda não foi testado.

> **No WSL, o login do Windows serve.** O `pje` do WSL usa a sessão mais recente entre a dele e
> a do Windows: faça o login no Windows (`pje login` no PowerShell) e trabalhe no WSL, sem
> precisar do Chrome do Linux. `pje status` diz de onde veio a sessão.

### Primeiro uso, em três passos

1. **Instale** com a linha acima e reabra o terminal (e o Claude Code ou o Codex).
2. **Entre no PJe**: `pje login https://pje.SEUTRIBUNAL.jus.br/pje1grau` abre uma janela do
   Chrome; você faz o login nela, do jeito de sempre. O endereço é o que aparece na barra do
   navegador até o primeiro pedaço do caminho. Com um agente, você nem precisa digitar isso:
   ele pergunta o endereço e abre a janela.
3. **Use**: peça ao agente (*baixe os autos do processo … e me faça um relatório*) ou rode
   `pje status` para conferir a sessão e `pje ajuda` para ver tudo.

Quando o PJe encerrar a sessão (ele encerra depois de um tempo), é só `pje login` de novo.

## Usar com o Claude Code ou o Codex

Abra o Claude Code ou o Codex numa pasta qualquer e peça em português, do seu jeito. A skill
`pje-autos` entra sozinha quando o pedido fala de processo, fila ou etiqueta; no Codex você
também pode chamá-la pelo nome, com `$pje-autos`. Por exemplo:

> baixe os autos do processo 0000000-00.0000.0.00.0000 e me faça um relatório

<p align="center">
  <img src="docs/conversa.png" alt="Ilustração com dados fictícios: no Claude Code, o pedido do relatório; o pje confere a sessão e baixa 67 peças; o relatório traz partes, pedido, defesa e situação, cada um com a peça, o id e a folha de onde saiu, e um ponto de atenção" width="860">
</p>

Na primeira vez, ele pergunta o **endereço do seu PJe** — o que aparece na barra do navegador
até o primeiro pedaço do caminho, como `https://pje.tjce.jus.br/pje1grau` — e abre uma
**janela do Chrome** para você entrar do jeito de sempre. Daí em diante ele segue sozinho, e só
volta a pedir o login quando o PJe encerrar a sessão.

| Peça assim | O que você recebe |
|---|---|
| *faça a linha do tempo deste processo* | Os atos em ordem, com a peça de cada um |
| *quais são os pedidos da inicial, e o que a contestação rebate?* | O confronto ponto a ponto, com as folhas |
| *o réu já foi citado?* | A resposta e a peça que a comprova — ou o aviso de que ela não está nos autos |
| *resuma a sentença e diga se houve recurso* | O dispositivo e o que veio depois |
| *baixe os processos desta planilha* | Todos os processos de um `.xlsx`, uma pasta para cada um |
| *quais processos da fila X estão sem etiqueta há mais de 90 dias?* | A lista, lida do PJe, com classe, assunto e datas |
| *ponha a etiqueta Y nesses processos* | Uma **prévia** (quem recebe, quem já tem); só depois do seu OK ele grava |

### No Codex

O Codex roda os comandos num **sandbox sem rede**, que só grava na pasta do projeto. O `pje`
precisa de rede (e grava os autos fora dela): quando o Codex pedir, **aprove a execução fora do
sandbox**. Se ela for barrada, o `pje` diz isso com todas as letras ("a conexão foi BARRADA",
saída 4), em vez de dizer que a sessão expirou. O sandbox foi medido no Codex 0.155, no Windows
e no WSL; uma conversa completa com o Codex usando a skill ainda não foi testada.

Se preferir não aprovar a cada vez, dá para ligar a rede no sandbox do Codex (no
`~/.codex/config.toml`, `[sandbox_workspace_write]` com `network_access = true`) e pedir os
autos numa pasta do projeto (`--destino ./autos-pje`). Leia a
[documentação de segurança do Codex](https://developers.openai.com/codex/agent-approvals-security)
antes: a rede passa a valer para todo comando.

## O que vem na pasta

Cada processo vira uma pasta dentro de `autos-pje`, na sua pasta de usuário.

<p align="center">
  <img src="docs/pasta.png" alt="A pasta de um processo: LEIA-ME.md, indice.txt, indice.json e a pasta pecas, com arquivos como 001_Peticao-Inicial_1000001.pdf; o número do começo é a ordem dos autos, o do fim é o id da peça no PJe, e .txt é peça feita no editor do PJe" width="860">
</p>

Um salto na numeração (…002, 004…) é uma peça que não veio. O motivo está no fim do
`indice.txt` — quase sempre, peça cancelada no PJe.

## Filas, etiquetas e processos

Tudo isto **só lê** o PJe:

| Comando | O que faz |
|---|---|
| `pje filas` | As filas do seu perfil, com quantos processos cada uma tem. |
| `pje etiquetas` | O cadastro de etiquetas da unidade. Com `--fila "<fila>"`, as etiquetas daquela fila, contadas. |
| `pje processos --fila "<fila>"` | Os processos da fila. Também `--etiqueta "<etiqueta>"`. |
| `pje processo <número>` | A ficha curta: classe, órgão, a fila em que está e as etiquetas (e quem pôs cada uma). |
| `pje pauta --de 01/12/2026 --ate 31/12/2026` | As audiências marcadas do seu órgão julgador. |

Os recortes do `pje processos` combinam entre si: `--com <etiqueta>`, `--qualquer <etiqueta>`,
`--sem <etiqueta>`, `--sem-etiqueta`, `--busca <texto>`, `--classe`, `--assunto`, `--prioridade`,
`--sigiloso`, `--parado-ha <dias>`, `--ordem`, `--limite`. A saída pode ser tabela, `--json`,
`--csv planilha.csv` (abre no Excel) ou `--cnjs`, um número por linha, para encadear:

```sh
pje processos --fila "[Sec] Cumprir decisão" --sem-etiqueta --parado-ha 90 --cnjs | pje baixar --lista -
```

O nome da fila e da etiqueta é casado com o do PJe sem acento e sem maiúsculas. Se houver mais
de um parecido, o `pje` recusa e mostra as opções.

### Pôr e retirar etiqueta: prévia primeiro

```sh
pje etiquetar "URGENTE" --fila "[Sec] Cumprir decisão" --parado-ha 180   # prévia: nada é gravado
pje aplicar 3f9c1a2b                                                     # grava o que a prévia mostrou
pje desfazer 3f9c1a2b                                                    # prévia para tirar o que ela pôs
```

- `pje etiquetar` e `pje desetiquetar` **só conferem**: dizem quem vai receber, quem já tem e
  quem não foi encontrado, e devolvem um **plano** com um id.
- **Só `pje aplicar <id>` grava no PJe**, um processo por vez, conferindo cada um no PJe
  depois. O plano vale uma hora e se aplica uma vez. Com um agente, é este o comando que ele
  pede para você aprovar.
- Nome que não está no cadastro da unidade é recusado, com as parecidas. Etiqueta nova só
  com `--criar` (seção abaixo).
- Ao retirar, a etiqueta posta por colega e a automática (Filtros do PJe) **ficam**, salvo
  `--incluir-de-outros`.
- Pôr tem desfazer (tira só o que aquela operação pôs e que ainda está no seu nome); retirar
  não. `pje registro` mostra o que este computador já fez.

### Movimentar e criar etiqueta: sem desfazer

```sh
pje saidas --fila "[Sec] Cumprir decisão"                                        # as saídas e se a fila anda em lote
pje movimentar --fila "[Sec] Cumprir decisão" --saida "Concluso para despacho"   # prévia
pje etiquetar "Prioridade da corregedoria" --fila "[Gab] Minutar" --criar        # prévia de criar e pôr
pje aplicar-sem-desfazer 7b2e90c1                                                # grava um desses
```

- Estes não voltam atrás: movimentar fecha a tarefa e segue o fluxo do PJe, e a etiqueta
  criada fica no cadastro da unidade (o `pje desfazer` a tira dos processos, não do cadastro).
- Por isso eles têm um comando de gravar **próprio**, `pje aplicar-sem-desfazer`; o
  `pje aplicar` os recusa. Num agente, quem liberou o `pje aplicar` não liberou estes.
- Movimentar só sai de uma fila, e só de fila que o PJe deixa mover em lote (a mesma trava
  da tela dele). Antes de gravar, cada processo é conferido de novo; o primeiro que o PJe
  não confirmar para o lote.
- Com `--criar`, se já houver uma etiqueta com o mesmo nome (sem acento e sem maiúsculas),
  vale a que existe: ele não cria uma quase-gêmea.

## No terminal, sem agente

O `pje` também funciona sozinho:

| Comando | O que faz |
|---|---|
| `pje login https://pje.SEUTRIBUNAL.jus.br/pje1grau` | Abre a janela de login. Depois da primeira vez, basta `pje login`. |
| `pje baixar 0000000-00.0000.0.00.0000` | Baixa o processo. De novo no mesmo processo, busca só o que apareceu depois. |
| `pje baixar --lista planilha.xlsx` | Baixa os processos de uma planilha (`.xlsx`, `.ods`, `.xls`) ou de um `.txt` com um número por linha. |
| `pje atualizar` | Atualiza todos os processos já baixados. |
| `pje status` | Diz se a sessão está ativa e o que já foi baixado. |
| `pje filas` · `pje etiquetas` · `pje processos` | O painel do PJe, com filtros (seção acima). |
| `pje etiquetar` · `pje aplicar` · `pje desfazer` | Pôr e retirar etiqueta, com prévia e desfazer. |
| `pje movimentar` · `pje aplicar-sem-desfazer` | Movimentar e criar etiqueta, com prévia e sem desfazer. |
| `pje ajuda` · `pje comandos --json` | Todos os comandos (o segundo, para agentes e scripts). |
| `pje logout` | Apaga a sessão e o perfil do Chrome usado pelo `pje`. |

## Seu login e seus dados

- **Você entra no PJe pela janela do Chrome, como sempre.** O `pje` nunca vê a sua senha: ele
  espera o login terminar e guarda a **sessão** — o mesmo cookie que o PJe dá ao navegador.
- **A sessão vale como o seu login.** Ela fica no seu perfil
  (`%LOCALAPPDATA%\tecjustica-pje\sessao.json`, ou `~/.tecjustica-pje/` no Linux). Não
  compartilhe essa pasta; `pje logout` a apaga.
- **Escreve só com prévia.** O `pje` não peticiona e não assina. Pôr e retirar etiqueta gravam
  pelo `pje aplicar`; movimentar e criar etiqueta, que não têm volta, só pelo
  `pje aplicar-sem-desfazer` — sempre depois da prévia. Ele usa as mesmas rotas que a tela do
  PJe usa, baixa poucas peças por vez e espera quando o servidor pede.
- **Fala só com o PJe.** A análise é feita pelo Claude Code ou pelo Codex, na sua conta.

## Onde funciona

| Onde | Situação |
|---|---|
| ✅ **TJCE, 1º grau** | Testado: login, download e análise. |
| ✅ **Filas, etiquetas, processos, pauta e etiquetar** | Testados no TJCE, 1º grau: 127 filas, uma fila de 1.290 processos lida inteira em 3 s, os filtros, a pauta de um mês, e pôr, conferir e desfazer uma etiqueta num processo real. |
| ➖ **Movimentar e criar etiqueta** | Novos. Passaram nos testes contra um PJe simulado, com as mesmas regras da extensão TecJustiça PJe; ainda não foram feitos num PJe real. |
| ➖ **Outros tribunais no PJe 1.x** | Deve funcionar (é o mesmo PJe em que roda a extensão TecJustiça PJe), mas ainda não foi validado. Se testar no seu, [conte aqui](https://github.com/marcosmarf27/pje-cli/issues/new?template=tribunal.yml). |
| ❌ **PJe KZ** (endereço com `pjekz`, como o do TRT2) | Não funciona: não tem as rotas de que o `pje` depende. Ele avisa e para. |
| ✅ **Windows 10 e 11** · ✅ **WSL (Ubuntu)** · ➖ **macOS** | Com Google Chrome (no Windows, o Edge também serve). O macOS não foi testado. |

## Problemas comuns

<details>
<summary><b>"A tela de login voltou depois de você entrar"</b></summary>

O PJe está aberto e logado noutro navegador, e ele não aceita duas sessões do mesmo usuário.
Saia de lá e faça o login de novo na janela que o `pje` abriu.
</details>

<details>
<summary><b>"o navegador não abriu a porta de depuração"</b></summary>

Uma política da máquina bloqueia o controle do Chrome. A alternativa é
`pje login --sessao-atual`, que aproveita a sessão do navegador onde você já está logado e
explica o passo a passo.
</details>

<details>
<summary><b>"a conexão foi BARRADA nesta máquina" (saída 4)</b></summary>

O comando rodou num sandbox sem rede: o do Codex, ou o do Claude Code, quando ligado. Não é a
sessão: aprove a execução do `pje` fora do sandbox, ou rode o comando num terminal comum.
</details>

<details>
<summary><b>Uma peça veio com "403"</b></summary>

Quase sempre é peça **cancelada** — o título aparece riscado no PJe. A ausência dela na pasta
está certa.
</details>

<details>
<summary><b>"precisa ser aberta no PJe"</b></summary>

O PJe só monta certas peças depois de abertas. Abra o processo no PJe e rode `pje baixar` de
novo: só o que falta é buscado.
</details>

<details>
<summary><b>"não foi encontrado nesta instância"</b></summary>

O processo é de outro tribunal ou grau que o do login, o dígito está errado, ou é sigiloso sem
acesso para o seu usuário. No TJCE, também acontece com processo que ainda está no e-SAJ.
</details>

<details>
<summary><b>O Claude Code diz "pdftoppm is not installed"</b></summary>

Ele não achou o Poppler, que lê PDF com mais de 10 páginas. Reabra o Claude Code: o PATH novo
só vale para programas abertos depois da instalação. Se continuar, rode a linha de instalação
de novo (no Linux, `sudo apt install -y poppler-utils`). Enquanto isso, a skill transforma as
páginas em imagem e as lê assim.
</details>

<details>
<summary><b>"pje não é reconhecido como comando"</b></summary>

Abra um terminal novo: o PATH muda só nos terminais abertos depois da instalação.
</details>

## Atualizar e desinstalar

- **Atualizar:** rode a mesma linha da instalação. A sessão e o que já foi baixado ficam.
- **Desinstalar no Windows:** `pje logout`; apague as pastas `%LOCALAPPDATA%\tecjustica-pje`,
  `%USERPROFILE%\.claude\skills\pje-autos` e `%USERPROFILE%\.agents\skills\pje-autos`; e tire do PATH do usuário as entradas que começam
  por `%LOCALAPPDATA%\tecjustica-pje` (Configurações → *Editar as variáveis de ambiente da sua
  conta*).
- **Desinstalar no Linux:** `pje logout`, e depois
  `rm -rf ~/.local/share/tecjustica-pje ~/.local/bin/pje ~/.claude/skills/pje-autos ~/.agents/skills/pje-autos`.

## Licença e projeto

[AGPL-3.0-or-later](LICENSE). O `pje` faz parte do projeto **TecJustiça**, o mesmo da extensão
[TecJustiça PJe](https://github.com/marcosmarf27/pje-ia) para o Chrome. Este repositório é
gerado a partir do repositório principal do projeto: problemas e sugestões, por
[issue](https://github.com/marcosmarf27/pje-cli/issues/new/choose).
