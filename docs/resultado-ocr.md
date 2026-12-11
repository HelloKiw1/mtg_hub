# Ajustes do OCR nas fotos reais

Comparativo realizado em 11/12/2026 com os **62 arquivos `_card` de `img`**, correspondentes a **54 títulos distintos**, em inglês e português. Os arquivos originais foram preservados. A lista de referência foi conferida visualmente e corrigiu diferenças nos nomes de arquivo, como `Darl Deed` → `Dark Deed`, `Team Tatics` → `Team Tactics` e `Wakanda Royal Guard` → `Wakandan Royal Guard`.

## Resultado da leitura dos títulos

| Medida | Antes | Depois |
| --- | ---: | ---: |
| Título normalizado correto, primeira opção | 2/62 | 40/62 |
| Taxa de erro de caracteres do nome extraído | 75,95% | 5,01% |
| Taxa de erro do texto bruto, incluindo ruído | 78,41% | 11,13% |

O nome é comparado em minúsculas, sem pontuação e espaços, mantendo os acentos. A taxa de erro soma inserções, exclusões e substituições de caracteres e divide pelo total de caracteres da referência. A métrica do texto bruto também considera pontuação, espaços e símbolos lidos indevidamente junto ao título; não conta a limpeza como melhora das letras. Não há consulta ao Scryfall nem uso dos nomes de referência para escolher as leituras. O código de produção não consulta a lista de cartas deste teste.

Esse resultado mede **o estágio de OCR nos recortes salvos**, sem executar novamente o alinhamento, a detecção do vídeo ou a busca no catálogo. A comparação anterior congela o recorte, o contraste e a limpeza de nomes usados antes dos ajustes. A versão nova usa a mesma função de seis tentativas utilizada pelo aplicativo e mede a primeira opção ordenada por confiança e concordância; não escolhe a melhor resposta a partir da referência.

## O que mudou

- Faixa principal do título mais baixa em altura e com maior margem à esquerda: deixa de incluir parte da arte e evita cortar a primeira letra.
- Contraste baseado na distribuição de tons da própria foto, além de uma alternativa que compensa sombras locais. A margem branca é adicionada depois do tratamento, para não influenciar o contraste.
- Remoção de linhas horizontais longas da moldura e separação da mana quando existe um grande espaço vazio após o título. Espaços normais entre palavras não são usados como corte.
- Seis tentativas limitadas ao título: três faixas/tratamentos existentes, uma linha localizada pela imagem (ou uma faixa ampla quando não é encontrada), e dois tratamentos em modo de bloco. A localização usa componentes com tamanho e alinhamento de letras; não depende do nome da carta. Leituras concordantes recebem prioridade, mas as alternativas continuam disponíveis para a consulta por nome. Cancelar a identificação impede novas tentativas.
- Fragmentos como `hapa ST . fo AR i A. Ap - - J` deixam de ser considerados nomes para busca e preenchimento do campo manual. O texto bruto permanece disponível em **Ver texto lido da imagem**. Acentos e abreviações como `S.H.I.E.L.D.` são preservados.
- Preservação de acentos, pontos de abreviações e exclamações. Remoção de ruído nas extremidades e custos numéricos que o OCR anexou ao título.
- Regiões de tipo, regras e atributos deslocadas para as posições observadas nas fotos. O mapa mostrado na janela de salvamento usa essas mesmas coordenadas.

Na amostra anotada de seis linhas de tipo, a taxa de erro caiu de **89,17% para 6,67%**. Exemplos que passaram a ser lidos integralmente: `Artifact Creature — Robot Villain` e `Creature — Human Wizard`. Poder/resistência continua instável na pequena amostra de três cartas; não há ganho confiável demonstrado para esse campo. Ainda não há uma transcrição completa das regras para quantificar seu erro, e os símbolos de mana exigem avaliação própria.

## Revisão para títulos deslocados pela borda

Uma nova captura de `Helicarrier Strike`, anexada na conversa, mostrou o nome aproximadamente entre 6% e 11% da altura. A faixa inicial do aplicativo terminava em 7%, cortando parte das letras. Essa captura não estava salva em `img`, portanto não foi executada pelo benchmark: a identificação visual do nome não comprova que o Tesseract passou a lê-la.

A revisão mantém as faixas anteriores e acrescenta a linha localizada e a faixa de bloco mais ampla. Nos mesmos 62 recortes locais, o erro de caracteres do nome caiu de 11,58% para 5,01%. A quantidade de primeiros títulos normalizados exatos continua em 40/62; a melhora está principalmente nas leituras parciais. Não há medição de identificação completa no Scryfall. O processamento adicional aumenta o tempo: a medição local ficou em aproximadamente 1,6 segundo por título, variando conforme a imagem e a máquina.

O experimento `scripts/benchmark-title-position.mjs` seleciona oito fotos e compõe versões com uma borda adicional de 28 pixels na parte superior/inferior, reduzindo a imagem para mantê-la inteira. São 16 entradas derivadas, sem novas fotos de câmera. Nos oito originais, o primeiro nome exato ficou em 5/8 antes e depois; nas versões com borda, passou de 0/8 para 3/8. Portanto o deslocamento foi parcialmente corrigido, mas molduras, borrão e fragmentos da borda ainda podem impedir a leitura. Os resultados e imagens com a faixa localizada em verde ficam em `.qa/title-position`.

Para comparar com a revisão anterior nesta sessão: `npm run benchmark:title-position -- .qa/ocr-before-title-position.ts`. Essa cópia local preserva as três tentativas anteriores. Sem argumento, o comando avalia apenas o código atual. Nenhum caminho de produção consulta a lista de títulos de referência.

## Reproduzir

Use Node.js 24 e mantenha as fotos em `img`:

```sh
npm install
npm run benchmark:ocr
npm run benchmark:title-position
npm test
npm run build
```

O benchmark baixa os mesmos modelos inglês/português do Tesseract.js usados no aplicativo na primeira execução. As fotos são processadas localmente; o benchmark não envia imagens ou textos para serviços externos. A dependência de desenvolvimento `@napi-rs/canvas` permite executar o tratamento Canvas no Node, sem adicionar uma biblioteca ao aplicativo do navegador.

As referências estão em `scripts/ocr-ground-truth.json` e `scripts/ocr-fields-ground-truth.json`. Leituras, confiança e erros por foto são gravados em `.qa/ocr/results.json`; o resumo fica em `.qa/ocr/summary.json`. Novas fotos precisam de títulos revisados na lista de referência. O cache de idiomas também fica em `.qa/ocr`.

## Limites da medição

São as mesmas fotos utilizadas para ajustar o processamento, com capturas repetidas de algumas cartas. O resultado não estima o acerto em cartas, molduras, câmeras ou sessões novas. O Canvas do benchmark usa Skia no Node; a rasterização do navegador pode gerar pequenas diferenças. Imagens com fundo dentro do recorte, inclinação, desfoque e letras pequenas ainda falham. Vinte e dois recortes não tiveram título normalizado exato na primeira opção, embora algumas leituras parciais possam funcionar na busca aproximada. Esse acerto de catálogo não foi medido aqui.

Os modelos do Tesseract não foram treinados novamente. Os ajustes tratam as imagens de entrada e as tentativas de leitura, seguindo os recursos documentados de [qualidade do Tesseract](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html) e da [API do Tesseract.js](https://github.com/naptha/tesseract.js/blob/master/docs/api.md).
