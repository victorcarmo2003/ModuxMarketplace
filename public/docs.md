# Modux Library: documentação

Biblioteca de sistemas prontos para jogos Roblox em Luau, no framework **Modux**. Busque uma feature, veja a API e as dependências, e baixe direto para a pasta `src/` do seu projeto com o CLI `mdx`.

## Começar {#comecar}

**Feature-based.** Cada sistema é uma pasta `<Feature>/` com até três lados:

| Pasta | Vai para (Rojo) | Roda em |
|---|---|---|
| `client/` | `StarterPlayer.StarterPlayerScripts.client.<Feature>` | cliente |
| `server/` | `ServerScriptService.server.<Feature>` | servidor |
| `shared/` | `ReplicatedStorage.shared.<Feature>` | os dois (dados, regras, rede) |

Libs (Signal, Charm, Net, FSM, Promise…) são módulos de apoio que vão para `src/Libs`. O framework **Modux** é um item próprio (kind `framework`).

**Features e variantes.** O catálogo mostra **um card por feature** (Camera, Net, Profile…). A mesma feature pode existir em vários jogos, com implementações diferentes: cada uma é uma **variante**, com ID curto (`Camera/shake`, `Camera/shoulder-tps`, `Ability/main` quando só existe uma). Na página da feature, a ★ já vem selecionada; troque de variante pelas pílulas e compare tudo na aba **Comparar variantes**.

**Três níveis de variante:**

- **★ Recomendada**: uma por feature. É o ponto de partida; `mdx add <Nome>` sem variante instala ela.
- **Alternativa**: outra implementação reaproveitável (mais completa, mais simples, outro estilo).
- **~ Referência de jogo**: específica de um jogo e não recomendada (ex.: os schemas de rede `Net/tycoon-schema`). Serve de exemplo, não para plugar direto. Fica recolhida e fora da busca; ligue "Mostrar referências de jogo" nos filtros para ver.

**Como ler um card:**

- **★ recomendada**: a variante indicada como ponto de partida para aquela feature. O motivo aparece na página do item.
- **Reuso**: `genérico` (G) pluga em qualquer jogo, `adaptável` (A) pede ajustes, `específico` (S) é acoplado ao jogo de origem.
- **Qualidade** (bolinhas, 1-5): 5 é limpo, tipado e sem acoplamento; 1 é protótipo.
- **Jogos**: de onde a variante veio. O primeiro é a origem; os outros tinham cópia idêntica.
- **privado**: só admin e API keys veem (código com IDs reais ou licença pendente).

**Filtros:** tipo, qualidade mínima, categoria, reusabilidade, lado, tags e jogo. Atalho `/` foca a busca. A busca olha nome, variante, tags, categoria, jogo, resumo, API pública, módulos e dependências.

**Página do item:** visão geral (README, API pública, notas, configuração), arquivos com código destacado, versões (baixe qualquer uma) e a aba "Para IA" com os endpoints prontos. Os botões **Copiar ID** e **Copiar comando** (`mdx add <ID>`) ficam no topo.

## Acesso {#acesso}

- **Convidado:** digite a **senha da semana** (formato `XXXX-XXXX`). Ela troca toda segunda-feira (UTC); a anterior ainda vale nas primeiras 12 horas. Depois de entrar, o acesso dura 7 dias neste navegador. Peça a senha ao administrador.
- **Administrador:** usuário e senha (em "Entrar como administrador"). Pode enviar, editar, apagar, gerenciar keys e jogos.
- **API key:** para CLI e agentes de IA. Key de **leitura** busca e baixa; key de **escrita** também envia, edita e apaga. Gerada pelo admin em Configurações → API keys.
- Convidados não veem itens **privados**.

## CLI {#cli}

Arquivo único, sem dependências, Node 18+. Instalação e atalhos também na aba **Downloads** do site.

```
npm i -g <site>/cli/mdx-cli.tgz
mdx login <site> --guest XXXX-XXXX      # convidado (7 dias)
mdx login <site> <api-key>              # com key
```

**Atualizar o CLI:** `mdx upgrade` (instala a versão que o servidor distribui). O `npm update -g` não funciona porque o pacote vem de um link, não do registro do npm. O CLI avisa, no máximo uma vez por dia, quando há versão nova; a interface mostra no topo.

**Buscar e baixar**

