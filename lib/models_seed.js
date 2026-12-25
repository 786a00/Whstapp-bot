// Default mobile phone hardware, chipset, and official USB driver reference catalog for Learning Hub (.learn).
// Admins can edit any model in Web Panel -> Learning Hub to attach their own training or repair notes.

function m(brand, title, code, cpu, driver, notes) {
  return {
    brand,
    title,
    code,
    cpu,
    body:
      `⚙️ *Chipset / CPU:* ${cpu}\n` +
      `🔌 *Official USB Driver:* ${driver}\n` +
      `🛠️ *Service & Diagnostics:* ${notes}\n\n` +
      `💡 _Admin Note: Click Edit in Web Panel → Learning Hub to add your own step-by-step repair notes for this model._`,
  };
}

const MTK = 'MediaTek USB VCOM Driver + Official Stock Firmware Service Tools';
const SPD = 'UNISOC / Spreadtrum SCI USB Driver + Official ResearchDownload / UpgradeDownload';
const QCOM = 'Qualcomm HS-USB QDLoader 9008 / Android ADB Interface Driver';
const SAM = 'Samsung Official Android USB Driver (Odin / Smart Switch / ADB)';
const KIRIN = 'Huawei HiSuite Official USB Driver & Fastboot / Rescue Mode';

