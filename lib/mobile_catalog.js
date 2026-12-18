// Curated catalog of international smartphones released from 2023 onward.
// These entries are catalog records; detailed method guides can be added later.

const catalog = [
  ['Samsung', ['Galaxy S23', 'Galaxy S23+', 'Galaxy S23 Ultra', 'Galaxy S23 FE', 'Galaxy S24', 'Galaxy S24+', 'Galaxy S24 Ultra', 'Galaxy S24 FE', 'Galaxy S25', 'Galaxy S25+', 'Galaxy S25 Ultra', 'Galaxy S25 Edge', 'Galaxy S25 FE', 'Galaxy Z Fold5', 'Galaxy Z Flip5', 'Galaxy Z Fold6', 'Galaxy Z Flip6', 'Galaxy Z Fold7', 'Galaxy Z Flip7', 'Galaxy Z Flip7 FE', 'Galaxy A14', 'Galaxy A14 5G', 'Galaxy A15', 'Galaxy A15 5G', 'Galaxy A16', 'Galaxy A16 5G', 'Galaxy A25 5G', 'Galaxy A26 5G', 'Galaxy A35 5G', 'Galaxy A36 5G', 'Galaxy A55 5G', 'Galaxy A56 5G', 'Galaxy M14', 'Galaxy M14 5G', 'Galaxy M15 5G', 'Galaxy M16 5G', 'Galaxy M34 5G', 'Galaxy M35 5G', 'Galaxy M54 5G', 'Galaxy M55 5G', 'Galaxy M56 5G']],
  ['Xiaomi', ['Xiaomi 13', 'Xiaomi 13 Pro', 'Xiaomi 13 Ultra', 'Xiaomi 14', 'Xiaomi 14 Ultra', 'Xiaomi 15', 'Xiaomi 15 Ultra', 'Xiaomi 14T', 'Xiaomi 14T Pro', 'Xiaomi 15T', 'Xiaomi 15T Pro', 'Redmi 12', 'Redmi 12 5G', 'Redmi 13', 'Redmi 13 5G', 'Redmi Note 12', 'Redmi Note 12 5G', 'Redmi Note 12 Pro', 'Redmi Note 12 Pro+', 'Redmi Note 13', 'Redmi Note 13 5G', 'Redmi Note 13 Pro', 'Redmi Note 13 Pro 5G', 'Redmi Note 13 Pro+', 'Redmi Note 14', 'Redmi Note 14 5G', 'Redmi Note 14 Pro', 'Redmi Note 14 Pro 5G', 'Redmi Note 14 Pro+', 'POCO F5', 'POCO F5 Pro', 'POCO F6', 'POCO F6 Pro', 'POCO F7', 'POCO F7 Pro', 'POCO X6', 'POCO X6 Pro', 'POCO X7', 'POCO X7 Pro', 'POCO M6', 'POCO M6 Pro', 'POCO M7']],
  ['Google', ['Pixel 8', 'Pixel 8 Pro', 'Pixel 8a', 'Pixel 9', 'Pixel 9 Pro', 'Pixel 9 Pro XL', 'Pixel 9 Pro Fold', 'Pixel 9a', 'Pixel Fold', 'Pixel 10', 'Pixel 10 Pro', 'Pixel 10 Pro XL', 'Pixel 10 Pro Fold', 'Pixel 10a']],
  ['OnePlus', ['OnePlus 11', 'OnePlus 11R', 'OnePlus 12', 'OnePlus 12R', 'OnePlus 13', 'OnePlus 13R', 'OnePlus 13S', 'OnePlus Ace 3', 'OnePlus Ace 3 Pro', 'OnePlus Ace 5', 'OnePlus Nord 3', 'OnePlus Nord 4', 'OnePlus Nord CE 3', 'OnePlus Nord CE 3 Lite', 'OnePlus Nord CE 4', 'OnePlus Nord CE 4 Lite', 'OnePlus Open', 'OnePlus Open 2', 'OnePlus Pad Go']],
  ['Oppo', ['Find N3', 'Find N3 Flip', 'Find X6', 'Find X6 Pro', 'Find X7', 'Find X7 Ultra', 'Find X8', 'Find X8 Pro', 'Find X8 Ultra', 'Reno 10', 'Reno 10 Pro', 'Reno 10 Pro+', 'Reno 11', 'Reno 11 Pro', 'Reno 11F', 'Reno 12', 'Reno 12 Pro', 'Reno 12F', 'Reno 13', 'Reno 13 Pro', 'Reno 13F', 'Reno 14', 'Reno 14 Pro', 'Reno 14F', 'A38', 'A58', 'A59', 'A79', 'A3', 'A3 Pro', 'A5', 'A5 Pro', 'A60']],
  ['Vivo', ['X100', 'X100 Pro', 'X100 Ultra', 'X200', 'X200 Pro', 'X200 Ultra', 'X Fold3', 'X Fold3 Pro', 'X Fold5', 'V27', 'V27 Pro', 'V29', 'V29e', 'V29 Pro', 'V30', 'V30e', 'V30 Pro', 'V40', 'V40e', 'V40 Pro', 'V50', 'V50e', 'V50 Lite', 'Y27', 'Y28', 'Y28s', 'Y29', 'Y36', 'Y56', 'Y58', 'Y100', 'Y200', 'Y200e', 'Y200 Pro']],
  ['Realme', ['GT 5', 'GT 5 Pro', 'GT 6', 'GT 6T', 'GT 7', 'GT 7 Pro', 'GT 7T', 'GT Neo 5', 'GT Neo 6', 'GT Neo 6 SE', 'GT Neo 7', '13', '13 Plus', '13 Pro', '13 Pro+', '14', '14 Pro', '14 Pro+', '14x', 'Narzo 60', 'Narzo 60 Pro', 'Narzo 60x', 'Narzo 70', 'Narzo 70 Pro', 'Narzo 70x', 'Narzo 80', 'Narzo 80 Pro', 'Narzo 80x', 'C55', 'C61', 'C63', 'C67', 'C75', 'C75x']],
  ['Motorola', ['Razr 40', 'Razr 40 Ultra', 'Razr 50', 'Razr 50 Ultra', 'Razr 60', 'Razr 60 Ultra', 'Edge 40', 'Edge 40 Neo', 'Edge 40 Pro', 'Edge 50', 'Edge 50 Fusion', 'Edge 50 Neo', 'Edge 50 Pro', 'Edge 50 Ultra', 'Edge 60', 'Edge 60 Fusion', 'Edge 60 Pro', 'Moto G14', 'Moto G24', 'Moto G34', 'Moto G54', 'Moto G84', 'Moto G85', 'Moto G Power 5G', 'Moto G Stylus 5G', 'Moto G Play']],
  ['Honor', ['Magic5', 'Magic5 Pro', 'Magic5 Lite', 'Magic6', 'Magic6 Pro', 'Magic7', 'Magic7 Pro', 'Magic V2', 'Magic V3', 'Magic V4', 'Magic Vs3', 'X8a', 'X9a', 'X9b', 'X9c', 'X9c Smart', '90', '90 Lite', '90 Pro', '200', '200 Pro', '200 Lite', '200 Smart', '400', '400 Pro', '400 Lite']],
  ['Huawei', ['P60', 'P60 Pro', 'P60 Art', 'Pura 70', 'Pura 70 Pro', 'Pura 70 Ultra', 'Pura 80', 'Pura 80 Pro', 'Pura 80 Ultra', 'Mate 60', 'Mate 60 Pro', 'Mate 60 Pro+', 'Mate 70', 'Mate 70 Pro', 'Mate X5', 'Mate X6', 'Nova 11', 'Nova 11 Pro', 'Nova 12', 'Nova 12 Pro', 'Nova 12 Ultra', 'Nova 13', 'Nova 13 Pro']],
  ['Tecno', ['Camon 20', 'Camon 20 Pro', 'Camon 20 Premier', 'Camon 30', 'Camon 30 Pro', 'Camon 30 Premier', 'Camon 40', 'Camon 40 Pro', 'Camon 40 Premier', 'Spark 20', 'Spark 20 Pro', 'Spark 20 Pro+', 'Spark 20C', 'Spark 30', 'Spark 30 Pro', 'Spark 30C', 'Pova 5', 'Pova 5 Pro', 'Pova 6', 'Pova 6 Pro', 'Pova 7', 'Pova 7 Pro', 'Megapad 11']],
  ['Infinix', ['Note 30', 'Note 30 Pro', 'Note 30 VIP', 'Note 40', 'Note 40 Pro', 'Note 40 Pro+', 'Note 50', 'Note 50 Pro', 'Note 50 Pro+', 'Zero 30', 'Zero 30 5G', 'Zero 40', 'Zero 40 5G', 'Hot 30', 'Hot 30i', 'Hot 40', 'Hot 40i', 'Hot 40 Pro', 'Hot 50', 'Hot 50i', 'Hot 50 Pro', 'Hot 50 Pro+', 'GT 20 Pro', 'GT 30', 'GT 30 Pro']],
  ['Itel', ['S23', 'S23+', 'S24', 'S25', 'S25 Ultra', 'A70', 'A70 Pro', 'A50', 'A60', 'A60s', 'P55', 'P55+', 'P55 5G', 'P65', 'RS4']],
  ['Nokia', ['XR21', 'G42 5G', 'G310 5G', 'G22', 'G42', 'G60 5G', 'C32', 'C22', 'C12', 'C12 Pro', 'C31', 'G11 Plus', 'G21', 'T21']],
  ['Sony', ['Xperia 1 V', 'Xperia 1 VI', 'Xperia 5 V', 'Xperia 10 V', 'Xperia 10 VI', 'Xperia 5 IV', 'Xperia 10 IV']],
];

