# mtg.hub

Scanner de cartas de Magic: The Gathering em Vue 3, TypeScript e Vite.

## Executar

Requer Node.js 22.12+ ou 24+ e npm.

```sh
npm install
npm run dev
```

Abra a URL localhost exibida no terminal. Para gerar os arquivos estáticos:

```sh
npm run build
npm run preview
```

## O que esta versão faz

- Solicita a câmera somente ao clicar em **Ativar câmera**, com preferência pela câmera traseira no celular.
- Detecta automaticamente os contornos de possíveis cartas no vídeo usando OpenCV.js em um Web Worker, combinando limiares de borda para lidar melhor com contraste baixo e pequenas interrupções nas bordas.
- Mostra um contorno acompanhando cada carta visível e identifica uma carta por vez, priorizando a carta maior. Após cerca de 900 ms de estabilidade, recorta a carta e corrige a perspectiva antes do OCR.
- Também permite clicar na imagem da câmera ou em **Capturar e escolher** para congelar o quadro. Toque na carta para selecionar o contorno detectado; se o contorno falhar, arraste em volta da carta para recortar manualmente.
- Salva a captura recortada em memória assim que a leitura automática começa e mostra essa foto no painel **Sua carta**. O indicador de carregamento, a etapa da identificação, o progresso da leitura e o botão de cancelar ficam nesse painel.
- A identificação continua usando a captura mesmo que a carta saia da imagem, seja substituída ou a câmera seja desligada. Enquanto uma captura é processada, novas detecções não substituem a imagem em andamento. O contorno acompanha apenas as cartas que ainda estiverem visíveis.
- A captura original continua visível após o resultado. Se a leitura falhar ou for cancelada, **Tentar identificar captura** processa a mesma imagem novamente, sem precisar da câmera.
- Evita reler uma carta já identificada, detecta trocas pela aparência e reinicia o fluxo quando a carta sai da imagem. Uma leitura malsucedida tem uma nova tentativa após 5 segundos; depois, retire e mostre a carta novamente.
- A saída da carta por aproximadamente 700 ms reinicia apenas o rastreamento visual. Desligar a câmera encerra o vídeo e o detector; cancelar a identificação é uma ação separada no painel **Sua carta**.
- Aceita fotos de até 15 MB como alternativa à câmera.
- Tenta alinhar fotos e recortes manuais com OpenCV e lê nome, custo, tipo, regras e atributos em regiões separadas com Tesseract.js (modelos inglês e português); se o nome não resolver, compara pistas para sugerir candidatas e mantém a leitura da carta inteira como fallback.
- Quando há várias candidatas, compara localmente a arte da captura com as imagens de referência do Scryfall, ordena as opções por semelhança e só seleciona automaticamente quando a diferença é clara.
- Exibe imagem, nome, custo de mana, tipo, habilidades e texto de ambientação; edição, raridade, idioma e legalidades ficam no diálogo do ícone de informação.
- Renderiza os símbolos de mana do custo e das habilidades com os SVGs oficiais do Scryfall, permite consultar a versão oficial em português ou gerar uma tradução automática de cartas sem impressão localizada, e ampliar a captura usada na identificação.
- Guarda cartas e quantidades no Fichário local do navegador. A coleção pode ser exportada ou importada em `.txt`; a importação permite somar quantidades ou substituir o fichário.
- Permite escolher entre resultados ambíguos, virar cartas de duas faces e corrigir o nome manualmente.
- Mantém a captura atual durante a sessão da página. Recarregar ou fechar a página limpa a captura; uma nova captura substitui a anterior. A foto não é enviada a um servidor nem armazenada no Fichário.

## Limites do protótipo

A identificação tenta primeiro o nome por OCR e pode usar pistas de mana, tipo e texto. Quando existem várias candidatas, compara uma assinatura perceptual da área da arte com as imagens de referência do Scryfall; essa comparação ajuda a ordenar e confirmar sugestões, mas não garante a identidade. Mantenha a carta na vertical, próxima da câmera, com o nome legível e sem reflexos. Para fotos enviadas, recorte em volta da carta para melhores resultados. A detecção usa bordas, proporções e contraste de possíveis cartas; ela não é um modelo treinado para distinguir Magic de qualquer objeto retangular. Mantenha a carta inteira na imagem, na vertical e com um fundo que contraste com as bordas. Dedos cobrindo os cantos, reflexos, fundos muito parecidos ou inclinação acentuada podem impedir a detecção. O recorte ao vivo corrige inclinações moderadas; fotos enviadas usam o fluxo de OCR direto. Molduras antigas, alternativas e cartas sem texto podem exigir a busca manual.

A busca identifica a carta, mas não comprova a edição, o idioma ou o acabamento da cópia fotografada. Esses campos pertencem à referência retornada pelo Scryfall; não há identificação automática de foil nem avaliação de autenticidade.

O Fichário fica no armazenamento local do navegador e guarda os dados da carta e a quantidade; não armazena as capturas. Exporte o arquivo `.txt` para manter uma cópia ou transferir a coleção. A importação valida os IDs e nomes no Scryfall e permite somar as quantidades às existentes ou substituir o conteúdo atual. Dados do navegador podem ser apagados pelo próprio navegador, portanto mantenha uma exportação de segurança.

A primeira ativação carrega o detector OpenCV.js (aproximadamente 11 MB antes da compressão). A primeira leitura baixa o motor WebAssembly e os modelos de idioma de CDNs usadas pelo Tesseract.js e pode levar mais tempo. É necessário acesso à internet para esses arquivos, para o Scryfall, para imagens das cartas e símbolos de mana e para tradução automática. A foto e a comparação visual são processadas no navegador; nomes ou pistas reconhecidas e, durante a importação, IDs de cartas são enviados ao Scryfall. Quando não há texto oficial em português, nome, tipo e regras da carta são enviados à API MyMemory para tradução; a cota gratuita pode limitar o uso. As imagens de referência das candidatas são baixadas para comparação local.

A câmera funciona em contexto seguro: **localhost** ou **HTTPS**. Acessar pelo IP da rede usando HTTP normalmente bloqueia o acesso à câmera no celular. A permissão deve ser concedida pelo usuário no navegador.

## Verificação

```sh
npm test
npm run build
```

Testes cobrem extração de nomes e pistas, comparação perceptual de imagens, mapeamento da imagem da câmera, consultas ao Scryfall, contornos reais do OpenCV, correção de perspectiva, troca de carta, estabilidade, desaparecimento, cancelamento e limites de repetição. O fluxo ao vivo também foi validado em navegador com vídeo simulado de cartas públicas, incluindo retirada da carta, câmera desligada durante uma consulta lenta, cancelamento sem perda da foto e nova identificação da mesma captura; a qualidade com uma webcam física depende de foco, resolução e iluminação.

## Fontes

- [Scryfall API](https://scryfall.com/docs/api)
- [OpenCV.js](https://docs.opencv.org/4.12.0/d5/daa/tutorial_js_contours_begin.html)
- [Tesseract.js](https://github.com/naptha/tesseract.js)

Magic: The Gathering é propriedade da Wizards of the Coast. Projeto independente, sem afiliação oficial.
