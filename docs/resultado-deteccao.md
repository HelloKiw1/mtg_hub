# Detecção do retângulo nas fotos reais

O detector foi ajustado com os 62 arquivos `img/*_total.jpg`. O mesmo código em `src/services/cardVision.ts` atende ao vídeo ao vivo e à escolha de contornos na captura manual. Não houve treinamento de um modelo: os ajustes combinam bordas, segmentos de reta, proporções e evidências da moldura impressa.

## Comparação

Os quatro cantos externos foram marcados visualmente em 56 fotos com a carta inteira, na escala de 640 × 360 pixels. As outras seis têm parte da carta fora do quadro e foram excluídas da avaliação do contorno completo. Essas marcações aproximadas ficam em `scripts/detection-ground-truth.json`, separadas dos recortes produzidos pelo aplicativo.

Um contorno é contado como correto quando a interseção dividida pela união dos dois polígonos (IoU) é pelo menos 0,80. A comparação usa o primeiro contorno, que tem prioridade na leitura. Falhas de detecção entram na média com IoU zero.

| Medida nas mesmas fotos | Detector anterior | Detector ajustado |
| --- | ---: | ---: |
| Contorno completo correto, entre 56 fotos | 29/56 (51,8%) | 50/56 (89,3%) |
| IoU médio do primeiro contorno | 45,9% | 84,1% |
| Fotos com algum contorno, incluindo as seis cortadas | 32/62 | 61/62 |
| Propostas com IoU abaixo de 0,50 nas 56 fotos inteiras | 0 | 0 |
| Falsos positivos em 124 recortes de fundo | 0 | 0 |
| Tempo médio por quadro, nesta execução | 29 ms | 204 ms |
| Percentil 95 do tempo por quadro | 54 ms | 409 ms |

Os 124 negativos são a faixa à esquerda da carta em cada foto e a rotação dessa faixa em 90°. São fundos derivados da mesma coleta, sem a carta; não representam 124 cenas independentes nem cobrem qualquer objeto retangular possível. O tempo mede somente `findCards`, em Node/OpenCV, sem câmera, comunicação com o worker ou OCR. Pode variar em outros dispositivos.

Encontrar algum contorno em 61 fotos **não significa acertar os quatro cantos em 61**. Nas imagens cortadas, o detector pode localizar uma região interna. Nas seis fotos inteiras abaixo, o primeiro contorno ficou abaixo de 0,80 de IoU:

- `Captain Mar-Vell, Space-Born_total.jpg`: 0,800, arredondado; valor exato 0,799668, muito próximo do limiar e sensível à precisão da anotação.
- `Forest_total (3).jpg`: 0,737; o contorno maior foi rejeitado e uma região menor da carta foi aceita.
- `Iron man, Master of Machines_total.jpg`: 0,786.
- `She-Hulk, Jade Defender_total.jpg`: 0,770; ainda pode incluir parte do dedo e cortar a base.
- `The Coming of Galactus_total.jpg`: sem detecção após exigir evidência do conteúdo impresso.
- `ttuma, Atlantean Warlord_total.jpg`: 0,749.

## O que mudou

- Bordas fracas e fortes são analisadas separadamente com fechamento menor, reduzindo a união do contorno da carta com os dedos.
- Diferentes precisões de aproximação recuperam contornos que antes não viravam um quadrilátero.
- Segmentos de reta recompõem lados quando a borda não forma um contorno fechado. Dois lados longos e uma borda transversal também podem propor o lado ausente, usando a proporção da carta; a proposta precisa encontrar apoio nas bordas da imagem.
- Todas as propostas passam por verificações da faixa do título, detalhes de texto, separadores da moldura e distinção entre arte e painel de regras. Os separadores precisam ter contraste coerente ao longo da linha; bordas aleatórias não bastam. O painel de texto precisa ter um tom consistente e ser mais claro que a arte. A supressão de contornos internos continua evitando vários recortes da mesma carta.
- Foi removida uma exceção que aceitava os contornos do caminho antigo apenas pela geometria. Os testes que tratavam retângulos lisos como cartas foram substituídos por frentes impressas sintéticas com título, arte, tipo e regras. Retângulos lisos agora são exemplos negativos.
- A correção troca um pouco de sensibilidade por maior rejeição de objetos: antes dessa revisão eram 51/56 contornos corretos e 62/62 fotos com algum contorno; agora são 50/56 e 61/62. Ainda não há um classificador treinado que comprove que um objeto é uma carta Magic.

