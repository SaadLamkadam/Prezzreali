/**
 * Maps raw Amazon breadcrumb strings (in any EU language) to canonical
 * ProductCategory values used across the UI and catalog.
 *
 * Amazon breadcrumbs vary by marketplace language and change with page
 * redesigns — this is the single source of truth for normalization.
 * Unknown breadcrumbs fall through to null so callers can decide whether
 * to leave the field unset or apply a default.
 */

const CATEGORY_MAP = [
  // ── Air Conditioning ────────────────────────────────────────────────────
  {
    category: 'AirConditioning',
    patterns: [
      'air conditioner', 'air conditioning', 'klimaanlage', 'klimagerät',
      'monosplit', 'multisplit', 'split unit', 'split air',
      'klimaanlage inverter', 'pompe à chaleur', 'condizionatore',
      'aire acondicionado', 'portable ac', 'portable air con',
    ],
  },
  // ── Air Purifiers ────────────────────────────────────────────────────────
  {
    category: 'AirPurifiers',
    patterns: [
      'air purifier', 'air cleaner', 'hepa filter', 'luftreiniger',
      'purificateur d\'air', 'purificateur air', 'purificatore aria',
      'purificador de aire', 'ionizer air', 'air ionizer',
    ],
  },
  // ── Printers ─────────────────────────────────────────────────────────────
  {
    category: 'Printers',
    patterns: [
      'drucker', 'tintenstrahldrucker', 'laserdrucker',
      'imprimante', 'impresora', 'stampante',
      'inkjet printer', 'laser printer', 'all-in-one printer',
      'label printer', 'photo printer', 'deskjet', 'officejet',
      'laserjet', 'pixma', 'ecotank', 'workforce',
    ],
  },
  // ── Power Tools ──────────────────────────────────────────────────────────
  {
    category: 'PowerTools',
    patterns: [
      'power tool', 'cordless drill', 'bohrmaschine', 'akku-bohrmaschine',
      'kreissäge', 'stichsäge', 'schleifer', 'bohrhammer',
      'perceuse', 'visseuse', 'scie circulaire', 'meuleuse',
      'trapano', 'avvitatore', 'smerigliatrice',
      'jigsaw', 'circular saw', 'angle grinder', 'rotary tool',
      'pressure washer', 'hochdruckreiniger', 'karcher',
      'werkzeug', 'outil électrique', 'elettroutensile',
      'bosch professional', 'dewalt', 'makita', 'ryobi', 'dremel',
      'druckwascher',
    ],
  },
  // ── Fitness ──────────────────────────────────────────────────────────────
  {
    category: 'Fitness',
    patterns: [
      'dumbbell', 'kettlebell', 'resistance band', 'pull up bar',
      'hantel', 'kurzhanteln', 'langhantel', 'klimmzugstange',
      'haltères', 'barre de traction', 'manubri', 'sbarra trazioni',
      'treadmill', 'laufband', 'tapis roulant', 'cinta de correr',
      'smart trainer', 'turbo trainer', 'exercise bike',
      'yoga mat', 'yogamatte', 'tapis de yoga',
      'foam roller', 'faszienrolle',
      'dumbbells', 'hanteln', 'fahrradtrainer', 'theragun',
      'massage gun', 'resistance bands', 'fitnessgerät',
    ],
  },
  // ── Electronics ─────────────────────────────────────────────────────────
  {
    category: 'Electronics',
    patterns: [
      'elektronik', 'electronics', 'électronique', 'elettronica', 'electrónica',
      'headphone', 'earphone', 'earbud', 'speaker', 'audio',
      'camera', 'photo', 'kamera', 'fotografie',
      'smartphone', 'handy', 'mobile phone', 'téléphone',
      'tablet', 'e-reader', 'kindle',
      'smart home', 'smarthome', 'home automation',
      'television', 'tv', 'fernseher', 'télévision', 'televisore',
      'networking', 'router', 'wifi',
    ],
  },
  // ── Computers ────────────────────────────────────────────────────────────
  {
    category: 'Computers',
    patterns: [
      'computer', 'laptop', 'notebook', 'pc', 'ordinateur', 'computer e accessori',
      'monitor', 'keyboard', 'tastatur', 'clavier', 'mouse', 'maus',
      'printer', 'drucker', 'imprimante', 'stampante',
      'hard drive', 'ssd', 'usb drive', 'flash drive', 'speicher',
      'webcam', 'microphone', 'mikrofon',
      'software', 'antivirus',
    ],
  },
  // ── Gaming ───────────────────────────────────────────────────────────────
  {
    category: 'Gaming',
    patterns: [
      'video games', 'videogame', 'videogiochi', 'jeux vidéo', 'videojuegos',
      'gaming', 'playstation', 'xbox', 'nintendo', 'switch',
      'game controller', 'gamepad', 'joystick',
      'gaming headset', 'gaming mouse', 'gaming keyboard',
      'gaming chair', 'razer', 'steelseries', 'corsair gaming', 'logitech g',
      'xbox wireless', 'dualSense', 'hyperX', 'secretlab',
    ],
  },
  // ── Home & Kitchen ───────────────────────────────────────────────────────
  {
    category: 'Home & Kitchen',
    patterns: [
      'home & kitchen', 'heim & küche', 'maison & cuisine', 'casa e cucina', 'hogar y cocina',
      'küche', 'kitchen', 'cuisine', 'cucina', 'cocina',
      'cookware', 'kochgeschirr', 'casserole', 'pentola',
      'bedding', 'bettzeug', 'literie', 'biancheria da letto',
      'home décor', 'decoration', 'dekoration', 'déco',
      'lighting', 'beleuchtung', 'éclairage', 'illuminazione',
      'storage', 'organisation', 'aufbewahrung', 'rangement',
      'cleaning', 'reinigung', 'ménage', 'pulizia',
      'garden', 'outdoor', 'garten', 'jardin', 'giardino',
      'coffee maker', 'espresso', 'kaffeemaschine', 'machine à café',
      'air fryer', 'friteuse', 'heißluftfritteuse',
      'vacuum', 'staubsauger', 'aspirateur', 'aspirapolvere',
      'home improvement', 'heimwerken', 'bricolage', 'fai da te', 'bricolaje',
    ],
  },
  // ── Clothing ─────────────────────────────────────────────────────────────
  {
    category: 'Clothing',
    patterns: [
      'clothing', 'fashion', 'bekleidung', 'vêtements', 'abbigliamento', 'ropa',
      'shoes', 'schuhe', 'chaussures', 'scarpe', 'zapatos',
      'bags', 'handtaschen', 'sacs', 'borse', 'bolsos',
      'luggage', 'koffer', 'bagages', 'valigie',
      'accessories', 'zubehör', 'accessoires', 'accessori', 'accesorios',
      'sportswear', 'sportbekleidung', 'vêtements de sport',
      'underwear', 'unterwäsche', 'sous-vêtements', 'biancheria intima',
      'swimwear', 'bademode', 'maillot de bain', 'costume da bagno',
      'hat', 'cap', 'mütze', 'chapeau',
      'sunglasses', 'sonnenbrille', 'lunettes de soleil',
    ],
  },
  // ── Beauty ───────────────────────────────────────────────────────────────
  {
    category: 'Beauty',
    patterns: [
      'beauty', 'schönheit', 'beauté', 'bellezza', 'belleza',
      'skincare', 'hautpflege', 'soin de la peau', 'cura della pelle',
      'makeup', 'make-up', 'cosmetics', 'kosmetik', 'cosmétique', 'cosmetici',
      'hair care', 'haarpflege', 'soin des cheveux', 'cura dei capelli',
      'personal care', 'körperpflege', 'soin personnel',
      'nail', 'nails', 'nagel', 'ongles', 'unghie', 'uñas',
      'shaving', 'rasur', 'rasage', 'rasatura',
      'oral care', 'zahnpflege', 'soin dentaire', 'igiene dentale',
    ],
  },
  // ── Sports ───────────────────────────────────────────────────────────────
  {
    category: 'Sports',
    patterns: [
      'sports', 'sport', 'sports & outdoors', 'sport & freizeit',
      'fitness', 'gym', 'training',
      'cycling', 'fahrrad', 'vélo', 'bicicletta',
      'swimming', 'schwimmen', 'natation', 'nuoto',
      'yoga', 'pilates',
      'running', 'laufen', 'course à pied',
      'hiking', 'wandern', 'randonnée', 'escursionismo',
      'camping', 'zelt', 'tente', 'tenda',
      'tennis', 'badminton', 'football', 'soccer', 'basketball',
    ],
  },
  // ── Health ───────────────────────────────────────────────────────────────
  {
    category: 'Health',
    patterns: [
      'health', 'gesundheit', 'santé', 'salute', 'salud',
      'vitamins', 'vitamine', 'vitamines', 'vitamine',
      'supplements', 'nahrungsergänzung', 'compléments alimentaires',
      'medical', 'medizin', 'médical', 'medico',
      'first aid', 'erste hilfe', 'premiers secours',
      'blood pressure', 'blutdruck', 'pression artérielle',
      'thermometer', 'thermomètre', 'termometro',
      'wellness', 'wohlbefinden', 'bien-être', 'benessere',
      'protein', 'whey', 'creatine', 'pre-workout',
    ],
  },
  // ── Books ────────────────────────────────────────────────────────────────
  {
    category: 'Books',
    patterns: [
      'books', 'bücher', 'livres', 'libri', 'libros',
      'novel', 'roman', 'romanzo',
      'textbook', 'lehrbuch',
      'comic', 'manga', 'graphic novel',
      'calendar', 'kalender', 'calendrier', 'calendario',
      'magazine', 'zeitschrift', 'rivista',
    ],
  },
  // ── Toys ─────────────────────────────────────────────────────────────────
  {
    category: 'Toys',
    patterns: [
      'toys', 'spielzeug', 'jouets', 'giocattoli', 'juguetes',
      'lego', 'playmobil', 'barbie', 'hot wheels',
      'board game', 'brettspiel', 'jeu de société', 'gioco da tavolo',
      'puzzle', 'jigsaw',
      'action figure', 'actionfigur',
      'remote control', 'ferngesteuert', 'télécommandé',
      'educational toy', 'lernspielzeug',
      'craft kit', 'bastelset',
    ],
  },
  // ── Baby ─────────────────────────────────────────────────────────────────
  {
    category: 'Baby',
    patterns: [
      'baby', 'infant', 'kleinkind', 'bébé', 'neonato',
      'nappy', 'diaper', 'windel', 'couche',
      'baby food', 'babynahrung', 'aliments bébé',
      'baby monitor', 'babyphone',
      'baby bottle', 'babyflasche', 'biberon',
      'stroller', 'buggy', 'kinderwagen', 'poussette', 'passeggino',
      'car seat', 'kindersitz', 'siège auto',
      'baby clothing', 'babykleidung', 'vêtements bébé',
      'pram', 'high chair', 'hochstuhl', 'bugaboo', 'uppababy',
      'cybex', 'babyzen', 'stokke',
    ],
  },
  // ── Pets ─────────────────────────────────────────────────────────────────
  {
    category: 'Pets',
    patterns: [
      'pet', 'pets', 'haustier', 'animaux', 'animali', 'mascotas',
      'dog', 'cat', 'hund', 'katze', 'chien', 'chat', 'cane', 'gatto',
      'pet food', 'tierfutter', 'nourriture pour animaux',
      'pet toys', 'spielzeug für haustiere',
      'aquarium', 'fish tank',
      'bird', 'hamster', 'rabbit',
      'gps dog tracker', 'hundetracker', 'dog camera', 'automatic feeder',
      'robot litter box', 'katzentoilette', 'pet water fountain',
      'tiertracker', 'tractive',
    ],
  },
  // ── Watches ──────────────────────────────────────────────────────────────
  {
    category: 'Watches',
    patterns: [
      'watches', 'uhren', 'montres', 'orologi', 'relojes',
      'smartwatch', 'fitness tracker', 'activity tracker',
      'jewellery', 'jewelry', 'schmuck', 'bijoux', 'gioielli', 'joyería',
    ],
  },
  // ── Coffee Machines ───────────────────────────────────────────────────────
  {
    category: 'CoffeeMachines',
    patterns: [
      'kaffeevollautomat', 'kaffeemaschine', 'espresso machine', 'nespresso',
      'coffee maker', 'vollautomat', 'barista', 'siebträger',
      'macchina caffè', 'machine à café', 'cafetera', 'kaffepad',
      'de longhi magnifica', 'jura', 'melitta', 'krups evidence',
      'sage barista', 'lavazza',
    ],
  },
  // ── Vacuums ────────────────────────────────────────────────────────────────
  {
    category: 'Vacuums',
    patterns: [
      'staubsauger', 'vacuum cleaner', 'robot vacuum', 'roborock', 'roomba',
      'saugroboter', 'aspirateur', 'aspirapolvere', 'aspiradora',
      'cordless vacuum', 'dreame', 'ecovacs', 'tineco', 'eufy robovac',
      'miele complete',
    ],
  },
  // ── Smart Home ─────────────────────────────────────────────────────────────
  {
    category: 'SmartHome',
    patterns: [
      'smart home', 'philips hue', 'sonos', 'ring doorbell',
      'smart thermostat', 'smart plug', 'smarthome', 'maison connectée',
      'domotique', 'smart lighting', 'zigbee', 'z-wave', 'matter protocol',
      'tado', 'netatmo', 'arlo pro', 'google nest',
    ],
  },
  // ── Audio ─────────────────────────────────────────────────────────────────
  {
    category: 'Audio',
    patterns: [
      'headphones', 'kopfhörer', 'écouteurs', 'cuffie', 'auriculares',
      'earbuds', 'wireless headphones', 'soundbar', 'bluetooth speaker',
      'casque audio', 'sennheiser', 'jabra', 'sony wh', 'bose quietcomfort',
      'marshall major', 'beyerdynamic',
    ],
  },
  // ── Cameras ───────────────────────────────────────────────────────────────
  {
    category: 'Cameras',
    patterns: [
      'mirrorless', 'dslr', 'action camera', 'drone', 'gopro', 'dji',
      'objektiv', 'lente', 'objectif', 'sigma', 'tamron', 'insta360',
      'appareil photo', 'fotocamera', 'cámara',
    ],
  },
  // ── Tablets ───────────────────────────────────────────────────────────────
  {
    category: 'Tablets',
    patterns: [
      'ipad alternative', 'e-reader', 'e-ink', 'kobo', 'tolino',
      'ebook reader', 'lesegerät', 'boox', 'onyx', 'huawei matepad',
    ],
  },
  // ── Networking ────────────────────────────────────────────────────────────
  {
    category: 'Networking',
    patterns: [
      'mesh wifi', 'netzwerk', 'nas', 'serveur', 'network storage',
      'deco', 'orbi', 'synology', 'qnap', 'access point',
      'wlan repeater', 'wifi 6e', 'ubiquiti', 'tp-link deco',
    ],
  },
  // ── Personal Care ─────────────────────────────────────────────────────────
  {
    category: 'PersonalCare',
    patterns: [
      'rasierer', 'electric shaver', 'beard trimmer', 'rasoir électrique',
      'rasoio', 'afeitadora', 'hair dryer', 'dyson airwrap', 'ghd',
      'babyliss', 'epilator', 'epiliergerät', 'bügeleisen', 'steam iron',
      'lisseur', 'braun series',
    ],
  },
  // ── Outdoor ───────────────────────────────────────────────────────────────
  {
    category: 'Outdoor',
    patterns: [
      'barbecue', 'grill', 'weber', 'traeger', 'kayak', 'kayak gonflable',
      'piscine', 'swimming pool', 'inflatable pool', 'snorkel', 'plongée',
      'tauchermaske', 'fishing rod', 'angelrute', 'shimano', 'daiwa',
    ],
  },
  // ── Instruments ───────────────────────────────────────────────────────────
  {
    category: 'Instruments',
    patterns: [
      'gitarre', 'guitar', 'piano', 'klavier', 'drum', 'schlagzeug',
      'keyboard instrument', 'synthesizer', 'bass guitar', 'microphone',
      'audio interface', 'focusrite', 'shure sm', 'roland fp', 'yamaha p-',
    ],
  },
  // ── Automotive ────────────────────────────────────────────────────────────
  {
    category: 'Automotive',
    patterns: [
      'dashcam', 'dash cam', 'rearview camera', 'obd scanner', 'car charger',
      'kfz', 'voiture', 'auto zubehör', 'tyre inflator', 'luftpumpe',
      'viofo', 'blackvue', 'garmin dash',
    ],
  },
  // ── Monitors ──────────────────────────────────────────────────────────────
  {
    category: 'Monitors',
    patterns: [
      'bildschirm', 'écran', 'schermo', 'pantalla', 'ultrawide',
      '4k display', 'gaming monitor', 'dell ultrasharp', 'lg 27',
      'samsung odyssey', 'benq',
    ],
  },
  // ── Kitchen Appliances ────────────────────────────────────────────────────
  {
    category: 'Kitchen',
    patterns: [
      'thermomix', 'vitamix', 'kitchenaid', 'ninja creami', 'magimix',
      'smeg', 'instant pot', 'anova sous vide', 'food processor',
      'küchenmaschine', 'robot cuisine',
    ],
  },
  // ── Health Devices ────────────────────────────────────────────────────────
  {
    category: 'HealthDevices',
    patterns: [
      'blood pressure monitor', 'blutdruckmessgerät', 'tensiomètre',
      'misuratore di pressione', 'tensiómetro', 'nebuliser', 'tens machine',
      'pulse oximeter', 'omron', 'beurer', 'medisana', 'withings body',
    ],
  },
  // ── Smart Watches ─────────────────────────────────────────────────────────
  {
    category: 'Watches',
    patterns: [
      'montre connectée', 'orologio intelligente', 'reloj inteligente',
      'garmin', 'polar watch', 'suunto', 'amazfit', 'sport watch',
      'fossil gen', 'huawei watch', 'withings scanwatch',
    ],
  },
  // ── Office ───────────────────────────────────────────────────────────────
  {
    category: 'Office',
    patterns: [
      'office', 'büro', 'bureau', 'ufficio', 'oficina',
      'stationery', 'schreibwaren', 'papeterie', 'cancelleria', 'papelería',
      'pen', 'pencil', 'stift', 'stylo', 'penna',
      'notebook', 'notizbuch', 'carnet', 'quaderno',
      'desk', 'schreibtisch', 'bureau de travail', 'scrivania',
      'calculator', 'taschenrechner', 'calculatrice', 'calcolatrice',
      'filing', 'ablage', 'classeur', 'raccoglitore',
      'printer ink', 'toner', 'druckerpatrone', 'cartouche',
    ],
  },
];

/**
 * Normalise a raw Amazon breadcrumb (or any free-text category string) into
 * one of the canonical ProductCategory values. Returns null when no rule
 * matches so callers can decide the fallback.
 *
 * @param {string|null|undefined} raw
 * @returns {string|null}
 */
export function normalizeAmazonCategory(raw) {
  if (!raw) return null;
  const q = raw.toLowerCase();
  for (const { category, patterns } of CATEGORY_MAP) {
    if (patterns.some((p) => q.includes(p))) return category;
  }
  return null;
}
