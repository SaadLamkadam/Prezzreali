/**
 * Catalog query seeds — search terms used by seed-category-queries.js
 * to discover ASINs for Malta's highest price-gap categories.
 *
 * Each entry: { query, category, priority }
 *   priority: 1 = run first (highest Malta gap), 2 = medium, 3 = low
 *
 * Malta-shipping filter (p_85:430580031) is applied automatically
 * by searchMarketplace — no need to add it here.
 */

export const CATALOG_QUERY_SEEDS = Object.freeze([

  // ── TIER 1: Coffee machines ──
  { query: 'De Longhi Magnifica Evo',           category: 'CoffeeMachines', priority: 1 },
  { query: 'Jura E8 kaffeevollautomat',          category: 'CoffeeMachines', priority: 1 },
  { query: 'Philips 3200 series kaffeevollautomat', category: 'CoffeeMachines', priority: 1 },
  { query: 'Krups Evidence coffee machine',      category: 'CoffeeMachines', priority: 1 },
  { query: 'Melitta Barista TS Smart',           category: 'CoffeeMachines', priority: 1 },
  { query: 'Siemens EQ900 kaffeevollautomat',    category: 'CoffeeMachines', priority: 1 },
  { query: 'WMF Perfection 890L',                category: 'CoffeeMachines', priority: 1 },
  { query: 'Gaggia Classic Pro espresso',        category: 'CoffeeMachines', priority: 1 },
  { query: 'Nespresso Vertuo Next',              category: 'CoffeeMachines', priority: 1 },
  { query: 'Lavazza Desea coffee machine',       category: 'CoffeeMachines', priority: 1 },
  { query: 'Sage Barista Express espresso',      category: 'CoffeeMachines', priority: 1 },
  { query: 'De Longhi La Specialista',           category: 'CoffeeMachines', priority: 1 },
  { query: 'Bosch TIS30521RW kaffeevollautomat', category: 'CoffeeMachines', priority: 1 },

  // ── TIER 1: Vacuum cleaners & robot vacuums ──
  { query: 'iRobot Roomba combo j9',             category: 'Vacuums', priority: 1 },
  { query: 'Roborock S8 Pro Ultra',              category: 'Vacuums', priority: 1 },
  { query: 'Dreame L20 Ultra robot vacuum',      category: 'Vacuums', priority: 1 },
  { query: 'Ecovacs Deebot T30 Pro',             category: 'Vacuums', priority: 1 },
  { query: 'Shark IQ robot vacuum',              category: 'Vacuums', priority: 1 },
  { query: 'Tineco Floor One S7 Pro',            category: 'Vacuums', priority: 1 },
  { query: 'Eufy RoboVac X10 Pro',               category: 'Vacuums', priority: 1 },
  { query: 'Miele Complete C3 vacuum',           category: 'Vacuums', priority: 1 },
  { query: 'Dyson V15 Detect cordless',          category: 'Vacuums', priority: 1 },
  { query: 'Xiaomi robot vacuum mop',            category: 'Vacuums', priority: 1 },
  { query: 'Bissell SpinWave robot',             category: 'Vacuums', priority: 1 },
  { query: 'robot vacuum mop combo',             category: 'Vacuums', priority: 1 },

  // ── TIER 1: Smart home ──
  { query: 'Philips Hue starter kit',            category: 'SmartHome', priority: 1 },
  { query: 'Sonos Era 100 speaker',              category: 'SmartHome', priority: 1 },
  { query: 'Ring Video Doorbell Pro',            category: 'SmartHome', priority: 1 },
  { query: 'Arlo Pro 4 camera',                  category: 'SmartHome', priority: 1 },
  { query: 'Google Nest Hub smart display',      category: 'SmartHome', priority: 1 },
  { query: 'TP-Link Tapo C200 camera',           category: 'SmartHome', priority: 1 },
  { query: 'Ikea Tradfri smart lighting',        category: 'SmartHome', priority: 1 },
  { query: 'Shelly Plus 1 smart relay',          category: 'SmartHome', priority: 1 },
  { query: 'Eve Energy smart plug',              category: 'SmartHome', priority: 1 },
  { query: 'Tado smart thermostat',              category: 'SmartHome', priority: 1 },
  { query: 'Netatmo weather station',            category: 'SmartHome', priority: 1 },
  { query: 'Amazon Echo Dot 5th gen',            category: 'SmartHome', priority: 1 },

  // ── TIER 1: Gaming peripherals ──
  { query: 'Razer BlackShark V2 Pro headset',    category: 'Gaming', priority: 1 },
  { query: 'SteelSeries Arctis Nova Pro',        category: 'Gaming', priority: 1 },
  { query: 'Logitech G Pro X Superlight',        category: 'Gaming', priority: 1 },
  { query: 'HyperX Cloud Alpha Wireless',        category: 'Gaming', priority: 1 },
  { query: 'Corsair K95 RGB keyboard',           category: 'Gaming', priority: 1 },
  { query: 'ASUS ROG Strix gaming chair',        category: 'Gaming', priority: 1 },
  { query: 'Xbox Wireless Controller',           category: 'Gaming', priority: 1 },
  { query: 'PS5 DualSense controller',           category: 'Gaming', priority: 1 },
  { query: 'Nintendo Switch Pro Controller',     category: 'Gaming', priority: 1 },
  { query: 'Secretlab Titan gaming chair',       category: 'Gaming', priority: 1 },
  { query: 'gaming headset 7.1 surround',        category: 'Gaming', priority: 1 },
  { query: 'mechanical gaming keyboard',         category: 'Gaming', priority: 1 },

  // ── TIER 1: Headphones & audio ──
  { query: 'Sony WH-1000XM5 headphones',        category: 'Audio', priority: 1 },
  { query: 'Bose QuietComfort 45',               category: 'Audio', priority: 1 },
  { query: 'Jabra Evolve2 85',                   category: 'Audio', priority: 1 },
  { query: 'Sennheiser Momentum 4 Wireless',     category: 'Audio', priority: 1 },
  { query: 'Anker Soundcore Liberty 4 Pro',      category: 'Audio', priority: 1 },
  { query: 'JBL Tour One M2',                    category: 'Audio', priority: 1 },
  { query: 'Marshall Major V headphones',        category: 'Audio', priority: 1 },
  { query: 'Bang Olufsen Beoplay H95',           category: 'Audio', priority: 1 },
  { query: 'Beyerdynamic DT 990 Pro',            category: 'Audio', priority: 1 },
  { query: 'Shure AONIC 50 Gen 2',               category: 'Audio', priority: 1 },

  // ── TIER 1: Smartwatches ──
  { query: 'Garmin Fenix 7 Pro',                 category: 'Watches', priority: 1 },
  { query: 'Garmin Forerunner 965',              category: 'Watches', priority: 1 },
  { query: 'Polar Vantage V3',                   category: 'Watches', priority: 1 },
  { query: 'Suunto Race GPS watch',              category: 'Watches', priority: 1 },
  { query: 'Amazfit GTR 4 smartwatch',           category: 'Watches', priority: 1 },
  { query: 'Samsung Galaxy Watch 6 Classic',     category: 'Watches', priority: 1 },
  { query: 'Huawei Watch GT 4',                  category: 'Watches', priority: 1 },
  { query: 'Withings ScanWatch 2',               category: 'Watches', priority: 1 },
  { query: 'Fossil Gen 6 smartwatch',            category: 'Watches', priority: 1 },
  { query: 'Casio G-Shock GBD-H2000',            category: 'Watches', priority: 1 },

  // ── TIER 1: Air conditioners ──
  { query: 'portable air conditioner',           category: 'AirConditioning', priority: 1 },
  { query: 'Daikin Klimaanlage split',           category: 'AirConditioning', priority: 1 },
  { query: 'Mitsubishi split unit air',          category: 'AirConditioning', priority: 1 },
  { query: 'Midea air conditioner',              category: 'AirConditioning', priority: 1 },
  { query: 'De Longhi Pinguino PACEL98',         category: 'AirConditioning', priority: 1 },
  { query: 'LG dual cool air conditioner',       category: 'AirConditioning', priority: 1 },
  { query: 'Haier klimaanlage monosplit',        category: 'AirConditioning', priority: 1 },
  { query: 'inverter air conditioner 12000 BTU', category: 'AirConditioning', priority: 1 },
  { query: 'air conditioner heat pump',          category: 'AirConditioning', priority: 1 },

  // ── TIER 1: Air purifiers ──
  { query: 'Dyson Purifier Cool',                category: 'AirPurifiers', priority: 1 },
  { query: 'Xiaomi Smart Air Purifier 4 Pro',    category: 'AirPurifiers', priority: 1 },
  { query: 'Philips air purifier series 3000i',  category: 'AirPurifiers', priority: 1 },
  { query: 'Levoit Core 600S air purifier',      category: 'AirPurifiers', priority: 1 },
  { query: 'Blueair Blue Pure 311i Max',         category: 'AirPurifiers', priority: 1 },
  { query: 'Coway Airmega 300',                  category: 'AirPurifiers', priority: 1 },
  { query: 'Winix 5500-2 air purifier',          category: 'AirPurifiers', priority: 1 },
  { query: 'HEPA air purifier large room',       category: 'AirPurifiers', priority: 1 },

  // ── TIER 1: Printers ──
  { query: 'HP DeskJet 4122e printer',           category: 'Printers', priority: 1 },
  { query: 'Canon PIXMA TR8650a',                category: 'Printers', priority: 1 },
  { query: 'Epson EcoTank ET-4850',              category: 'Printers', priority: 1 },
  { query: 'Brother MFC-L2827DWXL laser',        category: 'Printers', priority: 1 },
  { query: 'HP LaserJet Pro 4002dn',             category: 'Printers', priority: 1 },
  { query: 'Epson WorkForce WF-7840',            category: 'Printers', priority: 1 },
  { query: 'HP OfficeJet Pro 9015e',             category: 'Printers', priority: 1 },
  { query: 'Canon MAXIFY GX6050',                category: 'Printers', priority: 1 },
  { query: 'Dymo LabelWriter 550',               category: 'Printers', priority: 1 },
  { query: 'Canon SELPHY CP1500 photo printer',  category: 'Printers', priority: 1 },

  // ── TIER 1: Smartphones ──
  { query: 'Xiaomi 14 Ultra smartphone',         category: 'Smartphones', priority: 1 },
  { query: 'Xiaomi 13T Pro',                     category: 'Smartphones', priority: 1 },
  { query: 'Xiaomi Redmi Note 13 Pro',           category: 'Smartphones', priority: 1 },
  { query: 'Xiaomi Poco X6 Pro',                 category: 'Smartphones', priority: 1 },
  { query: 'OnePlus 12 smartphone',              category: 'Smartphones', priority: 1 },
  { query: 'OnePlus Nord 4 CE',                  category: 'Smartphones', priority: 1 },
  { query: 'Motorola Edge 50 Ultra',             category: 'Smartphones', priority: 1 },
  { query: 'Motorola Moto G85',                  category: 'Smartphones', priority: 1 },
  { query: 'Nothing Phone 2a smartphone',        category: 'Smartphones', priority: 1 },
  { query: 'Fairphone 5 smartphone',             category: 'Smartphones', priority: 1 },
  { query: 'OPPO Reno 12 Pro',                   category: 'Smartphones', priority: 1 },
  { query: 'Google Pixel 9 Pro',                 category: 'Smartphones', priority: 1 },
  { query: 'Sony Xperia 1 VI',                   category: 'Smartphones', priority: 1 },
  { query: 'Honor Magic6 Pro',                   category: 'Smartphones', priority: 1 },
  { query: 'Asus Zenfone 11 Ultra',              category: 'Smartphones', priority: 1 },
  { query: 'Nokia G42 5G',                       category: 'Smartphones', priority: 1 },

  // ── TIER 1: Laptops ──
  { query: 'Lenovo ThinkPad E16 Gen 2',          category: 'Laptops', priority: 1 },
  { query: 'Lenovo IdeaPad Flex 5',              category: 'Laptops', priority: 1 },
  { query: 'ASUS Zenbook 14 OLED',               category: 'Laptops', priority: 1 },
  { query: 'ASUS ROG Zephyrus G16',              category: 'Laptops', priority: 1 },
  { query: 'Acer Swift 14 AI',                   category: 'Laptops', priority: 1 },
  { query: 'Acer Aspire 5 laptop',               category: 'Laptops', priority: 1 },
  { query: 'HP Envy x360 laptop',                category: 'Laptops', priority: 1 },
  { query: 'Dell Inspiron 16 Plus',              category: 'Laptops', priority: 1 },
  { query: 'Microsoft Surface Laptop 6',         category: 'Laptops', priority: 1 },
  { query: 'Samsung Galaxy Book4 Pro',           category: 'Laptops', priority: 1 },
  { query: 'LG Gram 17 2024',                    category: 'Laptops', priority: 1 },
  { query: 'Razer Blade 15 laptop',              category: 'Laptops', priority: 1 },
  { query: 'Chromebook 15 inch',                 category: 'Laptops', priority: 1 },

  // ── TIER 2: Health & medical ──
  { query: 'Omron M7 Intelli IT blood pressure', category: 'HealthDevices', priority: 2 },
  { query: 'Beurer BM 85 blood pressure',        category: 'HealthDevices', priority: 2 },
  { query: 'Medisana BU 535 connect',            category: 'HealthDevices', priority: 2 },
  { query: 'Withings Body Cardio scale',         category: 'HealthDevices', priority: 2 },
  { query: 'Braun ThermoScan 7 thermometer',     category: 'HealthDevices', priority: 2 },
  { query: 'Compex SP 8.0 muscle stimulator',    category: 'HealthDevices', priority: 2 },
  { query: 'TENS EMS machine pain relief',       category: 'HealthDevices', priority: 2 },
  { query: 'pulse oximeter fingertip',           category: 'HealthDevices', priority: 2 },
  { query: 'Beurer nebuliser inhaler',           category: 'HealthDevices', priority: 2 },
  { query: 'Withings ScanWatch 2 health',        category: 'HealthDevices', priority: 2 },

  // ── TIER 2: Cameras & photography ──
  { query: 'Sony Alpha ZV-E10 II mirrorless',    category: 'Cameras', priority: 2 },
  { query: 'Canon EOS R8 mirrorless camera',     category: 'Cameras', priority: 2 },
  { query: 'Fujifilm X-T50 camera',              category: 'Cameras', priority: 2 },
  { query: 'Nikon Z50 II camera',                category: 'Cameras', priority: 2 },
  { query: 'DJI Mini 4 Pro drone',               category: 'Cameras', priority: 2 },
  { query: 'GoPro Hero 13 action camera',        category: 'Cameras', priority: 2 },
  { query: 'Insta360 X4',                        category: 'Cameras', priority: 2 },
  { query: 'Sigma 35mm f/1.4 DG DN lens',        category: 'Cameras', priority: 2 },
  { query: 'Tamron 28-75mm f/2.8 lens',          category: 'Cameras', priority: 2 },
  { query: 'Godox V860III speedlite flash',      category: 'Cameras', priority: 2 },
  { query: 'camera tripod professional',         category: 'Cameras', priority: 2 },

  // ── TIER 2: Tablets & e-readers ──
  { query: 'Samsung Galaxy Tab S9 FE',           category: 'Tablets', priority: 2 },
  { query: 'Lenovo Tab P12 Pro',                 category: 'Tablets', priority: 2 },
  { query: 'Xiaomi Pad 6S Pro',                  category: 'Tablets', priority: 2 },
  { query: 'Amazon Kindle Scribe',               category: 'Tablets', priority: 2 },
  { query: 'Kobo Elipsa 2E e-reader',            category: 'Tablets', priority: 2 },
  { query: 'Onyx Boox Tab Ultra C',              category: 'Tablets', priority: 2 },
  { query: 'Huawei MatePad Pro 13.2',            category: 'Tablets', priority: 2 },

  // ── TIER 2: Networking & storage ──
  { query: 'TP-Link Deco XE75 Pro mesh',         category: 'Networking', priority: 2 },
  { query: 'Netgear Orbi RBK963S WiFi 6E',       category: 'Networking', priority: 2 },
  { query: 'Synology DS923 Plus NAS',            category: 'Networking', priority: 2 },
  { query: 'WD Red Plus 8TB NAS drive',          category: 'Networking', priority: 2 },
  { query: 'Samsung 990 Pro SSD 2TB',            category: 'Networking', priority: 2 },
  { query: 'Ubiquiti UniFi U6 Pro access point', category: 'Networking', priority: 2 },
  { query: 'Crucial MX500 2TB SSD',              category: 'Networking', priority: 2 },

  // ── TIER 2: Monitors ──
  { query: 'LG 27 inch 4K UltraFine monitor',   category: 'Monitors', priority: 2 },
  { query: 'Dell UltraSharp U2723QE',            category: 'Monitors', priority: 2 },
  { query: 'ASUS ProArt PA279CRV monitor',       category: 'Monitors', priority: 2 },
  { query: 'Samsung Odyssey G7 gaming monitor',  category: 'Monitors', priority: 2 },
  { query: 'BenQ PD2725U designer monitor',      category: 'Monitors', priority: 2 },
  { query: 'LG 34 inch ultrawide monitor',       category: 'Monitors', priority: 2 },
  { query: 'MSI MAG274QRF gaming monitor',       category: 'Monitors', priority: 2 },

  // ── TIER 2: Personal care & grooming ──
  { query: 'Dyson Airwrap Multi-Styler',         category: 'PersonalCare', priority: 2 },
  { query: 'GHD Platinum Plus straightener',     category: 'PersonalCare', priority: 2 },
  { query: 'Philips Series 9000 shaver',         category: 'PersonalCare', priority: 2 },
  { query: 'Braun Series 9 Pro Plus',            category: 'PersonalCare', priority: 2 },
  { query: 'Panasonic Arc6 ES-LS9A shaver',      category: 'PersonalCare', priority: 2 },
  { query: 'Andis Master cordless clippers',     category: 'PersonalCare', priority: 2 },
  { query: 'Wahl Professional 5 Star',           category: 'PersonalCare', priority: 2 },
  { query: 'Rowenta Perfect Steam iron',         category: 'PersonalCare', priority: 2 },
  { query: 'Tefal Pro Express Ultimate',         category: 'PersonalCare', priority: 2 },

  // ── TIER 2: Outdoor & marine ──
  { query: 'Weber Spirit II E-310 barbecue',     category: 'Outdoor', priority: 2 },
  { query: 'Traeger Pro 575 pellet grill',       category: 'Outdoor', priority: 2 },
  { query: 'Intex inflatable kayak',             category: 'Outdoor', priority: 2 },
  { query: 'Bestway inflatable pool',            category: 'Outdoor', priority: 2 },
  { query: 'Cressi snorkelling set mask fins',   category: 'Outdoor', priority: 2 },
  { query: 'Mares Puck Pro diving computer',     category: 'Outdoor', priority: 2 },
  { query: 'Shimano Stradic 4000 fishing reel',  category: 'Outdoor', priority: 2 },
  { query: 'Daiwa Ninja spinning rod',           category: 'Outdoor', priority: 2 },
  { query: 'Jackery Explorer power station',     category: 'Outdoor', priority: 2 },
  { query: 'Coleman camping chair',              category: 'Outdoor', priority: 2 },
  { query: 'outdoor projector portable',         category: 'Outdoor', priority: 2 },

  // ── TIER 2: Toys & LEGO ──
  { query: 'LEGO Technic 42171',                 category: 'Toys', priority: 2 },
  { query: 'LEGO City Police Station 60316',     category: 'Toys', priority: 2 },
  { query: 'LEGO Harry Potter Hogwarts',         category: 'Toys', priority: 2 },
  { query: 'LEGO Creator Expert',                category: 'Toys', priority: 2 },
  { query: 'Playmobil City Action',              category: 'Toys', priority: 2 },
  { query: 'Hasbro Monopoly board game',         category: 'Toys', priority: 2 },
  { query: 'Ravensburger 1000 piece puzzle',     category: 'Toys', priority: 2 },
  { query: 'Schleich horse farm set',            category: 'Toys', priority: 2 },
  { query: 'Vtech Toot-Toot Drivers',            category: 'Toys', priority: 2 },
  { query: 'Mattel Hot Wheels track set',        category: 'Toys', priority: 2 },

  // ── TIER 2: Kitchen appliances ──
  { query: 'Thermomix TM6',                      category: 'Kitchen', priority: 2 },
  { query: 'Vitamix A3500 blender',              category: 'Kitchen', priority: 2 },
  { query: 'KitchenAid Artisan mixer',           category: 'Kitchen', priority: 2 },
  { query: 'Ninja Creami ice cream maker',       category: 'Kitchen', priority: 2 },
  { query: 'Magimix Cook Expert food processor', category: 'Kitchen', priority: 2 },
  { query: 'Smeg TSF01 toaster',                 category: 'Kitchen', priority: 2 },
  { query: 'Instant Pot Duo Crisp air fryer',    category: 'Kitchen', priority: 2 },
  { query: 'Anova Culinary Sous Vide',           category: 'Kitchen', priority: 2 },

  // ── TIER 2: Power tools & DIY ──
  { query: 'Bosch Professional GSB 18V-55',      category: 'PowerTools', priority: 2 },
  { query: 'DeWalt DCD999 drill',                category: 'PowerTools', priority: 2 },
  { query: 'Makita DHP487 cordless drill',       category: 'PowerTools', priority: 2 },
  { query: 'Ryobi ONE Plus 18V starter kit',     category: 'PowerTools', priority: 2 },
  { query: 'Karcher K7 pressure washer',         category: 'PowerTools', priority: 2 },
  { query: 'Dremel 4250 rotary tool',            category: 'PowerTools', priority: 2 },
  { query: 'Bosch Professional jigsaw',          category: 'PowerTools', priority: 2 },

  // ── TIER 3: Musical instruments ──
  { query: 'Yamaha P-145 digital piano',         category: 'Instruments', priority: 3 },
  { query: 'Roland FP-30X digital piano',        category: 'Instruments', priority: 3 },
  { query: 'Casio CT-X700 keyboard',             category: 'Instruments', priority: 3 },
  { query: 'Fender Player Stratocaster',         category: 'Instruments', priority: 3 },
  { query: 'Ibanez GSRM20 bass guitar',          category: 'Instruments', priority: 3 },
  { query: 'Shure SM58 microphone',              category: 'Instruments', priority: 3 },
  { query: 'Focusrite Scarlett Solo audio',      category: 'Instruments', priority: 3 },
  { query: 'Boss DS-1 guitar pedal',             category: 'Instruments', priority: 3 },
  { query: 'Roland TD-17KVX drum kit',           category: 'Instruments', priority: 3 },
  { query: 'guitar amplifier practice',          category: 'Instruments', priority: 3 },

  // ── TIER 3: Automotive ──
  { query: 'Viofo A229 Pro dashcam',             category: 'Automotive', priority: 3 },
  { query: 'BlackVue DR970X-2CH dashcam',        category: 'Automotive', priority: 3 },
  { query: 'Garmin Dash Cam 67W',                category: 'Automotive', priority: 3 },
  { query: 'Autel MaxiSys MS906 Pro OBD',        category: 'Automotive', priority: 3 },
  { query: 'portable tyre inflator',             category: 'Automotive', priority: 3 },
  { query: 'Meguiars Ultimate Compound',         category: 'Automotive', priority: 3 },
  { query: 'car jump starter portable',          category: 'Automotive', priority: 3 },
  { query: 'MagSafe car phone mount',            category: 'Automotive', priority: 3 },

  // ── TIER 3: Baby & child ──
  { query: 'Bugaboo Fox 5 pram',                 category: 'Baby', priority: 3 },
  { query: 'UPPAbaby Vista V3 stroller',         category: 'Baby', priority: 3 },
  { query: 'Cybex Sirona T car seat',            category: 'Baby', priority: 3 },
  { query: 'Babyzen YOYO2 stroller',             category: 'Baby', priority: 3 },
  { query: 'Stokke Tripp Trapp high chair',      category: 'Baby', priority: 3 },
  { query: 'Nanit Pro baby monitor camera',      category: 'Baby', priority: 3 },

  // ── TIER 3: Fitness equipment ──
  { query: 'Bowflex SelectTech 552 dumbbells',   category: 'Fitness', priority: 3 },
  { query: 'Wahoo KICKR Smart trainer',          category: 'Fitness', priority: 3 },
  { query: 'NordicTrack T Series treadmill',     category: 'Fitness', priority: 3 },
  { query: 'Garmin Forerunner 265 watch',        category: 'Fitness', priority: 3 },
  { query: 'Theragun Pro massage gun',           category: 'Fitness', priority: 3 },
  { query: 'resistance bands heavy duty',        category: 'Fitness', priority: 3 },
  { query: 'pull up bar doorframe',              category: 'Fitness', priority: 3 },

  // ── TIER 3: Pets ──
  { query: 'Tractive GPS 4 dog tracker',         category: 'Pets', priority: 3 },
  { query: 'Furbo 360 dog camera',               category: 'Pets', priority: 3 },
  { query: 'Petlibro automatic feeder',          category: 'Pets', priority: 3 },
  { query: 'Catlink Scooper robot litter box',   category: 'Pets', priority: 3 },
  { query: 'pet water fountain stainless',       category: 'Pets', priority: 3 },
  { query: 'GPS dog collar tracking',            category: 'Pets', priority: 3 },

  // ── 2024-2025 flagship product queries (high-demand search terms) ─────
  // Smartphones
  { query: 'iPhone 16 Pro',                      category: 'Smartphones', priority: 1 },
  { query: 'iPhone 16 Pro Max',                  category: 'Smartphones', priority: 1 },
  { query: 'iPhone 16',                          category: 'Smartphones', priority: 1 },
  { query: 'iPhone 16 Plus',                     category: 'Smartphones', priority: 1 },
  { query: 'Samsung Galaxy S25',                 category: 'Smartphones', priority: 1 },
  { query: 'Samsung Galaxy S25 Ultra',           category: 'Smartphones', priority: 1 },
  { query: 'Samsung Galaxy S25+',                category: 'Smartphones', priority: 1 },
  { query: 'Google Pixel 9',                     category: 'Smartphones', priority: 1 },
  { query: 'Google Pixel 9 Pro',                 category: 'Smartphones', priority: 1 },
  { query: 'OnePlus 13',                         category: 'Smartphones', priority: 2 },

  // Laptops
  { query: 'MacBook Air M4',                     category: 'Laptops', priority: 1 },
  { query: 'MacBook Air M4 15',                  category: 'Laptops', priority: 1 },
  { query: 'MacBook Pro M4',                     category: 'Laptops', priority: 1 },
  { query: 'MacBook Pro M4 Pro',                 category: 'Laptops', priority: 1 },

  // Tablets
  { query: 'iPad Pro M4',                        category: 'Tablets', priority: 1 },
  { query: 'iPad Air M3',                        category: 'Tablets', priority: 1 },
  { query: 'iPad mini A17 Pro',                  category: 'Tablets', priority: 1 },
  { query: 'Samsung Galaxy Tab S10',             category: 'Tablets', priority: 1 },
  { query: 'Samsung Galaxy Tab S10+',            category: 'Tablets', priority: 1 },
  { query: 'Samsung Galaxy Tab S10 Ultra',       category: 'Tablets', priority: 1 },

  // Wearables
  { query: 'Apple Watch Series 10',              category: 'Wearables', priority: 1 },
  { query: 'Apple Watch Ultra 2',                category: 'Wearables', priority: 1 },
  { query: 'Samsung Galaxy Watch 7',             category: 'Wearables', priority: 1 },
  { query: 'AirPods 4',                          category: 'Audio', priority: 1 },
  { query: 'Samsung Galaxy Buds 3 Pro',          category: 'Audio', priority: 2 },

  // Gaming
  { query: 'PS5 Pro',                            category: 'Gaming', priority: 1 },
  { query: 'Nintendo Switch 2',                  category: 'Gaming', priority: 1 },
  { query: 'Meta Quest 3S',                      category: 'Gaming', priority: 1 },

  // TVs
  { query: 'LG OLED C4',                         category: 'TVs', priority: 1 },
  { query: 'Samsung OLED S95D',                  category: 'TVs', priority: 1 },
  { query: 'Sony Bravia 7',                      category: 'TVs', priority: 2 },

  // ── 2026 new releases ─────────────────────────────────────────────────
  { query: 'iPhone 16e',                         category: 'Smartphones', priority: 1 },
  { query: 'Samsung Galaxy S25 Edge',            category: 'Smartphones', priority: 1 },
  { query: 'Xiaomi 15 Ultra',                    category: 'Smartphones', priority: 2 },
  { query: 'Sony WH-1000XM6',                    category: 'Audio', priority: 1 },
  { query: 'Dyson V16 Detect',                   category: 'Vacuums', priority: 1 },
  { query: 'LG OLED C5',                         category: 'TVs', priority: 1 },
  { query: 'Samsung OLED S95F',                  category: 'TVs', priority: 1 },
  { query: 'MacBook Pro M4 Pro',                 category: 'Laptops', priority: 1 },

  // ── E-readers & books ─────────────────────────────────────────────────
  { query: 'Kindle Paperwhite 2024',             category: 'Tablets', priority: 2 },
  { query: 'Kindle Scribe 2024',                 category: 'Tablets', priority: 2 },
  { query: 'Kobo Clara BW',                      category: 'Tablets', priority: 2 },
  { query: 'Kobo Libra Colour',                  category: 'Tablets', priority: 2 },

  // ── Home & Kitchen ────────────────────────────────────────────────────
  { query: 'Ninja CREAMi ice cream maker',       category: 'Kitchen', priority: 2 },
  { query: 'Nespresso Vertuo Creatista',         category: 'CoffeeMachines', priority: 2 },
  { query: 'Philips Airfryer XXL 7000',          category: 'Kitchen', priority: 2 },
  { query: 'Russell Hobbs steam iron',           category: 'PersonalCare', priority: 3 },
  { query: 'Tefal ActiFry Genius XL',            category: 'Kitchen', priority: 2 },
  { query: 'Smeg kettle 50s style',              category: 'Kitchen', priority: 3 },
  { query: 'Instant Vortex Plus air fryer',      category: 'Kitchen', priority: 2 },
  { query: 'Miele WEB395 washing machine',       category: 'Home & Kitchen', priority: 2 },
  { query: 'Bosch WAN28281GB washing machine',   category: 'Home & Kitchen', priority: 2 },
  { query: 'Siemens WM14N175 washing machine',   category: 'Home & Kitchen', priority: 2 },
  { query: 'Samsung fridge freezer',            category: 'Home & Kitchen', priority: 2 },
  { query: 'Bosch dishwasher serie 4',           category: 'Home & Kitchen', priority: 2 },
  { query: 'induction hob portable',            category: 'Home & Kitchen', priority: 2 },
  { query: 'electric kettle glass',             category: 'Kitchen', priority: 3 },
  { query: 'food dehydrator electric',          category: 'Kitchen', priority: 3 },
  { query: 'bread maker machine',               category: 'Kitchen', priority: 3 },

  // ── Clothing & Fashion ────────────────────────────────────────────────
  { query: 'Nike Air Max 270',                   category: 'Clothing', priority: 2 },
  { query: 'Adidas Ultraboost 24',               category: 'Clothing', priority: 2 },
  { query: 'Levi 501 jeans',                     category: 'Clothing', priority: 2 },
  { query: 'North Face Fleece jacket',           category: 'Clothing', priority: 2 },
  { query: 'Patagonia down jacket',              category: 'Clothing', priority: 3 },
  { query: 'Helly Hansen sailing jacket',        category: 'Clothing', priority: 3 },
  { query: 'Speedo swimsuit women',              category: 'Clothing', priority: 3 },
  { query: 'Superdry hoodie men',                category: 'Clothing', priority: 3 },

  // ── Books (high-price-gap for Malta) ──────────────────────────────────
  { query: 'Harry Potter boxset',                category: 'Books', priority: 2 },
  { query: 'GCSE revision guide 2025',           category: 'Books', priority: 2 },
  { query: 'bestseller fiction hardcover',       category: 'Books', priority: 3 },
  { query: 'university textbook biology',        category: 'Books', priority: 3 },
  { query: 'children book set ages 7-9',         category: 'Books', priority: 2 },
  { query: 'Matilda Roald Dahl',                 category: 'Books', priority: 3 },

  // ── Sports & Fitness ─────────────────────────────────────────────────
  { query: 'Decathlon Quechua tent',             category: 'Outdoor', priority: 2 },
  { query: 'Salomon trail running shoes',        category: 'Sports', priority: 2 },
  { query: 'Garmin Edge 540 cycling',            category: 'Sports', priority: 2 },
  { query: 'Wahoo ELEMNT Bolt GPS',              category: 'Sports', priority: 2 },
  { query: 'Peloton app bike accessories',       category: 'Fitness', priority: 3 },
  { query: 'Bowflex kettlebell adjustable',      category: 'Fitness', priority: 2 },
  { query: 'Fitbit Inspire 3',                   category: 'Wearables', priority: 2 },
  { query: 'HOKA Clifton running shoes',         category: 'Sports', priority: 2 },
  { query: 'Crocs classic clog',                 category: 'Sports', priority: 3 },

  // ── Health & Wellness ─────────────────────────────────────────────────
  { query: 'Withings Body Scan scale',           category: 'HealthDevices', priority: 2 },
  { query: 'Dexcom G7 CGM sensor',               category: 'HealthDevices', priority: 2 },
  { query: 'Beurer GL 50 evo glucometer',        category: 'HealthDevices', priority: 2 },
  { query: 'Oral-B iO Series 9 toothbrush',      category: 'PersonalCare', priority: 2 },
  { query: 'Philips Sonicare DiamondClean',      category: 'PersonalCare', priority: 2 },
  { query: 'multivitamin supplement adult',      category: 'Health', priority: 3 },
  { query: 'omega 3 fish oil capsules',          category: 'Health', priority: 3 },
  { query: 'whey protein powder 2kg',            category: 'Health', priority: 2 },
  { query: 'collagen supplement powder',         category: 'Health', priority: 3 },
  { query: 'continuous glucose monitor',         category: 'HealthDevices', priority: 2 },

  // ── Beauty & Personal Care ────────────────────────────────────────────
  { query: 'La Roche-Posay moisturiser',         category: 'Beauty', priority: 2 },
  { query: 'Cerave face wash cream',             category: 'Beauty', priority: 2 },
  { query: 'Clinique Even Better foundation',    category: 'Beauty', priority: 2 },
  { query: 'Estee Lauder Double Wear',           category: 'Beauty', priority: 2 },
  { query: 'Charlotte Tilbury Pillow Talk',      category: 'Beauty', priority: 2 },
  { query: 'Dyson Supersonic hair dryer',        category: 'PersonalCare', priority: 1 },
  { query: 'ghd gold hair straightener',         category: 'PersonalCare', priority: 2 },
  { query: 'Nuxe Huile Prodigieuse',             category: 'Beauty', priority: 3 },
  { query: 'Chanel perfume Chance',              category: 'Beauty', priority: 2 },
  { query: 'Dior Sauvage eau de parfum',         category: 'Beauty', priority: 2 },
  { query: 'Armani Acqua di Gio',               category: 'Beauty', priority: 3 },
  { query: 'Foreo Luna facial cleansing',        category: 'Beauty', priority: 2 },

  // ── Baby & Child ──────────────────────────────────────────────────────
  { query: 'Ergobaby Omni 360 carrier',          category: 'Baby', priority: 2 },
  { query: 'Philips Avent bottle steriliser',    category: 'Baby', priority: 2 },
  { query: 'Graco Slimfit car seat',             category: 'Baby', priority: 2 },
  { query: 'BabyBjorn bouncer',                  category: 'Baby', priority: 2 },
  { query: 'Pampers Premium newborn nappies',    category: 'Baby', priority: 2 },
  { query: 'Tommee Tippee prep machine',         category: 'Baby', priority: 2 },
  { query: 'LEGO DUPLO classic brick box',       category: 'Toys', priority: 2 },
  { query: 'Melissa Doug wooden toys',           category: 'Toys', priority: 2 },

  // ── Pets ─────────────────────────────────────────────────────────────
  { query: 'Royal Canin cat food indoor',        category: 'Pets', priority: 2 },
  { query: 'Hill Science Diet dog food',         category: 'Pets', priority: 2 },
  { query: 'Whiskas wet cat food variety',       category: 'Pets', priority: 3 },
  { query: 'Kong dog toy classic',               category: 'Pets', priority: 3 },
  { query: 'Flexi retractable dog lead',         category: 'Pets', priority: 3 },
  { query: 'cat scratcher post large',           category: 'Pets', priority: 3 },

  // ── Office & Stationery ───────────────────────────────────────────────
  { query: 'Leuchtturm1917 notebook A5',         category: 'Office', priority: 3 },
  { query: 'Moleskine planner 2025',             category: 'Office', priority: 3 },
  { query: 'Stabilo Boss highlighter set',       category: 'Office', priority: 3 },
  { query: 'Epson WorkForce scanner',            category: 'Printers', priority: 2 },
  { query: 'Brother P-touch label maker',        category: 'Printers', priority: 2 },
  { query: 'Fellowes laminator A4',              category: 'Office', priority: 3 },
  { query: 'monitor stand ergonomic',            category: 'Office', priority: 2 },
  { query: 'Herman Miller Aeron chair',          category: 'Office', priority: 2 },
  { query: 'standing desk converter',            category: 'Office', priority: 2 },

  // ── Automotive (Malta-specific: right-hand drive accessories) ─────────
  { query: 'Nextbase 622GW dashcam',             category: 'Automotive', priority: 2 },
  { query: 'Ring Automotive jump starter',       category: 'Automotive', priority: 2 },
  { query: 'Halfords tyre inflator portable',    category: 'Automotive', priority: 2 },
  { query: 'Bosch C3 battery charger',           category: 'Automotive', priority: 2 },
  { query: 'Thule roof box 430L',                category: 'Automotive', priority: 3 },
  { query: 'WeatherTech car mats',               category: 'Automotive', priority: 3 },

  // ── Instruments ───────────────────────────────────────────────────────
  { query: 'Yamaha YAS-280 saxophone',           category: 'Instruments', priority: 3 },
  { query: 'Korg Minilogue synthesizer',         category: 'Instruments', priority: 3 },
  { query: 'Native Instruments Komplete Kontrol', category: 'Instruments', priority: 3 },
  { query: 'Rode NT1 5th gen microphone',        category: 'Instruments', priority: 3 },
  { query: 'Steinberg UR22C audio interface',    category: 'Instruments', priority: 3 },
]);

// Quick lookup: all unique categories in the seed list.
export const SEEDED_CATEGORIES = Object.freeze(
  [...new Set(CATALOG_QUERY_SEEDS.map(s => s.category))]
);
