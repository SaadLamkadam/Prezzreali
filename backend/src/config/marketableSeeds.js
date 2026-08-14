/**
 * Marketable catalog seeds — high-intent, repeat-purchase, brand-led queries
 * that make the catalog something Malta buyers actually search for and return
 * to. Merged into CATALOG_SEEDS by catalogSeeds.js (deduped).
 *
 * Three buckets, in priority order:
 *
 *   1. REFILLS / CONSUMABLES — the stickiness engine. Coffee capsules, printer
 *      ink, razor blades, detergent/dishwasher pods, diapers, pet food,
 *      filters, batteries. People re-buy these monthly and price-compare every
 *      time — the highest-frequency affiliate intent.
 *   2. TOP BRANDS — the names people search by. Cross-border price gaps on
 *      branded goods (Apple, Dyson, Sony, Bosch, LEGO…) are PrezzReali's core
 *      pitch.
 *   3. NEWEST HERO PRODUCTS — current-gen flagships so the catalog reads fresh,
 *      not stale. (Bestseller/new-release pages in catalogSeeds.js cover the
 *      long tail; these pin the specific marquee items.)
 *
 * Localisation: brand names are constant; category nouns are translated per
 * marketplace (DE/IT/FR/ES). Spaces are '+'-encoded for Amazon search URLs.
 */

/**
 * OEM first-party flagship lineups — the exact devices people search by name.
 * Model names are language-neutral, so this single list is merged into every
 * marketplace (DE/IT/FR/ES). Audit (2026-06) showed thin device depth despite
 * high raw counts (e.g. "iPhone" hits were mostly cases): AirPods 83, Galaxy Z
 * 10, Sony WH-1000 18, PS5 79. These pin the real hardware.
 */
export const OEM_SEEDS = [
  // ── Apple ─────────────────────────────────────────────────────────────────
  '/s?k=iphone+16+pro+max', '/s?k=iphone+16+pro', '/s?k=iphone+16+plus', '/s?k=iphone+16',
  '/s?k=iphone+16e', '/s?k=iphone+15+pro', '/s?k=iphone+15',
  '/s?k=macbook+air+m4', '/s?k=macbook+air+m3', '/s?k=macbook+pro+m4',
  '/s?k=macbook+pro+14', '/s?k=macbook+pro+16',
  '/s?k=imac+m4', '/s?k=mac+mini+m4', '/s?k=mac+studio',
  '/s?k=ipad+pro+m4', '/s?k=ipad+air+m3', '/s?k=ipad+mini+7', '/s?k=ipad+11',
  '/s?k=apple+watch+ultra+2', '/s?k=apple+watch+se',
  '/s?k=airpods+pro+2', '/s?k=airpods+4', '/s?k=airpods+max',
  '/s?k=apple+pencil+pro', '/s?k=apple+tv+4k', '/s?k=homepod+mini', '/s?k=airtag',
  // ── Samsung ───────────────────────────────────────────────────────────────
  '/s?k=samsung+galaxy+s25+ultra', '/s?k=samsung+galaxy+s25', '/s?k=samsung+galaxy+s24+ultra',
  '/s?k=samsung+galaxy+z+fold+6', '/s?k=samsung+galaxy+z+flip+6',
  '/s?k=samsung+galaxy+tab+s10+ultra', '/s?k=samsung+galaxy+tab+s10',
  '/s?k=samsung+galaxy+watch+7', '/s?k=samsung+galaxy+watch+ultra',
  '/s?k=samsung+galaxy+buds+3+pro', '/s?k=samsung+galaxy+a56',
  // ── Google ────────────────────────────────────────────────────────────────
  '/s?k=google+pixel+9+pro+xl', '/s?k=google+pixel+9+pro', '/s?k=google+pixel+9',
  '/s?k=google+pixel+9a', '/s?k=google+pixel+buds+pro+2', '/s?k=google+pixel+watch+3',
  // ── Sony / PlayStation ────────────────────────────────────────────────────
  '/s?k=sony+wh-1000xm6', '/s?k=sony+wf-1000xm5', '/s?k=playstation+5+pro',
  '/s?k=playstation+5+slim', '/s?k=dualsense+controller', '/s?k=sony+bravia',
  '/s?k=sony+alpha+a7', '/s?k=sony+wf-c710',
  // ── Microsoft / Nintendo ──────────────────────────────────────────────────
  '/s?k=microsoft+surface+pro+11', '/s?k=microsoft+surface+laptop+7',
  '/s?k=xbox+series+x', '/s?k=xbox+series+s',
  '/s?k=nintendo+switch+2', '/s?k=nintendo+switch+oled',
  // ── PC OEMs ───────────────────────────────────────────────────────────────
  '/s?k=lenovo+thinkpad', '/s?k=lenovo+legion', '/s?k=dell+xps+13', '/s?k=asus+rog',
  '/s?k=asus+zenbook', '/s?k=acer+swift', '/s?k=hp+spectre', '/s?k=msi+gaming+laptop',
  // ── Audio OEMs ────────────────────────────────────────────────────────────
  '/s?k=bose+quietcomfort+ultra', '/s?k=sennheiser+momentum+4', '/s?k=sonos+era+300',
  '/s?k=sonos+beam', '/s?k=jbl+flip+6', '/s?k=marshall+speaker', '/s?k=beats+studio+pro',
  // ── Cameras / wearables / smart home ──────────────────────────────────────
  '/s?k=gopro+hero+13', '/s?k=dji+osmo+pocket+3', '/s?k=dji+mini+4+pro',
  '/s?k=canon+eos+r', '/s?k=nikon+z', '/s?k=fujifilm+x100',
  '/s?k=garmin+fenix', '/s?k=fitbit+charge+6',
  '/s?k=amazon+echo+dot', '/s?k=kindle+paperwhite', '/s?k=ring+doorbell',
  '/s?k=philips+hue', '/s?k=tp-link+deco',
  // Budget phones (high "cheapest smartphone" search intent)
  '/s?k=xiaomi+redmi+note', '/s?k=xiaomi+poco', '/s?k=motorola+moto+g', '/s?k=nothing+phone',
];

