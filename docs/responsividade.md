# Responsividade no navegador

Verificação realizada em 11/12/2026 com Chrome headless no Windows. **Os 91 cenários passaram**: não houve transbordamento horizontal, controles principais fora da tela, diálogos fora da altura disponível ou orientação da seleção manual cobrindo a prévia. Até 1024 pixels, as páginas principais mantiveram a altura do viewport, sem rolagem do documento, e os controles medidos atingiram pelo menos 44 × 44 pixels CSS. Diálogos extensos podem rolar internamente.

## Ajustes realizados

- Fluxo próprio até 1024 pixels: início enxuto e navegação inferior entre Scanner e Fichário. A câmera preenche o viewport do site, com sair, trocar de câmera, flash, obturador maior e uma instrução curta; não usa a API de fullscreen do navegador. A guia inicial desaparece quando existe um contorno detectado, sem prender a carta ao centro da tela.
- Uma captura por leitura no celular: ao obter a foto, encerra os tracks de vídeo, o detector e o acompanhamento; o OCR continua na imagem salva. Uma resposta atrasada da câmera não substitui o resultado. O vídeo só volta por ação explícita em **Escanear outra carta** ou **Voltar à câmera** durante a seleção manual.
- Troca pelas câmeras reais retornadas pelo navegador depois da permissão, usando o identificador do dispositivo. Libera a câmera anterior antes de abrir a seguinte e mantém a escolha para a próxima captura. Com apenas uma câmera disponível, a troca fica desabilitada. Uma solicitação de câmera que termine depois de sair da tela tem seus tracks encerrados.
- Resultado inspirado nas referências do MTG Arena da pasta `preview`: carta com sombra, fundo desfocado/escurecido e painéis separados para habilidades e ambientação. Em pé, a carta fica acima dos painéis; na horizontal, à esquerda. Salvar e escanear outra permanecem visíveis. Cada página mantém uma habilidade inteira, com fonte medida para caber no painel. Nome e manas ficam na mesma linha e o tipo tem maior destaque. Tocar no painel abre a habilidade em tela inteira, com texto maior; a imagem também pode ser ampliada. A mesma apresentação aparece nos detalhes do fichário.
- Sugestões e fichário mostram quatro cartas por página, com imagens e navegação de 44 pixels. A busca manual abre uma tela própria. Tradução, metadados, foto capturada e exportação continuam acessíveis em **Mais opções**.
- Flash contínuo com `getCapabilities().torch` e `applyConstraints`: disponível apenas quando a câmera e o navegador oferecem esse recurso. Inicia desligado ao abrir/trocar a câmera e acompanha a liberação do stream. Erros de ativação não exibem um estado ligado falso; uma resposta atrasada não altera outra câmera.
- Símbolos de mana mantêm os SVGs do Scryfall e usam uma abreviação local legível se a imagem externa falhar.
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
| 320 × 568 | Celular estreito | 13/13 |
| 360 × 640 | Celular pequeno | 13/13 |
| 390 × 844 | Celular em pé | 13/13 |
| 430 × 932 | Celular maior | 13/13 |
| 768 × 1024 | Tablet em pé | 13/13 |
| 844 × 390 | Celular na horizontal | 13/13 |
| 1280 × 720 | Desktop | 13/13 |

Cada tamanho percorre início, busca manual, câmera ativa, seleção manual, resultado com nome longo, leitura em andamento, falha com nova tentativa, sugestões, fichário, detalhes do fichário, salvamento no fichário, informações da carta e exportação das capturas. Alguns diálogos de informação e exportação precisaram de rolagem interna e mantiveram o painel dentro da tela.

Além da matriz, a integração em 320 × 568, 390 × 844 e 844 × 390 executa os handlers reais do Vue com três câmeras de canvas, workers e catálogo simulados. Confere ligar/desligar flash, câmera sem flash, troca e liberação dos streams, captura automática, desligamento antes do fim do OCR, resultado preservado contra captura atrasada, seleção manual e suas duas imagens, nova captura, saída e recusa de permissão. Percorre todas as páginas de habilidades sem excesso de texto, todas as 11 sugestões e todas as nove cartas do fichário da amostra, inclusive seleção na última página e abertura dos detalhes. Uma transição de OCR excedeu a espera do teste durante a execução concorrente e passou na repetição isolada.

Após os ajustes finais de medição e paginação, resultado e detalhes do fichário passaram novamente nos sete tamanhos (14 casos). Mais nove verificações cobrem composição com a foto local de Kree Sentinel, opções e ampliação nos três tamanhos de integração. Relatórios locais: `.qa/responsive/mobile-reviewed-results.json`, `result-reviewed-results.json` e `interactions-reviewed-results.json`. A foto de `img` é apenas lida pelo cenário visual; os arquivos originais permanecem intactos.

