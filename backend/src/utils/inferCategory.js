/**
 * Title → canonical category inference, LOCALIZED for DE/IT/FR/ES (the catalog
 * is mostly localized-titled, so an English-only classifier left ~75% of
 * products uncategorized). Shared by price-on-discovery (catalogCrawler),
 * the category backfill, and the API.
 *
 * Matching strategy:
 *  - The title is diacritic-folded to ASCII first (é→e, ß→ss, ñ→n …) so a
 *    single ASCII pattern covers every accented spelling and `\b` boundaries
 *    behave (a leading `\b` does not anchor before a raw `é`).
 *  - Patterns use a LEADING `\b` only, no trailing boundary, so German
 *    compounds/plurals and Romance inflections still match
 *    (druckerpatron → druckerpatronen, ecouteur → ecouteurs).
 *  - First match wins, so order matters: brand/specific rules before generic
 *    ones. Short/ambiguous tokens (tv, ram, jbl…) keep a trailing `\b` to
 *    avoid substring false positives.
 *
 * Returns the canonical category string, or null when nothing matches (caller
 * leaves the product uncategorized rather than guessing).
 */

function fold(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip combining accents
    .replace(/ß/g, 'ss')
    .toLowerCase();
}

// [category, regex] — evaluated top-to-bottom against the folded title; first hit wins.
const RULES = [
  // ── Brand-led (language-neutral, highest precision) ──────────────────────
  ['CoffeeMachines', /\b(nespresso|dolce gusto|delonghi|de'?longhi|jura|tassimo|senseo|krups|bean.?to.?cup|kaffeevollautomat|macchina (per )?caffe|machine a cafe|cafetera|caffettiera)/],
  ['Vacuums', /\b(roomba|roborock|dreame|robot ?(vacuum|aspirapolvere|aspirador|aspirateur)|saugroboter|dyson v\d|akkusauger|cordless vacuum|aspirapolvere|aspirador|aspirateur|staubsauger)/],
  ['SmartHome', /\b(echo dot|echo show|amazon echo|alexa|google nest|google home|ring (doorbell|video)|blink (camera|outdoor)|philips hue|smart (plug|bulb|lock|home)|steckdose smart|tapo|presa intelligente|bombilla inteligente|ampoule connect)/],
  ['Toys', /\b(lego|playmobil|barbie|hot wheels|nerf|pokemon|funko|paw patrol|spielzeug|giocattol|jouet|juguete|peluche|puzzle|board game|gioco da tavolo|jeu de societe)/],
  ['Printers', /\b(drucker|stampante|imprimante|impresora|printer|tonerkartusche|druckerpatron|cartucce (per )?stampante|cartouche|cartucho|ink cartridge|ecotank|pixma|deskjet|laserjet|toner)/],

  // ── Accessories (cases/straps/chargers/protectors) — before device rules so
  //    "Coque iPhone" tags as an accessory, not a phone. ───────────────────
  ['Accessories', /\b(\bhulle\b|schutzhulle|\bcoque\b|custodia|\bfunda\b|\betui\b|\bcover\b (?:per|fur|para|pour|case)|case (?:for|fur|per|para)|schutzfolie|screen protector|protector de pantalla|pellicola (protettiva)?|verre trempe|panzerglas|tempered glass|displayschutz|armband|cinturino|correa|bracelet (de )?montre|watch (band|strap)|ladegerat|ladekabel|caricatore|caricabatterie|chargeur|cargador|usb-?kabel|cavo usb|cable usb|powerbank|power bank|aufsteckbursten|brossette|cabezal (de )?recambio|brush heads)/],

  // ── Computing / electronics ──────────────────────────────────────────────
  ['Gaming', /\b(playstation|ps[45]|dualsense|xbox|nintendo switch|spielkonsole|console (di )?gioco|video.?game|videogioco|jeu video|videojuego|gamepad|gaming (maus|tastatur|stuhl|headset)|steam deck)/],
  ['Laptops', /\b(laptop|macbook|notebook|chromebook|thinkpad|ultrabook|ordinateur portable|portatile|portatil)/],
  ['Computers', /\b(monitor|moniteur|ecran pc|grafikkarte|graphics card|scheda video|tarjeta grafica|carte graphique|prozessor|processore|procesador|arbeitsspeicher|memoria ram|\bram\b|\bgpu\b|\bcpu\b|\bssd\b|festplatte|disco duro|disque dur|mainboard|motherboard|placa base|tastatur|tastiera|clavier|teclado|webcam|mini ?pc)/],
  ['Smartphones', /\b(iphone|galaxy s2\d|galaxy a\d|galaxy z (fold|flip)|pixel \d|redmi|smartphone|android phone|telefono movil|cellulare)/],
  ['Tablets', /\b(ipad|galaxy tab|tablet|tablette|tableta|kindle|kobo|e-?reader|liseuse)/],
  ['Audio', /\b(kopfhorer|cuffie|auricolari|ecouteur|casques?\b|auriculares|headphone|earbuds|earphone|airpods|bose|sennheiser|\bjbl\b|sony wh|sony wf|soundcore|marshall|sonos|lautsprecher|altoparlante|altavoz|enceinte|speaker|soundbar|barra de sonido|barre de son)/],
  ['Cameras', /\b(kamera|fotocamera|appareil photo|camara|spiegelreflex|mirrorless|\bdslr\b|gopro|\bdji\b|action ?cam|objektiv|obiettivo|objectif|objetivo|drohne|\bdrone\b|\bdron\b)/],
  ['TVs', /\b(fernseher|televisore|televiseur|televisor|\btv\b|\boled\b|\bqled\b|smart ?tv|bravia|uhd 4k)/],
  ['Watches', /\b(smartwatch|apple watch|galaxy watch|garmin|fitbit|amazfit|armbanduhr|herrenuhr|damenuhr|orologio|\bmontre|reloj|chronograph|wristwatch|casio|seiko)/],
  ['Networking', /\b(\brouter\b|repeater|mesh wifi|mesh wlan|\bnas\b|access point|netzwerk|rete wifi|switch ethernet|\bwlan\b|wifi 6|powerline)/],

  // ── Kitchen / home ───────────────────────────────────────────────────────
  ['Home & Kitchen', /\b(heissluftfritteuse|friggitrice|friteuse|freidora|air ?fryer|\bmixer\b|frullatore|blender|batidora|wasserkocher|bollitore|hervidor|bouilloire|\bkettle\b|toaster|tostapane|grille-pain|tostadora|mikrowelle|microonde|micro-?onde|microondas|pfannen?|padella|poele|sarten|topfset|messerset|coltelli|couteaux|cuchillos|reiskocher|cuociriso|arrocera|kaffeebohnen|caffe in grani|bettwasche|lenzuola|handtuch|asciugamani|teppich|tappeto|alfombra|\btapis\b|geschirrspuler|lavastoviglie|lavavajillas|lave-vaisselle|waschmaschine|lavatrice|lavadora|lave-linge|kuhlschrank|frigorifero|frigorifico|refrigerateur|dampfreiniger|steam cleaner|pulitore a vapore|limpiador a vapor|buegeleisen|ferro da stiro|plancha de ropa|fer a repasser)/],

  // ── Health / beauty / personal ───────────────────────────────────────────
  ['HealthDevices', /\b(blutdruckmessgerat|misuratore (di )?pressione|tensiometre|tensiometro|blood pressure|fieberthermometer|termometro|thermometre|termometro|thermometer|pulsoximeter|saturimetro|oxymetre|pulsioximetro|blutzucker|glicemia|glucose|glucosa|omron|medisana|withings)/],
  ['Health', /\b(kreatin|creatin|proteinpulver|proteine?( in polvere| en poudre)?|whey|magnesium|magnesio|omega ?3|vitamin|vitamina|vitamine|kollagen|collagen|colageno|supplement|integratore|complemento|nahrungserganzung)/],
  ['Beauty', /\b(parfum|profumo|perfume|cologne|gesichtscreme|crema (viso|facial)|creme visage|skincare|moisturiz|moisturis|\bserum|siero|mascara|lippenstift|rossetto|lipstick|labial|cerave|nivea|la roche|l'?oreal|garnier|makeup|maquillage|trucco|maquillaje|sonnencreme|crema solare|creme solaire|protector solar|sunscreen)/],
  ['PersonalCare', /\b(rasierer|rasierkling|rasoio|rasoir|afeitadora|\bshaver|razor blade|gillette|wilkinson|\bvenus\b|oneblade|bartschneider|regolabarba|tondeuse a barbe|recortadora|beard trimmer|haartrockner|asciugacapelli|seche-?cheveux|secador|hair dryer|glatteisen|piastra (per )?capelli|lisseur|plancha de pelo|straightener|zahnburste|spazzolino|brosse a dents|cepillo de dientes|oral-b)/],

  // ── Fashion / sports / outdoor ───────────────────────────────────────────
  ['Fitness', /\b(yogamatte|tappetino yoga|tapis de yoga|esterilla|yoga mat|\bhantel|manubri|halteres|mancuernas|dumbbell|kettlebell|laufband|tapis roulant|treadmill|heimtrainer|cyclette|velo d'?appartement|bicicleta estatica|massagepistole|pistola massaggio|massage gun|widerstandsband|\bgym\b|fitnessstudio)/],
  ['Sports', /\b(fussball|\bcalcio\b|\bfootball\b|basketball|tennisschlager|racchetta|raquette|raqueta|wanderschuhe|scarpe trekking|chaussures rando|hiking|fahrrad|rennrad|biciclett|\bvelo\b|bicicleta|e-?bike|\bkajak|\bkayak|\bangeln|\bpesca\b|\bpeche\b|\bzelt\b|\btenda\b|\btente\b|camping)/],
  ['Clothing', /\b(t-?shirt|camiseta|maglietta|\bhemd|camicia|chemise|\bkleid|vestito|\brobe\b|vestido|\bjeans|vaqueros|\bhose\b|pantalon|hoodie|sudadera|\bfelpa|\bsweat|\bjacke|giacca|\bveste\b|chaqueta|sneaker|zapatillas|baskets|\bschuhe|\bscarpe|chaussures|zapatos|mutze|cappello|casquette|gorra|sonnenbrille|occhiali da sole|lunettes de soleil|gafas de sol)/],
  ['Outdoor', /\b(\bgrill|barbecue|barbacoa|gartenmobel|mobili da giardino|meubles de jardin|muebles de jardin|rasenmaher|tagliaerba|tondeuse a gazon|cortacesped|gartenschlauch|tubo da giardino|tuyau d'?arrosage|manguera)/],

  // ── Kids / pets / books / office / auto / instruments ────────────────────
  ['Baby', /\b(windeln|pannolini|couches bebe|panales|\bdiaper|kinderwagen|passeggino|poussette|carrito bebe|stroller|kindersitz|seggiolino auto|siege auto|silla de coche|car seat|babyphone|babymonitor|sauglingsnahrung|latte (in polvere|formula)|lait infantile|leche de formula|feuchttucher|salviette|lingettes|toallitas)/],
  ['Pets', /\b(hundefutter|cibo (per )?cani|croquette|pienso|dog food|katzenfutter|cibo (per )?gatti|cat food|katzenstreu|lettiera|litiere|arena (para )?gato|aquarium|acquario|acuario|hundebett|cuccia|\bniche\b|cama para perro)/],
  ['Books', /\b(\broman\b|romanzo|novela|\blibro|\blibri|\blivre|bucher|hardcover|paperback|taschenbuch|textbook|kochbuch|libro di cucina|livre de cuisine|libro de cocina|\bmanga\b|\bcomic|fumetti|bande dessin|horbuch|audiolibro|livre audio|bestseller)/],
  ['Office', /\b(burostuhl|sedia (da )?ufficio|chaise de bureau|silla de oficina|office chair|schreibtisch|scrivania|escritorio|\bdesk\b|kugelschreiber|kulli|penna a sfera|boligrafo|\bstylo|fountain pen|notizbuch|quaderno|cuaderno|\bcahier|\bordner\b|classeur|aktenvernichter|distruggidocumenti|destructeur|destructora|laminator|plastifieuse|beamer|proyector|projecteur)/],
  ['Automotive', /\b(autoreifen|pneumatici|\bpneus\b|neumaticos|car tyre|dashcam|wallbox|ladestation|colonnina (di )?ricarica|borne de recharge|cargador (para )?coche|dachbox|coffre de toit|cofre de techo)/],
  ['Instruments', /\b(klavier|pianoforte|\bpiano\b|gitarre|chitarra|guitare|guitarra|\bguitar|schlagzeug|batteria musicale|\bdrum\b|mikrofon|microfono|microphone|microfono|keyboard (musik|musical)|synthesizer|violine|violino|violon)/],
];

export function inferCategory(title) {
  const t = fold(title);
  if (!t) return null;
  for (const [category, re] of RULES) {
    if (re.test(t)) return category;
  }
  return null;
}

export const INFER_CATEGORY_RULE_COUNT = RULES.length;