/**
 * Top-searched items from Amazon's 2026 most-searched list (meetglimpse) that
 * the earlier buckets missed — supplements (the biggest gap: creatine/protein/
 * magnesium/omega-3/vitamins are huge repeat-purchase), plus high-search home,
 * kitchen, personal-care and accessory terms. Localised per marketplace.
 */
export const TOP_SEARCHED = {
  DE: [
    '/s?k=kreatin', '/s?k=proteinpulver', '/s?k=magnesium', '/s?k=omega+3',
    '/s?k=vitamin+d3', '/s?k=kollagen+pulver', '/s?k=sonnencreme',
    '/s?k=bürostuhl', '/s?k=höhenverstellbarer+schreibtisch', '/s?k=matratze+gel',
    '/s?k=eiswürfelmaschine', '/s?k=reiskocher', '/s?k=entsafter', '/s?k=sd+karte',
    '/s?k=duschkopf', '/s?k=toilettenpapier',
  ],
  IT: [
    '/s?k=creatina', '/s?k=proteine+in+polvere', '/s?k=magnesio', '/s?k=omega+3',
    '/s?k=vitamina+d3', '/s?k=collagene', '/s?k=crema+solare',
    '/s?k=sedia+ufficio', '/s?k=scrivania+regolabile', '/s?k=materasso',
    '/s?k=macchina+ghiaccio', '/s?k=cuociriso', '/s?k=estrattore+succo', '/s?k=scheda+sd',
    '/s?k=soffione+doccia', '/s?k=carta+igienica',
  ],
  FR: [
    '/s?k=créatine', '/s?k=protéine+en+poudre', '/s?k=magnésium', '/s?k=omega+3',
    '/s?k=vitamine+d3', '/s?k=collagène', '/s?k=crème+solaire',
    '/s?k=chaise+bureau', '/s?k=bureau+assis+debout', '/s?k=matelas',
    '/s?k=machine+à+glaçons', '/s?k=cuiseur+riz', '/s?k=centrifugeuse', '/s?k=carte+sd',
    '/s?k=pommeau+douche', '/s?k=papier+toilette',
  ],
  ES: [
    '/s?k=creatina', '/s?k=proteína+en+polvo', '/s?k=magnesio', '/s?k=omega+3',
    '/s?k=vitamina+d3', '/s?k=colágeno', '/s?k=protector+solar',
    '/s?k=silla+oficina', '/s?k=escritorio+elevable', '/s?k=colchón',
    '/s?k=máquina+hielo', '/s?k=arrocera', '/s?k=licuadora', '/s?k=tarjeta+sd',
    '/s?k=alcachofa+ducha', '/s?k=papel+higiénico',
  ],
};

