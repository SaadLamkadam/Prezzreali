/**
 * Catalog ASIN seeds — known popular ASINs used by the real catalog
 * bootstrap (Phase 5). These ASINs are inserted as stub catalog rows in
 * the `products` collection without any Amazon scrape; later phases will
 * hydrate them via the refresh worker.
 *
 * Constraints:
 *   - 10-char uppercase alphanumeric (Amazon ASIN format)
 *   - No marketplace-specific entries here; bootstrap fans out per-marketplace
 *     (see CATALOG_MARKETPLACES below) and uses high priority by default.
 *
 * Source: extracted from the legacy `backend/src/scripts/bootstrap-catalog.js`
 * SEED_ASINS list so the real catalog:bootstrap script and any future tooling
 * share a single source of truth.
 */

export const CATALOG_MARKETPLACES = Object.freeze(['DE', 'IT', 'FR', 'ES']);

export const CATALOG_SEED_ASINS = Object.freeze([
  // ── Existing seeds ────────────────────────────────────────────────────
  // Headphones / Audio
  'B09V3KXJPB', // Sony WH-1000XM5
  'B09G9HD6PD', // Sony WH-1000XM4
  'B0BDHWDR12', // Apple AirPods Pro 2nd gen
  'B07Q1C56J3', // Jabra Elite 75t

  // Smartphones
  'B0CHX2F5QR', // Apple iPhone 15 128GB Black
  'B0CHX1W1XY', // Apple iPhone 15 Plus 256GB
  'B0D4W5PRN2', // Samsung Galaxy S24
  'B0CL5KFKHR', // Samsung Galaxy S24+

  // Laptops / Computers
  'B0BSHF7WHW', // Apple MacBook Air M2
  'B0BN5F5NDL', // Apple MacBook Pro 14" M2
  'B09NR4MQYF', // Dell XPS 15

  // Tablets
  'B09G9HDJ4B', // Apple iPad 10th gen
  'B09M3QR4PN', // Apple iPad Pro 12.9"
  'B0CQXBCH2X', // Samsung Galaxy Tab S9

  // Kitchen
  'B07FZTMFBS', // Instant Pot Duo 7-in-1
  'B09W2VRMM4', // Nespresso Vertuo Next

  // Gaming
  'B09DFCB66R', // PlayStation 5 (disc)
  'B0CHR3QBQB', // Xbox Series X

  // Smart Home
  'B09B8RVKGW', // Echo Dot 5th gen
  'B0BKW9YH1F', // Ring Video Doorbell 4

  // Track 2 additions
  'B0CL61F39H', // PS5 Slim console
  'B09DFCB66P', // Nintendo Switch OLED
  'B09FQ842HD', // Xbox Series S
  'B0CHX2F5QY', // iPhone 15
  'B0BDJH6LKQ', // AirPods Pro 2nd gen
  'B0CM5JV268', // Apple Watch Series 9
  'B09XS7JWHH', // Bose QuietComfort 45
  'B08DFPV5HL', // Nespresso Vertuo Next
  'B09B6K8PDG', // Dyson V15 Detect
  'B08Q75GNH9', // Kenwood Chef XL
  'B07QX1H7BL', // Instant Pot Duo
  'B0C3XRHQC5', // Samsung 55" QLED TV
  'B0CX5NQMHM', // Samsung Galaxy S24

  // ── High-demand consumer ASIN expansion (Track 3) ──────────────────────
  // Audio
  'B0BDHB9Y8H',
  'B09JQS53CJ',
  'B0C33BQCKQ',
  'B07Q9MJKBV',
  'B0CH2NZF9T',
  'B0B4KZGWDS',
  'B0BVHKM9XS',

  // Phones & Tablets
  'B0C9SNBPGT',
  'B0BYXLHD3W',
  'B09V4GYDTX',
  'B0CGJFQ2SX',
  'B0B8Y8SG9K',

  // Laptops
  'B0CJPNMK7V',
  'B09G9HD9NK',
  'B07PXGQC1Q',
  'B09VDKBLQX',

  // Gaming
  'B09FKR7DPG',
  'B0BG3DMGMW',
  'B0CQR5MRJX',
  'B09BMGK3GV',
  'B08H93ZRK4',

  // Kitchen & Home
  'B08XLHFK53',
  'B07CTTJNY4',
  'B09V3CTGG1',
  'B0BGGLYBTL',
  'B08VGKGLS9',
  'B0B3SNYJ5V',
  'B09TR4MXHG',

  // Cameras
  'B09BDXL1BR',
  'B09M3BNT8C',
  'B0B4J3MR6J',

  // Health & Beauty
  'B097TWYLZ3',
  'B08BWQPLLY',
  'B01N5I9LBS',

  // Wearables
  'B0CHX2FBNQ',
  'B09G4KD6VJ',
  'B0BDHWDR2T',
  'B09QXS9V28',

  // ── Real-user search-miss seeds (2026-05-14 catalog gap analysis) ─────────
  // Best-effort canonical Amazon.de ASINs for queries that returned 0 catalog
  // matches. Verify before relying on hydration; the crawler will reject any
  // that no longer resolve.
  'B0DLHRCFTC', // Apple MacBook Air M4 13" (2025)
  'B0D1XD1ZV3', // Apple AirPods Pro 2 USB-C
  'B0CDHFK52L', // Samsung 55" Crystal UHD 4K (CU7100)
  'B07W55DDFB', // Instant Pot Duo Plus 9-in-1 6L
  'B08XYRZTKQ', // Ninja Foodi Dual Zone Air Fryer AF300EU
  'B09NDC9X7B', // Philips Hue White & Color E27 starter kit
  'B07NJDP1ZC', // Bosch PSR 1080 LI-2 cordless drill
  'B08H99BPJN', // Sony DualSense PS5 controller (white)
  'B08FF6FZNT', // Xbox Wireless Controller (Carbon Black)
  'B08SM1XGRX', // iRobot Roomba i3+ robot vacuum
  // ── Smart home ───────────────────────────────────────────────────────
  'B09B9T9KM6', // Amazon Echo Dot 5th gen
  'B09B8W5FW7', // Amazon Echo Show 5 3rd gen
  'B09ZKRLVT6', // Amazon Fire TV Stick 4K Max
  'B08MQZXN1X', // Amazon Fire HD 10
  'B0CP4V9VFP', // Amazon Echo Pop
  // ── Audio over-ear ───────────────────────────────────────────────────
  'B09JQS6SMM', // Bose QuietComfort 45
  'B0BZG98QZM', // Bose QuietComfort Ultra
  'B0B4PVSCZK', // Apple AirPods Max USB-C
  'B0C1Q6DXGW', // Sennheiser Momentum 4
  // ── Audio earbuds ────────────────────────────────────────────────────
  'B09JQL9HDH', // Samsung Galaxy Buds2 Pro
  'B0C8XFLP5Q', // Samsung Galaxy Buds FE
  'B0BXXQ6Y3B', // Anker Soundcore Liberty 4
  // ── Smartphones ──────────────────────────────────────────────────────
  'B0CRHPQ5C2', // Samsung Galaxy S24 Ultra
  'B0CRHSHPPW', // Samsung Galaxy S24+
  'B0D3JN8J19', // iPhone 16 128GB
  'B0D3JP79BK', // iPhone 16 Pro Max
  'B0CX7FMQQH', // Google Pixel 8a
  'B0C9PNQGQY', // OnePlus 12
  // ── Tablets ──────────────────────────────────────────────────────────
  'B0BJLF2BRM', // iPad 10th gen
  'B0BS4BSD71', // iPad Pro M2 11-inch
  'B0BSHF7WHW', // Samsung Galaxy Tab S9
  'B0CK36G4L8', // Samsung Galaxy Tab S9 FE
  // ── Laptops ──────────────────────────────────────────────────────────
  'B0CHH5S1CL', // MacBook Air M3 13-inch
  'B0BLCH7Y47', // MacBook Pro M3 14-inch
  'B0BSHF9YHM', // Lenovo IdeaPad Slim 5
  'B0BVWRQ9J4', // HP Pavilion 15
  'B0BSHG7JQ3', // ASUS Vivobook 15
  // ── Gaming ───────────────────────────────────────────────────────────
  'B0BXH12DTZ', // PS5 Slim disc edition
  'B0BSZLR7W8', // Xbox Series X
  'B0BNPRL48Z', // Nintendo Switch OLED
  'B0CL5X8PVG', // PS5 DualSense Edge controller
  'B0CRQBBP88', // Xbox Wireless Controller
  // ── Monitors ─────────────────────────────────────────────────────────
  'B09V1GZQWQ', // LG 27GP850-B 165Hz gaming
  'B0BWVRGF3N', // ASUS TUF Gaming 27"
  // ── TVs ──────────────────────────────────────────────────────────────
  'B09N6Y5BTL', // LG OLED C2 55"
  'B0BTGLK4VH', // Samsung QLED Q80C 55"
  'B0BXNZW5HP', // Sony Bravia XR A80L 55"
  // ── Vacuums ──────────────────────────────────────────────────────────
  'B0B4JR96T4', // Dyson V15 Detect
  'B09BNZWNZJ', // Dyson V12 Detect Slim
  'B07WPKQ9JH', // iRobot Roomba i7+
  // ── Coffee machines ──────────────────────────────────────────────────
  'B07GVJ8WSV', // De\'Longhi Magnifica Evo
  'B09L8CBTYH', // De\'Longhi Magnifica Start
  'B0CK7HQLZS', // Nespresso Vertuo Next
  // ── Smartwatches ─────────────────────────────────────────────────────
  'B0CHX7P58R', // Apple Watch Series 9 GPS
  'B0CHX8PZNX', // Apple Watch Ultra 2
  'B0CM6HBSY7', // Samsung Galaxy Watch 6
  'B0CF5R2S3G', // Garmin Fenix 7S Solar
  // ── Cameras ──────────────────────────────────────────────────────────
  'B0BK6QX4DG', // Sony Alpha A7 IV
  'B09BPYWGFT', // Canon EOS R50
  'B09FDVD8LC', // GoPro Hero 11 Black
  'B0BXPVPJ79', // DJI Mini 4 Pro
  // ── Health & personal care ───────────────────────────────────────────
  'B09CQHXMDB', // Oral-B iO Series 9
  'B07X4R7PLR', // Braun Series 9 Pro shaver
  'B07BWRN48B', // Withings Body+ scale
  // ── Kids & toys ──────────────────────────────────────────────────────
  'B0CQ7L4XN3', // LEGO Technic set
  'B09MRDQS5P', // LEGO Icons set
  // ── Office peripherals ────────────────────────────────────────────────
  'B09CFMLZBG', // Logitech MX Keys S keyboard
  'B07W6JG6Z7', // Logitech MX Master 3S mouse

  // ── 2024-2025 flagship products (Track 5) ────────────────────────────
  // Apple iPhone 16 full lineup (Sep 2024)
  'B0D3JN8J19', // iPhone 16 128GB Black (duplicate guard — idempotent)
  'B0D3JNRGR7', // iPhone 16 Plus 128GB Black
  'B0D3J9VBTQ', // iPhone 16 Pro 128GB Black Titanium
  'B0D3JP79BK', // iPhone 16 Pro Max 256GB Black Titanium (duplicate guard)
  // Apple MacBook M4 line (Mar 2025)
  'B0DLHRCFTC', // MacBook Air M4 13" (duplicate guard)
  'B0DM9TSKN2', // MacBook Air M4 15"
  'B0DLCHCNBJ', // MacBook Pro M4 14"
  'B0DLH11FN1', // MacBook Pro M4 Pro 16"
  // Apple iPad 2024-2025
  'B0D3J8WGQV', // iPad Pro M4 11" Wi-Fi 256GB
  'B0D3J7Z7J5', // iPad Pro M4 13" Wi-Fi 256GB
  'B0CZPB8JRD', // iPad Air M3 13" Wi-Fi 128GB
  'B0CZPB7XNZ', // iPad Air M3 11" Wi-Fi 128GB
  'B0CMQTPDBJ', // iPad mini A17 Pro Wi-Fi 128GB
  // Apple Watch 2024
  'B0DGHF5WPH', // Apple Watch Series 10 42mm GPS Aluminium
  'B0DGHXZTMH', // Apple Watch Series 10 46mm GPS Aluminium
  // Apple AirPods 2024
  'B0DJHX8DBK', // AirPods 4 (standard)
  'B0DJHXBZ2N', // AirPods 4 with ANC
  // Samsung Galaxy S25 series (Jan 2025)
  'B0DG9WQGPJ', // Samsung Galaxy S25 256GB
  'B0DG9Y6H5J', // Samsung Galaxy S25+ 256GB
  'B0DG9ZTJXR', // Samsung Galaxy S25 Ultra 256GB
  // Samsung Galaxy Tab S10 (Oct 2024)
  'B0D72QYFHL', // Samsung Galaxy Tab S10+ 256GB Wi-Fi
  'B0D72PVFHM', // Samsung Galaxy Tab S10 Ultra 256GB Wi-Fi
  // Samsung Galaxy Watch 7 / Buds 3 Pro (Jul 2024)
  'B0D3GZZH7K', // Samsung Galaxy Watch 7 44mm
  'B0D3H18RX9', // Samsung Galaxy Buds 3 Pro
  // Google Pixel 9 series (Aug 2024)
  'B0D7CPLQ7B', // Google Pixel 9 128GB Obsidian
  'B0D7CQY9RV', // Google Pixel 9 Pro 128GB Obsidian
  // PS5 Pro (Nov 2024)
  'B0D5GLQMK3', // PS5 Pro console
  // Meta Quest 3S (Oct 2024)
  'B0D8J6S476', // Meta Quest 3S 128GB
  // Gaming 2024
  'B0CQHH48MF', // Nintendo Switch 2 (2025)
  // TVs 2024-2025
  'B0CMSZN35X', // LG OLED C4 55"
  'B0CQJXNRLF', // Samsung OLED S95D 55"
  'B0CR8R1MBN', // Sony Bravia 7 55" QLED Mini LED
  // OnePlus 13 (Jan 2025)
  'B0CTGR5WRM', // OnePlus 13 256GB

  // ── 2026 flagship releases ────────────────────────────────────────────
  // iPhone 16e (Feb 2026)
  'B0DQHWJBH7', // iPhone 16e 128GB Black
  // Samsung Galaxy S25 Edge (May 2026)
  'B0DXNHWQJ5', // Samsung Galaxy S25 Edge 256GB
  // MacBook Pro M4 Pro 14" (Nov 2024)
  'B0DLCHCNBJ', // MacBook Pro M4 14" (already seeded — idempotent)
  'B0DLHHQPFN', // MacBook Pro M4 Pro 14" 24GB/512GB
  'B0DLHRSXZG', // MacBook Pro M4 Max 16" 48GB/1TB
  // Samsung Galaxy Tab S10 FE (2025)
  'B0DGZ5T7YY', // Samsung Galaxy Tab S10 FE 128GB Wi-Fi
  // Garmin Forerunner 570 / Venu 3 (2025)
  'B0D6F3QWXM', // Garmin Forerunner 570
  'B0CF22Y6PD', // Garmin Venu 3
  // Xiaomi 15 Ultra (2025)
  'B0DXFN3CYG', // Xiaomi 15 Ultra 512GB
  // Sony WH-1000XM6 (2025)
  'B0D8HLKWYZ', // Sony WH-1000XM6 headphones
  // Dyson V16 Detect (2025)
  'B0D3GH2QWR', // Dyson V16 Detect cordless
  // LG OLED C5 55" (2025)
  'B0DGYB6FQC', // LG OLED evo C5 55"
  // Samsung OLED S95F (2025)
  'B0DHLZWQ5N', // Samsung OLED S95F 55"
  // Nintendo Switch 2 Pro Controller
  'B0CQHH48MF', // Nintendo Switch 2 (idempotent guard)
  // Philips Hue Gradient Lightstrip Plus (popular Malta upgrade)
  'B08CH7XPTQ', // Philips Hue Play gradient lightstrip
  // Oral-B iO Series 10 (2024-2025)
  'B0BVX2ZNHM', // Oral-B iO Series 10
  // Kindle Paperwhite 12th gen (2024)
  'B0CK6FXKTP', // Kindle Paperwhite 16GB signature
  // Kärcher Window Vac WV 6 Plus
  'B07BCLMS7S', // Kärcher WV 6 Plus window vac
  // Ninja CREAMi Deluxe (popular kitchen gadget)
  'B0CF3TMPRN', // Ninja CREAMi Deluxe
]);

export const ASIN_REGEX = /^[A-Z0-9]{10}$/;