Há um custo maior de processamento, executado no worker existente. A atualização do contorno pode ficar mais lenta em aparelhos modestos. Inclinação forte, reflexos, cantos cobertos, molduras alternativas e cartas sem texto continuam exigindo novas amostras e, às vezes, seleção manual.

## Rejeição de objetos que não são cartas

A verificação anterior com 124 recortes de fundo era insuficiente: não incluía objetos retangulares com proporções semelhantes às de uma carta. O caminho antigo aceitava esses objetos sem verificar a impressão. Além de remover essa exceção, a revisão exige separadores com contraste coerente, uma região de arte distinta e um painel de regras mais claro e com pouca variação cromática. Essas condições visuais não executam OCR nem comprovam que os detalhes encontrados sejam letras.

O experimento `scripts/benchmark-impostors.mjs` compõe sete objetos sintéticos sobre quatro fundos fotográficos sem a carta: papel liso, celular, fotografia emoldurada, livro, página de texto, listras e textura colorida. Cada objeto usa a proporção 63:88, larguras de 90, 135 e 180 pixels e inclinações de −12°, 0° e +12°. São 252 composições derivadas, e não 252 fotografias independentes.

Na comparação com a cópia do detector imediatamente anterior a esta correção, as cenas com falso positivo passaram de **182/252 para 1/252**, redução de 99,5% neste conjunto. O caso restante é o objeto listrado de 90 pixels, inclinado 12°, sobre o fundo de `Sibila_total.jpg`; o detector inclui parte do fundo no quadrilátero. A imagem com o contorno e os resultados ficam em `.qa/impostors`. Esse caso demonstra que a filtragem ainda não elimina todos os falsos positivos.

Os sete objetos também são negativos nos testes automatizados. Outro teste apresenta uma carta ao lado de um retângulo maior e exige selecionar apenas a carta. O rastreador é verificado quando papel, celular e página de texto substituem a carta na mesma posição. As frentes positivas sintéticas incluem conteúdo nas regiões esperadas; retângulos lisos deixaram de representar exemplos positivos.

A nova validação considera frentes convencionais. Cartas com arte muito clara, painel de texto escuro, moldura alternativa ou pouca impressão podem ser rejeitadas. Uma imagem de carta exibida em papel ou numa tela ainda pode ter o mesmo conteúdo visual de uma carta física. É necessário validar os ganhos em novas sessões de câmera com objetos reais; os exemplos usados aqui também serviram ao ajuste dos critérios.

## Estabilidade do contorno antes do OCR

O acerto em uma foto isolada não garante que a leitura comece no vídeo. O rastreamento foi corrigido depois de observar que mudanças de proporção reiniciavam o temporizador de 900 ms e alteravam a assinatura visual da mesma carta, tratando-a como uma substituição.

O `LiveCardTracker`, em `src/services/liveGeometry.ts`, recebe o movimento já validado pelo worker e atualiza o contorno imediatamente. A confirmação de mudanças de proporção em vários quadros continua sendo usada para propostas incertas do detector, mas não bloqueia o movimento medido na imagem. Isso corrige um defeito em que deslocamentos contínuos acima do limiar de movimento aguardavam três posições semelhantes e deixavam o retângulo para trás.