/**
 * Universal trending / brand-name searches (language-neutral) — Amazon devices,
 * viral water bottles, collectibles. Merged into every marketplace.
 */
export const TRENDING_SEEDS = [
  '/s?k=fire+tv+stick', '/s?k=fire+hd+tablet', '/s?k=ring+video+doorbell',
  '/s?k=blink+camera', '/s?k=roku',
  '/s?k=stanley+quencher', '/s?k=yeti+rambler', '/s?k=owala+water+bottle',
  '/s?k=crocs', '/s?k=labubu', '/s?k=jellycat', '/s?k=pokemon+tcg',
  '/s?k=dashcam', '/s?k=ssd+nvme', '/s?k=hdmi+2.1+kabel',
];

/**
 * Books — a top-volume Amazon category, localized per marketplace. English-
 * language books and manga carry NO EU fixed-price-law constraint, so they vary
 * meaningfully across .de/.it/.fr/.es — exactly where cross-marketplace
 * comparison helps Malta buyers. (Local-language new books are often
 * price-fixed; bestseller/new-release + English/manga/used drive the value.)
 */
export const BOOKS_SEEDS = {
  DE: [
    '/s?k=bestseller+bücher', '/s?k=roman+neuerscheinungen', '/s?k=krimi+thriller',
    '/s?k=kinderbücher', '/s?k=kochbuch', '/s?k=sachbuch+bestseller', '/s?k=hörbuch',
    '/s?k=english+books', '/s?k=manga', '/s?k=schulbücher', '/s?k=ratgeber', '/s?k=fantasy+roman',
  ],
  IT: [
    '/s?k=libri+bestseller', '/s?k=romanzi+novità', '/s?k=giallo+thriller',
    '/s?k=libri+per+bambini', '/s?k=libri+di+cucina', '/s?k=crescita+personale', '/s?k=audiolibri',
    '/s?k=english+books', '/s?k=manga', '/s?k=libri+scolastici', '/s?k=fumetti', '/s?k=narrativa+fantasy',
  ],
  FR: [
    '/s?k=livres+best-sellers', '/s?k=roman+nouveautés', '/s?k=polar+thriller',
    '/s?k=livres+enfants', '/s?k=livre+de+cuisine', '/s?k=développement+personnel', '/s?k=livre+audio',
    '/s?k=english+books', '/s?k=manga', '/s?k=manuels+scolaires', '/s?k=bande+dessinée', '/s?k=roman+fantasy',
  ],
  ES: [
    '/s?k=libros+más+vendidos', '/s?k=novela+novedades', '/s?k=novela+negra+thriller',
    '/s?k=libros+infantiles', '/s?k=libros+de+cocina', '/s?k=autoayuda', '/s?k=audiolibro',
    '/s?k=english+books', '/s?k=manga', '/s?k=libros+de+texto', '/s?k=cómics', '/s?k=novela+fantasía',
  ],
};

/**
 * Men's fashion / grooming / accessories — a high-search category the catalog
 * was thin on (it skewed electronics). Distilled from real shopping intents in
 * Glimpse trend data (the non-product noise — TV shows, bands, "salon near me",
 * "kegel exercises" — is deliberately excluded). Localized per marketplace.
 * A women's equivalent is the obvious next add.
 */
