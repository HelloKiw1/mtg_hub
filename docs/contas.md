# Contas e fichários no Kiwiki

O servidor foi inspecionado por SSH em 12/12/2026: Android/Termux com Debian, Node 22.24.0, cerca de 93 GB livres e suporte funcional a `node:sqlite`. O PostgreSQL está instalado, mas `pg_lsclusters` não mostrou nenhum cluster e a conexão ao socket local não encontrou um servidor. Usamos SQLite para não acrescentar outro serviço ao celular.

## Dados

O arquivo de produção é `/root/tcg/data/.private/accounts.sqlite`. Ele fica fora dos releases e do diretório público servido pelo Nginx. A pasta tem permissão 0700 e o banco, 0600; o projeto também bloqueia `.private` no Vite e ignora essa pasta no Git. SQLite usa WAL e transações. Não copiar apenas o arquivo principal enquanto o servidor está escrevendo.

- `users`: UUID, usuário normalizado, hash e salt da senha, data de criação e versão do fichário.
- `sessions`: hash do token aleatório, usuário, validade e último acesso. O token completo só está no cookie do navegador.
- `collection_items`: usuário, ID da impressão no Scryfall, nome, `oracle_id` quando disponível e quantidade. Chave composta por usuário + impressão. Nomes podem variar por idioma; o ID evita confundir impressões. Não há imagens ou textos completos das cartas no banco.
- `auth_limits`: contadores temporários de tentativas por usuário e origem, com chaves em SHA-256 e expiração. Não contém IP em texto aberto.
- `decks`: usuário, UUID do deck, nome, descrição, carta de capa, cores, versão e data de alteração.
- `deck_items`: deck e usuário, ID/nome/Oracle ID da carta, quantidade exigida e cores. Nenhuma imagem fica no banco. A chave estrangeira composta mantém as cartas dentro do deck e da conta correspondentes.

Os detalhes públicos das cartas são recuperados do Scryfall ao entrar. Se esse serviço falhar, os nomes e quantidades continuam visíveis. O servidor valida o formato dos IDs e os limites dos campos, mas não consulta o Scryfall para certificar a identidade física de uma carta.

Fichário e decks exigem uma conta. O aplicativo não grava novas cartas ou listas no localStorage/IndexedDB. Sair da conta limpa essas listas da memória da página. O cookie de sessão continua sendo usado para login; o cache HTTP normal de recursos públicos, como imagens e código, não representa uma coleção de visitante.

O fichário antigo do navegador e sua opção de transferência foram removidos. Ao abrir o aplicativo, somente a chave antiga `mtg-hub:binder:v1` é apagada, sem carregar seu conteúdo ou enviá-lo à conta. Se o navegador bloquear o acesso ao armazenamento, o aplicativo continua funcionando e ignora esses dados. Cartas e decks já salvos no servidor são preservados. Importar `.txt` no fichário da conta mantém as opções de somar ou substituir. Falhas de rede nunca são convertidas em salvamento local.

## Decks

Em **Fichário → Decks**, cada usuário cria decks com nome (até 80 caracteres), descrição (até 2.000), cartas e capa escolhida por uma estrela em uma das cartas do próprio deck. As caixas da biblioteca usam a capa e uma pilha de cartas inspirada na referência do Arena. As cores exibidas são a união da identidade de cores das cartas, com fallback para símbolos de mana quando necessário.

É possível adicionar cartas do fichário ou buscar outras no Scryfall. Ter a carta não é requisito para incluí-la: imagem em cinza e borda vermelha indicam ausência; o contador em vermelho indica quantidade insuficiente. A comparação reúne impressões/idiomas da mesma carta por `oracle_id`, usando ID ou nome canônico quando esse campo estiver ausente. Cada deck compara independentemente com a coleção; montar ou excluir decks não altera as quantidades possuídas.

A lista de adicionar cartas mostra a quantidade já incluída no deck, com controles de menos/mais e edição numérica. Zero remove a carta do deck. O contador acompanha a mesma carta entre edições e entre as abas do fichário e da busca. O contorno vermelho é aplicado à própria imagem, mantendo sua proporção; a quantidade de itens por página se adapta à altura disponível.

O TXT usa `4 Lightning Bolt` em cada linha. A exportação inclui nome, descrição e capa em comentários JSON, preservando quebras de linha e caracteres especiais. A importação aceita uma lista simples, o formato exportado e o TXT antigo do fichário com IDs. Nomes são resolvidos exatamente: uma leitura aproximada não é aceita silenciosamente. Importar abre um deck novo para revisão; só **Salvar deck** persiste no servidor. Limites: 100 decks por conta, 500 cartas diferentes por deck e quantidades de 1 a 999.999.

A migração de schema 1 para 2 é aditiva e transacional: cria as tabelas de decks e preserva usuários, senhas, sessões, fichários e versões. Leitura, gravação e exclusão sempre usam o usuário da sessão. A versão de cada deck impede sobrescritas ou exclusões por uma aba desatualizada. Excluir um deck remove somente seus vínculos de cartas.

Versões impedem que duas abas/dispositivos sobrescrevam coleções desatualizadas. Em conflito, abrir Conta e usar **Atualizar fichário** antes de tentar de novo. Se a rede cair durante um salvamento, atualizar o fichário antes de repetir uma soma, pois o servidor pode já ter recebido a operação.

## Autenticação