const DEFAULT_MODELS = [
  // ===== INFINIX (20) =====
  m('Infinix', 'Infinix Hot 8', 'X650C', 'MTK Helio A22', MTK, 'ADB / Recovery Mode (Vol Up + Power), Fastboot Mode.'),
  m('Infinix', 'Infinix Hot 9', 'X655', 'MTK Helio A25', MTK, 'Recovery Mode (Vol Up + Power), Official Carlcare / XOS stock firmware.'),
  m('Infinix', 'Infinix Hot 9 Play', 'X680', 'MTK Helio A22', MTK, 'Recovery Mode & Fastboot diagnostics; check build region before stock flash.'),
  m('Infinix', 'Infinix Hot 10', 'X682B', 'MTK Helio G70', MTK, 'Recovery Mode, Official XOS stock package & ADB backup.'),
  m('Infinix', 'Infinix Hot 10 Play', 'X688B', 'MTK Helio G25 / G35', MTK, 'Verify board variant (X688B vs X688C) in Settings / Recovery before servicing.'),
  m('Infinix', 'Infinix Hot 11', 'X662', 'MTK Helio G70', MTK, 'Recovery / Fastboot diagnostics; maintain >50% battery before stock update.'),
  m('Infinix', 'Infinix Hot 11 Play', 'X688B-HP', 'MTK Helio G35', MTK, 'XOS 7.6 official firmware verification via Recovery / SP Flash.'),
  m('Infinix', 'Infinix Hot 12', 'X6817', 'MTK Helio G85', MTK, 'Recovery Mode (Vol Up + Power), Official XOS 10.6 firmware check.'),
  m('Infinix', 'Infinix Hot 12 Play', 'X6816', 'Unisoc T610 / MTK G35', SPD, 'Verify NFC vs non-NFC sub-model (X6816 vs X6816C/D) for correct chipset driver.'),
  m('Infinix', 'Infinix Hot 20', 'X6826', 'MTK Helio G85', MTK, 'Official XOS 12 diagnostics, Recovery wipe cache / stock restore.'),
  m('Infinix', 'Infinix Hot 30', 'X6831', 'MTK Helio G88', MTK, 'ADB diagnostics, Recovery Mode & official OTA verification.'),
  m('Infinix', 'Infinix Hot 30i', 'X669', 'Unisoc T606 / Helio G37', SPD, 'Confirm exact X669 vs X669C/D revision to distinguish Unisoc vs MediaTek board.'),
  m('Infinix', 'Infinix Hot 40', 'X6836', 'MTK Helio G88', MTK, 'XOS 13.5 stock firmware service & official Carlcare diagnostics.'),
  m('Infinix', 'Infinix Hot 40i', 'X6528', 'Unisoc T606', SPD, 'UNISOC SCI driver required for USB COM detection & official stock flash.'),
  m('Infinix', 'Infinix Note 12', 'X663', 'MTK Helio G88 / G96', MTK, 'Check 4G/5G variant (X663 vs X670) before flashing stock firmware.'),
  m('Infinix', 'Infinix Note 30', 'X6833B', 'MTK Helio G99', MTK, 'Modern Helio G99 platform; use updated MediaTek VCOM signed drivers.'),
  m('Infinix', 'Infinix Note 40', 'X6853', 'MTK Helio G99 Ultimate', MTK, 'XOS 14 diagnostics, Smart Switch / ADB data migration & official update.'),
  m('Infinix', 'Infinix Smart 7', 'X6515', 'Unisoc SC9863A', SPD, 'Entry-level UNISOC platform; check HD vs Plus sub-variant.'),
  m('Infinix', 'Infinix Smart 8', 'X6525', 'Unisoc T606', SPD, 'UNISOC T606 USB driver & official stock recovery maintenance.'),
  m('Infinix', 'Infinix Zero 30', 'X6731B', 'MTK Dimensity 8020 / G99', MTK, 'Verify 4G (X6731B) vs 5G (X6731) board before firmware restoration.'),

  // ===== TECNO (18) =====
  m('Tecno', 'Tecno Spark 6', 'KE7', 'MTK Helio G70', MTK, 'Recovery Mode (Vol Up + Power), HiOS 7 official stock maintenance.'),
  m('Tecno', 'Tecno Spark 7', 'KF6', 'MTK Helio A25 / G70', MTK, 'Check KF6 vs KF6j vs KF6i variant; install MediaTek VCOM drivers.'),
  m('Tecno', 'Tecno Spark 8C', 'KG5k', 'Unisoc T606', SPD, 'UNISOC T606 board; match exact KG5k/KG5j build number before stock restore.'),
  m('Tecno', 'Tecno Spark 9', 'KG5p', 'MTK Helio G37', MTK, 'Recovery diagnostics & HiOS 8.6 official package check.'),
  m('Tecno', 'Tecno Spark 10', 'KI5q', 'MTK Helio G37', MTK, 'Verify 4G KI5q vs 5G KI8 model sticker before downloading firmware.'),
  m('Tecno', 'Tecno Spark 10C', 'KI5k', 'Unisoc T606', SPD, 'UNISOC T606 platform; requires signed SCI USB serial drivers.'),
  m('Tecno', 'Tecno Spark 10 Pro', 'KI7', 'MTK Helio G88', MTK, 'HiOS 12.6 official stock restore & ADB diagnostics.'),
  m('Tecno', 'Tecno Spark 20', 'KJ5', 'MTK Helio G85', MTK, 'Recovery Mode (Vol Up + Power), HiOS 13 official firmware service.'),
  m('Tecno', 'Tecno Spark 20C', 'BG7', 'MTK Helio G36', MTK, 'Confirm BG7 vs BG7n region code before stock update.'),
  m('Tecno', 'Tecno Spark 20 Pro', 'KJ6', 'MTK Helio G99', MTK, 'Helio G99 platform; ensure latest MTK VCOM & ADB drivers.'),
  m('Tecno', 'Tecno Pop 5', 'BD2', 'Unisoc SC9863A', SPD, 'UNISOC Go Edition firmware verification; match exact build string.'),
  m('Tecno', 'Tecno Pop 6', 'BE7', 'Unisoc SC9863A', SPD, 'Verify BE7 vs BE7j (Go Edition) before stock package restore.'),
  m('Tecno', 'Tecno Pop 7', 'BF6', 'Unisoc SC9863A', SPD, 'UNISOC USB driver setup & official factory recovery diagnostics.'),
  m('Tecno', 'Tecno Pop 8', 'BG6', 'Unisoc T606', SPD, 'HiOS 13 Go / UNISOC T606 official stock restore workflow.'),
  m('Tecno', 'Tecno Camon 19', 'CI6n', 'MTK Helio G85', MTK, 'Check CI6 vs CI6n (NFC) variant before official firmware flash.'),
  m('Tecno', 'Tecno Camon 20', 'CK6', 'MTK Helio G85', MTK, 'Recovery / Fastboot diagnostics & HiOS 13 official stock maintenance.'),
  m('Tecno', 'Tecno Camon 30', 'CL6', 'MTK Helio G99 Ultimate', MTK, 'Confirm 4G (CL6) vs 5G (CL7) variant prior to software service.'),
  m('Tecno', 'Tecno Pova 5', 'LH7n', 'MTK Helio G99', MTK, 'High-capacity battery diagnostics & official HiOS stock package.'),

  // ===== ITEL (10) =====
  m('Itel', 'Itel A48', 'L6006', 'Unisoc SC9832E', SPD, 'UNISOC SCI drivers; match exact L6006 build tag before stock restore.'),
  m('Itel', 'Itel A49', 'A661L', 'Unisoc SC9832E', SPD, 'Android Go official firmware & Recovery wipe cache diagnostics.'),
  m('Itel', 'Itel A58', 'A661W', 'Unisoc SC7731E', SPD, '3G UNISOC SC7731E board; verify L6006/A661W label under battery cover.'),
  m('Itel', 'Itel A60', 'A662L', 'Unisoc SC9832E', SPD, 'UNISOC USB serial driver & official factory package.'),
  m('Itel', 'Itel A70', 'A665L', 'Unisoc T603', SPD, 'Itel OS 13 Go / UNISOC T603 official stock service.'),
  m('Itel', 'Itel P40', 'P662L', 'Unisoc SC9863A', SPD, 'Check RAM/storage regional build before official firmware flash.'),
  m('Itel', 'Itel P55', 'P663L', 'Unisoc T606 / Dimensity 6080', SPD, 'Confirm 4G vs 5G board variant before driver & firmware selection.'),
  m('Itel', 'Itel S23', 'S665L', 'Unisoc T606', SPD, 'UNISOC T606 USB driver & official ResearchDownload stock package.'),
  m('Itel', 'Itel S23+', 'S681LN', 'Unisoc T616', SPD, 'AMOLED T616 variant; use official signed stock image.'),
  m('Itel', 'Itel Vision 3', 'S661LP', 'Unisoc SC9863A', SPD, 'UNISOC SCI driver & official recovery diagnostics.'),

  // ===== SAMSUNG (20) =====
  m('Samsung', 'Samsung Galaxy A03', 'A035F', 'Unisoc T606', SAM, 'Download Mode (Vol Up + Vol Down + USB cable), check Binary (U/S) bit before Odin flash.'),
  m('Samsung', 'Samsung Galaxy A03s', 'A037F', 'MTK Helio P35', SAM, 'MediaTek / Samsung Download Mode; verify U/S bit matches Odin firmware.'),
  m('Samsung', 'Samsung Galaxy A04', 'A045F', 'MTK Helio P35', SAM, 'Check CSC & Binary bit in Recovery Mode before official Odin restore.'),
  m('Samsung', 'Samsung Galaxy A04e', 'A042F', 'MTK Helio P35', SAM, 'Download Mode (Vol Up + Vol Down + USB), One UI Core official Odin service.'),
  m('Samsung', 'Samsung Galaxy A05', 'A055F', 'MTK Helio G85', SAM, 'Download Mode & Samsung USB driver; never downgrade Binary bit.'),
  m('Samsung', 'Samsung Galaxy A05s', 'A057F', 'Snapdragon 680', SAM, 'Qualcomm Snapdragon platform; Odin Download Mode with matching CSC/Binary.'),
  m('Samsung', 'Samsung Galaxy A12', 'A125F', 'MTK Helio P35', SAM, 'Distinguish A125F (Helio P35) vs A127F (Exynos 850) before flashing Odin BL/AP.'),
  m('Samsung', 'Samsung Galaxy A13', 'A135F', 'Exynos 850', SAM, 'Verify A135F (Exynos) vs A137F (Helio G80) in Download/Recovery Mode.'),
  m('Samsung', 'Samsung Galaxy A14', 'A145F', 'Exynos 850 / Helio G80', SAM, 'Check sub-model (A145F vs A145P vs A146B 5G) & Binary bit in Recovery.'),
  m('Samsung', 'Samsung Galaxy A15', 'A155F', 'MTK Helio G99', SAM, 'One UI 6 official Odin restore; match regional CSC & bootloader bit.'),
  m('Samsung', 'Samsung Galaxy A23', 'A235F', 'Snapdragon 680', SAM, 'Verify 4G (A235F) vs 5G (A236B) & Binary version before Odin restore.'),
  m('Samsung', 'Samsung Galaxy A24', 'A245F', 'MTK Helio G99', SAM, 'Download Mode (Vol Up + Vol Down + USB); use latest Odin3 v3.14.4.'),
  m('Samsung', 'Samsung Galaxy A32', 'A325F', 'MTK Helio G80', SAM, 'Verify A325F (4G) vs A326B (5G Dimensity 720) before firmware download.'),
  m('Samsung', 'Samsung Galaxy A34', 'A346E', 'MTK Dimensity 1080', SAM, 'Check CSC region & Binary revision for official Samsung Smart Switch / Odin.'),
  m('Samsung', 'Samsung Galaxy A52', 'A525F', 'Snapdragon 720G', SAM, 'Qualcomm 720G; verify A525F vs A526B 5G vs A528B (A52s).'),
  m('Samsung', 'Samsung Galaxy A54', 'A546E', 'Exynos 1380', SAM, 'Official Smart Switch emergency recovery or matched Binary Odin 4-file flash.'),
  m('Samsung', 'Samsung Galaxy S21', 'G991B', 'Exynos 2100 / SD 888', SAM, 'Verify B (Exynos Global) vs U/U1 (Snapdragon US) before Odin restore.'),
  m('Samsung', 'Samsung Galaxy S22', 'S901B', 'Exynos 2200 / SD 8 Gen 1', SAM, 'Flagship Odin 4-file service; match exact CSC and Binary bit.'),
  m('Samsung', 'Samsung Galaxy S23', 'S911B', 'Snapdragon 8 Gen 2', SAM, 'Global Snapdragon 8 Gen 2; official Smart Switch & Odin Download Mode.'),
  m('Samsung', 'Samsung Galaxy S24', 'S921B', 'Exynos 2400 / SD 8 Gen 3', SAM, 'Verify B vs U/N region code; official One UI firmware service.'),

  // ===== XIAOMI / MI (16) =====
  m('Xiaomi / Mi', 'Redmi 9', 'M2004J19G', 'MTK Helio G80', MTK, 'Fastboot Mode (Vol Down + Power), Mi PC Suite / official Mi Flash fastboot ROM.'),
  m('Xiaomi / Mi', 'Redmi 9A', 'M2006C3LG', 'MTK Helio G25', MTK, 'Verify global vs India/China codename (dandelion) before MIUI official flash.'),
  m('Xiaomi / Mi', 'Redmi 9C', 'M2006C3MG', 'MTK Helio G35', MTK, 'Codename angelica; check NFC vs standard before stock Fastboot restore.'),
  m('Xiaomi / Mi', 'Redmi 10', '21061119AG', 'MTK Helio G88', MTK, 'Codename selene; verify MIUI Global vs EEA/India ROM region.'),
  m('Xiaomi / Mi', 'Redmi 10C', '220333QAG', 'Snapdragon 680', QCOM, 'Codename fog; Fastboot Mode & official Qualcomm USB drivers.'),
  m('Xiaomi / Mi', 'Redmi 12', '23053RN02Y', 'MTK Helio G88', MTK, 'Codename fire; check 4G vs 5G (sky) codename before flashing HyperOS/MIUI.'),
  m('Xiaomi / Mi', 'Redmi 12C', '22120RN86G', 'MTK Helio G85', MTK, 'Codename earth; Fastboot / Recovery (Mi Assistant) official diagnostics.'),
  m('Xiaomi / Mi', 'Redmi 13C', '23100RN82L', 'MTK Helio G85', MTK, 'Verify 4G (gale) vs 5G (air) codename; HyperOS official OTA/Fastboot package.'),
  m('Xiaomi / Mi', 'Redmi A1', '220733SL', 'MTK Helio A22', MTK, 'Android Go codename ice; MTK VCOM & Fastboot official recovery.'),
  m('Xiaomi / Mi', 'Redmi A2', '23028RN4DG', 'MTK Helio G36', MTK, 'Codename water; check exact regional ROM before stock restore.'),
  m('Xiaomi / Mi', 'Redmi A3', '23129RN51X', 'MTK Helio G36', MTK, 'Codename blue; Android 14 Go Fastboot / Recovery service.'),
  m('Xiaomi / Mi', 'Redmi Note 10', 'M2101K7AG', 'Snapdragon 678', QCOM, 'Codename mojito/sunny; distinguish 4G vs Note 10S (rosemary, MTK) vs 5G (camellian).'),
  m('Xiaomi / Mi', 'Redmi Note 11', '2201117TG', 'Snapdragon 680', QCOM, 'Codename spes; check NFC (spesn) vs standard before HyperOS/MIUI Fastboot flash.'),
  m('Xiaomi / Mi', 'Redmi Note 12', '23021RAAEG', 'Snapdragon 685', QCOM, 'Codename tapas/topaz; verify NFC & 4G vs 5G (sunstone) build.'),
  m('Xiaomi / Mi', 'Redmi Note 13', '23129RAA4G', 'Snapdragon 685', QCOM, 'Codename sapphire/sapphiren; Fastboot & Mi Assistant diagnostics.'),
  m('Xiaomi / Mi', 'Poco X3 Pro', 'M2102J20SG', 'Snapdragon 860', QCOM, 'Codename vayu; check PMIC/reball health before firmware updates on heavy-use units.'),

  // ===== VIVO (14) =====
  m('Vivo', 'Vivo Y11', '1906', 'Snapdragon 439', QCOM, 'Qualcomm 439; Funtouch OS Recovery update & official Vivo Support tool.'),
  m('Vivo', 'Vivo Y12', '1904', 'MTK Helio P22', MTK, 'Check 1904 (MTK P22) vs Y12s (V2026) hardware revision before servicing.'),
  m('Vivo', 'Vivo Y15', '1901', 'MTK Helio P22', MTK, 'MediaTek VCOM driver; Fastboot/Recovery stock firmware update.'),
  m('Vivo', 'Vivo Y15s', 'V2120', 'MTK Helio P35', MTK, 'Android Go Funtouch platform; verify PD2140F regional software package.'),
  m('Vivo', 'Vivo Y16', 'V2204', 'MTK Helio P35', MTK, 'Recovery Mode (Vol Up + Power) & official PD2216F OTA package check.'),
  m('Vivo', 'Vivo Y17s', 'V2310', 'MTK Helio G85', MTK, 'MediaTek Helio G85 platform; use signed Vivo USB & ADB drivers.'),
  m('Vivo', 'Vivo Y20', 'V2027', 'Snapdragon 460', QCOM, 'Qualcomm 460; distinguish V2027 vs Y20i (V2032) vs Y20s [G] (MTK G80).'),
  m('Vivo', 'Vivo Y21', 'V2111', 'MTK Helio P35', MTK, 'Verify V2111 vs Y21s (Helio G80) / Y21T (SD 680) variant code.'),
  m('Vivo', 'Vivo Y22', 'V2207', 'MTK Helio G85', MTK, 'Recovery diagnostics & official PD2226F firmware verification.'),
  m('Vivo', 'Vivo Y27', 'V2249', 'MTK Helio G85', MTK, 'Check 4G (V2249) vs 5G (Dimensity 6020) hardware variant.'),
  m('Vivo', 'Vivo Y33s', 'V2109', 'MTK Helio G80', MTK, 'Funtouch OS stock maintenance & official ADB/VCOM drivers.'),
  m('Vivo', 'Vivo Y36', 'V2247', 'Snapdragon 680', QCOM, 'Qualcomm SD 680; verify 4G (V2247) vs 5G (V2248 Dimensity 6020).'),
  m('Vivo', 'Vivo V23e', 'V2116', 'MTK Helio G96', MTK, 'Check 4G (V2116) vs 5G (V2126 Dimensity 810) before stock update.'),
  m('Vivo', 'Vivo V29', 'V2250', 'Snapdragon 778G', QCOM, 'Qualcomm 778G flagship mid-ranger; official Vivo USB driver & Recovery check.'),

  // ===== OPPO (14) =====
  m('Oppo', 'Oppo A15', 'CPH2185', 'MTK Helio P35', MTK, 'Recovery Mode (Vol Down + Power); check CPH2185 vs A15s (CPH2179).'),
  m('Oppo', 'Oppo A16', 'CPH2269', 'MTK Helio G35', MTK, 'Verify CPH2269 (A16) vs CPH2271 (A16K) / CPH2273 (A16s) before service.'),
  m('Oppo', 'Oppo A17', 'CPH2477', 'MTK Helio G35', MTK, 'ColorOS 12.1 official diagnostics & Recovery wipe/update.'),
  m('Oppo', 'Oppo A18', 'CPH2591', 'MTK Helio G85', MTK, 'ColorOS 13.1 MTK G85 platform; use updated Oppo/MTK signed drivers.'),
  m('Oppo', 'Oppo A38', 'CPH2579', 'MTK Helio G85', MTK, 'Recovery Mode & official ColorOS firmware integrity check.'),
  m('Oppo', 'Oppo A53', 'CPH2127', 'Snapdragon 460', QCOM, 'Qualcomm SD 460; verify CPH2127 vs CPH2139 (A53s).'),
  m('Oppo', 'Oppo A54', 'CPH2239', 'MTK Helio P35', MTK, 'Confirm 4G (CPH2239) vs 5G (CPH2195 SD 480) before servicing.'),
  m('Oppo', 'Oppo A55', 'CPH2325', 'MTK Helio G35', MTK, 'Recovery Mode (Vol Down + Power), official ColorOS region check.'),
  m('Oppo', 'Oppo A57', 'CPH2387', 'MTK Helio G35', MTK, 'Note 2022 model (CPH2387 MTK) vs legacy 2016 CPH1701 (SD 435).'),
  m('Oppo', 'Oppo A58', 'CPH2577', 'MTK Helio G85', MTK, 'Distinguish 4G (CPH2577 Helio G85) vs 5G (PHJ110 Dimensity 700).'),
  m('Oppo', 'Oppo A76', 'CPH2375', 'Snapdragon 680', QCOM, 'Qualcomm 680 platform; official Oppo USB drivers & Recovery diagnostics.'),
  m('Oppo', 'Oppo A78', 'CPH2565', 'Snapdragon 680 / Dimensity 700', QCOM, 'Check CPH2565 (4G SD680) vs CPH2483 (5G MTK) before driver setup.'),
  m('Oppo', 'Oppo Reno 8', 'CPH2359', 'MTK Dimensity 1300', MTK, 'Verify CPH2359 (5G) vs CPH2457 (Reno 8T MTK G99) vs Reno 8 4G (SD 680).'),
  m('Oppo', 'Oppo Reno 10', 'CPH2531', 'MTK Dimensity 7050', MTK, 'Official ColorOS 13.1/14 service diagnostics & OTA restore.'),

  // ===== MOTOROLA (10) =====
  m('Motorola', 'Moto E7', 'XT2095', 'MTK Helio G25', MTK, 'Fastboot Mode (Vol Down + Power); use Motorola Device Manager + RSA official rescue.'),
  m('Motorola', 'Moto E13', 'XT2345', 'Unisoc T606', SPD, 'UNISOC T606 platform; Lenovo/Motorola Software Fix (RSA) official stock restore.'),
  m('Motorola', 'Moto G13', 'XT2331', 'MTK Helio G85', MTK, 'Fastboot bootloader info (`fastboot getvar all`), official Motorola RSA firmware.'),
  m('Motorola', 'Moto G14', 'XT2341', 'Unisoc T616', SPD, 'UNISOC T616 + Motorola Fastboot; verify XT2341-2 vs XT2341-3 carrier code.'),
  m('Motorola', 'Moto G22', 'XT2231', 'MTK Helio G37', MTK, 'Official Lenovo Rescue & Smart Assistant (RSA) USB service.'),
  m('Motorola', 'Moto G31', 'XT2173', 'MTK Helio G85', MTK, 'Fastboot Mode & Motorola USB Driver; match exact carrier channel ID.'),
  m('Motorola', 'Moto G32', 'XT2235', 'Snapdragon 680', QCOM, 'Qualcomm SD 680; official Fastboot & RSA firmware recovery.'),
  m('Motorola', 'Moto G54', 'XT2343', 'MTK Dimensity 7020', MTK, '5G Dimensity platform; verify XT2343-1 vs XT2343-2 before RSA restore.'),
  m('Motorola', 'Moto G Power 2022', 'XT2165', 'MTK Helio G37', MTK, 'US carrier variant; check cid/carrier channel via Fastboot before flashing.'),
  m('Motorola', 'Motorola Edge 40', 'XT2303', 'MTK Dimensity 8020', MTK, 'Flagship Fastboot / Ready For diagnostics & official RSA service.'),

  // ===== REALME (10) =====
  m('Realme', 'Realme C11', 'RMX2185', 'MTK Helio G35', MTK, 'Note RMX2185 (2020 MTK G35) vs C11 2021 RMX3231 (Unisoc SC9863A).'),
  m('Realme', 'Realme C21Y', 'RMX3261', 'Unisoc T610', SPD, 'UNISOC T610 platform; Recovery (Vol Down + Power) & SCI USB drivers.'),
  m('Realme', 'Realme C30', 'RMX3581', 'Unisoc T612', SPD, 'Android Go / UNISOC T612; verify RMX3581 vs C30s (SC9863A).'),
  m('Realme', 'Realme C33', 'RMX3624', 'Unisoc T612', SPD, 'UNISOC T612 USB driver & official Realme UI S Edition package.'),
  m('Realme', 'Realme C35', 'RMX3511', 'Unisoc T616', SPD, 'UNISOC T616 hardware; match RMX3511 exact region build.'),
  m('Realme', 'Realme C51', 'RMX3830', 'Unisoc T612', SPD, 'Realme UI T Edition (T612); use official UNISOC ResearchDownload tools.'),
  m('Realme', 'Realme C53', 'RMX3760', 'Unisoc T612', SPD, 'Confirm RMX3760 (Global) vs Indian variant before stock restore.'),
  m('Realme', 'Realme C55', 'RMX3710', 'MTK Helio G88', MTK, 'MediaTek Helio G88; Recovery Mode & official Realme OTA package.'),
  m('Realme', 'Realme Narzo 50', 'RMX3286', 'MTK Helio G96', MTK, 'Verify Narzo 50 4G (RMX3286) vs 50A (G85) vs 50 5G (Dimensity 810).'),
  m('Realme', 'Realme 11 Pro', 'RMX3771', 'MTK Dimensity 7050', MTK, 'Curved AMOLED 5G; official Realme UI 4.0/5.0 diagnostics & recovery.'),

  // ===== HUAWEI (6) =====
  m('Huawei', 'Huawei Y6p', 'MED-LX9', 'MTK Helio P22', KIRIN, 'Huawei HMS/AppGallery device; HiSuite PC backup & eRecovery (Vol Up + Power).'),
  m('Huawei', 'Huawei Y7a', 'PPA-LX2', 'Kirin 710A', KIRIN, 'Kirin 710A platform; HiSuite USB driver & EMUI eRecovery diagnostics.'),
  m('Huawei', 'Huawei Y9a', 'FRL-L22', 'MTK Helio G80', KIRIN, 'EMUI 10.1 official HiSuite restore & Wi-Fi eRecovery check.'),
  m('Huawei', 'Huawei Nova 9', 'NAM-LX9', 'Snapdragon 778G 4G', QCOM, 'Qualcomm 778G 4G; HiSuite PC repair & EMUI system recovery.'),
  m('Huawei', 'Huawei Nova Y70', 'MGA-LX9', 'Kirin 710A', KIRIN, 'Large battery diagnostics & official HiSuite / eRecovery workflow.'),
  m('Huawei', 'Huawei P30 Lite', 'MAR-LX1A', 'Kirin 710', KIRIN, 'Google Mobile Services model; verify MAR-LX1A vs MAR-LX1M region cust version.'),

  // ===== ONEPLUS (6) =====
  m('OnePlus', 'OnePlus Nord N10', 'BE2029', 'Snapdragon 690', QCOM, 'Fastboot (Vol Up + Vol Down + Power), check EU/Global/T-Mobile variant.'),
  m('OnePlus', 'OnePlus Nord N20', 'GN2200', 'Snapdragon 695', QCOM, 'Qualcomm 695; verify T-Mobile vs unlocked carrier build before OxygenOS restore.'),
  m('OnePlus', 'OnePlus Nord N200', 'DE2117', 'Snapdragon 480', QCOM, 'Qualcomm 480 5G; Fastboot & official OxygenOS local upgrade.'),
  m('OnePlus', 'OnePlus Nord CE 2', 'IV2201', 'MTK Dimensity 900', MTK, 'MediaTek Dimensity 900; verify IV2201 vs Nord CE 2 Lite (CPH2381 SD695).'),
  m('OnePlus', 'OnePlus Nord CE 3 Lite', 'CPH2465', 'Snapdragon 695', QCOM, 'OxygenOS 13/14 local package updater & Fastboot/Recovery service.'),
  m('OnePlus', 'OnePlus 11', 'CPH2449', 'Snapdragon 8 Gen 2', QCOM, 'Confirm Global (CPH2449) vs India (CPH2447) vs US (CPH2451) OxygenOS build.'),

  // ===== NOKIA (6) =====
  m('Nokia', 'Nokia C10', 'TA-1342', 'Unisoc SC7331E', SPD, 'Android Go UNISOC 3G board; check exact TA-1342/TA-1351 variant.'),
  m('Nokia', 'Nokia C21 Plus', 'TA-1433', 'Unisoc SC9863A', SPD, 'UNISOC Android Go; Recovery Mode (Power + Vol Up) & official factory reset.'),
  m('Nokia', 'Nokia C31', 'TA-1493', 'Unisoc SC9863A', SPD, 'Confirm TA-xxxx code on SIM tray/box before firmware download.'),
  m('Nokia', 'Nokia G10', 'TA-1334', 'MTK Helio G25', MTK, 'MediaTek Helio G25; Fastboot & Recovery official Nokia maintenance.'),
  m('Nokia', 'Nokia G21', 'TA-1418', 'Unisoc T606', SPD, 'UNISOC T606 platform; verify TA-1418 vs TA-1412 regional build.'),
  m('Nokia', 'Nokia G42', 'TA-1581', 'Snapdragon 480+', QCOM, 'Qualcomm SD 480+ QuickFix design; official Fastboot & Android 13/14 service.'),
];

module.exports = { DEFAULT_MODELS };
