/* =========================================================
   MACALIDONIA — storefront script
   - data/config.json, data/catalog.json 로드
   - 분양/용품 카드 렌더링 · 상세 모달 · 옵션 선택
   - 장바구니(localStorage) · 계좌이체 주문서 · 웹훅 전송/수동 복사 폴백
   ========================================================= */
(function () {
  'use strict';

  var CART_KEY = 'macalidonia_cart_v1';
  var PROMO_KEY = 'macalidonia_promo_v1';
  var ITEM_CODE_KEY = 'macalidonia_item_codes_v1';
  var MEMBER_TOKEN_KEY = 'macalidonia_member_token_v1';
  var MEMBER_CACHE_KEY = 'macalidonia_member_cache_v1';
  var BANK_CACHE_KEY = 'macalidonia_public_bank_v1';
  /* 회원 기능 API는 v2부터. v3는 GET 응답에 입금 계좌(bank)를 함께 내려준다 — 둘 다 호환 */
  var MIN_API_VERSION = 2;
  var WEBHOOK_INFO_TIMEOUT_MS = 4000;
  var SERVER_NOT_READY_MSG = '회원 기능이 아직 새 버전으로 준비 중이에요. 사장님이 곧 반영할 예정이니 잠시 후 다시 시도해 주세요. 비회원 주문은 그대로 가능합니다.';
  var ORDER_CODE_SALT = 'macalidonia-order-code-v1|';

  var DEFAULT_CONFIG = {
    brandNameKo: '마칼리도니아',
    brandNameEn: 'MACALIDONIA',
    tagline: '건강한 혈통, 투명한 기록',
    /* 입금 계좌는 공개 저장소에 두지 않는다 — Apps Script GET(스크립트 속성 BANK_*) 응답을 우선 쓰고, 없으면 config.json 값을 쓴다 */
    bank: {
      bankName: '',
      accountNumber: '',
      accountHolder: ''
    },
    orderNotice: '주문자명과 입금자명을 꼭 동일하게 입력해 주세요.',
    openChatUrl: 'https://open.kakao.com/o/pZ5LiPVi',
    directChatUrl: 'https://open.kakao.com/me/makalidonia',
    orderWebhookUrl: '',
    deliveryMethods: ['직수령', '파충류 전문배송', '승용차 퀵'],
    pickupNote: '직수령 장소·시간은 입금 확인 후 오픈채팅으로 안내드립니다.',
    promo: {
      code: '',
      codeHash: '',
      type: 'rate',
      rate: 10,
      amount: 0,
      target: 'all',
      enabled: true,
      label: '톡방 멤버 할인'
    },
    promoCodes: [],
    memberTiers: [
      { name: '일반회원', rate: 0 },
      { name: '톡방회원', rate: 5 },
      { name: 'VIP', rate: 10 }
    ],
    morphCategories: [],
    shipping: {
      suppliesBaseFee: 3000,
      suppliesFreeThreshold: 50000
    }
  };

  var state = {
    config: null,
    configBank: null,
    catalog: { version: 1, geckos: [], supplies: [] },
    cart: [],
    geckoFilter: 'all',
    geckoMorphFilter: 'all',
    geckoSort: 'default',
    detailImages: [],
    detailIndex: 0,
    lightbox: null,
    loaded: false,
    loadError: null,
    modal: null,
    lastOrderText: '',
    wasAdmin: false,
    shipping: null,
    shippingError: null,
    promo: { code: '', valid: false },
    itemCodes: {},
    member: null,
    authToken: '',
    authMode: 'login',
    authNotice: '',
    afterLogin: '',
    mypageTab: 'profile',
    mypageNotice: null,
    myOrders: null,
    myOrdersLoaded: false,
    myOrdersLoading: false,
    myOrdersError: '',
    checkout: {
      carrier: 'direct',
      dodosiDest: '',
      reppangDest: '',
      rencomonMethod: 'home-hub',
      rencomonRegion: '',
      rencomonIsland: false,
      rencomonHub: ''
    }
  };

  /* ---------- small helpers ---------- */
  function byId(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toNumber(value) {
    var n = parseFloat(value);
    return isFinite(n) ? n : 0;
  }

  function formatPrice(value) {
    var n = Math.round(toNumber(value));
    return n.toLocaleString('ko-KR') + '원';
  }

  /* ---------- SHA-256 (동기 순수 JS · 전용 주문 코드 해시용) ---------- */
  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code < 0x80) out.push(code);
      else if (code < 0x800) { out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f)); }
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(++i);
        var cp = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      }
    }
    return out;
  }

  function sha256Hex(input) {
    var bytes = utf8Bytes(String(input == null ? '' : input));
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var hi = Math.floor(bitLen / 0x100000000);
    var lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a,
        h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var w = new Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (var i = 0; i < 16; i++) {
        w[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) | 0;
      }
      for (var j = 16; j < 64; j++) {
        var x = w[j - 15], y = w[j - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (var t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + SHA256_K[t] + w[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(function (v) {
      return ('00000000' + (v >>> 0).toString(16)).slice(-8);
    }).join('');
  }

  function formatDate(value) {
    var s = String(value || '');
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '.' + m[2] + '.' + m[3];
    return s;
  }

  function calcAge(hatchDate) {
    var m = String(hatchDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    var hatch = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var now = new Date();
    var days = Math.floor((now.getTime() - hatch.getTime()) / 86400000);
    if (days < 0) return '';
    if (days < 30) return days + '일';
    var months = Math.floor(days / 30.44);
    if (months < 24) return months + '개월';
    return Math.floor(months / 12) + '년 ' + (months % 12) + '개월';
  }

  function safeUrl(url) {
    var s = String(url || '').trim();
    if (/^https?:\/\//i.test(s)) return s;
    if (/^(images\/|assets\/|data:image\/)/i.test(s)) return s;
    if (/^\.\/images\//i.test(s)) return s;
    return '';
  }

  function isWebhookConfigured(url) {
    var s = String(url || '').trim();
    return /^https:\/\//i.test(s) && !/REPLACE_WITH|YOUR_|example/i.test(s);
  }

  function normalizeOptions(rawOptions) {
    if (!Array.isArray(rawOptions)) return [];
    var out = [];
    rawOptions.forEach(function (group) {
      if (!group || typeof group !== 'object') return;
      var name = String(group.name || '').trim();
      var choicesRaw = Array.isArray(group.choices) ? group.choices : [];
      var choices = [];
      choicesRaw.forEach(function (choice) {
        if (choice == null) return;
        var label = typeof choice === 'string' ? choice : String(choice.label || '').trim();
        if (!label) return;
        var delta = typeof choice === 'string' ? 0 : toNumber(choice.priceDelta);
        choices.push({ label: label, priceDelta: delta });
      });
      if (!name || choices.length === 0) return;
      out.push({
        name: name,
        required: group.required !== false,
        choices: choices
      });
    });
    return out;
  }

  function normalizeCategoryList(value) {
    var source = [];
    if (Array.isArray(value)) source = value;
    else if (typeof value === 'string') source = value.split(',');
    var out = [];
    source.forEach(function (v) {
      var name = String(v == null ? '' : v).trim();
      if (!name || out.indexOf(name) >= 0) return;
      out.push(name);
    });
    return out;
  }

  /* 모프 문자열을 단어 단위로 나눠 카테고리와 매칭 (기존 개체 호환용) */
  function deriveMorphCategories(morph, categories) {
    var text = String(morph || '').trim();
    if (!text) return [];
    var tokens = text.split(/[\s,\/·|]+/).filter(Boolean);
    return (categories || []).filter(function (cat) {
      if (!cat) return false;
      if (tokens.indexOf(cat) >= 0) return true;
      return cat.indexOf(' ') >= 0 && text.indexOf(cat) >= 0;
    });
  }

  function morphCategoriesFor(gecko, categories) {
    var explicit = normalizeCategoryList(gecko && gecko.categories);
    if (explicit.length) return explicit;
    return deriveMorphCategories(gecko && gecko.morph, categories || []);
  }

  function normalizeOrderCodeHash(value) {
    var s = String(value || '').trim().toLowerCase();
    return /^[0-9a-f]{64}$/.test(s) ? s : '';
  }

  function normalizeCodeInput(code) {
    return String(code == null ? '' : code).replace(/\s+/g, '').toUpperCase();
  }

  function orderCodeHashFor(itemId, code) {
    return sha256Hex(ORDER_CODE_SALT + String(itemId) + '|' + normalizeCodeInput(code));
  }

  function normalizeItem(kind, raw) {
    var item = raw && typeof raw === 'object' ? raw : {};
    var images = Array.isArray(item.images)
      ? item.images.map(function (p) { return safeUrl(p); }).filter(Boolean)
      : [];
    var orderCodeHash = kind === 'gecko' ? normalizeOrderCodeHash(item.orderCodeHash) : '';
    var orderDiscountType = ['none', 'amount', 'rate'].indexOf(item.orderDiscountType) >= 0 ? item.orderDiscountType : 'none';
    if (!orderCodeHash) orderDiscountType = 'none';
    var orderDiscountValue = orderDiscountType === 'none' ? 0 : Math.max(0, Math.round(toNumber(item.orderDiscountValue)));
    if (orderDiscountType === 'rate' && orderDiscountValue > 100) orderDiscountValue = 100;
    var normalized = {
      id: String(item.id || ''),
      name: String(item.name || '').trim(),
      morph: String(item.morph || '').trim(),
      categories: kind === 'gecko'
        ? normalizeCategoryList(item.categories && item.categories.length ? item.categories : item.morphCategory)
        : [],
      sex: ['미구분', '암컷', '수컷'].indexOf(item.sex) >= 0 ? item.sex : '미구분',
      hatchDate: String(item.hatchDate || '').trim(),
      weight: item.weight === '' || item.weight == null ? '' : String(item.weight),
      father: String(item.father || '').trim(),
      mother: String(item.mother || '').trim(),
      sireImage: safeUrl(item.sireImage),
      damImage: safeUrl(item.damImage),
      status: String(item.status || (kind === 'gecko' ? '분양중' : '판매중')),
      pinned: kind === 'gecko' ? item.pinned === true : false,
      price: toNumber(item.price),
      orderCodeHash: orderCodeHash,
      orderDiscountType: orderDiscountType,
      orderDiscountValue: orderDiscountValue,
      images: images,
      options: normalizeOptions(item.options),
      description: String(item.description || '').trim(),
      createdAt: item.createdAt || '',
      updatedAt: item.updatedAt || ''
    };
    if (kind === 'gecko') {
      if (['분양중', '예약중', '분양완료'].indexOf(normalized.status) < 0) {
        normalized.status = '분양중';
      }
    } else {
      if (['판매중', '품절'].indexOf(normalized.status) < 0) {
        normalized.status = normalized.status === '분양완료' || item.inStock === false ? '품절' : '판매중';
      }
    }
    return normalized;
  }

  function normalizeCatalog(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var geckos = Array.isArray(src.geckos) ? src.geckos : [];
    var supplies = Array.isArray(src.supplies) ? src.supplies : [];
    return {
      version: src.version || 1,
      updatedAt: src.updatedAt || '',
      geckos: geckos.map(function (g) { return normalizeItem('gecko', g); }).filter(function (g) { return !!g.id && !!g.name; }),
      supplies: supplies.map(function (s) { return normalizeItem('supply', s); }).filter(function (s) { return !!s.id && !!s.name; })
    };
  }

  function emptyBank() {
    return { bankName: '', accountNumber: '', accountHolder: '' };
  }

  /* 은행·계좌번호·예금주가 모두 있을 때만 유효한 입금 계좌로 본다 */
  function normalizeBank(raw) {
    var b = raw && typeof raw === 'object' ? raw : {};
    var bankName = String(b.bankName || '').trim();
    var accountNumber = String(b.accountNumber || '').replace(/\s+/g, '');
    var accountHolder = String(b.accountHolder || '').trim();
    if (!bankName || !accountNumber || !accountHolder) return null;
    return { bankName: bankName, accountNumber: accountNumber, accountHolder: accountHolder };
  }

  /* 계좌가 아직 없을 때도 빈칸 대신 안내 문구를 보여 준다 (웹훅 GET 응답 전·폴백 없음) */
  function bankLineText(raw) {
    var b = normalizeBank(raw) || emptyBank();
    return (b.bankName + ' ' + b.accountNumber).trim() || '입금 계좌 불러오는 중…';
  }

  function bankHolderText(raw, total) {
    var b = normalizeBank(raw) || emptyBank();
    var hasTotal = total !== null && total !== undefined && total !== '';
    if (!b.accountHolder) return hasTotal ? formatPrice(total) : '';
    return '예금주 ' + b.accountHolder + (hasTotal ? ' · ' + formatPrice(total) : '');
  }

  function normalizeConfig(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var cfg = Object.assign({}, DEFAULT_CONFIG, src);
    cfg.bank = normalizeBank(src.bank) || normalizeBank(DEFAULT_CONFIG.bank) || emptyBank();
    if (!Array.isArray(cfg.deliveryMethods) || cfg.deliveryMethods.length === 0) {
      cfg.deliveryMethods = DEFAULT_CONFIG.deliveryMethods.slice();
    }
    cfg.deliveryMethods = cfg.deliveryMethods.map(function (d) { return String(d || '').trim(); }).filter(Boolean);
    if (cfg.deliveryMethods.length === 0) cfg.deliveryMethods = DEFAULT_CONFIG.deliveryMethods.slice();
    if (!/^https?:\/\//i.test(String(cfg.openChatUrl || ''))) cfg.openChatUrl = DEFAULT_CONFIG.openChatUrl;
    if (!/^https?:\/\//i.test(String(cfg.directChatUrl || ''))) cfg.directChatUrl = DEFAULT_CONFIG.directChatUrl;
    if (!String(cfg.orderNotice || '').trim()) cfg.orderNotice = DEFAULT_CONFIG.orderNotice;
    cfg.promoCodes = normalizePromoCodes(src);
    cfg.promo = primaryPromoConfig(cfg.promoCodes);
    cfg.memberTiers = normalizeMemberTiers(src.memberTiers);
    cfg.shipping = normalizeShippingConfig(src.shipping);
    cfg.morphCategories = normalizeCategoryList(src.morphCategories);
    return cfg;
  }

  function normalizeMemberTiers(raw) {
    var src = raw === undefined || raw === null ? DEFAULT_CONFIG.memberTiers : raw;
    var list = [];
    if (Array.isArray(src)) {
      src.forEach(function (t) {
        if (t == null) return;
        var name = String(typeof t === 'string' ? t : (t.name || '')).trim();
        if (!name) return;
        if (name.length > 20) name = name.slice(0, 20);
        for (var i = 0; i < list.length; i++) {
          if (list[i].name === name) return;
        }
        var rate = typeof t === 'string' ? 0 : toNumber(t.rate);
        if (!(rate >= 0)) rate = 0;
        if (rate > 100) rate = 100;
        list.push({ name: name, rate: Math.round(rate) });
      });
    }
    if (!list.length) {
      list = DEFAULT_CONFIG.memberTiers.map(function (t) { return { name: t.name, rate: t.rate }; });
    }
    return list;
  }

  function normalizePromoHash(value) {
    var s = String(value || '').trim().toLowerCase();
    return /^[0-9a-f]{64}$/.test(s) ? s : '';
  }

  /* 일반 할인 코드도 개체 전용 코드와 같은 방식(대문자·공백 제거 후 SHA-256)으로 해시한다 */
  function promoCodeHashFor(code) {
    var normalized = normalizeCodeInput(code);
    return normalized ? sha256Hex(normalized) : '';
  }

  function normalizePromo(raw) {
    var p = raw && typeof raw === 'object' ? raw : {};
    var target = String(p.target || DEFAULT_CONFIG.promo.target);
    if (['all', 'gecko', 'supply'].indexOf(target) < 0) target = 'all';
    var type = p.type === 'amount' ? 'amount' : 'rate';
    var rate = toNumber(p.rate);
    if (!(rate > 0)) rate = DEFAULT_CONFIG.promo.rate;
    if (rate > 100) rate = 100;
    var amount = Math.round(toNumber(p.amount));
    if (!(amount > 0)) amount = 0;
    /* 공개 config.json에는 평문 코드를 두지 않는다 — SHA-256 해시(codeHash)만 보관한다.
       예전 버전의 평문 code가 들어오면 같은 해시로 변환해 호환만 유지하고 원문은 버린다. */
    var codeHash = normalizePromoHash(p.codeHash);
    if (!codeHash && String(p.code || '').trim()) codeHash = promoCodeHashFor(p.code);
    return {
      codeHash: codeHash,
      type: type,
      rate: rate,
      amount: amount,
      target: target,
      enabled: p.enabled !== false,
      label: String(p.label || DEFAULT_CONFIG.promo.label).trim() || DEFAULT_CONFIG.promo.label
    };
  }

  /* 일반 할인 코드 목록: config.promoCodes 배열을 우선 사용하고, 없으면 기존 단일 promo를 1개 항목으로 변환한다 */
  function normalizePromoEntry(raw) {
    var p = raw && typeof raw === 'object' ? raw : {};
    var base = normalizePromo(p);
    if (!base.codeHash) return null;
    var id = String(p.id || '').trim() || ('promo-' + base.codeHash.slice(0, 8));
    return {
      id: id,
      codeHash: base.codeHash,
      type: base.type,
      rate: base.rate,
      amount: base.amount,
      target: base.target,
      enabled: base.enabled,
      label: base.label,
      createdAt: String(p.createdAt || '').trim()
    };
  }

  function normalizePromoCodes(src) {
    var s = src && typeof src === 'object' ? src : {};
    var list = [];
    if (Array.isArray(s.promoCodes)) {
      s.promoCodes.forEach(function (raw) {
        var entry = normalizePromoEntry(raw);
        if (entry) list.push(entry);
      });
    } else if (s.promo && (normalizePromoHash(s.promo.codeHash) || String(s.promo.code || '').trim())) {
      var legacy = normalizePromoEntry(s.promo);
      if (legacy) list.push(legacy);
    }
    var seen = {};
    return list.filter(function (p) {
      if (seen[p.codeHash]) return false;
      seen[p.codeHash] = true;
      return true;
    });
  }

  /* 기존 단일 promo 소비처 호환용: 사용 중인 첫 코드를 대표 promo로 유지 (평문 code는 담지 않는다) */
  function primaryPromoConfig(codes) {
    if (!codes || !codes.length) {
      return { codeHash: '', type: 'rate', rate: 10, amount: 0, target: 'all', enabled: false, label: '톡방 멤버 할인' };
    }
    var picked = null;
    for (var i = 0; i < codes.length; i++) {
      if (codes[i].enabled) { picked = codes[i]; break; }
    }
    if (!picked) picked = codes[0];
    return {
      codeHash: picked.codeHash,
      type: picked.type,
      rate: picked.rate,
      amount: picked.amount,
      target: picked.target,
      enabled: picked.enabled,
      label: picked.label
    };
  }

  function normalizeShippingConfig(raw) {
    var s = raw && typeof raw === 'object' ? raw : {};
    var base = toNumber(s.suppliesBaseFee);
    var free = toNumber(s.suppliesFreeThreshold);
    return {
      suppliesBaseFee: base >= 0 && s.suppliesBaseFee != null ? base : DEFAULT_CONFIG.shipping.suppliesBaseFee,
      suppliesFreeThreshold: free >= 0 && s.suppliesFreeThreshold != null ? free : DEFAULT_CONFIG.shipping.suppliesFreeThreshold
    };
  }

  function fetchJson(path) {
    return fetch(path + '?v=' + Date.now(), { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error(path + ' (' + res.status + ')');
      return res.json();
    });
  }

  function getItem(kind, id) {
    var list = kind === 'gecko' ? state.catalog.geckos : state.catalog.supplies;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function isPurchasable(kind, item) {
    if (!item) return false;
    if (kind === 'gecko') return item.status === '분양중';
    return item.status !== '품절';
  }

  /* 분양완료 개체는 고객 화면에서 가격을 노출하지 않는다 (관리자 화면·catalog.json 값은 유지) */
  function isSoldGecko(item) {
    return !!item && item.status === '분양완료';
  }

  /* 공개 분양 목록 정렬
     - default: 상단 고정(pinned) 개체가 맨 앞(고정끼리는 최신 등록순), 나머지는 기존 순서
     - price-asc / price-desc: 가격이 공개되는 개체(분양중·예약중)를 실제 가격순으로,
       분양완료 개체는 가격이 비공개이므로 항상 맨 뒤로(원래 순서 유지)
     - hatch-desc: 해칭일 최신순(해칭일 없는 개체는 뒤로) */
  function sortGeckosForPublic(list, mode) {
    var entries = list.map(function (item, idx) { return { item: item, idx: idx }; });
    if (mode === 'price-asc' || mode === 'price-desc') {
      return entries.sort(function (a, b) {
        var sa = isSoldGecko(a.item) ? 1 : 0;
        var sb = isSoldGecko(b.item) ? 1 : 0;
        if (sa !== sb) return sa - sb;
        if (sa === 0) {
          var diff = toNumber(a.item.price) - toNumber(b.item.price);
          if (diff !== 0) return mode === 'price-asc' ? diff : -diff;
        }
        return a.idx - b.idx;
      }).map(function (entry) { return entry.item; });
    }
    if (mode === 'hatch-desc') {
      return entries.sort(function (a, b) {
        var ha = String(a.item.hatchDate || '');
        var hb = String(b.item.hatchDate || '');
        if (!ha && !hb) return a.idx - b.idx;
        if (!ha) return 1;
        if (!hb) return -1;
        if (ha !== hb) return ha < hb ? 1 : -1;
        return a.idx - b.idx;
      }).map(function (entry) { return entry.item; });
    }
    return entries.sort(function (a, b) {
      var pa = a.item.pinned === true ? 0 : 1;
      var pb = b.item.pinned === true ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if (pa === 0) {
        var ta = String(a.item.createdAt || '');
        var tb = String(b.item.createdAt || '');
        if (ta !== tb) return ta < tb ? 1 : -1;
      }
      return a.idx - b.idx;
    }).map(function (entry) { return entry.item; });
  }

  function badgeClass(status) {
    if (status === '분양중' || status === '판매중') return 'badge-on';
    if (status === '예약중') return 'badge-reserved';
    return 'badge-done';
  }

  /* ---------- toast & clipboard ---------- */
  var toastTimer = null;

  function toast(message) {
    var el = byId('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.hidden = true;
    }, 2400);
  }

  function copyText(text, successMessage) {
    var msg = successMessage || '복사되었습니다.';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast(msg);
      }).catch(function () {
        fallbackCopy(text, msg);
      });
      return;
    }
    fallbackCopy(text, msg);
  }

  function fallbackCopy(text, msg) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    toast(ok ? msg : '복사가 되지 않았어요. 길게 눌러 직접 복사해 주세요.');
  }

  function accountSummary() {
    var b = (state.config && state.config.bank) || emptyBank();
    return [b.bankName, b.accountNumber, b.accountHolder].filter(Boolean).join(' ');
  }

  function copyAccount() {
    var b = (state.config && state.config.bank) || emptyBank();
    if (!b.accountNumber) {
      toast('입금 계좌 정보를 불러오는 중이에요. 잠시 후 다시 시도해 주세요.');
      return;
    }
    copyText(b.accountNumber, (b.bankName ? b.bankName + ' ' : '') + b.accountNumber + ' 복사 완료');
  }

  /* ---------- 입금 계좌: Apps Script GET 응답 우선, config.json 폴백 ---------- */
  function loadCachedWebhookBank() {
    try {
      return normalizeBank(JSON.parse(localStorage.getItem(BANK_CACHE_KEY) || 'null'));
    } catch (e) {
      return null;
    }
  }

  function saveCachedWebhookBank(bank) {
    try {
      if (bank && bank.accountNumber) localStorage.setItem(BANK_CACHE_KEY, JSON.stringify(bank));
      else localStorage.removeItem(BANK_CACHE_KEY);
    } catch (e) { /* storage unavailable */ }
  }

  /* 웹훅에 읽기 전용 GET 요청을 보내 apiVersion과 입금 계좌(bank)를 받아온다. 실패·지연이면 null */
  function fetchWebhookInfo(url, timeoutMs) {
    if (!isWebhookConfigured(url)) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        resolve(null);
      }, timeoutMs || WEBHOOK_INFO_TIMEOUT_MS);
      fetch(url, { method: 'GET', cache: 'no-store', redirect: 'follow' }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }).then(function (data) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(data && typeof data === 'object' ? data : null);
      }).catch(function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(null);
      });
    });
  }

  function fetchWebhookBank(url) {
    return fetchWebhookInfo(url).then(function (info) {
      return info && info.bank ? normalizeBank(info.bank) : null;
    });
  }

  function applyBank(bank, fromWebhook) {
    var normalized = normalizeBank(bank);
    if (!normalized || !state.config) return false;
    var cur = state.config.bank || emptyBank();
    var same = cur.bankName === normalized.bankName && cur.accountNumber === normalized.accountNumber && cur.accountHolder === normalized.accountHolder;
    state.config.bank = normalized;
    if (fromWebhook) saveCachedWebhookBank(normalized);
    if (!same) {
      applyConfigToStatic();
      refreshBankPanels();
    }
    return true;
  }

  /* 이미 열려 있는 주문서·주문 결과 화면의 입금 계좌 칸만 새 값으로 바꾼다 (입력값 유지) */
  function refreshBankPanels() {
    var body = byId('modalBody');
    if (!body || !state.config) return;
    var bank = state.config.bank || emptyBank();
    var lineNodes = body.querySelectorAll('[data-bank-line]');
    for (var i = 0; i < lineNodes.length; i++) lineNodes[i].textContent = bankLineText(bank);
    var holderNodes = body.querySelectorAll('[data-bank-holder]');
    for (var j = 0; j < holderNodes.length; j++) {
      var total = holderNodes[j].getAttribute('data-bank-total');
      holderNodes[j].textContent = bankHolderText(bank, total);
    }
    var copyBtns = body.querySelectorAll('[data-copy-account]');
    for (var k = 0; k < copyBtns.length; k++) copyBtns[k].disabled = !bank.accountNumber;
  }

  /* 웹훅 GET 응답의 bank가 있으면 그것을 우선 사용하고, 없으면(구버전 웹훅·속성 미설정) config.json 값을 폴백으로 유지한다 */
  function refreshWebhookBank() {
    var url = state.config && state.config.orderWebhookUrl;
    if (!isWebhookConfigured(url)) return Promise.resolve(null);
    return fetchWebhookInfo(url).then(function (info) {
      if (!info) return null;
      var remoteBank = info.bank ? normalizeBank(info.bank) : null;
      if (remoteBank) {
        applyBank(remoteBank, true);
        return remoteBank;
      }
      /* 구버전 웹훅이거나 스크립트 속성 BANK_*가 비어 있는 경우 → 설정 파일(config.json) 값으로 폴백 */
      saveCachedWebhookBank(null);
      var fallback = normalizeBank(state.configBank);
      if (fallback) {
        applyBank(fallback, false);
      } else if (state.config) {
        var cur = state.config.bank || emptyBank();
        if (cur.bankName || cur.accountNumber || cur.accountHolder) {
          state.config.bank = emptyBank();
          applyConfigToStatic();
          refreshBankPanels();
        }
      }
      return null;
    });
  }

  /* ---------- cart ---------- */
  function loadCart() {
    try {
      var raw = localStorage.getItem(CART_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) parsed = [];
      state.cart = parsed.filter(function (line) {
        return line && (line.kind === 'gecko' || line.kind === 'supply') && typeof line.id === 'string' && line.qty > 0;
      }).map(function (line) {
        return {
          key: String(line.key || buildCartKey(line.kind, line.id, line.selections || {})),
          kind: line.kind,
          id: line.id,
          selections: line.selections && typeof line.selections === 'object' ? line.selections : {},
          qty: line.kind === 'gecko' ? 1 : Math.max(1, Math.min(99, Math.floor(toNumber(line.qty)) || 1))
        };
      });
    } catch (e) {
      state.cart = [];
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
    } catch (e) {
      /* storage unavailable — cart still works for this session */
    }
  }

  function buildCartKey(kind, id, selections) {
    var parts = Object.keys(selections).sort().map(function (k) {
      return k + '=' + selections[k];
    });
    return kind + '|' + id + '|' + parts.join('&');
  }

  function computeLine(cartLine) {
    var item = getItem(cartLine.kind, cartLine.id);
    if (!item) {
      return {
        key: cartLine.key, kind: cartLine.kind, id: cartLine.id, qty: cartLine.qty,
        name: '(삭제된 상품)', image: '', unitPrice: 0, lineTotal: 0,
        optionList: [], optionsText: '', available: false,
        locked: false, itemDiscount: 0, code: '', originalTotal: 0, payableTotal: 0
      };
    }
    var optionList = [];
    var deltas = 0;
    var texts = [];
    item.options.forEach(function (group) {
      var chosen = cartLine.selections[group.name];
      if (!chosen) return;
      var found = null;
      for (var i = 0; i < group.choices.length; i++) {
        if (group.choices[i].label === chosen) { found = group.choices[i]; break; }
      }
      if (!found) return;
      deltas += toNumber(found.priceDelta);
      optionList.push({ group: group.name, choice: found.label, priceDelta: toNumber(found.priceDelta) });
      texts.push(group.name + ': ' + found.label + (found.priceDelta ? ' (' + (found.priceDelta > 0 ? '+' : '') + formatPrice(found.priceDelta) + ')' : ''));
    });
    var unitPrice = toNumber(item.price) + deltas;
    var qty = cartLine.kind === 'gecko' ? 1 : Math.max(1, Math.floor(toNumber(cartLine.qty)) || 1);
    var locked = cartLine.kind === 'gecko' && isItemCodeLocked(item) && !isItemUnlocked(item);
    var itemDiscount = (cartLine.kind === 'gecko' && !locked) ? itemDiscountFor(item, unitPrice) : 0;
    var lineTotal = unitPrice * qty;
    return {
      key: cartLine.key,
      kind: cartLine.kind,
      id: cartLine.id,
      qty: qty,
      name: item.name,
      status: item.status,
      morph: item.morph,
      image: item.images && item.images.length ? item.images[0] : '',
      unitPrice: unitPrice,
      lineTotal: lineTotal,
      originalTotal: lineTotal,
      itemDiscount: itemDiscount,
      payableTotal: Math.max(0, lineTotal - itemDiscount),
      code: (cartLine.kind === 'gecko' && state.itemCodes && state.itemCodes[item.id]) ? state.itemCodes[item.id].code : '',
      locked: locked,
      optionList: optionList,
      optionsText: texts.join(' / '),
      available: isPurchasable(cartLine.kind, item) && !locked
    };
  }

  function cartLines() {
    return state.cart.map(computeLine);
  }

  function cartCount() {
    return state.cart.reduce(function (sum, line) { return sum + (line.kind === 'gecko' ? 1 : Math.max(1, line.qty)); }, 0);
  }

  function updateCartBadge() {
    var el = byId('cartCount');
    if (!el) return;
    var count = cartCount();
    el.textContent = String(count);
    if (count > 0) el.classList.add('has-items');
    else el.classList.remove('has-items');
  }

  function addToCart(kind, id, selections, qty) {
    var item = getItem(kind, id);
    if (!item || !isPurchasable(kind, item)) return false;
    if (kind === 'gecko' && isItemCodeLocked(item) && !isItemUnlocked(item)) { toast('전용 주문 코드를 먼저 입력해 주세요.'); return false; }
    var key = buildCartKey(kind, id, selections);
    if (kind === 'gecko') {
      for (var i = 0; i < state.cart.length; i++) {
        if (state.cart[i].kind === 'gecko' && state.cart[i].id === id) {
          toast('이미 장바구니에 담긴 개체입니다.');
          return false;
        }
      }
      state.cart.push({ key: key, kind: kind, id: id, selections: selections, qty: 1 });
    } else {
      var merged = false;
      for (var j = 0; j < state.cart.length; j++) {
        if (state.cart[j].key === key) {
          state.cart[j].qty = Math.min(99, state.cart[j].qty + Math.max(1, qty || 1));
          merged = true;
          break;
        }
      }
      if (!merged) state.cart.push({ key: key, kind: kind, id: id, selections: selections, qty: Math.max(1, qty || 1) });
    }
    saveCart();
    updateCartBadge();
    return true;
  }

  function setCartQty(index, qty) {
    if (index < 0 || index >= state.cart.length) return;
    var line = state.cart[index];
    if (line.kind === 'gecko') return;
    line.qty = Math.max(1, Math.min(99, Math.floor(toNumber(qty)) || 1));
    saveCart();
    updateCartBadge();
  }

  function removeCartLine(index) {
    if (index < 0 || index >= state.cart.length) return;
    state.cart.splice(index, 1);
    saveCart();
    updateCartBadge();
  }

  /* ---------- promo code ---------- */
  function loadPromo() {
    try {
      var raw = localStorage.getItem(PROMO_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      state.promo = { code: parsed && parsed.code ? normalizeCodeInput(parsed.code) : '', valid: false };
    } catch (e) {
      state.promo = { code: '', valid: false };
    }
    state.promo.valid = isPromoValid(state.promo.code);
    if (!state.promo.valid) state.promo.code = '';
  }

  function savePromo() {
    try {
      if (state.promo.valid && state.promo.code) {
        localStorage.setItem(PROMO_KEY, JSON.stringify({ code: state.promo.code }));
      } else {
        localStorage.removeItem(PROMO_KEY);
      }
    } catch (e) {
      /* ignore */
    }
  }

  function findPromoByCode(code) {
    var hash = promoCodeHashFor(code);
    if (!hash) return null;
    var list = (state.config && Array.isArray(state.config.promoCodes)) ? state.config.promoCodes : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].enabled && list[i].codeHash && list[i].codeHash === hash) return list[i];
    }
    return null;
  }

  function activePromo() {
    if (state.promo && state.promo.valid) {
      var found = findPromoByCode(state.promo.code);
      if (found) {
        /* 화면 표시용으로는 손님이 직접 입력한 코드를 그대로 쓴다 */
        return {
          code: state.promo.code,
          codeHash: found.codeHash,
          type: found.type,
          rate: found.rate,
          amount: found.amount,
          target: found.target,
          enabled: found.enabled,
          label: found.label
        };
      }
    }
    return (state.config && state.config.promo) ? state.config.promo : DEFAULT_CONFIG.promo;
  }

  function isPromoValid(code) {
    return !!findPromoByCode(code);
  }

  function applyPromoCode(code) {
    var given = normalizeCodeInput(code);
    if (!given) {
      state.promo = { code: '', valid: false };
      savePromo();
      return false;
    }
    if (!isPromoValid(given)) {
      state.promo = { code: '', valid: false };
      savePromo();
      return false;
    }
    state.promo = { code: given, valid: true };
    savePromo();
    return true;
  }

  function clearPromoCode() {
    state.promo = { code: '', valid: false };
    savePromo();
  }

  function promoSummaryText(promo) {
    var p = promo || DEFAULT_CONFIG.promo;
    if (p.type === 'amount') return formatPrice(p.amount) + ' 할인';
    return toNumber(p.rate) + '% 할인';
  }

  function promoTargetLabel(promo) {
    var p = promo || DEFAULT_CONFIG.promo;
    if (p.target === 'gecko') return '분양 개체';
    if (p.target === 'supply') return '용품';
    return '분양·용품 전체';
  }

  /* ---------- 개체 전용 주문 코드 (해시 검증) ---------- */
  function loadItemCodes() {
    try {
      var raw = localStorage.getItem(ITEM_CODE_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) parsed = {};
      var out = {};
      Object.keys(parsed).forEach(function (id) {
        var rec = parsed[id];
        if (rec && typeof rec.code === 'string' && rec.code) out[id] = { code: rec.code };
      });
      state.itemCodes = out;
    } catch (e) {
      state.itemCodes = {};
    }
  }

  function saveItemCodes() {
    try {
      if (state.itemCodes && Object.keys(state.itemCodes).length) {
        localStorage.setItem(ITEM_CODE_KEY, JSON.stringify(state.itemCodes));
      } else {
        localStorage.removeItem(ITEM_CODE_KEY);
      }
    } catch (e) {
      /* ignore */
    }
  }

  function isItemCodeLocked(item) {
    return !!(item && item.orderCodeHash);
  }

  function isItemUnlocked(item) {
    if (!isItemCodeLocked(item)) return true;
    var rec = state.itemCodes ? state.itemCodes[item.id] : null;
    if (!rec || !rec.code) return false;
    return orderCodeHashFor(item.id, rec.code) === item.orderCodeHash;
  }

  function pruneItemCodes() {
    var changed = false;
    Object.keys(state.itemCodes || {}).forEach(function (id) {
      var item = getItem('gecko', id);
      if (!item || !isItemCodeLocked(item) || orderCodeHashFor(id, state.itemCodes[id].code) !== item.orderCodeHash) {
        delete state.itemCodes[id];
        changed = true;
      }
    });
    if (changed) saveItemCodes();
  }

  function submitItemCode(itemId, code) {
    var item = getItem('gecko', itemId);
    if (!item) return { ok: false, error: '개체 정보를 찾을 수 없어요.' };
    if (!isItemCodeLocked(item)) return { ok: true };
    var normalized = normalizeCodeInput(code);
    if (!normalized) return { ok: false, error: '전용 코드를 입력해 주세요.' };
    if (orderCodeHashFor(itemId, normalized) !== item.orderCodeHash) {
      return { ok: false, error: '전용 코드가 일치하지 않습니다. 사장님에게 받은 코드를 다시 확인해 주세요.' };
    }
    state.itemCodes[itemId] = { code: normalized };
    saveItemCodes();
    return { ok: true };
  }

  function itemDiscountFor(item, unitPrice) {
    if (!item || !isItemCodeLocked(item) || !isItemUnlocked(item)) return 0;
    var type = item.orderDiscountType || 'none';
    var value = toNumber(item.orderDiscountValue);
    var base = Math.max(0, toNumber(unitPrice));
    if (type === 'amount') return Math.min(base, Math.max(0, Math.round(value)));
    if (type === 'rate') return Math.min(base, Math.floor((base * Math.max(0, Math.min(100, value))) / 100));
    return 0;
  }

  function itemDiscountText(item) {
    if (!item || !isItemCodeLocked(item)) return '';
    if (item.orderDiscountType === 'amount' && item.orderDiscountValue > 0) return formatPrice(item.orderDiscountValue) + ' 할인';
    if (item.orderDiscountType === 'rate' && item.orderDiscountValue > 0) return item.orderDiscountValue + '% 할인';
    return '';
  }

  /* 할인 금액을 기준 금액(상품 정상가) 대비 %로 환산해 표시 (정액 할인도 %로 보여 준다) */
  function discountPercentValue(discountAmount, baseAmount) {
    var base = toNumber(baseAmount);
    var amt = toNumber(discountAmount);
    if (!(base > 0) || !(amt > 0)) return 0;
    return Math.round((amt / base) * 1000) / 10;
  }

  function formatDiscountPercent(discountAmount, baseAmount) {
    var pct = discountPercentValue(discountAmount, baseAmount);
    if (!(pct > 0)) return '';
    if (pct < 0.1) return '1% 미만';
    if (pct >= 99.95) return '100%';
    var isWhole = Math.abs(pct - Math.round(pct)) < 0.001;
    return (isWhole ? String(Math.round(pct)) : pct.toFixed(1)) + '%';
  }

  /* ---------- 회원 세션 · 등급 할인 ---------- */
  function loadMemberToken() {
    try {
      state.authToken = String(localStorage.getItem(MEMBER_TOKEN_KEY) || '');
    } catch (e) {
      state.authToken = '';
    }
    if (state.authToken) {
      try {
        var cached = JSON.parse(localStorage.getItem(MEMBER_CACHE_KEY) || 'null');
        if (cached && cached.id && cached.userId) state.member = cached;
      } catch (e) { /* ignore */ }
    }
  }

  function saveMemberToken(token) {
    state.authToken = String(token || '');
    try {
      if (state.authToken) localStorage.setItem(MEMBER_TOKEN_KEY, state.authToken);
      else localStorage.removeItem(MEMBER_TOKEN_KEY);
    } catch (e) { /* ignore */ }
  }

  function saveMemberCache(member) {
    try {
      if (member && member.id) localStorage.setItem(MEMBER_CACHE_KEY, JSON.stringify(member));
      else localStorage.removeItem(MEMBER_CACHE_KEY);
    } catch (e) { /* ignore */ }
  }

  function isLoggedIn() {
    return !!(state.member && state.member.id && state.authToken);
  }

  function memberTierRate(member) {
    var m = member || state.member;
    if (!m) return 0;
    var tiers = (state.config && Array.isArray(state.config.memberTiers)) ? state.config.memberTiers : [];
    for (var i = 0; i < tiers.length; i++) {
      if (tiers[i].name === m.tier) return toNumber(tiers[i].rate);
    }
    return toNumber(m.discountRate);
  }

  /* 회원 등급 할인(로그인 상태이고 할인율이 0보다 클 때만) */
  function memberDiscount() {
    if (!isLoggedIn()) return null;
    var rate = memberTierRate(state.member);
    if (!(rate > 0)) return null;
    var tierName = String(state.member.tier || '회원');
    return {
      tier: tierName,
      rate: rate,
      label: tierName + ' ' + rate + '% 등급 할인'
    };
  }

  /* 상세 화면용: 이 상품 하나에 적용되는 할인(전용 코드 할인 우선, 없으면 할인 코드·회원 등급 할인 중 유리한 하나) */
  function detailPricingFor(item, kind) {
    var base = toNumber(item.price);
    var locked = kind === 'gecko' && isItemCodeLocked(item) && !isItemUnlocked(item);
    var itemDisc = (kind === 'gecko' && !locked) ? itemDiscountFor(item, base) : 0;
    var promoDisc = 0;
    var promoText = '';
    var promo = activePromo();
    if (!locked && itemDisc === 0 && state.promo.valid && promo.enabled) {
      var inTarget = promo.target === 'all' || (promo.target === 'gecko' && kind === 'gecko') || (promo.target === 'supply' && kind === 'supply');
      if (inTarget) {
        if (promo.type === 'amount') promoDisc = Math.min(base, Math.max(0, Math.round(toNumber(promo.amount))));
        else promoDisc = Math.floor((base * toNumber(promo.rate)) / 100);
        if (promoDisc > base) promoDisc = base;
        if (promoDisc > 0) promoText = promo.code + ' ' + promoSummaryText(promo);
      }
    }
    var tier = memberDiscount();
    var tierDisc = (!locked && itemDisc === 0 && tier) ? Math.min(base, Math.floor((base * tier.rate) / 100)) : 0;
    var usePromo = promoDisc >= tierDisc;
    var bestDisc = usePromo ? promoDisc : tierDisc;
    var extra = itemDisc > 0 ? 0 : Math.min(base, bestDisc);
    var totalDisc = Math.min(base, itemDisc + extra);
    return {
      base: base,
      itemDiscount: itemDisc,
      promoDiscount: itemDisc > 0 ? 0 : (usePromo ? promoDisc : 0),
      tierDiscount: itemDisc > 0 ? 0 : (usePromo ? 0 : tierDisc),
      discount: totalDisc,
      final: Math.max(0, base - totalDisc),
      label: itemDisc > 0 ? '전용 코드 할인' : (bestDisc > 0 ? (usePromo ? promoText : tier.label) : '')
    };
  }

  /* ---------- shipping & totals ---------- */
  function normalizeShippingData(raw) {
    var src = raw && typeof raw === 'object' ? raw : null;
    if (!src || !src.gecko || !src.gecko.carriers) throw new Error('shipping data not found');
    var carriers = src.gecko.carriers;
    if (!carriers.dodosi || !Array.isArray(carriers.dodosi.destinations)) throw new Error('dodosi data missing');
    if (!carriers.reppang || !Array.isArray(carriers.reppang.destinations)) throw new Error('reppang data missing');
    if (!carriers.rencomon || !Array.isArray(carriers.rencomon.regions)) throw new Error('rencomon data missing');
    return src;
  }

  function suppliesShippingConfig() {
    var cfg = state.config && state.config.shipping ? state.config.shipping : DEFAULT_CONFIG.shipping;
    var fallback = state.shipping && state.shipping.supplies ? state.shipping.supplies : null;
    return {
      baseFee: toNumber(cfg.suppliesBaseFee != null ? cfg.suppliesBaseFee : (fallback ? fallback.baseFee : DEFAULT_CONFIG.shipping.suppliesBaseFee)),
      freeThreshold: toNumber(cfg.suppliesFreeThreshold != null ? cfg.suppliesFreeThreshold : (fallback ? fallback.freeThreshold : DEFAULT_CONFIG.shipping.suppliesFreeThreshold))
    };
  }

  function goodsTotals(lines) {
    var geckoTotal = 0;
    var supplyTotal = 0;
    var geckoCount = 0;
    var itemDiscountTotal = 0;
    var promoBaseGecko = 0;
    var promoBaseSupply = 0;
    lines.forEach(function (l) {
      if (!l.available) return;
      if (l.kind === 'gecko') {
        geckoTotal += l.lineTotal;
        geckoCount += 1;
        if (!(toNumber(l.itemDiscount) > 0)) promoBaseGecko += l.lineTotal;
      } else {
        supplyTotal += l.lineTotal;
        promoBaseSupply += l.lineTotal;
      }
      itemDiscountTotal += toNumber(l.itemDiscount);
    });
    return {
      geckoTotal: geckoTotal,
      supplyTotal: supplyTotal,
      goodsTotal: geckoTotal + supplyTotal,
      geckoCount: geckoCount,
      itemDiscountTotal: itemDiscountTotal,
      promoBaseGecko: promoBaseGecko,
      promoBaseSupply: promoBaseSupply,
      promoBaseTotal: promoBaseGecko + promoBaseSupply,
      hasGecko: geckoCount > 0,
      hasSupply: supplyTotal > 0
    };
  }

  /* 할인 정책: 전용 코드 할인이 적용된 개체는 제외하고, 남은 상품 금액에 [일반 할인 코드]와 [회원 등급 할인] 중
     더 큰 할인 하나만 적용한다(중복 적용 없음). 화면에는 어떤 할인이 적용됐는지 그대로 표시한다. */
  function discountInfo(lines) {
    var promo = activePromo();
    var totals = goodsTotals(lines);
    var targetLabel = promoTargetLabel(promo);
    var tier = memberDiscount();

    var promoEligible = state.promo.valid && promo.enabled;
    var promoBase = 0;
    if (promoEligible) {
      if (promo.target === 'gecko') promoBase = totals.promoBaseGecko;
      else if (promo.target === 'supply') promoBase = totals.promoBaseSupply;
      else promoBase = totals.promoBaseTotal;
    }
    var promoAmount = 0;
    if (promoEligible) {
      if (promo.type === 'amount') promoAmount = Math.min(promoBase, Math.max(0, Math.round(toNumber(promo.amount))));
      else promoAmount = Math.floor((promoBase * toNumber(promo.rate)) / 100);
      if (promoAmount > promoBase) promoAmount = promoBase;
    }

    var tierBase = totals.promoBaseTotal;
    var tierAmount = tier ? Math.min(tierBase, Math.floor((tierBase * tier.rate) / 100)) : 0;

    var info = {
      applied: false,
      source: '',
      code: '',
      type: 'rate',
      rate: 0,
      amount: 0,
      base: 0,
      target: promo.target,
      targetLabel: targetLabel,
      label: '',
      tier: tier ? tier.tier : '',
      tierRate: tier ? tier.rate : 0,
      tierAmount: tierAmount,
      promoAmount: promoAmount
    };
    if (promoAmount <= 0 && tierAmount <= 0) return info;

    if (tierAmount > 0 && tierAmount >= promoAmount) {
      info.applied = true;
      info.source = 'tier';
      info.type = 'rate';
      info.rate = tier.rate;
      info.amount = tierAmount;
      info.base = tierBase;
      info.target = 'all';
      info.targetLabel = '분양·용품 전체';
      info.label = tier.label;
      return info;
    }

    info.applied = true;
    info.source = 'promo';
    info.code = promo.code;
    info.type = promo.type;
    info.rate = promo.rate;
    info.amount = promoAmount;
    info.base = promoBase;
    info.label = promo.code + ' ' + promoSummaryText(promo);
    return info;
  }

  /* 할인 코드와 회원 등급 할인이 겹쳤을 때 왜 하나만 적용됐는지 안내한다 */
  function discountPolicyNote(discount) {
    if (!discount || !discount.applied) return '';
    if (discount.source === 'promo' && discount.tierAmount > 0) {
      return '회원 등급 할인(' + discount.tier + ' ' + discount.tierRate + '%, ' + formatPrice(discount.tierAmount) + ')보다 할인 코드(' + formatPrice(discount.promoAmount) + ')가 더 커서 할인 코드를 적용했어요. 두 할인은 중복 적용되지 않습니다.';
    }
    if (discount.source === 'tier' && discount.promoAmount > 0) {
      return '할인 코드(' + formatPrice(discount.promoAmount) + ')보다 회원 등급 할인(' + discount.tier + ' ' + discount.tierRate + '%, ' + formatPrice(discount.tierAmount) + ')이 더 커서 등급 할인을 적용했어요. 두 할인은 중복 적용되지 않습니다.';
    }
    return '';
  }

  function suppliesShipping(lines) {
    var totals = goodsTotals(lines);
    var conf = suppliesShippingConfig();
    if (!totals.hasSupply) return { fee: 0, remaining: 0, free: false, enabled: false, threshold: conf.freeThreshold, baseFee: conf.baseFee };
    var free = totals.supplyTotal >= conf.freeThreshold;
    return {
      fee: free ? 0 : conf.baseFee,
      remaining: free ? 0 : Math.max(0, conf.freeThreshold - totals.supplyTotal),
      free: free,
      enabled: true,
      threshold: conf.freeThreshold,
      baseFee: conf.baseFee
    };
  }

  function findDodosiDest(name) {
    var list = state.shipping && state.shipping.gecko.carriers.dodosi.destinations ? state.shipping.gecko.carriers.dodosi.destinations : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].name === name) return list[i];
    }
    return null;
  }

  function findReppangDest(name) {
    var list = state.shipping && state.shipping.gecko.carriers.reppang.destinations ? state.shipping.gecko.carriers.reppang.destinations : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].name === name) return list[i];
    }
    return null;
  }

  function reppangTierAdd(count) {
    var tiers = state.shipping && state.shipping.gecko.carriers.reppang.tiers ? state.shipping.gecko.carriers.reppang.tiers : [];
    for (var i = 0; i < tiers.length; i++) {
      var t = tiers[i];
      if (count >= toNumber(t.min) && count <= toNumber(t.max)) return toNumber(t.add);
    }
    return 0;
  }

  function rencomonRegionInfo(name) {
    var regions = state.shipping && state.shipping.gecko.carriers.rencomon.regions ? state.shipping.gecko.carriers.rencomon.regions : [];
    for (var i = 0; i < regions.length; i++) {
      if (regions[i].name === name) return regions[i];
    }
    return null;
  }

  function geckoShippingInfo(lines, checkout) {
    var totals = goodsTotals(lines);
    var empty = { fee: 0, carrier: 'direct', carrierName: '직수령', detail: '직수령', ready: true, requiresAddress: false, requiresHub: false };
    if (!totals.hasGecko) return empty;
    var sel = checkout || state.checkout;
    var count = totals.geckoCount;
    if (sel.carrier === 'dodosi') {
      var dest = findDodosiDest(sel.dodosiDest);
      if (!dest) return { fee: 0, carrier: 'dodosi', carrierName: '도도시', detail: '도착 정거샵을 선택해 주세요', ready: false, requiresAddress: false };
      var extra = Math.max(0, count - 1) * toNumber(state.shipping.gecko.carriers.dodosi.surchargePerExtra);
      return {
        fee: toNumber(dest.fee) + extra,
        carrier: 'dodosi',
        carrierName: '도도시',
        destName: dest.name,
        baseFee: toNumber(dest.fee),
        surcharge: extra,
        detail: dest.name + (extra > 0 ? ' · ' + count + '마리 할증 ' + formatPrice(extra) : ''),
        ready: true,
        requiresAddress: false,
        requiresHub: false,
        destination: dest
      };
    }
    if (sel.carrier === 'reppang') {
      var rdest = findReppangDest(sel.reppangDest);
      if (!rdest) return { fee: 0, carrier: 'reppang', carrierName: '렙팡', detail: '도착 지점을 선택해 주세요', ready: false, requiresAddress: false };
      var radd = reppangTierAdd(count);
      return {
        fee: toNumber(rdest.fee) + radd,
        carrier: 'reppang',
        carrierName: '렙팡',
        destName: rdest.name,
        baseFee: toNumber(rdest.fee),
        surcharge: radd,
        detail: rdest.name + ' · 도착 ' + (rdest.day || '-') + (radd > 0 ? ' · ' + count + '마리 할증 ' + formatPrice(radd) : ''),
        ready: true,
        requiresAddress: false,
        requiresHub: false,
        destination: rdest
      };
    }
    if (sel.carrier === 'rencomon') {
      var region = rencomonRegionInfo(sel.rencomonRegion);
      var method = sel.rencomonMethod === 'home-home' ? 'home-home' : 'home-hub';
      var methodLabel = method === 'home-home' ? '집 to 집' : '집 to 허브';
      if (!region) return { fee: 0, carrier: 'rencomon', carrierName: '렌코몬', detail: '도착 지역을 선택해 주세요', ready: false, requiresAddress: method === 'home-home', requiresHub: method === 'home-hub' };
      var island = sel.rencomonIsland ? toNumber(state.shipping.gecko.carriers.rencomon.islandSurcharge) : 0;
      var base = toNumber(method === 'home-home' ? region.homeHome : region.homeHub);
      var parts = [methodLabel, region.name];
      if (island > 0) parts.push('도서·산간 +' + formatPrice(island));
      return {
        fee: base + island,
        carrier: 'rencomon',
        carrierName: '렌코몬',
        baseFee: base,
        surcharge: island,
        detail: parts.join(' · '),
        method: methodLabel,
        regionName: region.name,
        hubName: sel.rencomonHub || '',
        island: sel.rencomonIsland === true,
        ready: true,
        requiresAddress: method === 'home-home',
        requiresHub: method === 'home-hub'
      };
    }
    return empty;
  }

  function quoteTotals(lines, checkout) {
    var totals = goodsTotals(lines);
    var discount = discountInfo(lines, checkout);
    var supplyShip = suppliesShipping(lines);
    var geckoShip = geckoShippingInfo(lines, checkout);
    var itemDiscounts = [];
    lines.forEach(function (l) {
      if (!l.available || !(l.itemDiscount > 0)) return;
      var item = getItem(l.kind, l.id);
      itemDiscounts.push({
        kind: l.kind,
        id: l.id,
        name: l.name,
        code: l.code || '',
        base: toNumber(l.unitPrice),
        discountType: item ? item.orderDiscountType : 'none',
        discountValue: item ? item.orderDiscountValue : 0,
        amount: l.itemDiscount
      });
    });
    var itemDiscountTotal = itemDiscounts.reduce(function (sum, d) { return sum + toNumber(d.amount); }, 0);
    var totalDiscount = Math.min(totals.goodsTotal, itemDiscountTotal + discount.amount);
    var goodsAfterDiscount = Math.max(0, totals.goodsTotal - totalDiscount);
    return {
      totals: totals,
      discount: discount,
      itemDiscounts: itemDiscounts,
      itemDiscountTotal: itemDiscountTotal,
      totalDiscount: totalDiscount,
      suppliesShipping: supplyShip,
      geckoShipping: geckoShip,
      goodsAfterDiscount: goodsAfterDiscount,
      total: goodsAfterDiscount + supplyShip.fee + geckoShip.fee
    };
  }

  function shippingSummaryText(quote) {
    var parts = [];
    if (quote.geckoShipping.carrier === 'direct') parts.push('분양: 직수령');
    else parts.push('분양: ' + quote.geckoShipping.carrierName + ' (' + quote.geckoShipping.detail + ') ' + formatPrice(quote.geckoShipping.fee));
    if (quote.suppliesShipping.enabled) {
      parts.push('용품: 택배 ' + (quote.suppliesShipping.free ? '무료배송' : formatPrice(quote.suppliesShipping.fee)));
    }
    return parts.join(' / ');
  }

  /* ---------- storefront rendering ---------- */
  function applyConfigToStatic() {
    var cfg = state.config;
    var bank = cfg.bank;
    var set = function (id, text) {
      var el = byId(id);
      if (el) el.textContent = text;
    };
    set('guideBankName', bank.bankName);
    set('guideBankNumber', bank.accountNumber || '입금 계좌 불러오는 중…');
    set('guideBankHolder', bank.accountHolder);
    set('guideNotice', cfg.orderNotice);
    set('guidePickupNote', cfg.pickupNote);
    ['guideOpenChat', 'footerOpenChat', 'guidePromoChat'].forEach(function (id) {
      var el = byId(id);
      if (el) el.href = cfg.openChatUrl;
    });
    ['guideDirectChat', 'footerDirectChat'].forEach(function (id) {
      var el = byId(id);
      if (el) el.href = cfg.directChatUrl;
    });
  }

  function loadingHtml(label) {
    return '<div class="empty-state"><div class="spinner" aria-hidden="true"></div><p>' + escapeHtml(label || '불러오는 중…') + '</p></div>';
  }

  function errorHtml() {
    return '<div class="empty-state"><img src="assets/logo-symbol.png" alt="" />' +
      '<h3>목록을 불러오지 못했어요</h3>' +
      '<p>잠시 후 다시 시도해 주세요. 계속되면 오픈채팅으로 문의해 주세요.</p>' +
      '<button class="btn btn-small btn-outline" type="button" data-retry-load>다시 불러오기</button></div>';
  }

  function emptyGeckoHtml(filtered) {
    if (filtered) {
      return '<div class="empty-state"><h3>선택한 조건의 개체가 없어요</h3><p>다른 상태나 모프 필터를 선택해 보세요.</p></div>';
    }
    return '<div class="empty-state"><img src="assets/logo-symbol.png" alt="" />' +
      '<h3>분양 개체를 준비하고 있어요</h3>' +
      '<p>새 개체가 나오면 오픈채팅방에서 가장 먼저 알려드립니다.</p>' +
      '<a class="btn btn-small btn-primary" href="' + escapeHtml(state.config.openChatUrl) + '" target="_blank" rel="noopener">오픈채팅방에서 소식 받기</a></div>';
  }

  function emptySupplyHtml() {
    return '<div class="empty-state"><img src="assets/logo-symbol.png" alt="" />' +
      '<h3>용품을 준비하고 있어요</h3>' +
      '<p>사육에 필요한 용품이 준비되면 이곳에 올려드릴게요.</p>' +
      '<a class="btn btn-small btn-outline" href="' + escapeHtml(state.config.openChatUrl) + '" target="_blank" rel="noopener">오픈채팅으로 문의하기</a></div>';
  }

  function geckoCardHtml(item) {
    var img = item.images.length ? item.images[0] : '';
    var inactive = item.status !== '분양중';
    var age = calcAge(item.hatchDate);
    var meta = [];
    meta.push('<span>' + escapeHtml(item.sex) + '</span>');
    if (item.hatchDate) meta.push('<span>' + escapeHtml(formatDate(item.hatchDate)) + (age ? ' (' + escapeHtml(age) + ')' : '') + '</span>');
    if (item.weight !== '') meta.push('<span>' + escapeHtml(item.weight) + 'g</span>');
    return '<article class="item-card' + (inactive ? ' is-inactive' : '') + '">' +
      '<button class="item-card-link" type="button" data-open-item data-kind="gecko" data-id="' + escapeHtml(item.id) + '" aria-label="' + escapeHtml(item.name) + ' 상세 보기"></button>' +
      '<div class="card-media' + (img ? '' : ' card-media-empty') + '">' +
      (img ? '<img src="' + escapeHtml(img) + '" alt="' + escapeHtml(item.name) + ' 사진" loading="lazy" />' : '<img src="assets/logo-symbol.png" alt="" />') +
      '<span class="card-badge ' + badgeClass(item.status) + '">' + escapeHtml(item.status) + '</span>' +
      (item.images.length > 1 ? '<span class="card-photo-count">사진 ' + item.images.length + '</span>' : '') +
      '</div>' +
      '<div class="card-body">' +
      '<p class="card-morph">' + escapeHtml(item.morph || '크레스티드 게코') + '</p>' +
      '<h3 class="card-name">' + escapeHtml(item.name) + '</h3>' +
      '<div class="card-meta">' + meta.join('') + '</div>' +
      '<p class="card-price' + (isSoldGecko(item) ? ' is-sold' : '') + '">' + escapeHtml(isSoldGecko(item) ? '분양 완료' : formatPrice(item.price)) + '</p>' +
      (isItemCodeLocked(item) && !isSoldGecko(item)
        ? '<p class="card-code-note">전용 코드 입력 필요' + (itemDiscountText(item) ? ' · ' + escapeHtml(itemDiscountText(item)) : '') + '</p>'
        : '') +
      '</div>' +
      '</article>';
  }

  function supplyCardHtml(item) {
    var img = item.images.length ? item.images[0] : '';
    var soldOut = item.status === '품절';
    var optNames = item.options.map(function (o) { return o.name; }).join(' · ');
    var meta = ['<span>' + escapeHtml(optNames || '단일 구성') + '</span>'];
    if (item.options.length) meta.push('<span>옵션 선택</span>');
    return '<article class="item-card' + (soldOut ? ' is-inactive' : '') + '">' +
      '<button class="item-card-link" type="button" data-open-item data-kind="supply" data-id="' + escapeHtml(item.id) + '" aria-label="' + escapeHtml(item.name) + ' 상세 보기"></button>' +
      '<div class="card-media' + (img ? '' : ' card-media-empty') + '">' +
      (img ? '<img src="' + escapeHtml(img) + '" alt="' + escapeHtml(item.name) + ' 사진" loading="lazy" />' : '<img src="assets/logo-symbol.png" alt="" />') +
      '<span class="card-badge ' + badgeClass(item.status) + '">' + escapeHtml(item.status) + '</span>' +
      (item.images.length > 1 ? '<span class="card-photo-count">사진 ' + item.images.length + '</span>' : '') +
      '</div>' +
      '<div class="card-body">' +
      '<p class="card-morph">렙타일 용품</p>' +
      '<h3 class="card-name">' + escapeHtml(item.name) + '</h3>' +
      '<div class="card-meta">' + meta.join('') + '</div>' +
      (item.description ? '<p class="card-desc-snippet">' + escapeHtml(item.description) + '</p>' : '') +
      '<p class="card-price">' + escapeHtml(formatPrice(item.price)) + '</p>' +
      '</div>' +
      '</article>';
  }

  /* ---------- 모프 카테고리 필터 ---------- */
  function geckoMorphList() {
    var configured = state.config && Array.isArray(state.config.morphCategories) ? state.config.morphCategories : [];
    if (configured.length) return configured.slice();
    /* 관리자가 카테고리를 모두 지운 경우: 등록된 개체의 모프 값으로 대체 */
    var seen = {};
    var list = [];
    (state.catalog.geckos || []).forEach(function (g) {
      var morph = String(g.morph || '').trim();
      if (!morph || seen[morph]) return;
      seen[morph] = true;
      list.push(morph);
    });
    list.sort(function (a, b) { return a.localeCompare(b, 'ko'); });
    return list;
  }

  function currentMorphCategories() {
    return state.config && Array.isArray(state.config.morphCategories) ? state.config.morphCategories : [];
  }

  function renderGeckoMorphFilters() {
    var wrap = byId('geckoMorphFilters');
    if (!wrap) return;
    var morphs = geckoMorphList();
    if (!morphs.length) {
      wrap.innerHTML = '';
      wrap.hidden = true;
      if (state.geckoMorphFilter !== 'all') state.geckoMorphFilter = 'all';
      return;
    }
    if (state.geckoMorphFilter !== 'all' && morphs.indexOf(state.geckoMorphFilter) < 0) {
      state.geckoMorphFilter = 'all';
    }
    var html = '<button class="chip' + (state.geckoMorphFilter === 'all' ? ' is-active' : '') + '" type="button" data-morph="all">전체</button>';
    morphs.forEach(function (morph) {
      html += '<button class="chip' + (state.geckoMorphFilter === morph ? ' is-active' : '') + '" type="button" data-morph="' + escapeHtml(morph) + '">' + escapeHtml(morph) + '</button>';
    });
    wrap.innerHTML = html;
    wrap.hidden = false;
  }

  function renderGeckos() {
    var grid = byId('geckoGrid');
    if (!grid) return;
    if (!state.loaded) {
      grid.innerHTML = loadingHtml('분양 개체를 불러오는 중…');
      return;
    }
    if (state.loadError) {
      grid.innerHTML = errorHtml();
      return;
    }
    renderGeckoMorphFilters();
    var all = state.catalog.geckos;
    if (all.length === 0) {
      grid.innerHTML = emptyGeckoHtml(false);
      return;
    }
    var filtered = all.filter(function (g) {
      if (state.geckoFilter !== 'all' && g.status !== state.geckoFilter) return false;
      if (state.geckoMorphFilter !== 'all' && morphCategoriesFor(g, currentMorphCategories()).indexOf(state.geckoMorphFilter) < 0) return false;
      return true;
    });
    if (filtered.length === 0) {
      grid.innerHTML = emptyGeckoHtml(true);
      return;
    }
    grid.innerHTML = sortGeckosForPublic(filtered, state.geckoSort).map(geckoCardHtml).join('');
  }

  function renderSupplies() {
    var grid = byId('supplyGrid');
    if (!grid) return;
    if (!state.loaded) {
      grid.innerHTML = loadingHtml('용품을 불러오는 중…');
      return;
    }
    if (state.loadError) {
      grid.innerHTML = errorHtml();
      return;
    }
    var all = state.catalog.supplies;
    if (all.length === 0) {
      grid.innerHTML = emptySupplyHtml();
      return;
    }
    grid.innerHTML = all.map(supplyCardHtml).join('');
  }

  function renderAll() {
    renderGeckos();
    renderSupplies();
    updateCartBadge();
  }

  function loadData() {
    state.loaded = false;
    state.loadError = null;
    renderAll();
    return Promise.all([
      fetchJson('data/config.json').catch(function () { return null; }),
      fetchJson('data/catalog.json').catch(function (err) { throw err; }),
      fetchJson('data/shipping.json').catch(function () { return null; })
    ]).then(function (results) {
      state.config = normalizeConfig(results[0]);
      /* config.json의 계좌는 폴백으로 기억해 두고, 캐시된 웹훅 계좌가 있으면 먼저 보여 준다 */
      state.configBank = normalizeBank(results[0] && results[0].bank);
      var cachedBank = loadCachedWebhookBank();
      if (cachedBank) state.config.bank = cachedBank;
      state.catalog = normalizeCatalog(results[1]);
      state.shipping = null;
      state.shippingError = null;
      if (results[2]) {
        try {
          state.shipping = normalizeShippingData(results[2]);
        } catch (err) {
          state.shippingError = err;
        }
      } else {
        state.shippingError = new Error('배송 정보를 불러오지 못했습니다.');
      }
      state.loaded = true;
      pruneItemCodes();
      applyConfigToStatic();
      if (state.promo.code && !isPromoValid(state.promo.code)) {
        state.promo = { code: '', valid: false };
        savePromo();
      }
      state.promo.valid = isPromoValid(state.promo.code);
      updateAccountHeader();
      renderAll();
      refreshMember();
      refreshWebhookBank();
    }).catch(function (err) {
      state.config = normalizeConfig(null);
      var cachedBankOnError = loadCachedWebhookBank();
      if (cachedBankOnError) state.config.bank = cachedBankOnError;
      state.loadError = err;
      applyConfigToStatic();
      renderAll();
    });
  }

  /* ---------- modal ---------- */
  var lastFocused = null;

  function openModal(html) {
    var modal = byId('modal');
    var body = byId('modalBody');
    if (!modal || !body) return;
    if (modal.hidden) lastFocused = document.activeElement;
    body.innerHTML = html;
    body.scrollTop = 0;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    var panel = modal.querySelector('.modal-panel');
    if (panel) {
      try { panel.focus({ preventScroll: true }); } catch (e) { panel.focus(); }
    }
  }

  function closeModal() {
    var modal = byId('modal');
    if (!modal) return;
    if (state.lightbox) {
      state.lightbox = null;
      renderLightbox();
    }
    state.detailImages = [];
    state.detailIndex = 0;
    modal.hidden = true;
    var body = byId('modalBody');
    if (body) body.innerHTML = '';
    document.body.classList.remove('modal-open');
    state.modal = null;
    if (lastFocused && typeof lastFocused.focus === 'function') {
      try { lastFocused.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    lastFocused = null;
  }

  /* ---------- 사진 크게 보기 (라이트박스) ---------- */
  function renderLightbox() {
    var lb = byId('lightbox');
    if (!lb) return;
    var st = state.lightbox;
    if (!st) {
      lb.hidden = true;
      document.body.classList.remove('lightbox-open');
      return;
    }
    var img = byId('lightboxImg');
    if (img) {
      img.src = st.images[st.index];
      img.alt = st.caption ? st.caption + ' 사진' : '사진';
    }
    var cap = byId('lightboxCaption');
    if (cap) {
      var parts = [];
      if (st.caption) parts.push(st.caption);
      if (st.images.length > 1) parts.push((st.index + 1) + ' / ' + st.images.length);
      cap.textContent = parts.join('  ·  ');
      cap.hidden = !cap.textContent;
    }
    var prev = lb.querySelector('[data-lightbox-prev]');
    var next = lb.querySelector('[data-lightbox-next]');
    if (prev) prev.hidden = st.images.length < 2;
    if (next) next.hidden = st.images.length < 2;
    lb.hidden = false;
    document.body.classList.add('lightbox-open');
  }

  function syncDetailImage(index) {
    state.detailIndex = index;
    var main = byId('detailMainImg');
    if (!main) return;
    var src = state.detailImages[index];
    if (!src) return;
    main.src = src;
    var thumbs = document.querySelectorAll('.detail-thumb');
    for (var i = 0; i < thumbs.length; i++) {
      thumbs[i].classList.toggle('is-active', i === index);
    }
  }

  function openLightbox(images, index, caption) {
    var list = (images || []).filter(Boolean);
    if (!list.length) return;
    var start = Math.max(0, Math.min(Number(index) || 0, list.length - 1));
    state.lightbox = { images: list.slice(), index: start, caption: String(caption || '') };
    renderLightbox();
  }

  function closeLightbox() {
    if (!state.lightbox) return;
    state.lightbox = null;
    renderLightbox();
  }

  function stepLightbox(dir) {
    var st = state.lightbox;
    if (!st || st.images.length < 2) return;
    st.index = (st.index + dir + st.images.length) % st.images.length;
    renderLightbox();
    if (state.detailImages.length) syncDetailImage(st.index);
  }

  function detailGalleryHtml(item) {
    var images = item.images;
    if (!images.length) {
      return '<div class="detail-gallery-main detail-gallery-empty"><img src="assets/logo-symbol.png" alt="" /></div>';
    }
    var html = '<button class="detail-gallery-main" type="button" data-zoom-main aria-label="' + escapeHtml(item.name) + ' 사진 크게 보기">' +
      '<img id="detailMainImg" src="' + escapeHtml(images[0]) + '" alt="' + escapeHtml(item.name) + ' 사진" />' +
      '<span class="zoom-hint" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 21 21" /></svg></span>' +
      '</button>';
    if (images.length > 1) {
      html += '<div class="detail-thumbs">';
      images.forEach(function (src, idx) {
        html += '<button class="detail-thumb' + (idx === 0 ? ' is-active' : '') + '" type="button" data-thumb-index="' + idx + '" aria-label="사진 ' + (idx + 1) + ' 크게 보기">' +
          '<img src="' + escapeHtml(src) + '" alt="" /></button>';
      });
      html += '</div>';
    }
    return html;
  }

  function parentMediaHtml(item) {
    var entries = [];
    if (item.sireImage) entries.push({ label: '부개체', name: item.father, img: item.sireImage });
    if (item.damImage) entries.push({ label: '모개체', name: item.mother, img: item.damImage });
    if (!entries.length) return '';
    var html = '<div class="parent-media">' +
      '<p class="parent-media-title">부모개체 사진 <span>사진을 누르면 크게 볼 수 있어요</span></p>' +
      '<div class="parent-media-list">';
    entries.forEach(function (entry) {
      var caption = entry.label + (entry.name ? ' · ' + entry.name : '');
      html += '<figure class="parent-media-item">' +
        '<button class="parent-media-thumb" type="button" data-parent-photo="' + escapeHtml(entry.img) + '" data-parent-label="' + escapeHtml(caption) + '" aria-label="' + escapeHtml(caption) + ' 사진 크게 보기">' +
        '<img src="' + escapeHtml(entry.img) + '" alt="" loading="lazy" /></button>' +
        '<figcaption>' + escapeHtml(entry.label) + (entry.name ? ' <strong>' + escapeHtml(entry.name) + '</strong>' : '') + '</figcaption>' +
        '</figure>';
    });
    html += '</div></div>';
    return html;
  }

  function openItemModal(kind, id) {
    var item = getItem(kind, id);
    if (!item) {
      toast('상품 정보를 찾을 수 없어요.');
      return;
    }
    state.modal = { type: 'item', kind: kind, id: id };
    state.detailImages = item.images.slice();
    state.detailIndex = 0;
    var locked = kind === 'gecko' && isItemCodeLocked(item);
    var unlocked = !locked || isItemUnlocked(item);
    var soldGecko = kind === 'gecko' && isSoldGecko(item);
    var purchasable = isPurchasable(kind, item) && !(locked && !unlocked);
    var pricing = soldGecko ? null : detailPricingFor(item, kind);
    var html = '<div class="detail">' + detailGalleryHtml(item);

    html += '<div class="detail-top">' +
      '<span class="detail-status ' + badgeClass(item.status) + '">' + escapeHtml(item.status) + '</span>' +
      (kind === 'gecko' && item.morph ? '<span class="detail-morph">' + escapeHtml(item.morph) + '</span>' : '<span class="detail-morph">렙타일 용품</span>') +
      '</div>';
    html += '<h2 class="detail-name" id="modalTitle">' + escapeHtml(item.name) + '</h2>';
    if (soldGecko) {
      html += '<p class="detail-price is-sold">분양 완료</p>';
    } else if (pricing && pricing.discount > 0) {
      html += '<div class="detail-price-wrap">' +
        '<p class="detail-price"><s class="price-orig">' + escapeHtml(formatPrice(pricing.base)) + '</s>' +
        '<span class="price-now">' + escapeHtml(formatPrice(pricing.final)) + '</span>' +
        '<span class="price-off-badge">총 ' + escapeHtml(formatDiscountPercent(pricing.discount, pricing.base)) + ' 할인</span></p>' +
        '<p class="detail-price-note">' + escapeHtml((pricing.label || '할인') + ' -' + formatPrice(pricing.discount)) + '</p>' +
        '</div>';
    } else {
      html += '<p class="detail-price">' + escapeHtml(formatPrice(item.price)) + '</p>';
    }

    /* 개체 전용 주문 코드 */
    if (locked && !soldGecko) {
      if (unlocked) {
        html += '<div class="detail-code-box is-unlocked">' +
          '<p class="detail-code-title">전용 주문 코드 인증 완료 <span class="detail-code-pill">' + escapeHtml(state.itemCodes[item.id].code) + '</span></p>' +
          (pricing && pricing.itemDiscount > 0
            ? '<p class="detail-code-desc">전용 코드 할인 ' + escapeHtml(formatPrice(pricing.itemDiscount) + ' (' + formatDiscountPercent(pricing.itemDiscount, pricing.base) + ')') + '이 적용되었습니다.</p>'
            : '<p class="detail-code-desc">이제 장바구니에 담고 주문할 수 있습니다.</p>') +
          '</div>';
      } else {
        html += '<div class="detail-code-box">' +
          '<p class="detail-code-title">전용 주문 코드가 필요한 개체입니다</p>' +
          '<p class="detail-code-desc">' +
          (itemDiscountText(item)
            ? '사장님에게 받은 전용 코드를 입력하면 장바구니에 담을 수 있고, 코드 적용 시 ' + escapeHtml(itemDiscountText(item)) + '이 적용됩니다.'
            : '사장님에게 받은 전용 코드를 입력하면 장바구니에 담고 주문할 수 있습니다.') + '</p>' +
          '<div class="promo-row detail-code-row">' +
          '<input class="text-input" id="detailOrderCode" type="text" placeholder="전용 코드 입력 (예: MACAL-XXXX-XXXX)" autocapitalize="characters" autocomplete="off" spellcheck="false" />' +
          '<button class="btn btn-small btn-outline" type="button" id="detailCodeApply">코드 확인</button>' +
          '</div>' +
          '<div class="promo-hint" id="detailCodeHint"></div>' +
          '</div>';
      }
    }

    if (kind === 'gecko') {
      var age = calcAge(item.hatchDate);
      html += '<dl class="spec-list">' +
        '<div class="spec"><dt>모프</dt><dd>' + escapeHtml(item.morph || '-') + '</dd></div>' +
        '<div class="spec"><dt>성별</dt><dd>' + escapeHtml(item.sex) + '</dd></div>' +
        '<div class="spec"><dt>해칭일</dt><dd>' + escapeHtml(formatDate(item.hatchDate) || '-') + (age ? ' (' + escapeHtml(age) + ')' : '') + '</dd></div>' +
        '<div class="spec"><dt>체중</dt><dd>' + (item.weight !== '' ? escapeHtml(item.weight) + 'g' : '-') + '</dd></div>' +
        '<div class="spec"><dt>부개체</dt><dd>' + escapeHtml(item.father || '-') + '</dd></div>' +
        '<div class="spec"><dt>모개체</dt><dd>' + escapeHtml(item.mother || '-') + '</dd></div>' +
        '</dl>';
      html += parentMediaHtml(item);
    } else {
      html += '<dl class="spec-list">' +
        '<div class="spec"><dt>판매 상태</dt><dd>' + escapeHtml(item.status) + '</dd></div>' +
        '<div class="spec"><dt>기본가</dt><dd>' + escapeHtml(formatPrice(item.price)) + '</dd></div>' +
        '</dl>';
    }

    if (item.description) {
      html += '<div class="detail-desc">' + escapeHtml(item.description) + '</div>';
    }

    if (!soldGecko) item.options.forEach(function (group, gIdx) {
      html += '<div class="option-group">' +
        '<label class="option-label" for="opt_' + gIdx + '">' + escapeHtml(group.name) + (group.required ? '<span class="req">*</span>' : '') + '</label>' +
        '<select class="select-input" id="opt_' + gIdx + '" data-option-group="' + gIdx + '">' +
        '<option value="">선택해 주세요</option>';
      group.choices.forEach(function (choice, cIdx) {
        var delta = toNumber(choice.priceDelta);
        var deltaText = delta !== 0 ? ' (' + (delta > 0 ? '+' : '') + formatPrice(delta) + ')' : '';
        html += '<option value="' + cIdx + '">' + escapeHtml(choice.label + deltaText) + '</option>';
      });
      html += '</select></div>';
    });

    html += '<div id="detailError" class="form-error" hidden></div>';

    html += '<div class="detail-actions">';
    if (kind === 'supply') {
      html += '<div class="qty-stepper" aria-label="수량">' +
        '<button type="button" data-qty-dec aria-label="수량 줄이기">−</button>' +
        '<span id="detailQty">1</span>' +
        '<button type="button" data-qty-inc aria-label="수량 늘리기">+</button>' +
        '</div>';
    }
    var addLabel = '장바구니 담기';
    if (!purchasable) {
      if (locked && !unlocked && isPurchasable(kind, item)) addLabel = '전용 코드 입력 후 담기 가능';
      else addLabel = kind === 'gecko' ? (item.status === '예약중' ? '예약중인 개체입니다' : '분양 완료된 개체입니다') : '품절된 상품입니다';
    }
    html += '<button class="btn btn-primary" type="button" id="detailAddBtn"' + (purchasable ? '' : ' disabled') + '>' + addLabel + '</button>';
    html += '</div></div>';

    openModal(html);

    var qty = 1;

    var body = byId('modalBody');
    var detailCodeField = byId('detailOrderCode');
    if (detailCodeField) {
      detailCodeField.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          var applyBtn = byId('detailCodeApply');
          if (applyBtn) applyBtn.click();
        }
      });
    }

    body.onclick = function (ev) {
      if (!ev.target.closest) return;
      var thumb = ev.target.closest('[data-thumb-index]');
      if (thumb) {
        var idx = Number(thumb.getAttribute('data-thumb-index'));
        openLightbox(item.images, idx, item.name);
        return;
      }
      if (ev.target.closest('[data-zoom-main]')) {
        openLightbox(item.images, state.detailIndex || 0, item.name);
        return;
      }
      var parentPhoto = ev.target.closest('[data-parent-photo]');
      if (parentPhoto) {
        openLightbox([parentPhoto.getAttribute('data-parent-photo')], 0, parentPhoto.getAttribute('data-parent-label'));
        return;
      }
      if (ev.target.closest('#detailCodeApply')) {
        var codeInput = byId('detailOrderCode');
        var codeRes = submitItemCode(id, codeInput ? codeInput.value : '');
        if (codeRes.ok) {
          toast('전용 코드가 확인되었습니다.');
          openItemModal(kind, id);
          renderAll();
        } else {
          var codeHint = byId('detailCodeHint');
          if (codeHint) { codeHint.textContent = codeRes.error; codeHint.className = 'promo-hint is-error'; }
          if (codeInput) codeInput.focus();
        }
        return;
      }
      if (ev.target.closest('[data-qty-inc]')) {
        qty = Math.min(99, qty + 1);
        var qEl = byId('detailQty');
        if (qEl) qEl.textContent = String(qty);
        return;
      }
      if (ev.target.closest && ev.target.closest('[data-qty-dec]')) {
        qty = Math.max(1, qty - 1);
        var qEl2 = byId('detailQty');
        if (qEl2) qEl2.textContent = String(qty);
        return;
      }
      if (ev.target.closest && ev.target.closest('#detailAddBtn')) {
        var errEl = byId('detailError');
        var selections = {};
        var missing = '';
        item.options.forEach(function (group, gIdx) {
          var sel = body.querySelector('[data-option-group="' + gIdx + '"]');
          if (!sel) return;
          if (sel.value === '') {
            if (group.required && !missing) missing = group.name;
            return;
          }
          var choice = group.choices[Number(sel.value)];
          if (choice) selections[group.name] = choice.label;
        });
        if (missing) {
          if (errEl) {
            errEl.textContent = '「' + missing + '」 옵션을 선택해 주세요.';
            errEl.hidden = false;
          }
          return;
        }
        if (errEl) errEl.hidden = true;
        var ok = addToCart(kind, id, selections, qty);
        if (ok) {
          closeModal();
          toast('장바구니에 담았어요.');
        }
      }
    };
  }

  /* ---------- cart modal ---------- */
  function openCartModal() {
    state.modal = { type: 'cart' };
    var lines = cartLines();
    if (lines.length === 0) {
      openModal('<h2 class="modal-title" id="modalTitle">장바구니</h2>' +
        '<div class="result-view">' +
        '<div class="result-icon"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1.2 11.2a1.5 1.5 0 0 1-1.5 1.3H7.7a1.5 1.5 0 0 1-1.5-1.3L5 8Z"/><path d="M8.5 8V6.5a3.5 3.5 0 0 1 7 0V8"/></svg></div>' +
        '<p class="result-title">장바구니가 비어 있어요</p>' +
        '<p class="result-sub">마음에 드는 분양 개체나 용품을 담아 주세요.</p>' +
        '<div class="modal-actions"><button class="btn btn-primary btn-block" type="button" data-close-modal>둘러보기</button></div>' +
        '</div>');
      return;
    }

    var hasUnavailable = lines.some(function (l) { return !l.available; });
    var hasLocked = lines.some(function (l) { return l.locked; });
    var total = lines.reduce(function (sum, l) { return sum + (l.available ? l.lineTotal : 0); }, 0);

    var html = '<h2 class="modal-title" id="modalTitle">장바구니 <span class="section-title-en">Cart</span></h2><div class="cart-list">';
    lines.forEach(function (line, index) {
      var kindText = line.kind === 'gecko' ? '분양' : '용품';
      html += '<div class="cart-item">' +
        '<div class="cart-item-thumb' + (line.image ? '' : ' is-empty') + '">' +
        (line.image ? '<img src="' + escapeHtml(line.image) + '" alt="" />' : '<img src="assets/logo-symbol.png" alt="" />') +
        '</div>' +
        '<div class="cart-item-info">' +
        '<p class="cart-item-kind">' + kindText + '</p>' +
        '<p class="cart-item-name">' + escapeHtml(line.name) + '</p>' +
        (line.optionsText ? '<p class="cart-item-opts">' + escapeHtml(line.optionsText) + '</p>' : '') +
        (line.locked ? '<p class="cart-item-opts is-warn">전용 주문 코드가 필요한 개체입니다. 코드를 입력해야 주문할 수 있어요.</p>' : '') +
        (!line.available && !line.locked ? '<p class="cart-item-opts">현재 구매할 수 없는 상품입니다. 삭제 후 다시 담아 주세요.</p>' : '') +
        (line.kind === 'gecko' && line.status === '분양완료'
          ? '<p class="cart-item-price is-sold">분양 완료</p>'
          : line.itemDiscount > 0
            ? '<p class="cart-item-price"><s class="price-orig">' + escapeHtml(formatPrice(line.unitPrice)) + '</s> <span class="price-now">' + escapeHtml(formatPrice(line.payableTotal)) + '</span> <span class="cart-item-off">-' + escapeHtml(formatPrice(line.itemDiscount)) + ' (' + escapeHtml(formatDiscountPercent(line.itemDiscount, line.unitPrice)) + ')</span></p>'
            : '<p class="cart-item-price">' + escapeHtml(formatPrice(line.lineTotal)) + (line.qty > 1 ? ' <span style="font-weight:500;color:var(--charcoal-55)">(' + escapeHtml(formatPrice(line.unitPrice)) + ' × ' + line.qty + ')</span>' : '') + '</p>') +
        '</div>' +
        '<div class="cart-item-side">' +
        (line.locked ? '<button class="btn-tiny is-accent" type="button" data-cart-unlock="' + index + '">코드 입력</button>' : '') +
        (line.kind === 'supply'
          ? '<div class="qty-stepper is-small" aria-label="수량"><button type="button" data-cart-dec="' + index + '" aria-label="수량 줄이기">−</button><span>' + line.qty + '</span><button type="button" data-cart-inc="' + index + '" aria-label="수량 늘리기">+</button></div>'
          : '<span class="cart-item-opts">수량 1</span>') +
        '<button class="btn-link" type="button" data-cart-remove="' + index + '">삭제</button>' +
        '</div>' +
        '</div>';
    });
    html += '</div>';
    var totals = goodsTotals(lines);
    var discount = discountInfo(lines);
    var cartItemDiscountTotal = lines.reduce(function (sum, l) { return sum + (l.available ? toNumber(l.itemDiscount) : 0); }, 0);
    var cartTotalDiscount = Math.min(totals.goodsTotal, cartItemDiscountTotal + discount.amount);
    var cartFinalGoods = Math.max(0, totals.goodsTotal - cartTotalDiscount);
    var summaryRows = '';
    if (totals.hasGecko) summaryRows += '<div class="cart-total-row is-sub"><span>분양 합계</span><span>' + escapeHtml(formatPrice(totals.geckoTotal)) + '</span></div>';
    if (totals.hasSupply) summaryRows += '<div class="cart-total-row is-sub"><span>용품 합계</span><span>' + escapeHtml(formatPrice(totals.supplyTotal)) + '</span></div>';
    lines.forEach(function (l) {
      if (l.available && l.itemDiscount > 0) {
        summaryRows += '<div class="cart-total-row is-sub is-discount"><span>「' + escapeHtml(l.name) + '」 전용 코드 할인 (' + escapeHtml(l.code) + ') <span class="discount-pct">' + escapeHtml(formatDiscountPercent(l.itemDiscount, l.unitPrice)) + '</span></span><span>-' + escapeHtml(formatPrice(l.itemDiscount)) + '</span></div>';
      }
    });
    if (discount.applied) {
      summaryRows += '<div class="cart-total-row is-sub is-discount"><span>' + escapeHtml(discount.label) + ' <span class="discount-pct">' + escapeHtml(formatDiscountPercent(discount.amount, discount.base)) + '</span></span><span>-' + escapeHtml(formatPrice(discount.amount)) + '</span></div>';
    }
    summaryRows += '<div class="cart-total-row"><span>상품 합계' + (cartTotalDiscount > 0 ? ' <span class="discount-badge">총 ' + escapeHtml(formatDiscountPercent(cartTotalDiscount, totals.goodsTotal)) + ' 할인</span>' : '') + '</span>' +
      '<span class="total-price-wrap">' + (cartTotalDiscount > 0 ? '<s class="price-orig">' + escapeHtml(formatPrice(totals.goodsTotal)) + '</s> ' : '') + '<strong>' + escapeHtml(formatPrice(cartFinalGoods)) + '</strong></span></div>';
    if (cartTotalDiscount > 0) {
      summaryRows += '<p class="cart-discount-summary">정상가 ' + escapeHtml(formatPrice(totals.goodsTotal)) + ' → 할인가 ' + escapeHtml(formatPrice(cartFinalGoods)) + ' (총 ' + escapeHtml(formatPrice(cartTotalDiscount)) + ' 할인)</p>';
    }
    var cartPolicyNote = discountPolicyNote(discount);
    if (cartPolicyNote) summaryRows += '<p class="cart-ship-note discount-alt-note">' + escapeHtml(cartPolicyNote) + '</p>';

    var cartPromo = state.promo.valid ? findPromoByCode(state.promo.code) : null;
    var promoHtml = '<div class="promo-box">' +
      '<label class="promo-label" for="promoCode">할인 코드</label>';
    if (state.promo.valid && cartPromo) {
      promoHtml += '<div class="promo-applied"><span class="promo-code">' + escapeHtml(state.promo.code) + '</span>' +
        '<span class="promo-desc">' + escapeHtml(promoSummaryText(cartPromo) + ' 적용 중') + '</span>' +
        '<button class="btn-tiny" type="button" data-promo-clear>해제</button></div>';
    } else {
      promoHtml += '<div class="promo-row">' +
        '<input class="text-input" id="promoCode" type="text" placeholder="할인 코드 입력" autocapitalize="characters" autocomplete="off" spellcheck="false" value="" />' +
        '<button class="btn btn-small btn-outline" type="button" data-promo-apply>적용</button></div>';
    }
    promoHtml += '<div class="promo-hint" id="promoHint"></div></div>';

    html += promoHtml;
    html += '<div class="cart-summary">' + summaryRows +
      '<p class="cart-ship-note">배송비는 주문서에서 수령 방법을 고르면 함께 계산됩니다.</p></div>';

    html += '<div class="notice-banner"><span class="notice-mark" aria-hidden="true">!</span><span>' + escapeHtml(state.config.orderNotice) + '</span></div>';
    html += '<div class="modal-actions">' +
      (hasUnavailable
        ? '<p class="form-error">' + (hasLocked ? '전용 주문 코드 입력이 필요한 개체가 포함되어 있어요. [코드 입력]으로 코드를 확인하거나 해당 개체를 삭제한 뒤 주문해 주세요.' : '구매할 수 없는 상품이 포함되어 있어요. 해당 상품을 삭제한 뒤 주문해 주세요.') + '</p>'
        : '<button class="btn btn-primary btn-block" type="button" data-cart-checkout>주문서 작성하기</button>') +
      '<button class="btn-link" type="button" data-close-modal>계속 둘러보기</button>' +
      '</div>';

    openModal(html);

    var body = byId('modalBody');
    body.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.hasAttribute('data-promo-apply')) {
        var input = byId('promoCode');
        var hint = byId('promoHint');
        var value = input ? input.value : '';
        if (!String(value || '').trim()) {
          if (hint) { hint.textContent = '할인 코드를 입력해 주세요.'; hint.className = 'promo-hint is-error'; }
          if (input) input.focus();
          return;
        }
        if (applyPromoCode(value)) {
          toast('할인 코드가 적용되었습니다.');
          openCartModal();
        } else {
          if (hint) { hint.textContent = '사용할 수 없는 코드입니다. 코드를 다시 확인해 주세요.'; hint.className = 'promo-hint is-error'; }
          if (input) input.focus();
        }
        return;
      }
      if (t.hasAttribute('data-promo-clear')) {
        clearPromoCode();
        openCartModal();
        return;
      }
      if (t.hasAttribute('data-cart-unlock')) {
        var unlockIdx = Number(t.getAttribute('data-cart-unlock'));
        if (lines[unlockIdx]) openItemModal('gecko', lines[unlockIdx].id);
        return;
      }
      if (t.hasAttribute('data-cart-inc')) {
        var i = Number(t.getAttribute('data-cart-inc'));
        if (state.cart[i]) { setCartQty(i, state.cart[i].qty + 1); openCartModal(); }
      } else if (t.hasAttribute('data-cart-dec')) {
        var j = Number(t.getAttribute('data-cart-dec'));
        if (state.cart[j]) { setCartQty(j, state.cart[j].qty - 1); openCartModal(); }
      } else if (t.hasAttribute('data-cart-remove')) {
        var k = Number(t.getAttribute('data-cart-remove'));
        removeCartLine(k);
        openCartModal();
      } else if (t.hasAttribute('data-cart-checkout')) {
        openCheckoutModal();
      }
    };
  }

  /* ---------- checkout ---------- */
  var REGION_LABELS = {
    '서울': '서울', '경기': '경기', '인천': '인천', '강원': '강원', '충청': '대전·충청',
    '전라': '전라', '경상': '경상', '제주': '제주', '기타': '기타'
  };

  var CARRIER_OPTIONS = [
    { id: 'direct', name: '직수령', sub: '무료' },
    { id: 'dodosi', name: '도도시', sub: '파충류 전문배송 · 정거샵' },
    { id: 'reppang', name: '렙팡', sub: '파충류 전문배송 · 지점' },
    { id: 'rencomon', name: '렌코몬', sub: '파충류 전문배송 · 허브·집' }
  ];

  function regionGroups(list, key) {
    var order = ['서울', '경기', '인천', '강원', '충청', '전라', '경상', '제주', '기타'];
    var groups = {};
    list.forEach(function (d) {
      var g = d[key] || '기타';
      if (!groups[g]) groups[g] = [];
      groups[g].push(d);
    });
    return order.filter(function (g) { return groups[g] && groups[g].length; }).map(function (g) {
      return { name: g, label: REGION_LABELS[g] || g, items: groups[g] };
    });
  }

  function destinationOptionsHtml(list, selected, kind) {
    var html = '<option value="">도착지를 선택해 주세요</option>';
    regionGroups(list, 'region').forEach(function (g) {
      html += '<optgroup label="' + escapeHtml(g.label) + '">';
      g.items.forEach(function (d) {
        var label;
        if (kind === 'reppang') {
          label = d.name + ' · 도착 ' + (d.day || '-') + ' · ' + formatPrice(d.fee);
        } else {
          var off = d.off && d.off.length ? ' · 휴무 ' + d.off.join('·') : '';
          label = d.name + ' · ' + formatPrice(d.fee) + off;
        }
        html += '<option value="' + escapeHtml(d.name) + '"' + (selected === d.name ? ' selected' : '') + '>' + escapeHtml(label) + '</option>';
      });
      html += '</optgroup>';
    });
    return html;
  }

  function openCheckoutModal() {
    var lines = cartLines();
    var availableLines = lines.filter(function (l) { return l.available; });
    if (availableLines.length === 0 || availableLines.length !== lines.length) {
      openCartModal();
      return;
    }
    var cfg = state.config;
    var quote = quoteTotals(availableLines, state.checkout);
    if (!quote.totals.hasGecko && state.checkout.carrier !== 'direct') {
      state.checkout.carrier = 'direct';
      quote = quoteTotals(availableLines, state.checkout);
    }
    if (!state.shipping && quote.totals.hasGecko) {
      openModal('<h2 class="modal-title" id="modalTitle">배송 정보를 불러오지 못했어요</h2>' +
        '<div class="result-view"><p class="result-sub">분양 배송 요금표를 불러오지 못했습니다. 잠시 후 다시 시도하시고, 계속되면 1:1 오픈톡으로 주문해 주세요.</p>' +
        '<div class="modal-actions"><button class="btn btn-primary btn-block" type="button" data-checkout-retry>다시 불러오기</button>' +
        '<a class="btn btn-outline btn-block" href="' + escapeHtml(cfg.directChatUrl) + '" target="_blank" rel="noopener">카카오톡 오픈톡으로 문의</a></div></div>');
      var retryBody = byId('modalBody');
      retryBody.onclick = function (ev) {
        var t = ev.target.closest ? ev.target.closest('[data-checkout-retry]') : null;
        if (!t) return;
        loadData().then(function () {
          if (state.shipping) openCheckoutModal();
        });
      };
      return;
    }
    state.modal = { type: 'checkout' };

    var mini = '<div class="order-mini-list">';
    availableLines.forEach(function (l) {
      mini += '<div class="order-mini-row"><span>' + escapeHtml(l.name) + (l.optionsText ? ' <span style="color:var(--charcoal-55)">· ' + escapeHtml(l.optionsText) + '</span>' : '') + ' × ' + l.qty + '</span><span>' + escapeHtml(formatPrice(l.lineTotal)) + '</span></div>';
    });
    mini += '</div>';

    /* 분양 배송 */
    var geckoBlock = '';
    if (quote.totals.hasGecko) {
      var dodosi = state.shipping.gecko.carriers.dodosi;
      var reppang = state.shipping.gecko.carriers.reppang;
      var rencomon = state.shipping.gecko.carriers.rencomon;
      var carrierCards = CARRIER_OPTIONS.map(function (c) {
        var checked = state.checkout.carrier === c.id;
        return '<label class="carrier-card' + (checked ? ' is-active' : '') + '">' +
          '<input type="radio" name="geckoCarrier" value="' + c.id + '"' + (checked ? ' checked' : '') + '>' +
          '<span class="carrier-name">' + escapeHtml(c.name) + '</span>' +
          '<span class="carrier-sub">' + escapeHtml(c.sub) + '</span>' +
          '</label>';
      }).join('');

      var dodosiOptions = destinationOptionsHtml(dodosi.destinations, state.checkout.dodosiDest, 'dodosi');
      var reppangOptions = destinationOptionsHtml(reppang.destinations, state.checkout.reppangDest, 'reppang');
      var rencomonRegions = rencomon.regions.map(function (r) {
        var fee = state.checkout.rencomonMethod === 'home-home' ? r.homeHome : r.homeHub;
        return '<option value="' + escapeHtml(r.name) + '"' + (state.checkout.rencomonRegion === r.name ? ' selected' : '') + '>' +
          escapeHtml(r.name + ' · ' + formatPrice(fee)) + '</option>';
      }).join('');

      geckoBlock = '<div class="ship-block">' +
        '<h3 class="ship-title">분양 배송 <span class="ship-count">' + quote.totals.geckoCount + '마리</span></h3>' +
        '<p class="form-hint" style="margin:0 0 10px">직수령 · 파충류 전문배송 · 승용차 퀵 중에서 선택합니다. 승용차 퀵은 주문 전 1:1 오픈톡으로 문의해 주세요.</p>' +
        '<div class="carrier-cards">' + carrierCards + '</div>' +
        '<div class="carrier-panel" id="panelDodosi"' + (state.checkout.carrier === 'dodosi' ? '' : ' hidden') + '>' +
        '<p class="ship-origin">출발 고정 · ' + escapeHtml(dodosi.origin) + '</p>' +
        '<div class="form-field"><label for="coDodosiDest">도착 정거샵<span class="req">*</span></label>' +
        '<select class="select-input" id="coDodosiDest">' + dodosiOptions + '</select>' +
        '<p class="form-hint">' + escapeHtml(dodosi.note) + '</p></div>' +
        '</div>' +
        '<div class="carrier-panel" id="panelReppang"' + (state.checkout.carrier === 'reppang' ? '' : ' hidden') + '>' +
        '<p class="ship-origin">출발 고정 · ' + escapeHtml(reppang.origin) + ' (' + escapeHtml(reppang.handoverDay) + '요일 맡김)</p>' +
        '<div class="form-field"><label for="coReppangDest">도착 지점<span class="req">*</span></label>' +
        '<select class="select-input" id="coReppangDest">' + reppangOptions + '</select>' +
        '<p class="form-hint">' + escapeHtml(reppang.note) + '</p></div>' +
        '</div>' +
        '<div class="carrier-panel" id="panelRencomon"' + (state.checkout.carrier === 'rencomon' ? '' : ' hidden') + '>' +
        '<p class="ship-origin">출발 고정 · ' + escapeHtml(rencomon.origin) + '</p>' +
        '<div class="form-row-2">' +
        '<div class="form-field"><label for="coRenMethod">배송 방식<span class="req">*</span></label>' +
        '<select class="select-input" id="coRenMethod">' +
        rencomon.methods.map(function (m) {
          return '<option value="' + m.id + '"' + (state.checkout.rencomonMethod === m.id ? ' selected' : '') + '>' + escapeHtml(m.label) + '</option>';
        }).join('') + '</select></div>' +
        '<div class="form-field"><label for="coRenRegion">도착 지역<span class="req">*</span></label>' +
        '<select class="select-input" id="coRenRegion"><option value="">지역 선택</option>' + rencomonRegions + '</select></div>' +
        '</div>' +
        '<div class="form-field" id="coRenHubField"' + (state.checkout.rencomonMethod === 'home-hub' ? '' : ' hidden') + '>' +
        '<label for="coRenHub">도착 허브 매장명</label>' +
        '<input class="text-input" id="coRenHub" type="text" placeholder="예: 렌코몬 하남미사점" value="' + escapeHtml(state.checkout.rencomonHub) + '" />' +
        '<p class="form-hint">가까운 허브 매장은 렌코몬 허브매장 목록에서 확인해 주세요. (<a href="http://rmexpress.co.kr/sub/store.php" target="_blank" rel="noopener">허브 목록</a>)</p></div>' +
        '<label class="check-row"><input type="checkbox" id="coRenIsland"' + (state.checkout.rencomonIsland ? ' checked' : '') + ' /> 도서·산간 지역입니다 (10,000원 추가)</label>' +
        '<p class="form-hint">' + escapeHtml(rencomon.note) + '</p>' +
        '</div>' +
        '</div>';
    }

    /* 용품 배송 */
    var supplyBlock = '';
    if (quote.totals.hasSupply) {
      var ss = quote.suppliesShipping;
      supplyBlock = '<div class="ship-block">' +
        '<h3 class="ship-title">용품 배송</h3>' +
        '<div class="supply-ship-info">' +
        '<p>택배 발송 · ' + (ss.free
          ? '<strong>무료배송</strong> (용품 ' + escapeHtml(formatPrice(quote.totals.supplyTotal)) + ')'
          : '<strong>' + escapeHtml(formatPrice(ss.fee)) + '</strong> (용품 ' + escapeHtml(formatPrice(quote.totals.supplyTotal)) + ')') + '</p>' +
        '<p class="form-hint">용품 금액 ' + escapeHtml(formatPrice(ss.threshold)) + ' 이상이면 무료배송입니다. (분양 금액은 합산하지 않습니다)' +
        (ss.free ? '' : ' 무료배송까지 ' + escapeHtml(formatPrice(ss.remaining)) + ' 남았습니다.') + '</p>' +
        '</div></div>';
    }

    var methodOptions = '';
    var checkoutPromo = state.promo.valid ? findPromoByCode(state.promo.code) : null;
    var memberBlock;
    if (isLoggedIn()) {
      var loginMem = state.member;
      var loginRate = memberTierRate(loginMem);
      memberBlock = '<div class="member-strip">' +
        '<div><strong>' + escapeHtml(loginMem.nickname || loginMem.name || '') + ' (' + escapeHtml(loginMem.tier || '일반회원') + ')</strong>' +
        '<span>' + (loginRate > 0
          ? escapeHtml(loginMem.tier + ' ' + loginRate + '% 등급 할인이 자동 적용되고, 주문 정보가 자동 입력되었어요.')
          : '주문 정보가 자동 입력되었어요.') + '</span></div>' +
        '<button class="btn-tiny" type="button" data-open-mypage>마이페이지</button></div>';
    } else {
      memberBlock = '<div class="member-nudge">' +
        '<div><strong>회원이시면 로그인하고 등급 할인·정보 자동입력을 받으세요</strong>' +
        '<span>로그인하지 않아도 비회원 주문이 가능합니다.</span></div>' +
        '<button class="btn btn-small btn-amber" type="button" data-open-login="checkout">로그인 / 회원가입</button></div>';
    }
    var html = '<h2 class="modal-title" id="modalTitle">주문서 작성</h2>' +
      memberBlock +
      mini +
      '<div class="promo-box">' +
      '<label class="promo-label" for="promoCode">할인 코드</label>' +
      (state.promo.valid && checkoutPromo
        ? '<div class="promo-applied"><span class="promo-code">' + escapeHtml(state.promo.code) + '</span>' +
          '<span class="promo-desc">' + escapeHtml(promoSummaryText(checkoutPromo) + ' · ' + promoTargetLabel(checkoutPromo)) + '</span>' +
          '<button class="btn-tiny" type="button" data-promo-clear>해제</button></div>'
        : '<div class="promo-row"><input class="text-input" id="promoCode" type="text" placeholder="할인 코드 입력" autocapitalize="characters" autocomplete="off" spellcheck="false" />' +
          '<button class="btn btn-small btn-outline" type="button" data-promo-apply>적용</button></div>') +
      '<div class="promo-hint" id="promoHint"></div></div>' +
      geckoBlock + supplyBlock +
      '<div class="notice-banner"><span class="notice-mark" aria-hidden="true">!</span><span>' + escapeHtml(cfg.orderNotice) + '</span></div>' +
      '<div class="bank-panel">' +
      '<div class="bank-panel-info">' +
      '<span class="bank-panel-label">입금 계좌</span>' +
      '<span class="bank-panel-number" data-bank-line>' + escapeHtml(bankLineText(cfg.bank)) + '</span>' +
      '<span class="bank-panel-holder" data-bank-holder>' + escapeHtml(bankHolderText(cfg.bank)) + '</span>' +
      '</div>' +
      '<button class="btn btn-small" type="button" data-copy-account' + (cfg.bank.accountNumber ? '' : ' disabled') + '>계좌번호 복사</button>' +
      '</div>' +
      '<form id="checkoutForm" novalidate>' +
      '<div class="form-row-2">' +
      '<div class="form-field"><label for="coOrderer">주문자명<span class="req">*</span></label>' +
      '<input class="text-input" id="coOrderer" name="orderer" type="text" autocomplete="name" placeholder="이름" required /></div>' +
      '<div class="form-field"><label for="coDepositor">입금자명<span class="req">*</span></label>' +
      '<input class="text-input" id="coDepositor" name="depositor" type="text" placeholder="입금자명" readonly required />' +
      '<label class="check-row"><input type="checkbox" id="coSame" checked /> 주문자명과 동일</label>' +
      '</div>' +
      '</div>' +
      '<div id="coMismatch" class="mismatch-box" hidden>' +
      '<div><strong>' + escapeHtml(cfg.orderNotice) + '</strong>입금자명이 주문자명과 달라 입금 확인이 늦어질 수 있어요. 그래도 이 이름으로 입금하시겠다면 아래를 체크해 주세요.' +
      '<label class="check-row"><input type="checkbox" id="coConfirmDiff" /> 입금자명이 주문자명과 다른 것을 확인했습니다</label></div>' +
      '</div>' +
      '<div class="form-field"><label for="coPhone">연락처<span class="req">*</span></label>' +
      '<input class="text-input" id="coPhone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="010-0000-0000" required /></div>' +
      '<div class="form-field" id="coAddressField" hidden>' +
      '<label for="coAddress" id="coAddressLabel">배송지<span class="req">*</span></label>' +
      '<textarea class="textarea-input" id="coAddress" name="address" placeholder="받으실 주소를 도로명·상세 주소까지 입력해 주세요."></textarea>' +
      '<p class="form-hint" id="coAddressHint"></p></div>' +
      '<div class="form-field"><label for="coMemo">요청사항</label>' +
      '<textarea class="textarea-input" id="coMemo" name="memo" placeholder="요청하실 사항이 있으면 적어 주세요."></textarea></div>' +
      '<div id="checkoutError" class="form-error" hidden></div>' +
      '<div class="fee-summary" id="checkoutSummary"></div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-primary btn-block" type="submit" id="checkoutSubmitBtn">' + (isWebhookConfigured(cfg.orderWebhookUrl) ? '주문하기' : '주문 내역 만들기') + '</button>' +
      '<p class="form-hint" style="text-align:center">' + (isWebhookConfigured(cfg.orderWebhookUrl)
        ? '주문 버튼을 누르면 주문 내용이 바로 접수됩니다. 입금 확인 후 오픈채팅으로 안내드립니다.'
        : '주문 버튼을 누르면 주문 내역이 준비됩니다. 복사해서 오픈채팅으로 보내 주세요.') + '</p>' +
      '</div>' +
      '</form>';

    openModal(html);

    var body = byId('modalBody');
    var orderer = byId('coOrderer');
    var depositor = byId('coDepositor');
    var same = byId('coSame');
    var mismatch = byId('coMismatch');
    var confirmDiff = byId('coConfirmDiff');
    var addressField = byId('coAddressField');
    var address = byId('coAddress');
    var addressLabel = byId('coAddressLabel');
    var addressHint = byId('coAddressHint');
    var errorBox = byId('checkoutError');
    var summaryEl = byId('checkoutSummary');
    var phoneInput = byId('coPhone');

    function currentQuote() {
      return quoteTotals(availableLines, state.checkout);
    }

    function needsAddress(q) {
      if (q.totals.hasSupply) return true;
      if (q.geckoShipping.carrier === 'rencomon' && q.geckoShipping.requiresAddress) return true;
      return false;
    }

    function renderSummary() {
      var q = currentQuote();
      var rows = '';
      if (q.totals.hasGecko) rows += '<div class="fee-row"><span>분양 합계</span><span>' + escapeHtml(formatPrice(q.totals.geckoTotal)) + '</span></div>';
      if (q.totals.hasSupply) rows += '<div class="fee-row"><span>용품 합계</span><span>' + escapeHtml(formatPrice(q.totals.supplyTotal)) + '</span></div>';
      q.itemDiscounts.forEach(function (d) {
        rows += '<div class="fee-row is-discount"><span>「' + escapeHtml(d.name) + '」 전용 코드 할인 (' + escapeHtml(d.code) + ') <span class="discount-pct">' + escapeHtml(formatDiscountPercent(d.amount, d.base)) + '</span></span><span>-' + escapeHtml(formatPrice(d.amount)) + '</span></div>';
      });
      if (q.discount.applied) {
        rows += '<div class="fee-row is-discount"><span>' + escapeHtml(q.discount.label) + ' <span class="discount-pct">' + escapeHtml(formatDiscountPercent(q.discount.amount, q.discount.base)) + '</span></span><span>-' + escapeHtml(formatPrice(q.discount.amount)) + '</span></div>';
      }
      if (q.totals.hasGecko) {
        rows += '<div class="fee-row"><span>분양 배송비' + (q.geckoShipping.ready && q.geckoShipping.carrier !== 'direct' ? ' <span class="fee-sub">' + escapeHtml(q.geckoShipping.detail) + '</span>' : '') + '</span><span>' +
          (q.geckoShipping.carrier === 'direct' ? '무료' : (q.geckoShipping.ready ? escapeHtml(formatPrice(q.geckoShipping.fee)) : '미선택')) + '</span></div>';
      }
      if (q.totals.hasSupply) {
        rows += '<div class="fee-row"><span>용품 배송비</span><span>' + (q.suppliesShipping.free ? '무료' : escapeHtml(formatPrice(q.suppliesShipping.fee))) + '</span></div>';
      }
      if (q.totalDiscount > 0) {
        var totalPct = formatDiscountPercent(q.totalDiscount, q.totals.goodsTotal);
        var undiscountedTotal = q.total + q.totalDiscount;
        var shipFeeSum = toNumber(q.suppliesShipping.fee) + toNumber(q.geckoShipping.fee);
        rows += '<div class="fee-row is-total is-discounted"><span>최종 입금 금액 <span class="discount-badge">총 ' + escapeHtml(totalPct) + ' 할인</span></span>' +
          '<span class="total-price-wrap"><s class="price-orig">' + escapeHtml(formatPrice(undiscountedTotal)) + '</s> <strong>' + escapeHtml(formatPrice(q.total)) + '</strong></span></div>' +
          '<p class="fee-total-note">상품 정상가 ' + escapeHtml(formatPrice(q.totals.goodsTotal)) + ' → 할인가 ' + escapeHtml(formatPrice(Math.max(0, q.totals.goodsTotal - q.totalDiscount))) + ' (' + escapeHtml(formatPrice(q.totalDiscount)) + ' 할인' + (shipFeeSum > 0 ? ' · 배송비 ' + escapeHtml(formatPrice(shipFeeSum)) : '') + ')</p>';
      } else {
        rows += '<div class="fee-row is-total"><span>최종 입금 금액</span><strong>' + escapeHtml(formatPrice(q.total)) + '</strong></div>';
      }
      var qPolicyNote = discountPolicyNote(q.discount);
      if (qPolicyNote) rows += '<p class="fee-total-note fee-policy-note">' + escapeHtml(qPolicyNote) + '</p>';
      summaryEl.innerHTML = rows;

      var need = needsAddress(q);
      addressField.hidden = !need;
      address.required = need;
      if (need) {
        if (q.geckoShipping.carrier === 'rencomon' && q.geckoShipping.requiresAddress && !q.totals.hasSupply) {
          addressLabel.innerHTML = '수령 주소<span class="req">*</span>';
          addressHint.textContent = '렌코몬 집 to 집 배송이에요. 수령하실 주소를 도로명·상세 주소까지 입력해 주세요.';
        } else {
          addressLabel.innerHTML = '배송지<span class="req">*</span>';
          addressHint.textContent = q.totals.hasSupply ? '용품 택배 발송지입니다. 도로명·상세 주소까지 입력해 주세요.' : '';
        }
      }
      var hubField = byId('coRenHubField');
      if (hubField) hubField.hidden = state.checkout.rencomonMethod !== 'home-hub';
      var deliverHint = byId('coShipHint');
      if (deliverHint) {
        deliverHint.textContent = q.totals.hasGecko ? (q.geckoShipping.ready ? '' : '분양 배송 방법을 선택해 주세요.') : '';
      }
    }

    function syncNameFields() {
      if (same.checked) {
        depositor.value = orderer.value;
        depositor.readOnly = true;
        mismatch.hidden = true;
        confirmDiff.checked = false;
      } else {
        depositor.readOnly = false;
      }
      checkMismatch();
    }

    function checkMismatch() {
      var differs = !same.checked && depositor.value.trim() !== '' && orderer.value.trim() !== '' && depositor.value.trim() !== orderer.value.trim();
      mismatch.hidden = !differs;
      if (!differs) confirmDiff.checked = false;
    }

    function setCarrier(id) {
      state.checkout.carrier = id;
      var cards = body.querySelectorAll('.carrier-card');
      for (var i = 0; i < cards.length; i++) {
        var input = cards[i].querySelector('input');
        cards[i].classList.toggle('is-active', !!input && input.value === id);
      }
      var panels = { dodosi: byId('panelDodosi'), reppang: byId('panelReppang'), rencomon: byId('panelRencomon') };
      Object.keys(panels).forEach(function (k) {
        if (panels[k]) panels[k].hidden = k !== id;
      });
      renderSummary();
    }

    body.querySelectorAll('input[name="geckoCarrier"]').forEach(function (input) {
      input.addEventListener('change', function () {
        if (input.checked) setCarrier(input.value);
      });
    });

    var dodosiSel = byId('coDodosiDest');
    if (dodosiSel) dodosiSel.addEventListener('change', function () { state.checkout.dodosiDest = dodosiSel.value; renderSummary(); });
    var reppangSel = byId('coReppangDest');
    if (reppangSel) reppangSel.addEventListener('change', function () { state.checkout.reppangDest = reppangSel.value; renderSummary(); });
    var renMethod = byId('coRenMethod');
    if (renMethod) {
      renMethod.addEventListener('change', function () {
        state.checkout.rencomonMethod = renMethod.value;
        var regionSel = byId('coRenRegion');
        if (regionSel && state.checkout.rencomonRegion) {
          var info = rencomonRegionInfo(state.checkout.rencomonRegion);
          if (info) {
            var fee = renMethod.value === 'home-home' ? info.homeHome : info.homeHub;
            var opt = regionSel.querySelector('option[value="' + state.checkout.rencomonRegion + '"]');
            if (opt) opt.textContent = info.name + ' · ' + formatPrice(fee);
          }
        }
        renderSummary();
      });
    }
    var renRegion = byId('coRenRegion');
    if (renRegion) renRegion.addEventListener('change', function () { state.checkout.rencomonRegion = renRegion.value; renderSummary(); });
    var renHub = byId('coRenHub');
    if (renHub) renHub.addEventListener('input', function () { state.checkout.rencomonHub = renHub.value; });
    var renIsland = byId('coRenIsland');
    if (renIsland) renIsland.addEventListener('change', function () { state.checkout.rencomonIsland = renIsland.checked; renderSummary(); });

    orderer.addEventListener('input', syncNameFields);
    same.addEventListener('change', syncNameFields);
    depositor.addEventListener('input', checkMismatch);
    confirmDiff.addEventListener('change', function () {
      if (confirmDiff.checked) errorBox.hidden = true;
    });
    if (isLoggedIn()) {
      var fillMem = state.member;
      var fillName = fillMem.name || '';
      if (!orderer.value.trim() && fillName) orderer.value = fillName;
      if (!depositor.value.trim() && fillName) depositor.value = fillName;
      if (phoneInput && !phoneInput.value.trim() && fillMem.phone) phoneInput.value = fillMem.phone;
      if (!address.value.trim() && fillMem.address) address.value = fillMem.address;
    }
    syncNameFields();
    renderSummary();

    body.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.hasAttribute('data-promo-apply')) {
        var input = byId('promoCode');
        var hint = byId('promoHint');
        var value = input ? input.value : '';
        if (!String(value || '').trim()) {
          if (hint) { hint.textContent = '할인 코드를 입력해 주세요.'; hint.className = 'promo-hint is-error'; }
          if (input) input.focus();
          return;
        }
        if (applyPromoCode(value)) {
          toast('할인 코드가 적용되었습니다.');
          openCheckoutModal();
        } else {
          if (hint) { hint.textContent = '사용할 수 없는 코드입니다. 코드를 다시 확인해 주세요.'; hint.className = 'promo-hint is-error'; }
          if (input) input.focus();
        }
        return;
      }
      if (t.hasAttribute('data-promo-clear')) {
        clearPromoCode();
        openCheckoutModal();
      }
    };

    var form = byId('checkoutForm');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (form.dataset.busy === '1') return;
      errorBox.hidden = true;

      var ordererVal = orderer.value.trim();
      var depositorVal = depositor.value.trim();
      var phoneVal = byId('coPhone').value.trim();
      var addressVal = address.value.trim();
      var memoVal = byId('coMemo').value.trim();

      function fail(msg, focusEl) {
        errorBox.textContent = msg;
        errorBox.hidden = false;
        if (focusEl && typeof focusEl.focus === 'function') focusEl.focus();
        if (typeof errorBox.scrollIntoView === 'function') errorBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }

      var q = currentQuote();

      if (!ordererVal) { fail('주문자명을 입력해 주세요.', orderer); return; }
      if (!depositorVal) { fail('입금자명을 입력해 주세요.', depositor); return; }
      if (depositorVal !== ordererVal && !confirmDiff.checked) {
        fail(cfg.orderNotice + '\n입금자명을 주문자명과 동일하게 바꾸시거나, 다르게 입금하시려면 확인 체크박스를 선택해 주세요.', depositor);
        return;
      }
      if (!phoneVal || !/^[0-9+\-\s()]{8,20}$/.test(phoneVal)) { fail('연락처를 올바르게 입력해 주세요. (예: 010-0000-0000)', byId('coPhone')); return; }
      if (q.totals.hasGecko && !q.geckoShipping.ready) {
        var focusSel = q.geckoShipping.carrier === 'reppang' ? byId('coReppangDest') : (q.geckoShipping.carrier === 'rencomon' ? byId('coRenRegion') : null);
        fail(q.geckoShipping.carrier === 'dodosi' ? '도도시 도착 정거샵을 선택해 주세요.' : (q.geckoShipping.carrier === 'reppang' ? '렙팡 도착 지점을 선택해 주세요.' : '렌코몬 도착 지역을 선택해 주세요.'), focusSel);
        return;
      }
      if (needsAddress(q) && !addressVal) { fail('배송지 주소를 입력해 주세요.', address); return; }

      var customer = {
        name: ordererVal,
        depositor: depositorVal,
        phone: phoneVal,
        deliveryMethod: q.geckoShipping.carrier === 'direct' ? '직수령' : ('파충류 전문배송 · ' + q.geckoShipping.carrierName + ' (' + q.geckoShipping.detail + ')'),
        address: needsAddress(q) ? addressVal : '',
        memo: memoVal,
        geckoShippingMethod: q.geckoShipping.carrier,
        geckoDestination: q.geckoShipping.destName || '',
        geckoShippingDetail: q.geckoShipping.detail || '',
        rencomonMethod: q.geckoShipping.carrier === 'rencomon' ? q.geckoShipping.method : '',
        rencomonRegion: q.geckoShipping.carrier === 'rencomon' ? q.geckoShipping.regionName : '',
        rencomonHub: q.geckoShipping.carrier === 'rencomon' ? (state.checkout.rencomonHub || '') : ''
      };

      var order = buildOrder(customer, availableLines, q);

      form.dataset.busy = '1';
      var submitBtn = byId('checkoutSubmitBtn');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = isWebhookConfigured(cfg.orderWebhookUrl) ? '주문 접수 중…' : '주문 내역 준비 중…';
      }

      submitOrder(order).then(function (result) {
        submitted(result.ok, order, result.error);
      });
    });
  }

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function buildOrder(customer, lines, quote) {
    var now = new Date();
    var datePart = String(now.getFullYear()) + pad(now.getMonth() + 1) + pad(now.getDate());
    var rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    var orderId = 'MAC-' + datePart + '-' + rand;
    var items = lines.map(function (l) {
      return {
        kind: l.kind,
        id: l.id,
        name: l.name,
        options: l.optionList,
        unitPrice: l.unitPrice,
        qty: l.qty,
        lineTotal: l.lineTotal
      };
    });
    var gecko = quote.geckoShipping;
    var supply = quote.suppliesShipping;
    var itemDiscounts = (quote.itemDiscounts || []).map(function (d) {
      return {
        kind: d.kind,
        id: d.id,
        name: d.name,
        code: d.code,
        base: d.base,
        discountType: d.discountType,
        discountValue: d.discountValue,
        amount: d.amount
      };
    });
    var codeParts = [];
    itemDiscounts.forEach(function (d) {
      if (d.code) codeParts.push(d.code + ' (' + d.name + ')');
    });
    if (quote.discount.applied && quote.discount.source === 'promo' && quote.discount.code) codeParts.push(quote.discount.code);
    var member = isLoggedIn() ? state.member : null;
    var memberRate = member ? memberTierRate(member) : 0;
    var tierApplied = !!(quote.discount.applied && quote.discount.source === 'tier');
    return {
      type: 'order',
      source: 'macalidonia-site',
      orderId: orderId,
      submittedAt: now.toISOString(),
      customer: customer,
      /* 회원 주문이면 회원 정보를 함께 보낸다. 비회원 주문은 빈 값이다. */
      memberId: member ? member.id : '',
      memberNickname: member ? (member.nickname || '') : '',
      memberTier: member ? (member.tier || '') : '',
      memberTierRate: member ? memberRate : 0,
      member: member ? {
        id: member.id,
        userId: member.userId || '',
        nickname: member.nickname || '',
        tier: member.tier || '',
        tierRate: memberRate
      } : { id: '', userId: '', nickname: '', tier: '', tierRate: 0 },
      items: items,
      goodsTotal: quote.totals.goodsTotal,
      geckoTotal: quote.totals.geckoTotal,
      supplyTotal: quote.totals.supplyTotal,
      geckoCount: quote.totals.geckoCount,
      /* 할인 코드·할인 금액: 개체 전용 코드 할인 + 일반 할인 코드(또는 회원 등급) 할인을 합산한 총액 (기존 시트 열과 호환) */
      discountCode: codeParts.join(' + '),
      discountRate: (quote.discount.applied && quote.discount.source === 'promo' && quote.discount.type === 'rate' && itemDiscounts.length === 0) ? quote.discount.rate : 0,
      discountAmount: quote.totalDiscount,
      discountPercent: formatDiscountPercent(quote.totalDiscount, quote.totals.goodsTotal),
      itemDiscounts: itemDiscounts,
      itemDiscountTotal: quote.itemDiscountTotal,
      tierDiscount: {
        applied: tierApplied,
        tier: tierApplied ? (quote.discount.tier || (member ? member.tier : '') || '') : '',
        rate: tierApplied ? quote.discount.rate : 0,
        amount: tierApplied ? quote.discount.amount : 0,
        label: tierApplied ? quote.discount.label : ''
      },
      promoDiscount: quote.discount.applied ? {
        source: quote.discount.source || 'promo',
        code: quote.discount.code || '',
        type: quote.discount.type,
        rate: quote.discount.type === 'rate' ? quote.discount.rate : 0,
        amount: quote.discount.amount,
        base: quote.discount.base,
        target: quote.discount.target || '',
        label: quote.discount.label
      } : { source: '', code: '', type: '', rate: 0, amount: 0, base: 0, target: '', label: '' },
      suppliesShipping: {
        fee: supply.fee,
        free: supply.free,
        threshold: supply.threshold,
        baseFee: supply.baseFee,
        supplyTotal: quote.totals.supplyTotal
      },
      geckoShipping: {
        method: gecko.carrier,
        name: gecko.carrierName,
        fee: gecko.fee,
        detail: gecko.detail || '',
        destination: gecko.destName || '',
        baseFee: gecko.baseFee || 0,
        surcharge: gecko.surcharge || 0,
        rencomonMethod: gecko.method || '',
        rencomonRegion: gecko.regionName || '',
        rencomonHub: gecko.hubName || '',
        islandSurcharge: gecko.island ? (gecko.surcharge || 0) : 0
      },
      shippingSummary: shippingSummaryText(quote),
      totalPrice: quote.total,
      total: quote.total,
      bank: {
        bankName: state.config.bank.bankName,
        accountNumber: state.config.bank.accountNumber,
        accountHolder: state.config.bank.accountHolder
      },
      notice: state.config.orderNotice,
      pageUrl: location.href
    };
  }

  function submitOrder(order) {
    var url = state.config.orderWebhookUrl;
    if (!isWebhookConfigured(url)) {
      return Promise.resolve({ ok: false, error: 'no-webhook' });
    }
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(order),
      redirect: 'follow'
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text().then(function (text) {
        var data = null;
        try { data = JSON.parse(text); } catch (e) { data = null; }
        if (data && data.ok === false) throw new Error(data.error || '서버에서 주문을 거절했습니다.');
        return { ok: true, data: data };
      });
    }).catch(function (err) {
      return { ok: false, error: err && err.message ? err.message : 'network-error' };
    });
  }

  function formatDateTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function buildOrderText(order) {
    var c = order.customer;
    var lines = [];
    lines.push('[마칼리도니아 주문서]');
    lines.push('주문번호: ' + order.orderId);
    lines.push('주문일시: ' + formatDateTime(order.submittedAt));
    lines.push('');
    lines.push('주문자명: ' + c.name);
    lines.push('입금자명: ' + c.depositor);
    lines.push('연락처: ' + c.phone);
    if (order.memberId) lines.push('회원: ' + (order.memberNickname || '') + ' (' + (order.memberTier || '') + ')');
    lines.push('수령 방법: ' + c.deliveryMethod);
    if (c.geckoShippingDetail) lines.push('분양 배송: ' + c.geckoShippingDetail);
    if (c.rencomonHub) lines.push('도착 허브: ' + c.rencomonHub);
    if (c.address) lines.push('배송지: ' + c.address);
    if (c.memo) lines.push('요청사항: ' + c.memo);
    lines.push('');
    lines.push('■ 주문 상품');
    order.items.forEach(function (item, idx) {
      lines.push((idx + 1) + '. ' + item.name + ' (' + (item.kind === 'gecko' ? '분양' : '용품') + ') - ' + formatPrice(item.lineTotal));
      if (item.options && item.options.length) {
        lines.push('   옵션: ' + item.options.map(function (o) {
          return o.group + ': ' + o.choice + (o.priceDelta ? ' (' + (o.priceDelta > 0 ? '+' : '') + formatPrice(o.priceDelta) + ')' : '');
        }).join(' / '));
      }
      lines.push('   수량: ' + item.qty + (item.qty > 1 ? ' (개당 ' + formatPrice(item.unitPrice) + ')' : ''));
    });
    lines.push('');
    lines.push('■ 요금 명세');
    lines.push('상품 합계: ' + formatPrice(order.goodsTotal != null ? order.goodsTotal : order.total));
    if (order.itemDiscounts && order.itemDiscounts.length) {
      order.itemDiscounts.forEach(function (d) {
        lines.push('전용 코드 할인 (' + d.name + ' · ' + d.code + '): -' + formatPrice(d.amount) + (d.base > 0 ? ' (' + formatDiscountPercent(d.amount, d.base) + ')' : ''));
      });
    }
    if (order.tierDiscount && order.tierDiscount.amount > 0) {
      lines.push('등급 할인 (' + (order.tierDiscount.label || '회원 등급 할인') + '): -' + formatPrice(order.tierDiscount.amount));
    } else if (order.promoDiscount && order.promoDiscount.amount > 0) {
      lines.push('할인: -' + formatPrice(order.promoDiscount.amount) + ' (' + order.promoDiscount.label + ')');
    } else if (order.discountAmount > 0) {
      lines.push('할인: -' + formatPrice(order.discountAmount) + ' (' + order.discountCode + (order.discountRate ? ' ' + order.discountRate + '%' : '') + ')');
    }
    if (order.discountAmount > 0 && order.goodsTotal > 0) {
      lines.push('총 할인: 상품 금액 대비 ' + formatDiscountPercent(order.discountAmount, order.goodsTotal) + ' (정상가 ' + formatPrice(order.goodsTotal) + ' → 할인가 ' + formatPrice(Math.max(0, order.goodsTotal - order.discountAmount)) + ')');
    }
    if (order.geckoTotal > 0) {
      var gs = order.geckoShipping || {};
      lines.push('분양 배송비: ' + (gs.fee ? formatPrice(gs.fee) : '무료') + (gs.name && gs.name !== '직수령' ? ' (' + gs.name + ' ' + (gs.detail || '') + ')' : ''));
    }
    if (order.supplyTotal > 0) {
      var ss = order.suppliesShipping || {};
      lines.push('용품 배송비: ' + (ss.free ? '무료 (5만 원 이상)' : formatPrice(ss.fee || 0)));
    }
    lines.push('최종 입금 금액: ' + formatPrice(order.totalPrice != null ? order.totalPrice : order.total));
    lines.push('입금계좌: ' + [order.bank.bankName, order.bank.accountNumber, order.bank.accountHolder].filter(Boolean).join(' '));
    lines.push('※ ' + order.notice);
    return lines.join('\n');
  }

  function showOrderResult(success, order, error) {
    var text = buildOrderText(order);
    state.lastOrderText = text;
    var cfg = state.config;
    var html = '';

    if (success) {
      html = '<div class="result-view">' +
        '<div class="result-icon"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>' +
        '<h2 class="result-title" id="modalTitle">주문이 접수되었습니다</h2>' +
        '<p class="result-sub">주문번호 <strong>' + escapeHtml(order.orderId) + '</strong><br />아래 계좌로 주문 금액을 입금해 주세요. 입금 확인 후 오픈채팅으로 연락드립니다.' +
        (order.memberId ? '<br /><span class="result-member-note">주문 상태는 마이페이지 → 주문내역에서 확인하실 수 있습니다.</span>' : '') + '</p>' +
        '<div class="bank-panel">' +
        '<div class="bank-panel-info"><span class="bank-panel-label">입금 계좌</span>' +
        '<span class="bank-panel-number" data-bank-line>' + escapeHtml(bankLineText(cfg.bank)) + '</span>' +
        '<span class="bank-panel-holder" data-bank-holder data-bank-total="' + escapeHtml(order.total) + '">' + escapeHtml(bankHolderText(cfg.bank, order.total)) + '</span></div>' +
        '<button class="btn btn-small" type="button" data-copy-account' + (cfg.bank.accountNumber ? '' : ' disabled') + '>계좌번호 복사</button>' +
        '</div>' +
        '<div class="notice-banner"><span class="notice-mark" aria-hidden="true">!</span><span>' + escapeHtml(cfg.orderNotice) + '</span></div>' +
        '<pre class="summary-pre">' + escapeHtml(text) + '</pre>' +
        '<div class="modal-actions">' +
        '<button class="btn btn-primary btn-block" type="button" data-copy-summary>주문 내역 복사</button>' +
        '<a class="btn btn-outline btn-block" href="' + escapeHtml(cfg.directChatUrl) + '" target="_blank" rel="noopener">카카오톡 오픈톡으로 주문 문의</a>' +
        '<button class="btn-link" type="button" data-close-modal>쇼핑 계속하기</button>' +
        '</div></div>';
      state.cart = [];
      saveCart();
      updateCartBadge();
      state.myOrdersLoaded = false;
      state.myOrders = null;
    } else {
      var subtitle = error === 'no-webhook'
        ? '아래 주문 내역을 복사해서 카카오톡 오픈톡으로 보내 주세요. 입금 확인 후 안내드립니다.'
        : '자동 접수 연결에 실패했어요. 아래 주문 내역을 복사해서 카카오톡 오픈톡으로 보내 주세요.';
      html = '<div class="result-view">' +
        '<div class="result-icon is-warn"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v6"/><circle cx="12" cy="17" r="0.6" fill="currentColor"/><path d="M10.3 3.9L2.6 17.2A2 2 0 0 0 4.3 20.2h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg></div>' +
        '<h2 class="result-title" id="modalTitle">주문 내역을 준비했어요</h2>' +
        '<p class="result-sub">' + escapeHtml(subtitle) + '</p>' +
        '<div class="bank-panel">' +
        '<div class="bank-panel-info"><span class="bank-panel-label">입금 계좌</span>' +
        '<span class="bank-panel-number" data-bank-line>' + escapeHtml(bankLineText(cfg.bank)) + '</span>' +
        '<span class="bank-panel-holder" data-bank-holder data-bank-total="' + escapeHtml(order.total) + '">' + escapeHtml(bankHolderText(cfg.bank, order.total)) + '</span></div>' +
        '<button class="btn btn-small" type="button" data-copy-account' + (cfg.bank.accountNumber ? '' : ' disabled') + '>계좌번호 복사</button>' +
        '</div>' +
        '<div class="notice-banner"><span class="notice-mark" aria-hidden="true">!</span><span>' + escapeHtml(cfg.orderNotice) + '</span></div>' +
        '<pre class="summary-pre">' + escapeHtml(text) + '</pre>' +
        '<div class="modal-actions">' +
        '<button class="btn btn-primary btn-block" type="button" data-copy-summary>주문 내역 복사</button>' +
        '<a class="btn btn-outline btn-block" href="' + escapeHtml(cfg.directChatUrl) + '" target="_blank" rel="noopener">카카오톡 오픈톡으로 주문 내역 보내기</a>' +
        '<button class="btn-link" type="button" data-close-modal>닫기</button>' +
        '</div></div>';
    }

    state.modal = { type: 'result' };
    openModal(html);
    var body = byId('modalBody');
    body.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.hasAttribute('data-copy-summary')) {
        copyText(state.lastOrderText, '주문 내역이 복사되었습니다.');
      } else if (t.hasAttribute('data-copy-account')) {
        copyAccount();
      }
    };
  }

  function submitted(ok, order, error) {
    showOrderResult(ok, order, error);
  }

  /* =========================================================
     회원 기능 — 로그인/회원가입 · 마이페이지 · 내 주문내역
     (Google Apps Script 웹훅의 type 별 요청으로 처리)
     ========================================================= */
  function callMemberApi(payload) {
    var url = state.config && state.config.orderWebhookUrl;
    if (!isWebhookConfigured(url)) {
      return Promise.resolve({ ok: false, code: 'NO_WEBHOOK', error: 'no-webhook' });
    }
    var body = Object.assign({ source: 'macalidonia-site' }, payload || {});
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow'
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    }).then(function (text) {
      var data = null;
      try { data = JSON.parse(text); } catch (e) { data = null; }
      if (!data || typeof data !== 'object') {
        return { ok: false, code: 'BAD_RESPONSE', error: '서버 응답을 읽지 못했어요. 잠시 후 다시 시도해 주세요.' };
      }
      if (!(Number(data.apiVersion) >= MIN_API_VERSION)) {
        /* 아직 새 버전으로 배포되지 않은 구버전 웹훅 → 깨진 에러 대신 안내 */
        return { ok: false, code: 'SERVER_NOT_READY', error: SERVER_NOT_READY_MSG };
      }
      return data;
    }).catch(function (err) {
      return { ok: false, code: 'NETWORK', error: err && err.message ? err.message : 'network-error' };
    });
  }

  function memberApiErrorText(res) {
    if (!res) return '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
    if (res.code === 'SERVER_NOT_READY') return SERVER_NOT_READY_MSG;
    if (res.code === 'NO_WEBHOOK') return '회원 기능 서버가 아직 연결되지 않았어요. 비회원 주문은 그대로 가능합니다.';
    if (res.code === 'NETWORK') return '연결에 실패했어요. 인터넷 연결을 확인하고 잠시 후 다시 시도해 주세요.';
    return res.error || '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
  }

  function updateAccountHeader() {
    var btn = byId('accountBtn');
    if (!btn) return;
    if (isLoggedIn()) {
      var m = state.member;
      var nick = m.nickname || m.name || '회원';
      btn.classList.add('is-member');
      btn.setAttribute('aria-label', '마이페이지 열기 — ' + nick + ' (' + (m.tier || '회원') + ')');
      btn.innerHTML = '<span class="acct-nick">' + escapeHtml(nick) + '</span><span class="acct-tier"> (' + escapeHtml(m.tier || '회원') + ')</span>';
    } else {
      btn.classList.remove('is-member');
      btn.setAttribute('aria-label', '로그인 또는 회원가입');
      btn.innerHTML = '<span class="acct-label">로그인 / 회원가입</span>';
    }
  }

  function refreshMember() {
    updateAccountHeader();
    if (!state.authToken) return Promise.resolve();
    if (!isWebhookConfigured(state.config && state.config.orderWebhookUrl)) return Promise.resolve();
    return callMemberApi({ type: 'me', token: state.authToken }).then(function (res) {
      if (res.ok && res.member) {
        state.member = res.member;
        saveMemberCache(state.member);
        updateAccountHeader();
        renderAll();
      } else if (res.code === 'AUTH' || res.code === 'ACCOUNT_DISABLED') {
        saveMemberToken('');
        state.member = null;
        saveMemberCache(null);
        updateAccountHeader();
        renderAll();
      }
    });
  }

  function applyMemberAuth(token, member) {
    saveMemberToken(token);
    state.member = member || null;
    saveMemberCache(state.member);
    state.myOrders = null;
    state.myOrdersLoaded = false;
    state.myOrdersError = '';
    updateAccountHeader();
    renderAll();
  }

  function logoutMember() {
    saveMemberToken('');
    state.member = null;
    saveMemberCache(null);
    state.myOrders = null;
    state.myOrdersLoaded = false;
    state.myOrdersError = '';
    state.mypageNotice = null;
    updateAccountHeader();
    renderAll();
  }

  function sessionExpired() {
    saveMemberToken('');
    state.member = null;
    saveMemberCache(null);
    state.myOrders = null;
    state.myOrdersLoaded = false;
    state.mypageNotice = null;
    state.authNotice = '로그인이 만료되었습니다. 다시 로그인해 주세요.';
    updateAccountHeader();
    renderAll();
    openAuthModal('login');
  }

  function setBtnBusy(btn, busyText) {
    if (!btn) return;
    if (busyText) {
      if (!btn.getAttribute('data-normal-label')) btn.setAttribute('data-normal-label', btn.textContent);
      btn.disabled = true;
      btn.textContent = busyText;
    } else {
      btn.disabled = false;
      var normal = btn.getAttribute('data-normal-label');
      if (normal) btn.textContent = normal;
    }
  }

  function showFormError(id, msg, focusEl) {
    var el = byId(id);
    if (el) {
      el.textContent = msg;
      el.hidden = false;
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (focusEl && typeof focusEl.focus === 'function') {
      try { focusEl.focus(); } catch (e) { /* ignore */ }
    }
  }

  function finishAfterAuth() {
    var next = state.afterLogin;
    state.afterLogin = '';
    if (next === 'checkout') openCheckoutModal();
    else if (next === 'cart') openCartModal();
    else closeModal();
  }

  /* ---------- 로그인 / 회원가입 모달 ---------- */
  function openAuthModal(mode) {
    var m = String(mode || 'login');
    state.authMode = (m === 'register' || m === 'reset') ? m : 'login';
    state.modal = { type: 'auth' };
    if (state.authMode !== 'reset') state.authNotice = state.authNotice || '';
    renderAuthModal();
  }

  function loginPaneHtml() {
    return '<form id="loginForm" novalidate>' +
      '<div class="form-field"><label for="loginId">아이디 또는 이메일<span class="req">*</span></label>' +
      '<input class="text-input" id="loginId" type="text" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="아이디 또는 가입 이메일" /></div>' +
      '<div class="form-field"><label for="loginPw">비밀번호<span class="req">*</span></label>' +
      '<input class="text-input" id="loginPw" type="password" autocomplete="current-password" placeholder="비밀번호" /></div>' +
      '<div id="loginError" class="form-error" hidden></div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-primary btn-block" type="submit" id="loginSubmit">로그인</button>' +
      '<div class="auth-links">' +
      '<button class="btn-link" type="button" data-auth-reset-pane>비밀번호를 잊으셨나요?</button>' +
      '<span>아직 회원이 아니신가요? <button class="btn-link" type="button" data-auth-tab="register">회원가입</button></span>' +
      '</div></div>' +
      '<p class="auth-guest-note">로그인하지 않아도 비회원 주문이 가능합니다.</p>' +
      '</form>';
  }

  function resetPaneHtml() {
    return '<form id="resetForm" novalidate>' +
      '<p class="auth-note">가입하신 이메일로 임시 비밀번호를 보내드려요.</p>' +
      '<div class="form-field"><label for="resetEmail">가입 이메일<span class="req">*</span></label>' +
      '<input class="text-input" id="resetEmail" type="email" inputmode="email" autocomplete="email" placeholder="example@email.com" /></div>' +
      '<div id="resetError" class="form-error" hidden></div>' +
      '<div id="resetSuccess" class="auth-success" hidden></div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-primary btn-block" type="submit" id="resetSubmit">임시 비밀번호 받기</button>' +
      '<button class="btn-link" type="button" data-auth-back-login>← 로그인으로 돌아가기</button>' +
      '</div></form>';
  }

  function registerPaneHtml() {
    return '<form id="registerForm" novalidate>' +
      '<div class="form-row-2">' +
      '<div class="form-field"><label for="regId">아이디<span class="req">*</span></label>' +
      '<input class="text-input" id="regId" type="text" maxlength="20" autocapitalize="off" autocomplete="username" spellcheck="false" placeholder="영문 소문자·숫자 4자 이상" /></div>' +
      '<div class="form-field"><label for="regEmail">이메일<span class="req">*</span></label>' +
      '<input class="text-input" id="regEmail" type="email" inputmode="email" autocomplete="email" placeholder="비밀번호 찾기에 사용" /></div>' +
      '</div>' +
      '<div class="form-row-2">' +
      '<div class="form-field"><label for="regPw">비밀번호<span class="req">*</span></label>' +
      '<input class="text-input" id="regPw" type="password" autocomplete="new-password" placeholder="6자 이상" /></div>' +
      '<div class="form-field"><label for="regPw2">비밀번호 확인<span class="req">*</span></label>' +
      '<input class="text-input" id="regPw2" type="password" autocomplete="new-password" placeholder="한 번 더 입력" /></div>' +
      '</div>' +
      '<div class="form-row-2">' +
      '<div class="form-field"><label for="regName">본명<span class="req">*</span></label>' +
      '<input class="text-input" id="regName" type="text" autocomplete="name" placeholder="실명" /></div>' +
      '<div class="form-field"><label for="regNick">닉네임<span class="req">*</span></label>' +
      '<input class="text-input" id="regNick" type="text" maxlength="20" placeholder="닉네임" /></div>' +
      '</div>' +
      '<p class="form-hint auth-nick-hint">오픈톡방 참여 중이시면 톡방 닉네임과 동일하게 입력해 주세요. 미참여 시 자유롭게 입력하시면 됩니다.</p>' +
      '<div class="form-field"><label id="regChatLabel">오픈톡방 참여 여부<span class="req">*</span></label>' +
      '<div class="radio-cards" role="radiogroup" aria-labelledby="regChatLabel">' +
      '<label class="radio-card"><input type="radio" name="regChat" value="yes" />' +
      '<span><strong>참여 중</strong><small>톡방 닉네임과 동일하게 입력</small></span></label>' +
      '<label class="radio-card"><input type="radio" name="regChat" value="no" />' +
      '<span><strong>미참여</strong><small>닉네임 자유롭게 입력</small></span></label>' +
      '</div></div>' +
      '<div class="form-row-2">' +
      '<div class="form-field"><label for="regBirth">생년월일<span class="req">*</span></label>' +
      '<input class="text-input" id="regBirth" type="date" />' +
      '<p class="form-hint">생일 쿠폰 발급 시 사용됩니다.</p></div>' +
      '<div class="form-field"><label for="regPhone">휴대폰 번호<span class="req">*</span></label>' +
      '<input class="text-input" id="regPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="010-0000-0000" /></div>' +
      '</div>' +
      '<div class="form-field"><label for="regAddrBase">주소<span class="req">*</span></label>' +
      '<input class="text-input" id="regAddrBase" type="text" autocomplete="street-address" placeholder="기본 주소 (도로명)" />' +
      '<input class="text-input auth-addr-detail" id="regAddrDetail" type="text" autocomplete="address-line2" placeholder="상세 주소 (동·호수 등)" /></div>' +
      '<div class="form-field auth-consents">' +
      '<label class="check-row"><input type="checkbox" id="regPrivacy" /> <span>[필수] 개인정보 수집·이용에 동의합니다.</span></label>' +
      '<details class="auth-privacy"><summary>수집 항목·이용 목적 보기</summary>' +
      '<p>수집 항목: 아이디, 비밀번호, 이메일, 본명, 닉네임, 오픈톡방 참여 여부, 생년월일, 휴대폰 번호, 주소. 이용 목적: 회원 관리, 주문·배송 안내, 생일 쿠폰 발급. 보유 기간: 회원 탈퇴 시까지.</p></details>' +
      '<label class="check-row"><input type="checkbox" id="regSms" /> <span>[선택] 신규 개체·생일 쿠폰 문자(SMS) 수신에 동의합니다.</span></label>' +
      '</div>' +
      '<div id="registerError" class="form-error" hidden></div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-primary btn-block" type="submit" id="registerSubmit">가입하기</button>' +
      '<div class="auth-links"><span>이미 회원이신가요? <button class="btn-link" type="button" data-auth-tab="login">로그인</button></span></div>' +
      '</div></form>';
  }

  function renderAuthModal() {
    var mode = state.authMode;
    var tab = mode === 'register' ? 'register' : 'login';
    var html = '<div class="auth-modal">' +
      '<h2 class="modal-title" id="modalTitle">' + (tab === 'register' ? '회원가입' : (mode === 'reset' ? '비밀번호 찾기' : '로그인')) + '</h2>' +
      '<div class="auth-tabs" role="tablist">' +
      '<button class="auth-tab' + (tab === 'login' ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (tab === 'login' ? 'true' : 'false') + '" data-auth-tab="login">로그인</button>' +
      '<button class="auth-tab' + (tab === 'register' ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (tab === 'register' ? 'true' : 'false') + '" data-auth-tab="register">회원가입</button>' +
      '</div>' +
      (state.authNotice ? '<div class="auth-notice">' + escapeHtml(state.authNotice) + '</div>' : '') +
      '<div id="authPane">' + (mode === 'register' ? registerPaneHtml() : (mode === 'reset' ? resetPaneHtml() : loginPaneHtml())) + '</div>' +
      '</div>';
    openModal(html);
    bindAuthModal();
  }

  function bindAuthModal() {
    var body = byId('modalBody');
    if (!body) return;
    body.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.hasAttribute('data-auth-tab')) {
        state.authMode = t.getAttribute('data-auth-tab') === 'register' ? 'register' : 'login';
        state.authNotice = '';
        renderAuthModal();
        return;
      }
      if (t.hasAttribute('data-auth-reset-pane')) {
        state.authMode = 'reset';
        state.authNotice = '';
        renderAuthModal();
        return;
      }
      if (t.hasAttribute('data-auth-back-login')) {
        state.authMode = 'login';
        renderAuthModal();
      }
    };
    var loginForm = byId('loginForm');
    if (loginForm) loginForm.addEventListener('submit', handleLoginSubmit);
    var regForm = byId('registerForm');
    if (regForm) regForm.addEventListener('submit', handleRegisterSubmit);
    var resetForm = byId('resetForm');
    if (resetForm) resetForm.addEventListener('submit', handleResetSubmit);
    var regIdEl = byId('regId');
    if (regIdEl) {
      regIdEl.addEventListener('input', function () {
        var v = String(regIdEl.value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (v !== regIdEl.value) regIdEl.value = v;
      });
    }
  }

  function handleLoginSubmit(ev) {
    ev.preventDefault();
    var idEl = byId('loginId');
    var pwEl = byId('loginPw');
    var id = idEl ? idEl.value.trim() : '';
    var pw = pwEl ? pwEl.value : '';
    var errEl = byId('loginError');
    if (errEl) errEl.hidden = true;
    if (!id) { showFormError('loginError', '아이디 또는 이메일을 입력해 주세요.', idEl); return; }
    if (!pw) { showFormError('loginError', '비밀번호를 입력해 주세요.', pwEl); return; }
    var btn = byId('loginSubmit');
    setBtnBusy(btn, '로그인 중…');
    callMemberApi({ type: 'login', userId: id, password: pw }).then(function (res) {
      setBtnBusy(btn, '');
      if (!res.ok) {
        showFormError('loginError', memberApiErrorText(res), res.code === 'VALIDATION' ? idEl : pwEl);
        return;
      }
      applyMemberAuth(res.token, res.member);
      toast('로그인되었습니다. ' + (res.member && res.member.nickname ? res.member.nickname + '님, 환영합니다.' : '환영합니다.'));
      finishAfterAuth();
    });
  }

  function handleRegisterSubmit(ev) {
    ev.preventDefault();
    var body = byId('modalBody');
    var errId = 'registerError';
    var errEl = byId(errId);
    if (errEl) errEl.hidden = true;
    var userId = (byId('regId').value || '').trim().toLowerCase();
    var email = (byId('regEmail').value || '').trim();
    var pw = byId('regPw').value || '';
    var pw2 = byId('regPw2').value || '';
    var name = (byId('regName').value || '').trim();
    var nickname = (byId('regNick').value || '').trim();
    var chatEl = body ? body.querySelector('input[name="regChat"]:checked') : null;
    var birth = (byId('regBirth').value || '').trim();
    var phone = (byId('regPhone').value || '').trim();
    var addrBase = (byId('regAddrBase').value || '').trim();
    var addrDetail = (byId('regAddrDetail').value || '').trim();
    var privacyEl = byId('regPrivacy');
    var smsEl = byId('regSms');

    if (!/^[a-z0-9]{4,20}$/.test(userId)) { showFormError(errId, '아이디는 영문 소문자·숫자 4자 이상(20자 이내)으로 입력해 주세요.', byId('regId')); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showFormError(errId, '이메일 주소를 올바르게 입력해 주세요. (비밀번호 찾기에 사용됩니다)', byId('regEmail')); return; }
    if (pw.length < 6) { showFormError(errId, '비밀번호는 6자 이상 입력해 주세요.', byId('regPw')); return; }
    if (pw !== pw2) { showFormError(errId, '비밀번호 확인이 일치하지 않습니다.', byId('regPw2')); return; }
    if (!name) { showFormError(errId, '본명을 입력해 주세요.', byId('regName')); return; }
    if (!nickname) { showFormError(errId, '닉네임을 입력해 주세요.', byId('regNick')); return; }
    if (!chatEl) { showFormError(errId, '오픈톡방 참여 여부를 선택해 주세요.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) { showFormError(errId, '생년월일을 선택해 주세요.', byId('regBirth')); return; }
    var digits = phone.replace(/[^0-9]/g, '');
    if (!(digits.length >= 9 && digits.length <= 11)) { showFormError(errId, '휴대폰 번호를 올바르게 입력해 주세요. (예: 010-1234-5678)', byId('regPhone')); return; }
    if (!addrBase) { showFormError(errId, '기본 주소를 입력해 주세요.', byId('regAddrBase')); return; }
    if (!addrDetail) { showFormError(errId, '상세 주소를 입력해 주세요.', byId('regAddrDetail')); return; }
    if (!privacyEl || !privacyEl.checked) { showFormError(errId, '개인정보 수집·이용 동의에 체크해 주세요.', privacyEl); return; }

    var btn = byId('registerSubmit');
    setBtnBusy(btn, '가입 중…');
    callMemberApi({
      type: 'register', userId: userId, password: pw, email: email, name: name, nickname: nickname,
      kakaoChat: chatEl.value === 'yes', birthDate: birth, phone: phone,
      address: addrBase + ' ' + addrDetail, smsConsent: !!(smsEl && smsEl.checked), privacyConsent: true
    }).then(function (res) {
      setBtnBusy(btn, '');
      if (!res.ok) { showFormError(errId, memberApiErrorText(res)); return; }
      applyMemberAuth(res.token, res.member);
      toast('회원가입이 완료되었습니다. ' + (res.member && res.member.nickname ? res.member.nickname + '님, 환영합니다!' : '환영합니다!'));
      if (state.afterLogin === 'checkout') finishAfterAuth();
      else closeModal();
    });
  }

  function handleResetSubmit(ev) {
    ev.preventDefault();
    var emailEl = byId('resetEmail');
    var email = emailEl ? emailEl.value.trim() : '';
    var errEl = byId('resetError');
    var okEl = byId('resetSuccess');
    if (errEl) errEl.hidden = true;
    if (okEl) okEl.hidden = true;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showFormError('resetError', '이메일 주소를 올바르게 입력해 주세요.', emailEl); return; }
    var btn = byId('resetSubmit');
    setBtnBusy(btn, '보내는 중…');
    callMemberApi({ type: 'resetPassword', email: email }).then(function (res) {
      setBtnBusy(btn, '');
      if (!res.ok) { showFormError('resetError', memberApiErrorText(res), emailEl); return; }
      if (okEl) {
        okEl.textContent = res.message || '가입된 이메일로 임시 비밀번호를 보냈습니다.';
        okEl.hidden = false;
      }
    });
  }

  /* ---------- 마이페이지 모달 ---------- */
  function openMyPageModal(tab) {
    if (!isLoggedIn()) {
      state.authNotice = '로그인이 필요합니다.';
      openAuthModal('login');
      return;
    }
    state.mypageTab = tab === 'orders' ? 'orders' : 'profile';
    state.mypageNotice = null;
    state.modal = { type: 'mypage' };
    renderMyPageModal();
    if (state.mypageTab === 'orders') loadMyOrders(false);
  }

  function myProfilePaneHtml(m, rate) {
    return '<form id="myProfileForm" novalidate>' +
      '<div class="mypage-info-grid">' +
      '<div class="mypage-info"><span>아이디</span><strong>' + escapeHtml(m.userId || '') + '</strong></div>' +
      '<div class="mypage-info"><span>본명</span><strong>' + escapeHtml(m.name || '') + '</strong></div>' +
      '<div class="mypage-info"><span>등급</span><strong>' + escapeHtml(m.tier || '일반회원') + (rate > 0 ? ' (' + rate + '% 할인)' : ' (할인 없음)') + '</strong></div>' +
      '<div class="mypage-info"><span>생년월일</span><strong>' + escapeHtml(formatDate(m.birthDate) || '-') + '</strong></div>' +
      '<div class="mypage-info"><span>이메일</span><strong>' + escapeHtml(m.email || '') + '</strong></div>' +
      '<div class="mypage-info"><span>오픈톡방</span><strong>' + (m.kakaoChat ? '참여 중' : '미참여') + '</strong></div>' +
      '</div>' +
      '<div class="form-field"><label for="myNick">닉네임<span class="req">*</span></label>' +
      '<input class="text-input" id="myNick" type="text" maxlength="20" value="' + escapeHtml(m.nickname || '') + '" /></div>' +
      '<div class="form-field"><label for="myPhone">휴대폰 번호<span class="req">*</span></label>' +
      '<input class="text-input" id="myPhone" type="tel" inputmode="tel" value="' + escapeHtml(m.phone || '') + '" /></div>' +
      '<div class="form-field"><label for="myAddress">주소<span class="req">*</span></label>' +
      '<textarea class="textarea-input" id="myAddress" rows="2">' + escapeHtml(m.address || '') + '</textarea></div>' +
      '<div class="form-field">' +
      '<label class="check-row"><input type="checkbox" id="mySms"' + (m.smsConsent ? ' checked' : '') + ' /> <span>신규 개체·생일 쿠폰 문자(SMS) 수신 동의</span></label>' +
      '<p class="form-hint">가입 시 입력하신 정보를 바꾸실 수 있어요. 아이디·본명·생년월일 변경은 오픈채팅으로 문의해 주세요.</p></div>' +
      '<div id="myProfileError" class="form-error" hidden></div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-primary btn-block" type="submit" id="myProfileSave">내 정보 저장</button>' +
      '<button class="btn-link" type="button" data-logout>로그아웃</button>' +
      '</div></form>';
  }

  function orderStatusClass(status) {
    var s = String(status || '');
    if (s.indexOf('완료') >= 0) return 'is-paid';
    if (s.indexOf('대기') >= 0) return 'is-wait';
    return 'is-etc';
  }

  function orderCardHtml(o) {
    var items = Array.isArray(o.items) ? o.items : [];
    var itemsHtml = items.map(function (it) {
      return '<li><span class="order-item-name">' + escapeHtml(it.name) + ' × ' + (it.qty || 1) +
        (it.options ? '<small>' + escapeHtml(it.options) + '</small>' : '') + '</span>' +
        '<span class="order-item-price">' + escapeHtml(formatPrice(it.amount)) + '</span></li>';
    }).join('');
    var discount = toNumber(o.discountAmount);
    var fees = '';
    if (discount > 0) {
      var label = toNumber(o.tierDiscount) > 0
        ? ('회원 등급 할인' + (o.memberTier ? ' · ' + o.memberTier : ''))
        : (o.discountCode || '할인 코드');
      fees += '<div class="order-fee-row"><span>상품 금액</span><span>' + escapeHtml(formatPrice(o.goodsTotal)) + '</span></div>' +
        '<div class="order-fee-row is-discount"><span>할인 (' + escapeHtml(label) + ')</span><span>-' + escapeHtml(formatPrice(discount)) + '</span></div>';
    }
    var shipFee = toNumber(o.suppliesFee) + toNumber(o.geckoFee);
    if (shipFee > 0) {
      fees += '<div class="order-fee-row"><span>배송비</span><span>' + escapeHtml(formatPrice(shipFee)) + '</span></div>';
    }
    return '<div class="order-card" data-order-id="' + escapeHtml(o.orderId) + '">' +
      '<div class="order-card-head">' +
      '<span class="order-date">' + escapeHtml(o.orderedAt || '') + '</span>' +
      '<span class="order-status ' + orderStatusClass(o.status) + '">' + escapeHtml(o.status || '입금대기') + '</span>' +
      '</div>' +
      '<p class="order-id">' + escapeHtml(o.orderId) + '</p>' +
      '<ul class="order-items">' + itemsHtml + '</ul>' +
      '<div class="order-fees">' + fees +
      '<div class="order-fee-row is-total"><span>결제 금액</span><strong>' + escapeHtml(formatPrice(o.total)) + '</strong></div>' +
      '</div>' +
      (o.deliveryMethod ? '<p class="order-sub">수령 방법: ' + escapeHtml(o.deliveryMethod) + '</p>' : '') +
      '</div>';
  }

  function myOrdersPaneHtml() {
    if (state.myOrdersLoading) {
      return '<div class="mypage-empty"><div class="spinner" aria-hidden="true"></div><p>주문내역을 불러오는 중…</p></div>';
    }
    if (state.myOrdersError) {
      return '<div class="mypage-empty"><strong>주문내역을 불러오지 못했어요</strong><p>' + escapeHtml(state.myOrdersError) + '</p>' +
        '<button class="btn btn-small btn-outline" type="button" data-orders-refresh>다시 시도</button></div>';
    }
    if (!state.myOrdersLoaded) {
      return '<div class="mypage-empty"><div class="spinner" aria-hidden="true"></div><p>주문내역을 불러오는 중…</p></div>';
    }
    var orders = Array.isArray(state.myOrders) ? state.myOrders : [];
    if (!orders.length) {
      return '<div class="mypage-empty"><strong>아직 주문내역이 없어요</strong><p>주문하시면 이곳에서 주문 상태를 확인하실 수 있습니다.</p></div>';
    }
    var html = '<div class="mypage-orders-meta"><span>총 ' + orders.length + '건</span>' +
      '<button class="btn-tiny" type="button" data-orders-refresh>새로고침</button></div><div class="order-cards">';
    orders.forEach(function (o) { html += orderCardHtml(o); });
    html += '</div>';
    return html;
  }

  function renderMyPageModal() {
    if (!isLoggedIn()) return;
    var m = state.member;
    var rate = memberTierRate(m);
    var tab = state.mypageTab;
    var html = '<h2 class="modal-title" id="modalTitle">마이페이지</h2>' +
      '<div class="mypage-card">' +
      '<div class="mypage-avatar" aria-hidden="true">' + escapeHtml(String(m.nickname || m.name || '회').slice(0, 1)) + '</div>' +
      '<div class="mypage-card-info">' +
      '<strong>' + escapeHtml(m.nickname || '') + '</strong>' +
      '<span class="tier-badge">' + escapeHtml(m.tier || '일반회원') + (rate > 0 ? ' · ' + rate + '% 할인' : '') + '</span>' +
      '<p>' + escapeHtml(m.name || '') + ' · @' + escapeHtml(m.userId || '') + '</p>' +
      '</div></div>' +
      '<div class="auth-tabs mypage-tabs" role="tablist">' +
      '<button class="auth-tab' + (tab === 'profile' ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (tab === 'profile' ? 'true' : 'false') + '" data-mypage-tab="profile">내 정보</button>' +
      '<button class="auth-tab' + (tab === 'orders' ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (tab === 'orders' ? 'true' : 'false') + '" data-mypage-tab="orders">내 주문내역</button>' +
      '</div>' +
      (state.mypageNotice ? '<div class="admin-msg is-ok">' + escapeHtml(state.mypageNotice) + '</div>' : '') +
      '<div id="mypagePane">' + (tab === 'orders' ? myOrdersPaneHtml() : myProfilePaneHtml(m, rate)) + '</div>';
    openModal(html);
    bindMyPageModal();
  }

  function bindMyPageModal() {
    var body = byId('modalBody');
    if (!body) return;
    body.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.hasAttribute('data-mypage-tab')) {
        state.mypageTab = t.getAttribute('data-mypage-tab') === 'orders' ? 'orders' : 'profile';
        state.mypageNotice = null;
        renderMyPageModal();
        if (state.mypageTab === 'orders' && !state.myOrdersLoaded) loadMyOrders(false);
        return;
      }
      if (t.hasAttribute('data-orders-refresh')) {
        state.myOrdersLoaded = false;
        loadMyOrders(true);
        return;
      }
      if (t.hasAttribute('data-logout')) {
        logoutMember();
        closeModal();
        toast('로그아웃되었습니다.');
      }
    };
    var form = byId('myProfileForm');
    if (form) form.addEventListener('submit', handleProfileSubmit);
  }

  function handleProfileSubmit(ev) {
    ev.preventDefault();
    var errId = 'myProfileError';
    var errEl = byId(errId);
    if (errEl) errEl.hidden = true;
    var nick = (byId('myNick').value || '').trim();
    var phone = (byId('myPhone').value || '').trim();
    var addr = (byId('myAddress').value || '').trim();
    var sms = byId('mySms');
    var digits = phone.replace(/[^0-9]/g, '');
    if (!nick) { showFormError(errId, '닉네임을 입력해 주세요.', byId('myNick')); return; }
    if (!(digits.length >= 9 && digits.length <= 11)) { showFormError(errId, '휴대폰 번호를 올바르게 입력해 주세요. (예: 010-1234-5678)', byId('myPhone')); return; }
    if (!addr) { showFormError(errId, '주소를 입력해 주세요.', byId('myAddress')); return; }
    var btn = byId('myProfileSave');
    setBtnBusy(btn, '저장 중…');
    callMemberApi({
      type: 'updateProfile', token: state.authToken, nickname: nick, phone: phone, address: addr,
      smsConsent: !!(sms && sms.checked)
    }).then(function (res) {
      setBtnBusy(btn, '');
      if (!res.ok) {
        if (res.code === 'AUTH') { sessionExpired(); return; }
        showFormError(errId, memberApiErrorText(res));
        return;
      }
      state.member = res.member;
      saveMemberCache(state.member);
      state.mypageNotice = '내 정보를 저장했습니다.';
      updateAccountHeader();
      renderAll();
      renderMyPageModal();
      toast('내 정보를 저장했습니다.');
    });
  }

  function loadMyOrders() {
    if (!isLoggedIn() || state.myOrdersLoading) return;
    state.myOrdersLoading = true;
    state.myOrdersError = '';
    if (state.modal && state.modal.type === 'mypage' && state.mypageTab === 'orders') renderMyPageModal();
    callMemberApi({ type: 'myOrders', token: state.authToken }).then(function (res) {
      state.myOrdersLoading = false;
      if (!res.ok) {
        if (res.code === 'AUTH') { sessionExpired(); return; }
        state.myOrdersLoaded = true;
        state.myOrdersError = memberApiErrorText(res);
      } else {
        if (res.member) {
          state.member = res.member;
          saveMemberCache(state.member);
          updateAccountHeader();
        }
        state.myOrders = Array.isArray(res.orders) ? res.orders : [];
        state.myOrdersError = '';
        state.myOrdersLoaded = true;
      }
      if (state.modal && state.modal.type === 'mypage' && state.mypageTab === 'orders') renderMyPageModal();
    });
  }

  /* ---------- admin route ---------- */
  function handleRoute() {
    var isAdmin = location.hash === '#admin';
    var storefront = byId('storefrontView');
    var adminView = byId('adminView');
    var header = byId('siteHeader');
    var footer = byId('siteFooter');

    if (isAdmin) {
      if (storefront) storefront.hidden = true;
      if (adminView) adminView.hidden = false;
      if (header) header.hidden = true;
      if (footer) footer.hidden = true;
      document.body.classList.add('admin-mode');
      window.scrollTo(0, 0);
      if (window.MacAdmin && typeof window.MacAdmin.mount === 'function') {
        window.MacAdmin.mount();
      }
    } else {
      if (storefront) storefront.hidden = false;
      if (adminView) adminView.hidden = true;
      if (header) header.hidden = false;
      if (footer) footer.hidden = false;
      document.body.classList.remove('admin-mode');
      if (window.MacAdmin && typeof window.MacAdmin.unmount === 'function') {
        window.MacAdmin.unmount();
      }
      if (state.wasAdmin) {
        state.wasAdmin = false;
        loadData();
        var anchor = location.hash;
        if (anchor && anchor.length > 1) {
          setTimeout(function () {
            var target = document.getElementById(anchor.slice(1));
            if (target) target.scrollIntoView();
          }, 60);
        }
      }
    }
    if (isAdmin) state.wasAdmin = true;
  }

  /* ---------- global event wiring ---------- */
  function bindEvents() {
    document.addEventListener('click', function (ev) {
      var target = ev.target;
      if (!target || !target.closest) return;

      if (target.closest('[data-close-modal]')) {
        closeModal();
        return;
      }
      if (target.closest('#cartOpenBtn')) {
        openCartModal();
        return;
      }
      if (target.closest('#accountBtn')) {
        if (isLoggedIn()) openMyPageModal('profile');
        else { state.afterLogin = ''; state.authNotice = ''; openAuthModal('login'); }
        return;
      }
      var loginTrigger = target.closest('[data-open-login]');
      if (loginTrigger) {
        state.afterLogin = loginTrigger.getAttribute('data-open-login') || '';
        state.authNotice = '';
        openAuthModal('login');
        return;
      }
      var mypageTrigger = target.closest('[data-open-mypage]');
      if (mypageTrigger) {
        openMyPageModal('profile');
        return;
      }
      if (target.closest('#adminLockBtn')) {
        if (location.hash !== '#admin') location.hash = '#admin';
        else handleRoute();
        return;
      }
      if (target.closest('[data-copy-account]')) {
        copyAccount();
        return;
      }
      if (target.closest('[data-retry-load]')) {
        loadData();
        return;
      }
      var openItem = target.closest('[data-open-item]');
      if (openItem) {
        openItemModal(openItem.getAttribute('data-kind'), openItem.getAttribute('data-id'));
        return;
      }
      var chip = target.closest('#geckoFilters .chip');
      if (chip) {
        state.geckoFilter = chip.getAttribute('data-status') || 'all';
        var chips = document.querySelectorAll('#geckoFilters .chip');
        for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('is-active', chips[i] === chip);
        renderGeckos();
        return;
      }
      var morphChip = target.closest('#geckoMorphFilters .chip');
      if (morphChip) {
        state.geckoMorphFilter = morphChip.getAttribute('data-morph') || 'all';
        renderGeckoMorphFilters();
        renderGeckos();
        return;
      }
      if (target.closest('[data-lightbox-close]')) {
        closeLightbox();
        return;
      }
      if (target.closest('[data-lightbox-prev]')) {
        stepLightbox(-1);
        return;
      }
      if (target.closest('[data-lightbox-next]')) {
        stepLightbox(1);
        return;
      }
      if (target.id === 'lightbox') {
        closeLightbox();
        return;
      }
    });

    document.addEventListener('change', function (ev) {
      var target = ev.target;
      if (target && target.id === 'geckoSort') {
        state.geckoSort = target.value || 'default';
        renderGeckos();
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (state.lightbox) {
        if (ev.key === 'Escape') { closeLightbox(); return; }
        if (ev.key === 'ArrowLeft') { stepLightbox(-1); return; }
        if (ev.key === 'ArrowRight') { stepLightbox(1); return; }
      }
      if (ev.key === 'Escape') {
        var modal = byId('modal');
        if (modal && !modal.hidden) closeModal();
      }
    });

    var lightboxEl = byId('lightbox');
    if (lightboxEl) {
      var touchX = 0;
      var touchY = 0;
      lightboxEl.addEventListener('touchstart', function (ev) {
        var t = ev.changedTouches && ev.changedTouches[0];
        if (!t) return;
        touchX = t.clientX;
        touchY = t.clientY;
      }, { passive: true });
      lightboxEl.addEventListener('touchend', function (ev) {
        if (!state.lightbox) return;
        var t = ev.changedTouches && ev.changedTouches[0];
        if (!t) return;
        var dx = t.clientX - touchX;
        var dy = t.clientY - touchY;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) stepLightbox(dx < 0 ? 1 : -1);
      }, { passive: true });
    }

    window.addEventListener('hashchange', handleRoute);
  }

  function init() {
    loadCart();
    state.config = normalizeConfig(null);
    var initialBank = loadCachedWebhookBank();
    if (initialBank) state.config.bank = initialBank;
    applyConfigToStatic();
    loadPromo();
    loadItemCodes();
    loadMemberToken();
    bindEvents();
    handleRoute();
    loadData();
  }

  window.MacApp = {
    toast: toast,
    escapeHtml: escapeHtml,
    formatPrice: formatPrice,
    normalizeConfig: normalizeConfig,
    normalizeBank: normalizeBank,
    fetchWebhookInfo: fetchWebhookInfo,
    fetchWebhookBank: fetchWebhookBank,
    normalizeCatalog: normalizeCatalog,
    normalizeCategoryList: normalizeCategoryList,
    deriveMorphCategories: deriveMorphCategories,
    morphCategoriesFor: morphCategoriesFor,
    isWebhookConfigured: isWebhookConfigured,
    refreshData: loadData,
    accountSummary: accountSummary,
    copyText: copyText,
    sha256Hex: sha256Hex,
    normalizeCodeInput: normalizeCodeInput,
    promoCodeHashFor: promoCodeHashFor,
    orderCodeHashFor: orderCodeHashFor,
    formatDiscountPercent: formatDiscountPercent,
    promoSummaryText: promoSummaryText,
    findPromoByCode: findPromoByCode,
    __setPromoForTest: function (code) {
      var ok = applyPromoCode(code);
      return ok;
    },
    __stateForTest: function () {
      return {
        promo: state.promo,
        itemCodes: state.itemCodes,
        cart: state.cart,
        modal: state.modal
      };
    },
    /* 검증용(공개 카탈로그를 건드리지 않고 임시 상품으로 화면·계산을 확인할 때) */
    __setCatalogForTest: function (raw) {
      state.catalog = normalizeCatalog(raw);
      state.loaded = true;
      state.loadError = null;
      renderAll();
    },
    __shippingLoaded: function () { return !!state.shipping; },
    __quoteForTest: function (cartLines) {
      return quoteTotals(cartLines, state.checkout);
    },
    __memberStateForTest: function () {
      return {
        member: state.member,
        authToken: state.authToken,
        mypageTab: state.mypageTab,
        myOrders: state.myOrders,
        myOrdersLoaded: state.myOrdersLoaded,
        myOrdersError: state.myOrdersError,
        authMode: state.authMode,
        afterLogin: state.afterLogin
      };
    },
    __setMemberForTest: function (member, token) {
      if (member) applyMemberAuth(token || 'test-token', member);
      else logoutMember();
    },
    __memberDiscountForTest: function () {
      return memberDiscount();
    },
    __refreshWebhookBankForTest: function () {
      return refreshWebhookBank();
    },
    __bankForTest: function () {
      return state.config ? { bank: state.config.bank, configBank: state.configBank } : null;
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