Cadastro por usuário e senha, sem coleta de e-mail. Senhas de 6 a 128 caracteres Unicode, sem truncamento, protegidas por scrypt com salt individual, N=32768, r=8, p=3, chave de 64 bytes. Este é um dos [perfis recomendados pela OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt), com 32 MiB por operação, e somente uma derivação por vez para limitar o consumo no celular. O Node já fornece essa função, sem dependência nativa adicional.

Cookies de produção `__Host-mtg_session`: `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, sem `Domain`. No desenvolvimento em localhost usa-se um cookie sem Secure. As sessões expiram após 30 dias ou 7 dias sem uso. Login renova a sessão atual; logout revoga o token no banco; mudar a senha revoga todas as sessões anteriores. Não se gravam senhas ou tokens no localStorage.

A API aceita somente POST JSON com Origin correspondente ao site e HTTPS fora de localhost. Todo acesso ao fichário obtém o usuário da sessão, ignorando identificadores de usuário enviados pelo cliente. Consultas SQL usam parâmetros. Há limites persistentes de tentativas e um limite adicional de requisições no Nginx. Referências: [sessões da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [SQLite do Node](https://nodejs.org/api/sqlite.html).

Ainda não há recuperação de senha por e-mail. O formulário de criação avisa para guardar a senha. Troca de senha exige a senha atual. Não enviar senhas, cookies ou arquivos do banco por chat. O banco de contas não deve ir para a pasta compartilhada de fotos do Drive: são conjuntos distintos; as futuras capturas anônimas não devem receber o ID de conta.

## Instalação e backup

O middleware de capturas exportado pelo release também atende `/api/account`. O wrapper registrado em `deploy/kiwiki/tcg-server.mjs` deve ser instalado em `/root/tcg/server.mjs`; a rota exata `/api/account` do Nginx deve encaminhar à API localhost:5051, com `Host` e `X-Real-IP` fornecidos pelo proxy. A porta Node deve continuar em loopback. O script de build existente já inclui o módulo de contas ao empacotar `server/captures.ts`. Para preparar a infraestrutura, copiar `prepare-accounts.py` e `tcg-server.mjs` para `~/tcg-deploy` e executar `python3 ~/tcg-deploy/prepare-accounts.py` no Termux: ele preserva as configurações anteriores, testa o Nginx, reinicia apenas a API TCG e verifica os sites. A implantação do frontend e do módulo de contas continua pelo atualizador habitual após commit/push; executar esse preparador sozinho não publica a interface nova.

O banco é criado automaticamente na primeira consulta à API, sem usuários iniciais nem senhas padrão. As atualizações pelo Git preservam `/root/tcg/data`. A medição no Kiwiki foi de aproximadamente 1,1 segundo por derivação de senha com o perfil de 32 MiB.

Backup consistente e sem parar o site, usando um nome novo a cada execução:

```sh
/root/tcg/node/bin/node /root/tcg/current/scripts/backup-accounts.mjs /root/tcg/data /root/tcg/backups/accounts-AAAA-MM-DD-HHMM.sqlite
```

O script não substitui backups existentes. Guardar uma cópia privada fora do celular protege contra perda do aparelho; a cópia ainda precisa de transporte e armazenamento privados. Não há upload automático deste banco para o Drive. Para restaurar, parar apenas `tcg-api`, preservar os arquivos atuais, validar `PRAGMA integrity_check` no backup e restaurar um conjunto coerente de banco/WAL antes de reiniciar. Nunca substituir o banco em uso.

## Validação desta alteração

- A suíte automatizada cobre contas e isolamento, migração aditiva de um banco anterior, versões concorrentes, vínculo da capa, quantidades, cores, formatos TXT e comparação de cartas entre edições. Uma fila de início de requisições mantém o intervalo de consultas ao Scryfall mesmo quando coleção, capas e buscas carregam juntas.
- Dois fluxos do Chrome usam a API SQLite real, com `TCG_DATA_ROOT` isolado em `.qa`: contas e decks. O primeiro verifica a remoção do fichário antigo, o salvamento direto na conta, login, isolamento e logout. O segundo cria um deck com cartas possuídas e ausentes, verifica borda/filtro/quantidades, salva capa e cores, exporta e reimporta TXT, exclui somente a cópia importada e confirma que a coleção original permanece intacta. Logout não cria armazenamento local.
- 45 cenários de layout/regressão passaram em 320×568, 390×844, 844×390, 568×320, 667×375 e 1280×720, incluindo câmera, fichário, decks, busca, metadados e estados vazios. Os controles foram verificados também dentro de cada carta, evitando sobreposição. A página móvel não ganha rolagem; formulários longos podem rolar dentro de diálogos.
- Na instalação anterior das contas no Kiwiki, um banco separado validou cadastro, login, renovação de token, isolamento e reabertura. O banco privado foi inicializado com permissões 0700/0600 e primeiro backup consistente. A mudança de decks foi validada localmente com um banco de schema 1; não alterou a base de produção durante o desenvolvimento. O SSH não respondeu à tentativa de validação desta mudança no aparelho.

A infraestrutura de contas já está ativa. Esta mudança de decks ainda precisa de commit/push para entrar no release público pelo atualizador habitual. Ela usa a mesma rota `/api/account`, sem nova configuração do Nginx. A migração ocorre na primeira consulta à API da versão nova e preserva as tabelas anteriores. Nenhuma conta de teste foi criada na base de produção durante esta alteração.
