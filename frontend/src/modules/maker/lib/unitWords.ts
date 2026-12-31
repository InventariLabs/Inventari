/**
 * How people write units in the maintained languages, by catalogue symbol.
 *
 * The browser loads only the reader's own language, and a recipe is often
 * copied from a book in another one, so the words are listed here. A word that
 * means different amounts in different countries (a German "Pfund", a French
 * "livre") is left out: the line is asked about instead.
 */
export const UNIT_ALIASES: Record<string, string> = {
  g: "g|gr|gram|grams|gramy|gramów|grama|gramm|gramme|grammes|gramo|gramos|gramas",
  kg: "kg|kgs|kilo|kilos|kila|kilogram|kilograms|kilogramy|kilogramów|kilograma|kilogramm|kilogramme|kilogrammes|kilogramo|kilogramos|quilo|quilos|quilograma|quilogramas",
  mg: "mg|mgs|milligram|milligrams|miligram|miligramy|miligramów|milligramm|milligramme|milligrammes|miligramo|miligramos|miligrama|miligramas",
  ml: "ml|milliliter|milliliters|millilitre|millilitres|mililitr|mililitry|mililitrów|mililitra|mililitro|mililitros",
  l: "l|liter|liters|litre|litres|litr|litry|litrów|litra|litro|litros",
  m: "m|mb|lfm|metr|metry|metrów|metra|meter|meters|metre|metres|mètre|mètres|metro|metros",
  cm: "cm|centymetr|centymetry|centymetrów|centimeter|centimeters|centimetre|centimetres|zentimeter|centimètre|centimètres|centímetro|centímetros",
  pcs: "pcs|pc|piece|pieces|unit|units|unit(s)|ea|each|szt|sztuka|sztuki|sztuk|sztukę|stk|stück|stueck|pièce|pièces|pce|pces|unité|unités|ud|uds|unidad|unidades|un|unid|unidade|peça|peças",
  pack: "pack|packs|package|packages|opak|opakowanie|opakowania|opakowań|paczka|paczki|paczek|paczkę|packung|packungen|pck|päckchen|paquet|paquets|paquete|paquetes|pacote|pacotes",
  can: "can|cans|tin|tins|puszka|puszki|puszek|puszkę|dose|dosen|boîte|boîtes|lata|latas",
  bottle:
    "bottle|bottles|butelka|butelki|butelek|butelkę|flasche|flaschen|bouteille|bouteilles|botella|botellas|garrafa|garrafas",
  box: "box|boxes|pudełko|pudełka|pudełek|karton|kartons|carton|cartons|caja|cajas|caixa|caixas",
  bag: "bag|bags|torebka|torebki|torebek|torebkę|beutel|sac|sacs|bolsa|bolsas|saco|sacos",
  cup: "cup|cups|szklanka|szklanki|szklanek|szklankę|tasse|tassen|tasses|taza|tazas|xícara|xícaras|chávena|chávenas",
  tbsp: "tbsp|tbs|tablespoon|tablespoons|łyżka|łyżki|łyżek|łyżkę|łyżka stołowa|łyżki stołowe|łyżek stołowych|łyżkę stołową|el|esslöffel|c à soupe|cuillère à soupe|cuillères à soupe|cda|cdas|cucharada|cucharadas|colher de sopa|colheres de sopa",
  tsp: "tsp|teaspoon|teaspoons|łyżeczka|łyżeczki|łyżeczek|łyżeczkę|tl|teelöffel|c à café|cuillère à café|cuillères à café|cdta|cdtas|cucharadita|cucharaditas|colher de chá|colheres de chá",
  pinch:
    "pinch|pinches|szczypta|szczypty|szczypt|szczyptę|prise|prisen|pincée|pincées|pizca|pizcas|pitada|pitadas",
  clove:
    "clove|cloves|ząbek|ząbki|ząbków|ząbka|zehe|zehen|gousse|gousses|diente|dientes|dente|dentes",
  cube: "cube|cubes|kostka|kostki|kostek|kostkę|würfel|cubo|cubos",
  sheet:
    "sheet|sheets|listek|listki|listków|blatt|blätter|feuille|feuilles|hoja|hojas|folha|folhas",
  oz: "oz|ounce|ounces|uncja|uncje|uncji|unze|unzen|once|onces|onza|onzas|onça|onças",
  lb: "lb|lbs|pound|pounds",
  "fl oz": "fl oz|fluid ounce|fluid ounces",
  pt: "pt|pint|pints",
  qt: "qt|quart|quarts",
  gal: "gal|gallon|gallons",
};

/**
 * Units people write that the catalogue does not carry: the amount is counted
 * in a catalogue unit, `shift` decimal places to the right.
 */
export const SCALED_UNITS: { words: string; symbol: string; shift: number }[] =
  [
    {
      words:
        "dag|dkg|deka|deko|dekagram|dekagramy|dekagramów|dekagrama|dekagramm",
      symbol: "g",
      shift: 1,
    },
    {
      words:
        "dl|decylitr|decylitry|decylitrów|deziliter|décilitre|décilitres|decilitro|decilitros|deciliter|deciliters|decilitre|decilitres",
      symbol: "ml",
      shift: 2,
    },
    {
      words:
        "cl|centylitr|centylitry|centylitrów|zentiliter|centilitre|centilitres|centilitro|centilitros|centiliter|centiliters",
      symbol: "ml",
      shift: 1,
    },
  ];