A espera pela primeira captura continua durante movimentos visualmente validados, sem exigir uma posição fixa na tela. A identidade inicial acompanha a trajetória enquanto as correspondências da imagem continuam consistentes, evitando tratar uma região coberta pela mão como troca de carta. Uma carta nova precisa de nova identidade e confirmação em pelo menos três observações durante 350 ms. Em uma falha breve, o estado interno preserva a identidade por até 700 ms para permitir reencontro; a interface retira o contorno sem observação atual e não captura usando esse estado antigo.

No experimento inicial de estabilização, anterior ao acompanhamento por detalhes internos, cada uma das 56 fotos inteiras originou 12 quadros com deslocamentos de até 1 pixel, variação de exposição de −3% a +2,5% e ruído determinístico de até 2 níveis por canal. Os quadros foram apresentados ao rastreador a intervalos simulados de 220 ms, cobrindo 2,42 segundos por sequência. A lógica original iniciou a leitura em 7/56 sequências; a revisão daquele experimento, em 53/56, com mediana de 1,1 segundo. Essa medida avalia a aquisição com ruído pequeno; não demonstra acompanhamento de uma carta que se desloca independentemente do fundo.

O replay das detecções daquela revisão, marcando cada captura como identificada, não gerou capturas duplicadas nesse intervalo. Os rastros e os resumos locais ficam em `.qa/tracking` (`follow-summary.json`). `Call Damage Control`, `Forest` e `Super Speed_total (2)` não iniciaram a leitura nessa janela. Essa simulação usa fotos da mesma coleta, não substitui uma webcam em movimento e mede a liberação da captura, sem executar OCR ou consultar o Scryfall.

Testes de regressão em `src/services/liveGeometry.test.ts` cobrem proporções alternadas, refinamento persistente, proposta deformada isolada, translação/rotação/escala leves durante aquisição, leitura e após identificação, movimento leve combinado com proporções alternadas, troca real de carta, movimento brusco, falhas breves e comparação de textura. Execute `npm test -- src/services/liveGeometry.test.ts` para esses casos.

## Quatro pontos e recuperação de um canto encoberto