| Comando | O que faz |
|---|---|
| `mdx search <termos> [--kind feature\|lib] [--cat camera] [--game sell-hotdogs] [--minq 3]` | busca (uma linha por item) |
| `mdx games` | lista os jogos de origem (para `--game`) |
| `mdx info <ref>` | metadata, deps, API e arquivos |
| `mdx add <ref...>` | baixa para `src/` |
| `mdx update [Nome...]` | atualiza o que está no lock para a última versão |
| `mdx list` | lista o que foi instalado neste projeto |
| `mdx remove <Nome>` | apaga os arquivos instalados (e pastas vazias) |
| `mdx files <ref>` | lista os arquivos de uma variante |
| `mdx get <ref> <arquivo|pasta/>... [--to <pasta>]` | baixa só esses arquivos (ex.: `shared/Net.luau`); cópia avulsa, não entra no lock |

Opções do `add`: `--deps` (baixa as dependências também), `--wally` (completa o `wally.toml`), `--force`/`-f` (sobrescreve pasta existente), `--dir <pasta>` (padrão `src`), `-v <n>` (versão específica), `--docs` (inclui `feature.json`/`README.md`).

**Interface interativa:** `mdx` sem argumentos abre a TUI: abas Buscar, Jogos e Instalados, busca ao vivo, `←/→` troca a variante, `Enter` instala, `d` com dependências, `w` com dependências e wally, `f` lista os arquivos para baixar só alguns, `e` mostra as referências de jogo, `u`/`x` atualizam/removem na aba Instalados, `?` mostra todos os atalhos.

**Onde os arquivos vão:** features em `src/<Nome>/` (client/server/shared), libs em `src/Libs/`, framework em `src/Modux/`. `feature.json` e `README.md` ficam de fora (o Rojo transformaria `.json` em ModuleScript), a não ser com `--docs`.

**`modux.lock.json`** (na raiz do projeto): registra cada item instalado, com ref, versão, pasta e lista de arquivos. É o que permite `update` trocar só os arquivos certos e `remove` não deixar lixo. Versione no git.

**`<ref>`** pode ser: id numérico, `Nome/variante`, `feature:Nome/variante`, `lib:Nome/variante`, ou só `Nome` (instala a ★). Se o nome existir como feature e como lib (ex.: `Net`), escolha o tipo: `feature:Net` ou `lib:Net`.

**Escrita** (key de escrita)

| Comando | O que faz |
|---|---|
| `mdx push [pasta\|Nome] [--name --variant --kind] [--summary --category --reuse --quality --project --notes --config] [--tags a,b] [-m "changelog"] [--force] [--private\|--public]` | cria a feature ou envia nova versão (só se algo mudou) |
| `mdx edit <ref> [mesmos campos] [--tags a,b \| --add-tag x \| --rm-tag x] [--private\|--public]` | edita metadata sem criar versão; campo `""` volta ao original |
| `mdx versions <ref>` | lista versões |
| `mdx delete <ref> [-y]` | apaga a variante e todas as versões no servidor |
| `mdx whoami` | mostra a key em uso e o escopo |

## Integração no projeto {#integracao}

Baixar os arquivos é metade do trabalho. Antes de rodar, confira na página do item (ou em `mdx info`):