## Como repetir

### Home e tela de identificação

Em 12/12/2026, as ações de ativar câmera e enviar foto foram agrupadas na Home móvel, com intervalo de 10 pixels em pé e até 16 pixels na horizontal. O botão de upload usa o mesmo campo de arquivo e permanece disponível sem ligar a câmera.

Durante a identificação, a ordem em pé é título, captura, animação de cartas com cinco cores de mana e cancelar no rodapé. Na horizontal, captura e animação dividem a região central, mantendo título acima e cancelar abaixo. A foto usa `object-fit: contain`, inclusive quando a captura é um quadro inteiro na horizontal. A busca pelo nome, sem captura, usa a mesma tela com a animação centralizada. A barra e a porcentagem foram removidas; o indicador é indeterminado e respeita movimento reduzido.

**48 cenários de layout passaram**: Home, leitura com recorte, consulta sem foto, leitura com quadro inteiro, nova tentativa e resultado em oito tamanhos (320 × 568, 360 × 640, 390 × 844, 430 × 932, 768 × 1024, 844 × 390, 568 × 320 e 1280 × 720). As checagens medem distância entre os botões, captura carregada, ordem das regiões, cancelamento no rodapé, controles visíveis e altura do documento. Três fluxos móveis também passaram, incluindo abrir o campo de upload pela nova ação, cancelar uma leitura em andamento, preservar a foto e identificar novamente a mesma captura. Os 144 testes unitários e o build passaram.

Relatórios locais: `.qa/responsive/home-loading-final-results.json` e `.qa/responsive/home-loading-flow-results.json`. Os fluxos usam câmera e OCR simulados; a mudança é de apresentação e não altera o reconhecimento.

### Agrupamento e leitura ampliada

O ajuste posterior do resultado removeu a divisão de habilidades por quantidade de caracteres. A instrução de escolha e suas opções com marcadores agora formam um único painel, inclusive em português; lembretes entre parênteses e continuações também permanecem junto ao texto correspondente. Atlantis Attacks apresenta exatamente dois painéis: trabalho em equipe e a escolha com os dois efeitos. Habilidades independentes e ambientação continuam separadas.

Validação deste ajuste: **144 testes unitários**, **30 cenários de layout** e três fluxos de integração passaram. Os 30 cenários cobrem resultado com nome longo, detalhes do fichário, Atlantis Attacks, seu segundo painel em português e o texto ampliado em 320 × 568, 360 × 640, 390 × 844, 430 × 932, 768 × 1024 e 844 × 390. Os fluxos conferem texto completo em todas as páginas, abertura em toda a área disponível e retorno ao mesmo painel/foco ao fechar. A espera do OCR simulado foi ampliada para não disputar com importações assíncronas durante a execução concorrente dos navegadores.

Relatórios locais: `.qa/responsive/ability-final-results.json` e `.qa/responsive/ability-flow-results.json`. O ajuste da fonte usa a altura real do texto e dos símbolos de mana. Textos excepcionalmente extensos podem manter rolagem interna no painel ao atingir a fonte mínima; a leitura ampliada preserva o conteúdo e permite rolar textos maiores que a tela.

### Executar as verificações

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
npm run check:responsive -- 320x568 390x844 844x390
```

O script monta o aplicativo Vue real com dados simulados em um iframe do tamanho indicado, mede a geometria e salva PNGs, HTML e relatórios JSON em `.qa/responsive/`, ignorado pelo Git. Retorna erro se uma verificação falhar ou o navegador não devolver as medidas. O Vite ignora alterações nessa pasta para os relatórios não recarregarem a página durante o teste.

## Alcance da verificação

A matriz verifica layout em Chrome, com imagens e estados simulados, sem acessar a câmera ou executar o OCR real. O fluxo de integração usa streams de canvas e respostas simuladas dos workers e do Scryfall. Fontes externas e SVGs remotos de mana ficam bloqueados durante a auditoria para que ela não dependa da rede; as capturas usam a fonte alternativa e as abreviações de mana. O teste não mede desempenho do OCR, gestos reais, foco da câmera, acionamento físico da lanterna, teclado físico/virtual, recortes de tela de aparelhos nem o comportamento do Safari. Esses pontos ainda precisam de uma conferência em Android e iPhone reais. O flash depende do suporte a [`torch`](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints) da câmera no navegador; não é simulado por um retângulo branco na tela.

Para usar a câmera no site pelo celular, sirva a aplicação em **HTTPS** e permita o acesso à câmera. HTTP pelo IP da rede não oferece o contexto seguro exigido por [`getUserMedia`](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia). Os arquivos estáticos gerados por `npm run build` também precisam de um serviço de servidor compatível para salvar capturas na pasta `img`; o endpoint de gravação atual é fornecido pelo plugin de desenvolvimento/preview do Vite.
