# Modux Library

Catálogo privado das features e libs Modux (arquitetura feature-based: `<Feature>/{client,server,shared}`),
com versionamento, busca, filtros, tags e uma API em texto plano para agentes de IA.

- **Stack:** Node 22.13+ (usa `node:sqlite`, sem dependência nativa), Express 5, frontend vanilla sem build.
- **Dados:** `DATA_DIR` (padrão `./data`): `modux.db` (SQLite) e `store/<id>/<versão>/` com os arquivos de cada versão.

## Rodar local

```bash
npm install
npm run user -- add <usuario>        # cria admin (pede a senha)
npm run import -- ../../ModuxLibrary # importa a biblioteca inteira (opcional)
npm start                            # http://127.0.0.1:3000
```

## Como o upload entende as pastas

| Você envia | Resultado |
|---|---|
| Pasta/zip com `Features/<Nome>/<variante>` e `Libs/<Nome>/<variante>` | importa tudo de uma vez |
| `<Nome>/<variante>/...` | uma ou várias variantes |
| Pasta da variante (`client/`, `server/`, `shared/` ou `feature.json`) | uma variante; nome vem do `feature.json` ou do campo "Nome" |

Se o conteúdo já existe e não mudou, nada acontece. Se mudou, vira **nova versão** (todas ficam disponíveis para download).
`feature.json`/`lib.json` (formato do `_meta/EXTRACTION_BRIEF.md`) alimentam resumo, categoria, qualidade, deps e API.
Edições feitas no site (tags, resumo, categoria, qualidade) sobrevivem a novos uploads.

## API para IA

Guia em `/llms.txt`. Auth por `Authorization: Bearer <key>` (gere em **API para IA** no site ou com `npm run apikey -- add <nome>`).

```
GET /ai/search?q=camera shake&reuse=generic&minq=3&limit=10
GET /ai/item/Camera/forge-a-sword
GET /ai/file/41?path=client/CameraShake.luau
GET /ai/bundle/41?side=client
```

Uma linha por item: `id kind Name/variant category reuse quality lines | summary`.

## CLI

Arquivo único sem dependências (`cli/modux.mjs`), servido pelo próprio site (botão **CLI** no topo).

```bash
npm i -g https://<site>/cli/modux-cli.tgz
modux login https://<site> <api-key>
modux add Camera/forge-a-sword --deps   # src/Camera (+ deps da mesma variante); libs vão para src/Libs
modux search inventory | modux info <ref> | modux update | modux list | modux remove <Nome>
```

Com uma key **de escrita** (marque "Escrita" ao gerar no site, ou `npm run apikey -- add <nome> --write`), o CLI faz tudo que o site faz:

```bash
modux push src/Inventory --variant meu-jogo --summary "Inventário com stacks" \
  --category economy --reuse generic --quality 4 --tags vide,datastore -m "primeira versão"
modux push Inventory -m "corrige stacks"        # nova versão (só se algo mudou; --force para forçar)
modux push src/Libs/Ring --summary "Ring buffer" # libs: pasta ou arquivo dentro de src/Libs
modux edit Inventory/meu-jogo --add-tag ui --rm-tag datastore --quality 5
modux versions Inventory/meu-jogo
modux delete Inventory/meu-jogo                 # pede confirmação (-y pula)
modux whoami
```

A variante padrão do push é o nome da pasta do projeto. Gerenciar API keys fica só no site (uma key vazada não cria outras).

Grava `modux.lock.json` na raiz do projeto (versão e arquivos instalados) para `update`/`remove`.
`feature.json`/`README.md` não vão para `src` (use `--docs` se quiser).

## Deploy atual (VM sem root)

Rodando como serviço systemd **de usuário** (sem sudo), porque a porta 80 da VM já é do relayvm:

- Node em `~/.local/node`, app em `~/modux/app`, dados em `~/modux/data`, porta **8080**
- `loginctl enable-linger` ativo, então sobe sozinho no boot
- Atualizar: `bash deploy/deploy-user.sh` (envia o `HEAD` do git, roda `npm ci` e reinicia)
- Logs: `ssh hakor@<ip> journalctl --user -u modux -f`
- Criar admin: `ssh -t hakor@<ip> "cd ~/modux/app && DATA_DIR=~/modux/data ~/.local/node/bin/node scripts/user.js add <nome>"`

Quando houver domínio, adicione um bloco no `/etc/caddy/Caddyfile` (precisa de sudo) e troque `COOKIE_SECURE=1 TRUST_PROXY=1`:

```
modux.seudominio.com {
  encode zstd gzip
  request_body {
    max_size 350MB
  }
  reverse_proxy 127.0.0.1:8080
}
```

## Deploy com root (VM limpa)

```bash
scp deploy/setup-vm.sh user@host:/tmp/ && ssh user@host 'sudo bash /tmp/setup-vm.sh [dominio]'
deploy/deploy.sh user@host
ssh user@host 'cd /opt/modux && sudo -u modux env DATA_DIR=/var/lib/modux npm run user -- add <usuario>'
```

Com domínio, o Caddy emite HTTPS sozinho (aponte o registro A para o IP da VM e rode o `setup-vm.sh <dominio>` de novo).