O vídeo exibe quatro marcadores nas extremidades do contorno acompanhado. `CardMotionDetector`, em `src/services/cardMotion.ts`, segue até 96 detalhes dos cantos, da arte e do texto com [Lucas–Kanade piramidal do OpenCV](https://docs.opencv.org/4.12.0/db/d7f/tutorial_js_lucas_kanade.html). Os pontos passam por verificação de erro e retorno ao quadro anterior. Uma [homografia](https://docs.opencv.org/4.12.0/d9/dab/tutorial_homography.html) com RANSAC projeta os quatro cantos usando as correspondências consistentes. O modelo exige pelo menos oito correspondências aceitas, 65% das correspondências candidatas, 25% dos detalhes anteriores e distribuição suficiente pela largura e altura da carta. Pontos rejeitados são removidos do acompanhamento, reduzindo a influência de dedos e fundo.

O modelo pode continuar seguindo a carta mesmo com dois cantos encobertos, usando os detalhes internos. Quando não há apoio suficiente para a homografia, três cantos confiáveis ainda permitem estimar o quarto com `completeCardCorners`. Marcadores amarelos indicam os cantos sem apoio local; os verdes têm detalhes consistentes próximos a eles. Sem correspondências ou aparência compatível suficientes, o acompanhamento é descartado e o detector procura um contorno completo. A análise de fotos e a seleção manual continuam independentes do histórico de vídeo.

O formato físico padronizado ajuda a propor a carta inicialmente, mas três pontos na imagem não determinam qualquer mudança de perspectiva. A recuperação com apenas três correspondências usa uma [transformação afim](https://docs.opencv.org/4.12.0/dd/d52/tutorial_js_geometric_transformations.html), preservando a perspectiva anterior como aproximação. A homografia usa vários detalhes e permite mudanças de perspectiva entre quadros. Reflexos, desfoque, oclusão extensa e saída das extremidades do quadro ainda podem impedir o acompanhamento. Contornos completos compatíveis são usados periodicamente para corrigir deriva e recuperar detalhes depois de uma oclusão.

Testes com o OpenCV real cobrem translação contínua combinando detector e camada de exibição, rotação, escala, mudança de perspectiva, um ou dois cantos cobertos, desaparecimento da carta e isolamento da seleção manual. Dois testes de regressão reproduziram o contorno parado antes da correção e passaram depois. Outros testes verificam que o movimento validado libera a captura aos 900 ms, que uma oclusão não troca a identidade e que uma carta diferente ainda pode iniciar nova aquisição.

Uma nova verificação selecionou oito fotos da coleta. Cada carta foi extraída usando os cantos anotados e composta sobre um fundo fotográfico parado, obtido de uma região sem carta da própria foto. A carta se deslocou lateralmente 18 pixels por quadro, até 90 pixels, a intervalos simulados de 150 ms. Nos três últimos quadros, uma faixa opaca cobriu parte da lateral esquerda, incluindo dois cantos. O acompanhamento usou o detector real e a mesma camada que entrega os pontos à interface, sem mover o fundo junto com a carta.

As oito sequências mantiveram o contorno nos 40 quadros de movimento. Ao remover a carta e deixar o fundo, nenhuma manteve a detecção. Resultados e montagens com os instantes 0, 300 e 750 ms ficam em `.qa/follow`; o arquivo `Ant-Man's Army_total.png` mostra um exemplo. São composições simuladas a partir de fotos reais, sem avaliação de movimento natural ou desfoque de uma nova sessão de webcam.

O tempo médio dos quadros em movimento nessa verificação foi de aproximadamente 33 ms nesta máquina. O worker acompanha a imagem a cada quadro e procura contornos completos a cada 350 ms, ou imediatamente se o acompanhamento falhar. A espera entre análises passou para 16 ms. Isso evita uma busca completa custosa em cada atualização; esses tempos em Node não garantem uma taxa de quadros no navegador ou em outro aparelho.

## Reproduzir e inspecionar

Com Node.js 24 e as dependências instaladas:

```sh
npm run benchmark:detection
npm run benchmark:impostors
npm test
npm run build
```

O benchmark compara o detector atual com a cópia preservada em `scripts/baseline-card-detector.ts`, usando os mesmos pixels de cada foto. Os JPGs originais não são alterados. As saídas ficam em:

- `.qa/detection/summary.json`: totais e tempos.
- `.qa/detection/results.json`: contornos, IoU, negativos e tempo por foto.
- `.qa/detection/overlays/`: fotos com o contorno atual em verde e a referência manual em ciano.
- `.qa/impostors/`: resultados, resumo e composições negativas, incluindo todos os falsos positivos atuais.

Por padrão, o benchmark de objetos também compara com o detector original de `scripts/baseline-card-detector.ts`. A comparação com o estado imediatamente anterior à correção foi executada nesta sessão com `npm run benchmark:impostors -- .qa/cardVision-before-false-positives.ts`; essa cópia local preserva o detector anterior ao novo filtro. Os dois comparadores são diferentes, portanto os totais da coluna anterior podem mudar ao executar sem o argumento.

Os testes automatizados verificam reconstrução de bordas interrompidas, limites do quadro, duplicatas, correção de perspectiva e o cálculo de IoU usado no benchmark.

Esse conjunto foi usado para ajustar os parâmetros e medir a melhoria; **não é um conjunto independente de validação**. O próximo teste deve usar outra sessão de câmera, outros fundos e objetos sem cartas. Os números acima medem a localização do retângulo nas fotos disponíveis; não medem a identificação final pelo OCR/Scryfall nem garantem o mesmo ganho em vídeo com movimento.

As operações utilizadas estão descritas na documentação oficial do OpenCV: [contornos](https://docs.opencv.org/4.12.0/d5/daa/tutorial_js_contours_begin.html), [aproximação de polígonos](https://docs.opencv.org/4.12.0/dd/d49/tutorial_py_contour_features.html) e [segmentos pela transformada de Hough](https://docs.opencv.org/4.12.0/d9/db0/tutorial_hough_lines.html).