const OFFICIAL_SOURCES = [
  'UMT: https://ultimate-multitool.com/',
  'Z3X: https://z3x-team.com/',
  'EFT: https://eftpro.com/',
  'Miracle: https://www.miraclebox.com/',
  'Infinity CM2: https://infinity-box.com/',
  'Hydra: https://hydra-tool.com/',
  'SP Flash Tool: https://spflashtool.com/',
];

function cpuFor(brand, title) {
  const exact = {
    'Google|Pixel Fold': 'Google Tensor G2',
    'OnePlus|OnePlus 11R': 'Qualcomm Snapdragon 8+ Gen 1',
    'OnePlus|OnePlus 13R': 'Qualcomm Snapdragon 8 Gen 3',
    'Xiaomi|Xiaomi 14T': 'MediaTek Dimensity 8300 Ultra',
    'Xiaomi|Xiaomi 14T Pro': 'MediaTek Dimensity 9300',
    'Xiaomi|Xiaomi 15T': 'MediaTek Dimensity 8400 Ultra',
    'Xiaomi|Xiaomi 15T Pro': 'MediaTek Dimensity 9400+',
  };
  const exactMatch = exact[`${brand}|${title}`];
  if (exactMatch) return exactMatch;
  if (brand === 'Samsung') {
    if (/S23 FE/.test(title)) return 'Exynos 2200 / Snapdragon 8 Gen 1 (region/variant dependent)';
    if (/S24 FE/.test(title)) return 'Samsung Exynos 2400e';
    if (/S25 FE/.test(title)) return 'Exact variant-dependent SoC: verify';
    if (/S23/.test(title)) return 'Qualcomm Snapdragon 8 Gen 2 / Exynos 2200 (region/variant dependent)';
    if (/S24/.test(title)) return 'Qualcomm Snapdragon 8 Gen 3 / Samsung Exynos 2400 (region/variant dependent)';
    if (/S25/.test(title)) return 'Qualcomm Snapdragon 8 Elite (region/variant dependent)';
    if (/Z Fold|Z Flip/.test(title)) return 'Snapdragon / Exynos (region/variant dependent)';
  }
  if (brand === 'Google') {
    if (/Pixel 10/.test(title)) return 'Google Tensor G5';
    if (/Pixel 9/.test(title)) return 'Google Tensor G4';
    if (/Pixel 8/.test(title) || /Pixel Fold/.test(title)) return 'Google Tensor G3';
  }
  if (brand === 'OnePlus') {
    if (/13S/.test(title)) return 'Qualcomm Snapdragon 8s Gen 4';
    if (/11/.test(title)) return 'Qualcomm Snapdragon 8 Gen 2';
    if (/12/.test(title)) return 'Qualcomm Snapdragon 8 Gen 3';
    if (/13/.test(title)) return 'Qualcomm Snapdragon 8 Elite';
  }
  if (brand === 'Xiaomi') {
    if (/Xiaomi 13/.test(title)) return 'Qualcomm Snapdragon 8 Gen 2';
    if (/Xiaomi 14/.test(title)) return 'Qualcomm Snapdragon 8 Gen 3';
    if (/Xiaomi 15/.test(title)) return 'Qualcomm Snapdragon 8 Elite';
  }
  if (brand === 'Sony') return 'Qualcomm Snapdragon (exact series/variant requires firmware verification)';
  if (brand === 'Motorola') return 'Qualcomm Snapdragon / MediaTek (exact model variant requires verification)';
  if (brand === 'Huawei' || brand === 'Honor') return 'Kirin / Snapdragon / MediaTek (region and exact model dependent)';
  if (brand === 'Tecno' || brand === 'Infinix' || brand === 'Itel') return 'MediaTek / Unisoc (exact chipset and 32/64-bit architecture require verification)';
  if (brand === 'Nokia') return 'Qualcomm / MediaTek / Unisoc (exact model variant requires verification)';
  if (brand === 'Oppo' || brand === 'Vivo' || brand === 'Realme') return 'MediaTek / Qualcomm (exact model and region variant requires verification)';
  return 'Exact SoC/CPU: verify from model/region firmware';
}

