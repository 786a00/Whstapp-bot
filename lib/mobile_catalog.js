// Searchable international smartphone catalog. Exact variant CPUs can be edited per record.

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

const historicalCatalog = [
  ['Samsung', ['Galaxy S9', 'Galaxy S9+', 'Galaxy Note9', 'Galaxy S10e', 'Galaxy S10', 'Galaxy S10+', 'Galaxy S10 5G', 'Galaxy Note10', 'Galaxy Note10+', 'Galaxy Note10 Lite', 'Galaxy S20', 'Galaxy S20+', 'Galaxy S20 Ultra', 'Galaxy S20 FE', 'Galaxy Note20', 'Galaxy Note20 Ultra', 'Galaxy S21', 'Galaxy S21+', 'Galaxy S21 Ultra', 'Galaxy S21 FE', 'Galaxy S22', 'Galaxy S22+', 'Galaxy S22 Ultra', 'Galaxy Z Fold', 'Galaxy Z Fold2', 'Galaxy Z Fold3', 'Galaxy Z Fold4', 'Galaxy Z Flip', 'Galaxy Z Flip3', 'Galaxy Z Flip4', 'Galaxy A2 Core', 'Galaxy A10', 'Galaxy A10s', 'Galaxy A11', 'Galaxy A12', 'Galaxy A13', 'Galaxy A20', 'Galaxy A20s', 'Galaxy A21s', 'Galaxy A22', 'Galaxy A22 5G', 'Galaxy A30', 'Galaxy A30s', 'Galaxy A31', 'Galaxy A32', 'Galaxy A32 5G', 'Galaxy A40', 'Galaxy A41', 'Galaxy A42 5G', 'Galaxy A50', 'Galaxy A50s', 'Galaxy A51', 'Galaxy A51 5G', 'Galaxy A52', 'Galaxy A52 5G', 'Galaxy A52s 5G', 'Galaxy A53 5G', 'Galaxy A70', 'Galaxy A70s', 'Galaxy A71', 'Galaxy A71 5G', 'Galaxy A72', 'Galaxy A73 5G', 'Galaxy A80', 'Galaxy A90 5G', 'Galaxy M10', 'Galaxy M10s', 'Galaxy M11', 'Galaxy M12', 'Galaxy M13', 'Galaxy M20', 'Galaxy M21', 'Galaxy M22', 'Galaxy M30', 'Galaxy M30s', 'Galaxy M31', 'Galaxy M31s', 'Galaxy M32', 'Galaxy M33 5G', 'Galaxy M40', 'Galaxy M51', 'Galaxy M52 5G', 'Galaxy M53 5G', 'Galaxy J2 Core', 'Galaxy J4+', 'Galaxy J6+', 'Galaxy J8']],
  ['Xiaomi', ['Mi 8', 'Mi 8 Lite', 'Mi 8 Pro', 'Mi 9', 'Mi 9 SE', 'Mi 9T', 'Mi 9T Pro', 'Mi Note 10', 'Mi Note 10 Lite', 'Mi 10', 'Mi 10 Pro', 'Mi 10 Lite', 'Mi 10T', 'Mi 10T Pro', 'Mi 11', 'Mi 11 Lite', 'Mi 11 Lite 5G', 'Mi 11 Pro', 'Mi 11 Ultra', 'Mi 11T', 'Mi 11T Pro', 'Xiaomi 12', 'Xiaomi 12 Pro', 'Xiaomi 12 Lite', 'Xiaomi 12T', 'Xiaomi 12T Pro', 'Redmi 6', 'Redmi 6A', 'Redmi 7', 'Redmi 7A', 'Redmi 8', 'Redmi 8A', 'Redmi 9', 'Redmi 9A', 'Redmi 9C', 'Redmi 9T', 'Redmi 10', 'Redmi 10A', 'Redmi 10C', 'Redmi 11 Prime', 'Redmi 11 Prime 5G', 'Redmi Note 5', 'Redmi Note 5 Pro', 'Redmi Note 6 Pro', 'Redmi Note 7', 'Redmi Note 7 Pro', 'Redmi Note 8', 'Redmi Note 8 Pro', 'Redmi Note 9', 'Redmi Note 9 Pro', 'Redmi Note 9S', 'Redmi Note 9T', 'Redmi Note 10', 'Redmi Note 10 Pro', 'Redmi Note 10 Pro Max', 'Redmi Note 10S', 'Redmi Note 10T 5G', 'Redmi Note 11', 'Redmi Note 11S', 'Redmi Note 11 Pro', 'Redmi Note 11 Pro 5G', 'Redmi Note 11 Pro+', 'POCO F1', 'POCO F2 Pro', 'POCO F3', 'POCO F4', 'POCO F4 GT', 'POCO X2', 'POCO X3', 'POCO X3 NFC', 'POCO X3 Pro', 'POCO X4 Pro 5G', 'POCO M2', 'POCO M2 Pro', 'POCO M3', 'POCO M3 Pro 5G', 'POCO M4 Pro', 'POCO M4 Pro 5G', 'POCO C3', 'POCO C31', 'POCO C40', 'POCO C50']],
  ['Google', ['Pixel 3', 'Pixel 3 XL', 'Pixel 3a', 'Pixel 3a XL', 'Pixel 4', 'Pixel 4 XL', 'Pixel 4a', 'Pixel 4a 5G', 'Pixel 5', 'Pixel 5a 5G', 'Pixel 6', 'Pixel 6 Pro', 'Pixel 6a', 'Pixel 7', 'Pixel 7 Pro', 'Pixel 7a']],
  ['OnePlus', ['OnePlus 6', 'OnePlus 6T', 'OnePlus 7', 'OnePlus 7 Pro', 'OnePlus 7T', 'OnePlus 7T Pro', 'OnePlus 8', 'OnePlus 8 Pro', 'OnePlus 8T', 'OnePlus 9', 'OnePlus 9 Pro', 'OnePlus 9R', 'OnePlus 9RT', 'OnePlus 10 Pro', 'OnePlus 10T', 'OnePlus 10R', 'OnePlus Nord', 'OnePlus Nord N10 5G', 'OnePlus Nord N100', 'OnePlus Nord N200 5G', 'OnePlus Nord 2', 'OnePlus Nord 2T', 'OnePlus Nord CE', 'OnePlus Nord CE 2', 'OnePlus Nord CE 2 Lite', 'OnePlus Ace', 'OnePlus Ace Pro']],
  ['Oppo', ['Find X2', 'Find X2 Pro', 'Find X2 Neo', 'Find X2 Lite', 'Find X3', 'Find X3 Pro', 'Find X3 Neo', 'Find X3 Lite', 'Find X5', 'Find X5 Pro', 'Find X5 Lite', 'Reno 2', 'Reno 2F', 'Reno 2Z', 'Reno 3', 'Reno 3 Pro', 'Reno 4', 'Reno 4 Pro', 'Reno 4 Z', 'Reno 5', 'Reno 5 Pro', 'Reno 5 Z', 'Reno 6', 'Reno 6 Pro', 'Reno 6 Z', 'Reno 7', 'Reno 7 Pro', 'Reno 7 Z', 'Reno 8', 'Reno 8 Pro', 'Reno 8T', 'A1k', 'A5 2020', 'A9 2020', 'A12', 'A15', 'A16', 'A16s', 'A17', 'A31', 'A32', 'A33', 'A52', 'A53', 'A54', 'A55', 'A57', 'A72', 'A74', 'A76', 'A77', 'A78', 'A92', 'A94', 'A95']],
  ['Vivo', ['X50', 'X50 Pro', 'X50 Pro+', 'X60', 'X60 Pro', 'X60 Pro+', 'X70', 'X70 Pro', 'X70 Pro+', 'X80', 'X80 Pro', 'X90', 'X90 Pro', 'V15', 'V15 Pro', 'V17', 'V17 Pro', 'V19', 'V20', 'V20 Pro', 'V20 SE', 'V21', 'V21e', 'V23', 'V23 Pro', 'V23e', 'V25', 'V25 Pro', 'V25e', 'Y11', 'Y12', 'Y12s', 'Y15', 'Y17', 'Y19', 'Y20', 'Y20i', 'Y20s', 'Y21', 'Y21s', 'Y22', 'Y30', 'Y31', 'Y33s', 'Y50', 'Y51', 'Y53s', 'Y70', 'Y72 5G', 'Y73', 'Y75 5G', 'Y76 5G']],
  ['Realme', ['Realme 1', 'Realme 2', 'Realme 2 Pro', 'Realme 3', 'Realme 3 Pro', 'Realme 5', 'Realme 5 Pro', 'Realme 5i', 'Realme 6', 'Realme 6 Pro', 'Realme 6i', 'Realme 7', 'Realme 7 Pro', 'Realme 7i', 'Realme 8', 'Realme 8 Pro', 'Realme 8i', 'Realme 8 5G', 'Realme 9', 'Realme 9 Pro', 'Realme 9 Pro+', 'Realme 9i', 'Realme 9i 5G', 'Realme 10', 'Realme 10 Pro', 'Realme 10 Pro+', 'Realme C1', 'Realme C2', 'Realme C3', 'Realme C11', 'Realme C12', 'Realme C15', 'Realme C17', 'Realme C20', 'Realme C21', 'Realme C21s', 'Realme C21Y', 'Realme C25', 'Realme C25Y', 'Realme C30', 'Realme C31', 'Realme C33', 'Realme C35', 'Realme GT', 'Realme GT Neo', 'Realme GT Master Edition', 'Realme GT 2', 'Realme GT 2 Pro', 'Realme GT Neo 2', 'Realme GT Neo 3', 'Realme Narzo 10', 'Realme Narzo 20', 'Realme Narzo 20 Pro', 'Realme Narzo 30', 'Realme Narzo 30 Pro', 'Realme Narzo 50', 'Realme Narzo 50A', 'Realme Narzo 50 Pro']],
  ['Motorola', ['Moto G6', 'Moto G6 Plus', 'Moto G6 Play', 'Moto G7', 'Moto G7 Plus', 'Moto G7 Power', 'Moto G7 Play', 'Moto G8', 'Moto G8 Plus', 'Moto G8 Power', 'Moto G8 Play', 'Moto G9', 'Moto G9 Plus', 'Moto G9 Play', 'Moto G10', 'Moto G10 Power', 'Moto G20', 'Moto G30', 'Moto G31', 'Moto G32', 'Moto G40 Fusion', 'Moto G50', 'Moto G60', 'Moto G60S', 'Moto G71 5G', 'Moto G72', 'Moto G82 5G', 'Moto G100', 'Moto G200 5G', 'Moto E5', 'Moto E6', 'Moto E7', 'Moto E20', 'Moto E30', 'Moto E32', 'Moto E40', 'Motorola One', 'Motorola One Action', 'Motorola One Fusion', 'Motorola One Hyper', 'Motorola One Vision', 'Motorola Edge', 'Motorola Edge+', 'Motorola Edge 20', 'Motorola Edge 20 Pro', 'Motorola Edge 20 Lite', 'Motorola Edge 30', 'Motorola Edge 30 Pro', 'Motorola Edge 30 Fusion', 'Motorola Edge 30 Neo', 'Motorola Razr 2019', 'Motorola Razr 5G', 'Motorola Razr 2022']],
  ['Honor', ['Honor 8X', 'Honor 8A', 'Honor 9X', 'Honor 9X Pro', 'Honor 10 Lite', 'Honor 20', 'Honor 20 Pro', 'Honor 20 Lite', 'Honor 30', 'Honor 30 Pro', 'Honor 30 Pro+', 'Honor 30 Lite', 'Honor 50', 'Honor 50 Pro', 'Honor 50 Lite', 'Honor 60', 'Honor 60 Pro', 'Honor 70', 'Honor 70 Pro', 'Honor 70 Lite', 'Honor X6', 'Honor X7', 'Honor X8', 'Honor X9', 'Honor X10', 'Honor X20', 'Honor X30', 'Honor Play 20', 'Honor Play 30', 'Honor Magic3', 'Honor Magic3 Pro', 'Honor Magic4', 'Honor Magic4 Pro', 'Honor Magic Vs']],
  ['Huawei', ['Huawei P20', 'Huawei P20 Pro', 'Huawei P20 Lite', 'Huawei P30', 'Huawei P30 Pro', 'Huawei P30 Lite', 'Huawei P40', 'Huawei P40 Pro', 'Huawei P40 Pro+', 'Huawei P40 Lite', 'Huawei P50', 'Huawei P50 Pro', 'Huawei P50 Pocket', 'Huawei Mate 20', 'Huawei Mate 20 Pro', 'Huawei Mate 20 X', 'Huawei Mate 20 Lite', 'Huawei Mate 30', 'Huawei Mate 30 Pro', 'Huawei Mate 30 5G', 'Huawei Mate 40', 'Huawei Mate 40 Pro', 'Huawei Mate 40 Pro+', 'Huawei Mate 50', 'Huawei Mate 50 Pro', 'Huawei Mate X', 'Huawei Mate Xs', 'Huawei Mate X2', 'Huawei Nova 3', 'Huawei Nova 3i', 'Huawei Nova 4', 'Huawei Nova 5T', 'Huawei Nova 7', 'Huawei Nova 7i', 'Huawei Nova 8', 'Huawei Nova 8i', 'Huawei Nova 9', 'Huawei Nova 9 SE', 'Huawei Nova 10', 'Huawei Nova 10 Pro']],
  ['Tecno', ['Camon 11', 'Camon 11 Pro', 'Camon 12', 'Camon 12 Air', 'Camon 12 Pro', 'Camon 15', 'Camon 15 Air', 'Camon 15 Premier', 'Camon 16', 'Camon 16 Premier', 'Camon 17', 'Camon 17 Pro', 'Camon 18', 'Camon 18 Premier', 'Spark 2', 'Spark 3', 'Spark 4', 'Spark 5', 'Spark 6', 'Spark 6 Go', 'Spark 7', 'Spark 7 Pro', 'Spark 8', 'Spark 8C', 'Spark 8 Pro', 'Spark 9', 'Spark 9 Pro', 'Spark 9T', 'Pova', 'Pova 2', 'Pova 3', 'Pova Neo', 'Pova Neo 2', 'Pova 4', 'Pova 4 Pro', 'Pop 2', 'Pop 3', 'Pop 4', 'Pop 5', 'Pop 5 LTE', 'Pop 6', 'Pop 6 Go', 'Pop 7']],
  ['Infinix', ['Hot 6', 'Hot 6X', 'Hot 7', 'Hot 7 Pro', 'Hot 8', 'Hot 8 Lite', 'Hot 9', 'Hot 9 Play', 'Hot 9 Pro', 'Hot 10', 'Hot 10 Play', 'Hot 10 Lite', 'Hot 10S', 'Hot 10T', 'Hot 11', 'Hot 11 Play', 'Hot 11S', 'Hot 12', 'Hot 12 Play', 'Hot 12 Pro', 'Hot 20', 'Hot 20i', 'Hot 20 Play', 'Hot 20S', 'Note 5', 'Note 5 Stylus', 'Note 6', 'Note 7', 'Note 7 Lite', 'Note 8', 'Note 10', 'Note 10 Pro', 'Note 11', 'Note 11 Pro', 'Note 11S', 'Note 12', 'Note 12 Pro', 'Note 12 VIP', 'Zero 4', 'Zero 5', 'Zero 6', 'Zero 8', 'Zero 8i', 'Zero X', 'Zero X Pro', 'Zero X Neo', 'Zero 5G', 'Zero 5G 2023', 'Smart 2', 'Smart 3 Plus', 'Smart 4', 'Smart 5', 'Smart 6', 'Smart 6 HD', 'Smart 7', 'S5', 'S4', 'S3X', 'S5 Pro']],
  ['Itel', ['A32F', 'A33', 'A36', 'A46', 'A47', 'A48', 'A49', 'A56', 'A56 Pro', 'A57', 'A58', 'A58 Pro', 'A23 Pro', 'A25', 'A26', 'A27', 'A44 Air', 'P13', 'P15', 'P17', 'P32', 'P33', 'P36', 'P37', 'P38', 'P40', 'P40+', 'P551W', 'S13', 'S15', 'S16', 'S16 Pro', 'S17', 'S18', 'S18 Pro', 'Vision 1', 'Vision 1 Pro', 'Vision 2', 'Vision 2S', 'Vision 3', 'Vision 3 Turbo']],
  ['Nokia', ['Nokia 1.3', 'Nokia 2.2', 'Nokia 2.3', 'Nokia 2.4', 'Nokia 3.2', 'Nokia 3.4', 'Nokia 4.2', 'Nokia 5.1', 'Nokia 5.1 Plus', 'Nokia 5.3', 'Nokia 5.4', 'Nokia 6.1', 'Nokia 6.1 Plus', 'Nokia 6.2', 'Nokia 7.1', 'Nokia 7.2', 'Nokia 8.1', 'Nokia 8.3 5G', 'Nokia 8.1 Plus', 'Nokia 9 PureView', 'Nokia C1', 'Nokia C2', 'Nokia C3', 'Nokia C10', 'Nokia C20', 'Nokia C20 Plus', 'Nokia C21', 'Nokia C21 Plus', 'Nokia G10', 'Nokia G20', 'Nokia G50', 'Nokia G60 5G', 'Nokia X10', 'Nokia X20', 'Nokia X30 5G']],
  ['Sony', ['Xperia XZ3', 'Xperia 1', 'Xperia 1 II', 'Xperia 1 III', 'Xperia 1 IV', 'Xperia 5', 'Xperia 5 II', 'Xperia 5 III', 'Xperia 10', 'Xperia 10 II', 'Xperia 10 III', 'Xperia L3', 'Xperia L4', 'Xperia 8', 'Xperia 8 Lite', 'Xperia Ace', 'Xperia Ace II', 'Xperia Pro', 'Xperia Pro-I']],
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
  return {
    mode: 'Google account recovery / authorized manufacturer service',
    method: `FRP recovery for ${brand} ${title}:\n1. Connect the phone to Wi-Fi or mobile data during setup.\n2. Sign in with a Google account that was previously synced on this phone. A newly created account will not satisfy device protection.\n3. If you cannot access that account, recover it through Google at https://accounts.google.com/signin/recovery, then retry setup using the recovered account.\n4. If the account is unavailable or the phone still will not activate, contact the manufacturer's authorized service center with proof of ownership and the exact model/IMEI.\n5. Do not select a tool operation unless the vendor's current official support list explicitly covers the exact model and firmware. No model-specific UMT, CM2, Hydra, Z3X, EFT, Miracle, or SP Flash Tool FRP support has been verified here.`,
  };
}

module.exports = [...catalog, ...historicalCatalog].flatMap(([brand, models]) =>
  models.map(title => {
    const cpu = cpuFor(brand, title);
    const repair = repairDetails(brand, title);
    const toolSupport =
      'UMT: NOT VERIFIED | CM2: NOT VERIFIED | Hydra: NOT VERIFIED | Z3X: NOT VERIFIED | EFT: NOT VERIFIED | Miracle: NOT VERIFIED | SP Flash Tool: NOT VERIFIED';
    return {
      brand,
      title,
      code: '',
      cpu,
      repair_mode: repair.mode,
      tool_support: toolSupport,
      body: repair.method,
    };
  })
);
