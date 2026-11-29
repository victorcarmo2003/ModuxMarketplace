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

Grava `modux.lock.json` na raiz do projeto (versão e arquivos instalados) para `update`/`remove`.
`feature.json`/`README.md` não vão para `src` (use `--docs` se quiser).

## Deploy (VM)

```bash
scp deploy/setup-vm.sh user@host:/tmp/ && ssh user@host 'sudo bash /tmp/setup-vm.sh [dominio]'
deploy/deploy.sh user@host
ssh user@host 'cd /opt/modux && sudo -u modux env DATA_DIR=/var/lib/modux npm run user -- add <usuario>'
```

Com domínio, o Caddy emite HTTPS sozinho (aponte o registro A para o IP da VM e rode o `setup-vm.sh <dominio>` de novo).