export const MENS_SEEDS = {
  DE: [
    '/s?k=herren+parfum', '/s?k=herrenuhr', '/s?k=herren+sonnenbrille', '/s?k=herren+geldbörse',
    '/s?k=herren+hoodie', '/s?k=herren+t-shirt', '/s?k=herren+jeans', '/s?k=cargohose+herren',
    '/s?k=herren+sneaker', '/s?k=herren+loafer', '/s?k=herren+cap', '/s?k=herren+goldkette',
    '/s?k=herren+ohrringe', '/s?k=bartschneider', '/s?k=geschenke+für+männer',
  ],
  IT: [
    '/s?k=profumo+uomo', '/s?k=orologio+uomo', '/s?k=occhiali+sole+uomo', '/s?k=portafoglio+uomo',
    '/s?k=felpa+uomo', '/s?k=t-shirt+uomo', '/s?k=jeans+uomo', '/s?k=pantaloni+cargo+uomo',
    '/s?k=sneakers+uomo', '/s?k=mocassini+uomo', '/s?k=cappello+uomo', '/s?k=collana+uomo+oro',
    '/s?k=orecchini+uomo', '/s?k=regolabarba', '/s?k=regali+uomo',
  ],
  FR: [
    '/s?k=parfum+homme', '/s?k=montre+homme', '/s?k=lunettes+soleil+homme', '/s?k=portefeuille+homme',
    '/s?k=sweat+homme', '/s?k=t-shirt+homme', '/s?k=jean+homme', '/s?k=pantalon+cargo+homme',
    '/s?k=baskets+homme', '/s?k=mocassins+homme', '/s?k=casquette+homme', '/s?k=chaîne+homme+or',
    '/s?k=boucles+oreilles+homme', '/s?k=tondeuse+barbe', '/s?k=cadeaux+homme',
  ],
  ES: [
    '/s?k=perfume+hombre', '/s?k=reloj+hombre', '/s?k=gafas+sol+hombre', '/s?k=cartera+hombre',
    '/s?k=sudadera+hombre', '/s?k=camiseta+hombre', '/s?k=vaqueros+hombre', '/s?k=pantalón+cargo+hombre',
    '/s?k=zapatillas+hombre', '/s?k=mocasines+hombre', '/s?k=gorra+hombre', '/s?k=cadena+hombre+oro',
    '/s?k=pendientes+hombre', '/s?k=recortadora+barba', '/s?k=regalos+hombre',
  ],
};

/**
 * Women's fashion / beauty / accessories — the highest-volume apparel category
 * and the catalog's biggest remaining gap. Shopping intents only, localized.
 */
export const WOMENS_SEEDS = {
  DE: [
    '/s?k=damen+parfum', '/s?k=damenuhr', '/s?k=damen+sonnenbrille', '/s?k=damen+handtasche',
    '/s?k=damen+kleid', '/s?k=damen+jeans', '/s?k=leggings+damen', '/s?k=damen+hoodie',
    '/s?k=damen+sneaker', '/s?k=damen+sandalen', '/s?k=damen+halskette', '/s?k=damen+ohrringe',
    '/s?k=makeup+set', '/s?k=glätteisen', '/s?k=geschenke+für+frauen',
  ],
  IT: [
    '/s?k=profumo+donna', '/s?k=orologio+donna', '/s?k=occhiali+sole+donna', '/s?k=borsa+donna',
    '/s?k=vestito+donna', '/s?k=jeans+donna', '/s?k=leggings+donna', '/s?k=felpa+donna',
    '/s?k=sneakers+donna', '/s?k=sandali+donna', '/s?k=collana+donna', '/s?k=orecchini+donna',
    '/s?k=set+trucco', '/s?k=piastra+capelli', '/s?k=regali+donna',
  ],
  FR: [
    '/s?k=parfum+femme', '/s?k=montre+femme', '/s?k=lunettes+soleil+femme', '/s?k=sac+à+main+femme',
    '/s?k=robe+femme', '/s?k=jean+femme', '/s?k=legging+femme', '/s?k=sweat+femme',
    '/s?k=baskets+femme', '/s?k=sandales+femme', '/s?k=collier+femme', '/s?k=boucles+oreilles+femme',
    '/s?k=palette+maquillage', '/s?k=lisseur+cheveux', '/s?k=cadeaux+femme',
  ],
  ES: [
    '/s?k=perfume+mujer', '/s?k=reloj+mujer', '/s?k=gafas+sol+mujer', '/s?k=bolso+mujer',
    '/s?k=vestido+mujer', '/s?k=vaqueros+mujer', '/s?k=leggings+mujer', '/s?k=sudadera+mujer',
    '/s?k=zapatillas+mujer', '/s?k=sandalias+mujer', '/s?k=collar+mujer', '/s?k=pendientes+mujer',
    '/s?k=set+maquillaje', '/s?k=plancha+pelo', '/s?k=regalos+mujer',
  ],
};

/**
 * Home / kitchen / sports / kids / garden — big shopping categories the catalog
 * barely covered (it skewed electronics + fashion). Shopping intents, localized.
 */
