# Responsividade no navegador

Verificação realizada em 11/12/2026 com Chrome headless no Windows. **Os 84 cenários passaram**: não houve transbordamento horizontal, diálogos fora da altura disponível ou orientação da seleção manual cobrindo a prévia. Nas larguras de até 1024 pixels, os controles medidos também atingiram pelo menos 44 × 44 pixels CSS.

## Ajustes realizados

- Fluxo próprio até 1024 pixels: início enxuto, câmera ocupando toda a área da página e resultado sem o scanner. A tela de captura mostra sair, trocar de câmera, captura manual e uma instrução curta. A câmera preenche o viewport do site; não usa a API de fullscreen do navegador.
- Uma captura por leitura no celular: ao obter a foto, encerra os tracks de vídeo, o detector e o acompanhamento; o OCR continua na imagem salva. Uma resposta atrasada da câmera não substitui o resultado. O vídeo só volta por ação explícita em **Escanear outra carta** ou **Voltar à câmera** durante a seleção manual.
- Troca pelas câmeras reais retornadas pelo navegador depois da permissão, usando o identificador do dispositivo. Libera a câmera anterior antes de abrir a seguinte e mantém a escolha para a próxima captura. Com apenas uma câmera disponível, a troca fica desabilitada. Uma solicitação de câmera que termine depois de sair da tela tem seus tracks encerrados.
- Resultado enxuto com imagem, nome e ações de salvar/escanear outra. Texto da carta em **Detalhes da carta**; foto original da captura, exportação das duas imagens e link externo em **Mais opções**. Busca pelo nome continua disponível quando a leitura não resolver.
- A regra de desktop compacto exige ponteiro preciso e uma largura maior, evitando sua aplicação em celulares na horizontal.
- Cabeçalho simplificado nas telas menores, nomes e metadados com quebra de linha e ações que se reorganizam conforme o espaço.
- Botões de fechar, câmera, seleção manual, quantidade e demais ações com área maior para toque. Campos de texto usam fonte de 16 pixels no celular.
- Diálogos com altura limitada à área visível e rolagem interna, inclusive ao salvar no fichário ou exportar as duas fotos. Margens consideram as áreas seguras do aparelho.
- Orientação e botão de cancelar a seleção manual abaixo da imagem, preservando a área de seleção. O mapeamento continua usando as dimensões reais da prévia.
- Remoção da largura mínima do corpo da página, que causava rolagem horizontal em uma janela de 320 pixels com barra de rolagem vertical.
- Viewport preparado para áreas seguras e redimensionamento pelo teclado nos navegadores que oferecem suporte a essa opção.

## Matriz executada

| Viewport CSS | Situação representada | Cenários aprovados |
| --- | --- | ---: |
| 320 × 568 | Celular estreito | 12/12 |
| 360 × 640 | Celular pequeno | 12/12 |
| 390 × 844 | Celular em pé | 12/12 |
| 430 × 932 | Celular maior | 12/12 |
| 768 × 1024 | Tablet em pé | 12/12 |
| 844 × 390 | Celular na horizontal | 12/12 |
| 1280 × 720 | Desktop | 12/12 |

Cada tamanho percorre início, busca manual, câmera ativa, seleção manual, resultado com nome longo, leitura em andamento, falha com nova tentativa, fichário, detalhes do fichário, salvamento no fichário, informações da carta e exportação das capturas. Nos diálogos de informação, detalhes e exportação, as telas de 320 × 568 e 844 × 390 precisaram de rolagem interna e mantiveram o painel dentro da tela.

Além da matriz, dois cenários de integração em 390 × 844 e 844 × 390 executam os handlers reais do Vue, a espera por estabilidade, captura, leitura e consulta com respostas simuladas. Cada um passou em 20 verificações, incluindo troca entre três câmeras, liberação do stream anterior, seleção manual em tela inteira, correspondência entre o contorno manual e a imagem, preservação das duas fotos, desligamento antes de terminar o OCR, resultado preservado contra captura atrasada, nova leitura explícita, saída e recusa de permissão. Esses testes verificam o fluxo; os reconhecedores e o catálogo são substituídos por respostas de teste. Após o ajuste visual final do resultado, esse estado também passou novamente nos sete tamanhos da matriz.

## Como repetir

Requer Node.js 24, dependências instaladas e Chrome. O script não instala pacotes nem usa o perfil pessoal do navegador. Com o servidor de desenvolvimento já aberto, informe sua URL em outro terminal PowerShell:

```powershell
$env:RESPONSIVE_URL = 'http://127.0.0.1:5173'
npm run check:responsive
```

Sem a variável, a URL padrão é `http://127.0.0.1:5187`. O Chrome padrão é `C:\Program Files\Google\Chrome\Application\chrome.exe`; use `CHROME_PATH` para outra instalação.

É possível executar somente alguns tamanhos ou estados:

```powershell
$env:RESPONSIVE_SCENARIOS = 'camera,manual,save,capture-export'
$env:RESPONSIVE_LABEL = 'celular'
npm run check:responsive -- 360x640 844x390
```

Para repetir apenas os casos reprovados do mesmo relatório, use `npm run check:responsive -- --retry-failed`. Remova `RESPONSIVE_SCENARIOS` e `RESPONSIVE_LABEL` do ambiente para voltar à matriz completa e ao nome de relatório padrão.

Para executar a integração do fluxo móvel:

```powershell
$env:RESPONSIVE_SCENARIOS = 'mobile-flow'
$env:RESPONSIVE_LABEL = 'mobile-flow'
npm run check:responsive -- 390x844 844x390
```

O script monta o aplicativo Vue real com dados simulados em um iframe do tamanho indicado, mede a geometria e salva PNGs, HTML e relatórios JSON em `.qa/responsive/`, ignorado pelo Git. Retorna erro se uma verificação falhar ou o navegador não devolver as medidas. O Vite ignora alterações nessa pasta para os relatórios não recarregarem a página durante o teste.

## Alcance da verificação

A matriz verifica layout em Chrome, com imagens e estados simulados, sem acessar a câmera ou executar o OCR real. O fluxo de integração usa streams de canvas e respostas simuladas dos workers e do Scryfall. Fontes externas e SVGs remotos de mana ficam bloqueados durante a auditoria para que ela não dependa da rede; as capturas usam a fonte alternativa. O teste não mede desempenho do OCR, gestos reais, foco da câmera, teclado físico/virtual, recortes de tela de aparelhos nem o comportamento do Safari. Esses pontos ainda precisam de uma conferência em Android e iPhone reais.

Para usar a câmera no site pelo celular, sirva a aplicação em **HTTPS** e permita o acesso à câmera. HTTP pelo IP da rede não oferece o contexto seguro exigido por [`getUserMedia`](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia). Os arquivos estáticos gerados por `npm run build` também precisam de um serviço de servidor compatível para salvar capturas na pasta `img`; o endpoint de gravação atual é fornecido pelo plugin de desenvolvimento/preview do Vite.