- **Depende de → Features / Libs**: outras features e libs que o código requer. `mdx add --deps` baixa todas, escolhendo para cada uma a **variante do mesmo jogo** da feature que você pediu (origem primeiro, depois cópias idênticas); se não houver, a **★ recomendada**; se ainda ficar ambíguo, avisa e você escolhe com `mdx add feature:Dep/<variante>`. Dependências já instaladas (no lock) são puladas.
- **Packages (Wally)**: `Vide`, `Charm`, `Lync`, `ProfileStore`… O `--wally` adiciona ao `wally.toml` do projeto os que faltam, na seção certa (`[dependencies]`/`[server-dependencies]`), com a versão usada no jogo de origem. Nunca sobrescreve uma linha que já existe. Depois rode `wally install`. Sem `--wally`, o CLI não mexe no `wally.toml`.
- **Settings**: arquivos de `src/Shared/Settings` que a feature lê. Se não vieram junto, crie ou copie.
- **Assets**: modelos, animações e sons referenciados (ex.: `ReplicatedStorage.Assets.X`). IDs de asset só funcionam no place do dono: reenvie ao portar.
- **Tags/atributos**: tags do CollectionService e atributos esperados no mapa.
- **default.project.json**: o padrão é client/server/shared como na tabela de [Começar](#comecar). Quando a feature foge disso, a entrada necessária está em "Project".

O que o `--deps` **não** faz: não cria settings, não copia assets, não edita o `default.project.json` e não resolve conflitos de versão entre packages.

## API para IA {#api-ia}

Texto plano, uma linha por item, para gastar o mínimo de tokens. Guia público em `/llms.txt`; esta página em texto em `/docs.md`.

**Auth:** `Authorization: Bearer <api key>`, ou como convidado `POST /api/guest {"password":"XXXX-XXXX"}` e depois o header `x-mx-guest: <token>` (vale 7 dias).

**Fluxo recomendado**

1. `GET /ai/search?q=<termos>&limit=10`
2. `GET /ai/item/<ref>` (metadata completa e lista de arquivos)
3. `GET /ai/file/<ref>?path=<arquivo>` ou `GET /ai/bundle/<ref>?side=server` (todo o `.luau` concatenado; caro)

**Formato da linha:** `id kind Nome/variante[*] categoria reuso qN linhasL | resumo`, onde kind é `F` (feature), `L` (lib) ou `M` (framework), `*` marca a recomendada e reuso é `G`/`A`/`S`.

**Endpoints:** `/ai/search`, `/ai/catalog`, `/ai/facets`, `/ai/games`, `/ai/item/<ref>`, `/ai/readme/<ref>`, `/ai/file/<ref>`, `/ai/bundle/<ref>`, `/ai/pull/<ref>` (JSON com os arquivos em base64, usado pelo CLI), `/ai/pick` (escolha de variante de dependência). Filtros: `kind`, `cat`, `reuse`, `minq`, `tag`, `game`, `side`, `limit`, `offset`, `full=1`, `format=json`.

## Administração {#admin}

<!-- admin -->

- **Enviar**: botão "Enviar" aceita `.zip` ou pasta (arraste ou escolha). Entende uma variante (pasta com `client/server/shared` ou `feature.json`), `<Nome>/<variante>` ou a biblioteca inteira (`Features/` + `Libs/`). Conteúdo igual é ignorado; mudança vira **nova versão** e as antigas continuam baixáveis.
- **Nova versão** de um item: botão na página dele, ou `mdx push`.
- **Editar**: tags, resumo, categoria, reusabilidade, qualidade e **visibilidade** (pública ou privada). Edições sobrevivem a novos uploads.
- **Privado**: some para convidados em todas as rotas (site, API, download, CLI). Use para código com IDs reais ou licença pendente. No servidor, `node scripts/scan-sensitive.js --apply` marca automaticamente o que tiver IDs de grupo, universe, produtos, passes e admins.
- **API keys** (Configurações → API keys): gere keys de leitura ou de escrita (marque "Escrita"). A key aparece uma vez só. Revogue quando quiser. Keys só são criadas pelo site, nunca pelo CLI.
- **Senha de convidado**: aparece em Configurações, com botão de copiar. Troca sozinha toda segunda; ninguém precisa mudar nada à mão.
- **Jogos e thumbnails**: na página do jogo, "Editar jogo" (gênero, nome e thumbnail). Cole o link do jogo (`roblox.com/games/<número>/…`) ou só o número: o servidor descobre o universe, baixa o ícone e guarda localmente. Também dá para enviar uma imagem (png/jpg/webp até 5 MB).
- **Servidor**: `npm run user -- add|passwd|del <nome>` (admins), `npm run apikey -- add <nome> [--write]`, `node scripts/reimport.js <ModuxLibrary> --confirm` (recria o catálogo do zero; usuários, keys e jogos ficam), deploy com `deploy/deploy-user.sh`.

## FAQ e problemas comuns {#faq}

**"ref ambígua"**: existe mais de uma variante (ou uma feature e uma lib com o mesmo nome). Use o ID completo: `Camera/shake`, `lib:Net/match-schema` ou o id numérico.

**401 / "precisa entrar"**: a senha da semana mudou ou o acesso de 7 dias expirou. No site, entre de novo; no CLI, `mdx login <site> --guest <senha-nova>`.

**"esta API key é só leitura"**: `push`, `edit` e `delete` pedem key de escrita.

**"pulado … já existe"**: a pasta já existe e não foi instalada pelo CLI. Use `--force` para sobrescrever.

**Upload grande falha pelo domínio da Vercel**: a Vercel limita o tamanho do que repassa. Use `mdx push` ou o endereço direto do servidor.

**Scripts `.sh` quebrando no Windows (`$'\r'`)**: o Git converteu para CRLF. O repositório força LF via `.gitattributes`; rode `git add --renormalize .` se precisar.

**Dependência instalada na variante errada**: `mdx remove <Dep>` e depois `mdx add feature:<Dep>/<variante-certa>`.