export const LIFESTYLE_SEEDS = {
  DE: [
    '/s?k=bettwäsche', '/s?k=handtücher+set', '/s?k=teppich', '/s?k=led+deckenlampe',
    '/s?k=pfannen+set', '/s?k=messerset', '/s?k=wasserkocher',
    '/s?k=yogamatte', '/s?k=kurzhantel+set', '/s?k=laufschuhe+herren', '/s?k=zelt+camping',
    '/s?k=playmobil', '/s?k=barbie', '/s?k=kinderwagen', '/s?k=kindersitz+auto',
    '/s?k=rasenmäher', '/s?k=gartenschlauch', '/s?k=gasgrill',
  ],
  IT: [
    '/s?k=lenzuola', '/s?k=set+asciugamani', '/s?k=tappeto', '/s?k=lampada+soffitto+led',
    '/s?k=set+padelle', '/s?k=set+coltelli', '/s?k=bollitore',
    '/s?k=tappetino+yoga', '/s?k=set+manubri', '/s?k=scarpe+running', '/s?k=tenda+campeggio',
    '/s?k=playmobil', '/s?k=barbie', '/s?k=passeggino', '/s?k=seggiolino+auto',
    '/s?k=tagliaerba', '/s?k=tubo+da+giardino', '/s?k=barbecue+gas',
  ],
  FR: [
    '/s?k=parure+de+lit', '/s?k=serviettes+bain', '/s?k=tapis+salon', '/s?k=plafonnier+led',
    '/s?k=set+de+poêles', '/s?k=set+couteaux', '/s?k=bouilloire',
    '/s?k=tapis+de+yoga', '/s?k=haltères', '/s?k=chaussures+running', '/s?k=tente+camping',
    '/s?k=playmobil', '/s?k=barbie', '/s?k=poussette', '/s?k=siège+auto+bébé',
    '/s?k=tondeuse+gazon', '/s?k=tuyau+arrosage', '/s?k=barbecue+gaz',
  ],
  ES: [
    '/s?k=juego+sábanas', '/s?k=toallas', '/s?k=alfombra+salón', '/s?k=lámpara+techo+led',
    '/s?k=set+sartenes', '/s?k=juego+cuchillos', '/s?k=hervidor+agua',
    '/s?k=esterilla+yoga', '/s?k=mancuernas', '/s?k=zapatillas+running', '/s?k=tienda+campaña',
    '/s?k=playmobil', '/s?k=barbie', '/s?k=carrito+bebé', '/s?k=silla+coche+bebé',
    '/s?k=cortacésped', '/s?k=manguera+jardín', '/s?k=barbacoa+gas',
  ],
};

/**
 * Mobility / automotive — Amazon-shoppable "cheapest X" intents from trend data
 * (car tires, bikes, e-bikes, home EV chargers). NOTE: luxury watches (Rolex/
 * Omega/Patek), designer bags (YSL/Birkin), cars (Tesla) and alcohol are NOT
 * sold on Amazon EU, so those trend terms are deliberately excluded — seeding
 * them returns nothing or counterfeits.
 */
export const MOBILITY_SEEDS = {
  DE: ['/s?k=autoreifen', '/s?k=rennrad', '/s?k=e-bike', '/s?k=e-scooter', '/s?k=wallbox+ladestation', '/s?k=dachbox+auto'],
  IT: ['/s?k=pneumatici+auto', '/s?k=bici+da+corsa', '/s?k=bici+elettrica', '/s?k=monopattino+elettrico', '/s?k=colonnina+ricarica+auto', '/s?k=box+tetto+auto'],
  FR: ['/s?k=pneus+voiture', '/s?k=vélo+de+route', '/s?k=vélo+électrique', '/s?k=trottinette+électrique', '/s?k=borne+recharge+voiture', '/s?k=coffre+de+toit'],
  ES: ['/s?k=neumáticos+coche', '/s?k=bicicleta+carretera', '/s?k=bicicleta+eléctrica', '/s?k=patinete+eléctrico', '/s?k=cargador+coche+eléctrico', '/s?k=cofre+techo+coche'],
};

/**
 * Health / wellness devices + vision + aquarium — Amazon-shoppable "cheapest at
 * home X" / "buy X" intents from trend data. (Prescription eyeglasses, CGM that
 * needs a prescription, and flowers/gold are not Amazon items — excluded.)
 */