function repairDetails(brand, title) {
  if (brand === 'Samsung') {
    return {
      mode: 'Download Mode / Odin / Recovery / Fastboot (method depends on security patch)',
      method: '1. Back up data. 2. Verify the exact model and bootloader status. 3. Enter Download Mode: hold Volume Up/Down with USB, or use the model-specific key combo. 4. Install matching Samsung/Odin drivers. 5. Use Z3X or UMT only for operations listed in the official support table for that model and firmware. 6. For flashing, use the exact region/CSC firmware and follow the tool vendor warning for anti-rollback and KG/RL state.',
    };
  }
  if (/MediaTek|Unisoc/.test(cpuFor(brand, title))) {
    return {
      mode: 'Preloader / BROM / Download Mode / Test Point (chipset-dependent)',
      method: '1. Back up data and verify the exact SoC, DA/loader, and build. 2. Install matching chipset and USB drivers. 3. Enter Preloader/BROM/Download Mode using the official model procedure. 4. In SP Flash Tool, CM2 MTK, UMT MTK, or Hydra, load only the matching DA and scatter/firmware package. 5. Confirm FRP/authentication support for the current DA/security patch before writing; never use a mismatched scatter or preloader.',
    };
  }
  return {
    mode: 'Fastboot / EDL / Recovery / Test Point (chipset and model dependent)',
    method: '1. Back up data and verify exact model, region, SoC, bootloader, and security patch. 2. Install the OEM and chipset/Qualcomm drivers. 3. Enter the official Fastboot, Recovery, EDL, or test-point mode. 4. Use UMT, CM2, Hydra, Z3X, EFT, or Miracle only if that exact model/firmware appears in the vendor support list. 5. Load the matching loader/firehose and firmware; stop if authorization, antirollback, or signature checks fail.',
  };
}

module.exports = catalog.flatMap(([brand, models]) =>
  models.map(title => {
    const cpu = cpuFor(brand, title);
    const repair = repairDetails(brand, title);
    const toolSupport =
      'UMT: verify exact model/firmware | CM2: verify exact model/firmware | Hydra: verify exact model/firmware | Z3X: verify exact model/security patch | EFT: verify exact model/firmware | Miracle: verify exact model/firmware | SP Flash Tool: chipset/firmware dependent';
    return {
      brand,
      title,
      code: '',
      cpu,
      repair_mode: repair.mode,
      tool_support: toolSupport,
      body: `${repair.method}\n\nFRP/Unlock Safety:\n- FRP is supported only on devices you own or are authorized to repair.\n- The exact model, CPU, region, firmware, bootloader, KG/RL status, and security patch must match.\n- If the vendor support list is absent or the tool is not officially listed, mark status as NOT VERIFIED.\n\nOfficial vendor/model support pages:\n${OFFICIAL_SOURCES.join('\n')}`,
    };
  })
);
