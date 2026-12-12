# Atualização do TCG no Kiwiki

Correção aplicada ao servidor Android em 11/12/2026. O serviço estava saudável, mas a ativação de uma versão nova falhava: `sv restart` enviava TERM ao PRoot, mantendo o Node anterior em execução. O atualizador retornava ao release antigo e marcava a ativação como falha.

## Arquivos instalados

- `tcg-service-control.py` → `~/kiwiki-infra/tcg_service_control.py`: encontra o Node exato do TCG entre os descendentes do PRoot gerenciado pelo runit, confirma novamente a identidade dos processos e envia TERM somente a esse Node. O PRoot termina quando seu filho encerra. Não sinaliza Nginx, SSH, serviços vizinhos nem instâncias de staging.
- `tcg-api-term.sh` → `~/kiwiki-infra/supervised/tcg-api/control/t`: conecta o encerramento ao runit. A versão 2.3.1 instalada no celular não passa o PID ao hook; o helper lê `supervise/pid` quando não há argumento. Também aceita o argumento das versões mais recentes.
- `tcg-updater.py` → `~/kiwiki-infra/tcg_updater.py`: mantém o ciclo de atualização e acrescenta recuperação de transações em cada ciclo, nova tentativa automática de ativação e verificação da revisão efetivamente carregada pelo backend.

Os dois scripts Python e o hook também têm cópias operacionais em `~/tcg-deploy`. A infraestrutura fica fora dos releases da aplicação, portanto a troca ou limpeza de releases não remove a correção. Este diretório do repositório registra o código aplicado; atualizações do aplicativo não reinstalam automaticamente a infraestrutura.

## Como funciona a atualização

O serviço `tcg-updater` continua supervisionado pelo runit e consulta a branch `main` de `HelloKiw1/mtg_hub` a cada **60 segundos após o término do ciclo anterior**. Para uma revisão nova, o helper existente em `/root/tcg/build.py` instala as dependências, executa os testes, gera o frontend e prepara o backend de capturas.

Uma versão preparada passa por uma API de staging privada antes da troca do link `/root/tcg/current`. A ativação reinicia somente `tcg-api` e exige que `/health`, tanto na API como através do Nginx, informe a revisão esperada. Um diretório com o commit correto não é considerado prova de que o processo carregou esse código.

Uma falha de ativação restaura a versão anterior e agenda novas tentativas para a mesma revisão, sem exigir outro commit. O limite é de três tentativas, com esperas de 60 e 120 segundos entre elas. Atingir esse limite preserva a versão anterior; um novo commit volta a ser elegível normalmente. Falha de testes/build continua exigindo correção em outro commit ou uma tentativa manual explícita. Problemas de consulta ao GitHub são verificados novamente no ciclo seguinte.

As capturas persistentes continuam em `/root/tcg/data/img`, fora dos releases. A política existente preserva os três releases mais recentes e o ativo. Não foram alterados SSH, autenticação, túneis, bancos ou a supervisão dos demais sites.

## Verificação realizada

- **16 testes de infraestrutura** executados com Python no próprio Android, em uma pasta isolada. Cobrem seleção exata do processo, PIDs reutilizados, interface do runit sem argumento, staging, rollback, retomada após rollback incompleto, intervalo/limite de tentativas e revisão carregada diferente da revisão em disco.
- Hook conferido primeiro em modo de leitura e depois por `sv restart` real, encerrando e recriando somente o backend TCG.
- O atualizador recuperou a transação interrompida e ativou automaticamente `76a9cbf4810fea9f2aa7db9ef6540c8bef647992`, cujo build no Android passou nos **133 testes do aplicativo**.
- API TCG, rota através do Nginx, `/health` do Flask/Kiwiki e página do Nginx responderam HTTP 200 depois da ativação.
- O domínio público `https://tcg.kw1.com.br` respondeu HTTP 200 com a revisão nova em `/health`. Os arquivos JavaScript e CSS publicados têm SHA-256 idêntico ao build local validado. Os ciclos seguintes continuaram conferindo a branch sem trocar novamente o processo saudável.

Os testes simulados não param processos reais. Para repeti-los no diretório onde estiverem os arquivos:

```sh
python3 -m unittest discover -s . -p 'test_*.py' -v
```

## Operação e recuperação

No Termux, após `ssh kiwiki`:

```sh
sv status ~/kiwiki-infra/supervised/tcg-api ~/kiwiki-infra/supervised/tcg-updater
cat ~/kiwiki-infra/run/tcg-autoupdate.json
curl -H 'Host: tcg.kw1.com.br' http://127.0.0.1:8083/health
```

O estado informa a revisão consultada, `running_revision`, a última conferência e eventual próxima tentativa. Os logs estão em `~/kiwiki-infra/logs/tcg-updater.log` e, dentro do Debian, `/root/tcg/logs/<commit>.build.log`. Os arquivos `~/kiwiki-infra/MAINTENANCE` e `~/kiwiki-infra/DISABLE_TCG_AUTO_UPDATE` pausam novas atualizações; nenhum deles foi criado nesta correção.

Backup anterior à alteração: `~/kiwiki-infra/backups/tcg-update-fix-20261212T003122Z/`. Inclui scripts originais, configuração dos serviços, estado, transação interrompida e manifesto das capturas. O nome da pasta usa UTC; a intervenção ocorreu em 11/12 no horário de Brasília. O release anterior `9de5bb8798f3575296c37c12558f8fd2fbd3af5f` foi mantido.

A referência completa de instalação do aparelho permanece em `~/tcg-deploy/TCG.md`. A semântica dos hooks está no [manual do runsv](https://smarden.org/runit/runsv.8); a compatibilidade foi conferida também no manual instalado no celular. Os comandos de reinício estão no [manual do sv](https://smarden.org/runit/sv.8).