export const HEALTH_SEEDS = {
  DE: ['/s?k=blutdruckmessgerät', '/s?k=blutzuckermessgerät', '/s?k=fieberthermometer', '/s?k=pulsoximeter', '/s?k=massagepistole', '/s?k=infrarotsauna', '/s?k=lesebrille', '/s?k=blaulichtfilter+brille', '/s?k=aquarium+set'],
  IT: ['/s?k=misuratore+pressione', '/s?k=misuratore+glicemia', '/s?k=termometro+febbre', '/s?k=saturimetro', '/s?k=pistola+massaggio', '/s?k=sauna+infrarossi', '/s?k=occhiali+lettura', '/s?k=occhiali+luce+blu', '/s?k=acquario'],
  FR: ['/s?k=tensiomètre', '/s?k=lecteur+glycémie', '/s?k=thermomètre', '/s?k=oxymètre', '/s?k=pistolet+massage', '/s?k=sauna+infrarouge', '/s?k=lunettes+lecture', '/s?k=lunettes+lumière+bleue', '/s?k=aquarium'],
  ES: ['/s?k=tensiómetro', '/s?k=medidor+glucosa', '/s?k=termómetro', '/s?k=pulsioxímetro', '/s?k=pistola+masaje', '/s?k=sauna+infrarrojos', '/s?k=gafas+lectura', '/s?k=gafas+luz+azul', '/s?k=acuario'],
};

/**
 * Larger appliances + travel + drones — Amazon-shoppable "buy X (malta)" intents
 * with enough item-price spread to beat cross-border shipping. (Skipped: sofas/
 * fridges where freight dominates, and digital gift cards — those don't vary
 * across marketplaces so there's nothing to compare.)
 */
export const APPLIANCES_SEEDS = {
  DE: ['/s?k=waschmaschine', '/s?k=geschirrspüler', '/s?k=saugroboter', '/s?k=koffer+set', '/s?k=kajak', '/s?k=drohne'],
  IT: ['/s?k=lavatrice', '/s?k=lavastoviglie', '/s?k=robot+aspirapolvere', '/s?k=set+valigie', '/s?k=kayak', '/s?k=drone'],
  FR: ['/s?k=lave-linge', '/s?k=lave-vaisselle', '/s?k=aspirateur+robot', '/s?k=set+valises', '/s?k=kayak', '/s?k=drone'],
  ES: ['/s?k=lavadora', '/s?k=lavavajillas', '/s?k=robot+aspirador', '/s?k=set+maletas', '/s?k=kayak', '/s?k=dron'],
};

export const MARKETABLE_SEEDS = {
  DE: [
    // ── Coffee & capsule refills ──────────────────────────────────────────────
    '/s?k=nespresso+kapseln', '/s?k=nespresso+vertuo+kapseln', '/s?k=dolce+gusto+kapseln',
    '/s?k=lavazza+a+modo+mio+kapseln', '/s?k=tassimo+kapseln', '/s?k=senseo+pads',
    '/s?k=illy+kapseln', '/s?k=kaffeebohnen', '/s?k=entkalker+kaffeemaschine',
    // ── Printer ink & toner ───────────────────────────────────────────────────
    '/s?k=hp+druckerpatronen', '/s?k=canon+druckerpatronen', '/s?k=epson+druckerpatronen',
    '/s?k=brother+druckerpatronen', '/s?k=epson+ecotank+tinte', '/s?k=hp+toner', '/s?k=brother+toner',
    // ── Grooming refills ──────────────────────────────────────────────────────
    '/s?k=gillette+rasierklingen', '/s?k=wilkinson+rasierklingen', '/s?k=oral-b+aufsteckbürsten',
    '/s?k=philips+scherkopf',
    // ── Household consumables ─────────────────────────────────────────────────
    '/s?k=ariel+pods', '/s?k=persil+waschmittel', '/s?k=finish+spülmaschinentabs',
    '/s?k=lenor+weichspüler', '/s?k=spülmaschinensalz',
    // ── Baby ──────────────────────────────────────────────────────────────────
    '/s?k=pampers+windeln', '/s?k=baby+feuchttücher', '/s?k=hipp+säuglingsnahrung',
    // ── Pet ───────────────────────────────────────────────────────────────────
    '/s?k=royal+canin+katzenfutter', '/s?k=felix+katzenfutter', '/s?k=pedigree+hundefutter',
    '/s?k=katzenstreu',
    // ── Filters & batteries ───────────────────────────────────────────────────
    '/s?k=brita+wasserfilter+kartusche', '/s?k=staubsaugerbeutel', '/s?k=hepa+filter',
    '/s?k=duracell+batterien', '/s?k=aa+akku',
    // ── Top brands · hero products ────────────────────────────────────────────
    '/s?k=apple+airpods+pro', '/s?k=apple+watch+series+10', '/s?k=samsung+galaxy+s24',
    '/s?k=sony+wh-1000xm5', '/s?k=bose+quietcomfort', '/s?k=jbl+lautsprecher',
    '/s?k=anker+ladegerät', '/s?k=dyson+staubsauger', '/s?k=dyson+haartrockner',
    '/s?k=philips+airfryer', '/s?k=ninja+heißluftfritteuse', '/s?k=delonghi+kaffeevollautomat',
    '/s?k=bosch+akkuschrauber', '/s?k=kärcher+hochdruckreiniger', '/s?k=gopro+hero',
    '/s?k=garmin+smartwatch', '/s?k=lego+technic', '/s?k=lego+star+wars',
    '/s?k=nintendo+switch+spiele', '/s?k=nivea', '/s?k=cerave', '/s?k=la+roche+posay',
  ],
  IT: [
    '/s?k=nespresso+capsule', '/s?k=nespresso+vertuo+capsule', '/s?k=dolce+gusto+capsule',
    '/s?k=lavazza+a+modo+mio+capsule', '/s?k=cialde+caffè', '/s?k=illy+capsule',
    '/s?k=caffè+in+grani', '/s?k=decalcificante+macchina+caffè',
    '/s?k=hp+cartucce+stampante', '/s?k=canon+cartucce', '/s?k=epson+cartucce',
    '/s?k=brother+cartucce', '/s?k=epson+ecotank+inchiostro', '/s?k=toner+stampante',
    '/s?k=gillette+lamette', '/s?k=wilkinson+lamette', '/s?k=oral-b+testine',
    '/s?k=philips+testine+rasoio',
    '/s?k=dash+detersivo+capsule', '/s?k=dixan+detersivo', '/s?k=finish+pastiglie+lavastoviglie',
    '/s?k=ammorbidente', '/s?k=sale+lavastoviglie',
    '/s?k=pampers+pannolini', '/s?k=salviette+neonato', '/s?k=latte+formula+neonato',
    '/s?k=royal+canin+gatti', '/s?k=felix+cibo+gatti', '/s?k=pedigree+cibo+cani',
    '/s?k=lettiera+gatti',
    '/s?k=brita+filtro+acqua', '/s?k=sacchetti+aspirapolvere', '/s?k=filtro+hepa',
    '/s?k=duracell+batterie', '/s?k=pile+ricaricabili+aa',
    '/s?k=apple+airpods+pro', '/s?k=apple+watch+series+10', '/s?k=samsung+galaxy+s24',
    '/s?k=sony+wh-1000xm5', '/s?k=bose+quietcomfort', '/s?k=jbl+altoparlante',
    '/s?k=anker+caricatore', '/s?k=dyson+aspirapolvere', '/s?k=dyson+asciugacapelli',
    '/s?k=philips+friggitrice+ad+aria', '/s?k=ninja+friggitrice+ad+aria', '/s?k=delonghi+macchina+caffè',
    '/s?k=bosch+avvitatore', '/s?k=kärcher+idropulitrice', '/s?k=gopro+hero',
    '/s?k=garmin+smartwatch', '/s?k=lego+technic', '/s?k=lego+star+wars',
    '/s?k=giochi+nintendo+switch', '/s?k=nivea', '/s?k=cerave', '/s?k=la+roche+posay',
  ],
  FR: [
    '/s?k=nespresso+capsules', '/s?k=nespresso+vertuo+capsules', '/s?k=dolce+gusto+dosettes',
    '/s?k=lavazza+a+modo+mio+capsules', '/s?k=tassimo+dosettes', '/s?k=senseo+dosettes',
    '/s?k=café+en+grains', '/s?k=détartrant+machine+à+café',
    '/s?k=hp+cartouches+encre', '/s?k=canon+cartouches', '/s?k=epson+cartouches',
    '/s?k=brother+cartouches', '/s?k=epson+ecotank+encre', '/s?k=toner+imprimante',
    '/s?k=gillette+lames', '/s?k=wilkinson+lames', '/s?k=oral-b+brossettes',
    '/s?k=philips+tête+rasoir',
    '/s?k=ariel+pods', '/s?k=skip+lessive', '/s?k=finish+tablettes+lave-vaisselle',
    '/s?k=adoucissant+linge', '/s?k=sel+lave-vaisselle',
    '/s?k=pampers+couches', '/s?k=lingettes+bébé', '/s?k=lait+infantile',
    '/s?k=royal+canin+chat', '/s?k=felix+croquettes+chat', '/s?k=pedigree+croquettes+chien',
    '/s?k=litière+chat',
    '/s?k=brita+cartouche+filtrante', '/s?k=sacs+aspirateur', '/s?k=filtre+hepa',
    '/s?k=duracell+piles', '/s?k=piles+rechargeables+aa',
    '/s?k=apple+airpods+pro', '/s?k=apple+watch+series+10', '/s?k=samsung+galaxy+s24',
    '/s?k=sony+wh-1000xm5', '/s?k=bose+quietcomfort', '/s?k=jbl+enceinte',
    '/s?k=anker+chargeur', '/s?k=dyson+aspirateur', '/s?k=dyson+sèche-cheveux',
    '/s?k=philips+friteuse+sans+huile', '/s?k=ninja+friteuse+à+air', '/s?k=delonghi+machine+à+café',
    '/s?k=bosch+visseuse', '/s?k=kärcher+nettoyeur+haute+pression', '/s?k=gopro+hero',
    '/s?k=garmin+montre+connectée', '/s?k=lego+technic', '/s?k=lego+star+wars',
    '/s?k=jeux+nintendo+switch', '/s?k=nivea', '/s?k=cerave', '/s?k=la+roche+posay',
  ],
  ES: [
    '/s?k=nespresso+cápsulas', '/s?k=nespresso+vertuo+cápsulas', '/s?k=dolce+gusto+cápsulas',
    '/s?k=lavazza+a+modo+mio+cápsulas', '/s?k=cápsulas+café', '/s?k=illy+cápsulas',
    '/s?k=café+en+grano', '/s?k=descalcificador+cafetera',
    '/s?k=hp+cartuchos+tinta', '/s?k=canon+cartuchos', '/s?k=epson+cartuchos',
    '/s?k=brother+cartuchos', '/s?k=epson+ecotank+tinta', '/s?k=tóner+impresora',
    '/s?k=gillette+cuchillas', '/s?k=wilkinson+cuchillas', '/s?k=oral-b+cabezales',
    '/s?k=philips+cabezal+afeitadora',
    '/s?k=ariel+cápsulas', '/s?k=skip+detergente', '/s?k=finish+pastillas+lavavajillas',
    '/s?k=suavizante+ropa', '/s?k=sal+lavavajillas',
    '/s?k=pampers+pañales', '/s?k=toallitas+bebé', '/s?k=leche+fórmula+bebé',
    '/s?k=royal+canin+gato', '/s?k=felix+comida+gato', '/s?k=pedigree+pienso+perro',
    '/s?k=arena+gato',
    '/s?k=brita+filtro+agua', '/s?k=bolsas+aspiradora', '/s?k=filtro+hepa',
    '/s?k=duracell+pilas', '/s?k=pilas+recargables+aa',
    '/s?k=apple+airpods+pro', '/s?k=apple+watch+series+10', '/s?k=samsung+galaxy+s24',
    '/s?k=sony+wh-1000xm5', '/s?k=bose+quietcomfort', '/s?k=jbl+altavoz',
    '/s?k=anker+cargador', '/s?k=dyson+aspirador', '/s?k=dyson+secador',
    '/s?k=philips+freidora+aire', '/s?k=ninja+freidora+aire', '/s?k=delonghi+cafetera',
    '/s?k=bosch+atornillador', '/s?k=kärcher+hidrolimpiadora', '/s?k=gopro+hero',
    '/s?k=garmin+smartwatch', '/s?k=lego+technic', '/s?k=lego+star+wars',
    '/s?k=juegos+nintendo+switch', '/s?k=nivea', '/s?k=cerave', '/s?k=la+roche+posay',
  ],
};
