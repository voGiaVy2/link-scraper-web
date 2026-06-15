const axios = require('axios');
const cheerio = require('cheerio');

const NAME_KEYS = [
  'name', 'title', 'product_name', 'productName', 'product_title', 'productTitle',
  'displayName', 'ten', 'ten_san_pham', 'tenSanPham'
];

const PRICE_KEYS = [
  'price', 'sale_price', 'salePrice', 'regular_price', 'regularPrice',
  'final_price', 'finalPrice', 'discount_price', 'discountPrice',
  'special_price', 'specialPrice', 'product_price', 'productPrice',
  'price_min', 'priceMin', 'price_max', 'priceMax', 'gia', 'gia_ban',
  'giaBan', 'gia_khuyen_mai', 'giaKhuyenMai', 'price_html', 'amount'
];

const API_KEYWORDS = [
  'api', 'ajax', 'product', 'products', 'search', 'catalog', 'category',
  'collection', 'items', 'json', 'filter', 'load', 'more', 'san-pham',
  'tim-kiem', 'goods'
];

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'application/json,text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

function cleanText(value) {
  if (value === null || value === undefined) return null;
  let text = String(value);
  text = cheerio.load(`<div>${text}</div>`)('div').text();
  text = text.replace(/\s+/g, ' ').trim();
  return text || null;
}

function cleanPrice(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isInteger(value) ? value : value;

  const text = cleanText(value);
  if (!text) return null;

  const numbers = text.match(/\d[\d.,]*/g);
  if (!numbers) return null;

  // Ưu tiên số cuối vì price_html thường có giá gốc rồi tới giá sale.
  let raw = numbers[numbers.length - 1];
  raw = raw
    .replace(/₫|đ|VND|vnd/g, '')
    .replace(/[.,]/g, '')
    .trim();

  if (!raw) return null;
  const n = Number(raw);
  return Number.isNaN(n) ? null : n;
}

function getBaseUrl(inputUrl) {
  const u = new URL(inputUrl);
  return `${u.protocol}//${u.host}`;
}

function getFirstValue(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
  }
  return null;
}

function getPriceFromObj(obj) {
  if (!obj || typeof obj !== 'object') return null;

  if (obj.prices && typeof obj.prices === 'object') {
    for (const key of ['price', 'sale_price', 'regular_price']) {
      const price = cleanPrice(obj.prices[key]);
      if (price !== null) return price;
    }
  }

  if (Array.isArray(obj.variants)) {
    for (const variant of obj.variants) {
      if (!variant || typeof variant !== 'object') continue;
      for (const key of PRICE_KEYS) {
        const price = cleanPrice(variant[key]);
        if (price !== null) return price;
      }
    }
  }

  for (const key of PRICE_KEYS) {
    const price = cleanPrice(obj[key]);
    if (price !== null) return price;
  }

  return null;
}

function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = `${item.name}|||${item.price}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function findProductsInJson(data) {
  const products = [];

  function scan(item) {
    if (Array.isArray(item)) {
      item.forEach(scan);
      return;
    }

    if (item && typeof item === 'object') {
      const name = cleanText(getFirstValue(item, NAME_KEYS));
      const price = getPriceFromObj(item);

      if (name && price !== null) {
        products.push({ name, price });
      }

      Object.values(item).forEach(scan);
    }
  }

  scan(data);
  return dedupe(products);
}

function parseJsonMaybe(text) {
  if (!text || typeof text !== 'string') return null;
  const s = text.trim();
  if (!s.startsWith('{') && !s.startsWith('[')) return null;
  try { return JSON.parse(s); } catch { return null; }
}

async function fetchUrl(url, expectJson = false) {
  const res = await axios.get(url, {
    headers: HEADERS,
    timeout: 15000,
    maxRedirects: 5,
    validateStatus: s => s >= 200 && s < 400,
    responseType: 'text',
    transformResponse: [data => data]
  });

  const text = res.data;
  const contentType = String(res.headers['content-type'] || '').toLowerCase();
  if (expectJson || contentType.includes('json') || String(text).trim().startsWith('{') || String(text).trim().startsWith('[')) {
    const json = parseJsonMaybe(text);
    return { text, json, contentType };
  }
  return { text, json: null, contentType };
}

function commonApiUrls(baseUrl) {
  const paths = [
    '/products.json',
    '/collections/all/products.json',
    '/search.json?q=a',
    '/wp-json/wc/store/v1/products?per_page=100',
    '/wp-json/wc/store/products?per_page=100',
    '/wp-json/wc/v3/products?per_page=100',
    '/wp-json/wc/v2/products?per_page=100',
    '/wp-json/wp/v2/product?per_page=100',
    '/api/products',
    '/api/product',
    '/api/search?q=a',
    '/ajax/products',
    '/ajax/product',
    '/ajax/search?q=a'
  ];
  return paths.map(p => new URL(p, baseUrl).toString());
}

function extractApiUrlsFromHtml(html, baseUrl) {
  const $ = cheerio.load(html || '');
  const urls = new Set();

  $('script, link, a, form').each((_, el) => {
    for (const attr of ['src', 'href', 'action', 'data-url', 'data-api', 'data-action']) {
      const value = $(el).attr(attr);
      if (!value) continue;
      const full = new URL(value, baseUrl).toString();
      const lower = full.toLowerCase();
      if (API_KEYWORDS.some(k => lower.includes(k))) urls.add(full);
    }
  });

  $('script').each((_, el) => {
    const text = $(el).html() || '';

    const fullUrls = text.match(/https?:\/\/[^\s'"<>]+/g) || [];
    for (const u of fullUrls) {
      if (API_KEYWORDS.some(k => u.toLowerCase().includes(k))) urls.add(u);
    }

    const pathRegex = /["'](\/[^"']*(?:api|ajax|product|products|search|catalog|category|filter|load|json|san-pham|tim-kiem)[^"']*)["']/gi;
    let m;
    while ((m = pathRegex.exec(text)) !== null) {
      try { urls.add(new URL(m[1], baseUrl).toString()); } catch {}
    }
  });

  return [...urls];
}

function extractCategoryLinksFromHtml(html, baseUrl, limit = 20) {
  const $ = cheerio.load(html || '');
  const out = [];
  const keywords = ['san-pham', 'sản phẩm', 'product', 'products', 'category', 'danh-muc', 'collection', 'bep', 'bếp', 'may', 'máy'];

  $('a[href]').each((_, el) => {
    if (out.length >= limit) return;
    const href = $(el).attr('href');
    const text = cleanText($(el).text()) || '';
    let full;
    try { full = new URL(href, baseUrl).toString(); } catch { return; }
    if (!full.startsWith(baseUrl)) return;
    const lower = `${full} ${text}`.toLowerCase();
    if (keywords.some(k => lower.includes(k)) && !out.includes(full)) out.push(full);
  });

  return out;
}

function flattenJsonLd(json) {
  if (!json) return [];
  if (Array.isArray(json)) return json.flatMap(flattenJsonLd);
  if (json['@graph']) return flattenJsonLd(json['@graph']);
  return [json];
}

function extractJsonLdProducts($) {
  const products = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    const json = parseJsonMaybe(raw);
    if (!json) return;
    for (const item of flattenJsonLd(json)) {
      const type = item && item['@type'];
      const isProduct = type === 'Product' || (Array.isArray(type) && type.includes('Product'));
      if (!isProduct) continue;
      const name = cleanText(item.name);
      let price = null;
      let offers = item.offers;
      if (Array.isArray(offers)) offers = offers[0];
      if (offers && typeof offers === 'object') {
        price = cleanPrice(offers.price);
        if (price === null && offers.priceSpecification) price = cleanPrice(offers.priceSpecification.price);
      }
      if (name && price !== null) products.push({ name, price });
    }
  });
  return products;
}

function extractHtmlCardProducts(html) {
  const $ = cheerio.load(html || '');
  const products = [];

  products.push(...extractJsonLdProducts($));

  const cardSelectors = [
    '.product', '.product-item', '.item-product', '.product-box', '.product-card',
    '.pro-loop', '.product-loop', '.item_product', 'li.product', '[class*=product]', '[class*=sanpham]'
  ];
  const nameSelectors = ['.product-name', '.product-title', '.title', '.name', 'h2', 'h3', 'h4', 'a[title]'];
  const priceSelectors = ['.price', '.product-price', '.special-price', '.regular-price', '.amount', '.woocommerce-Price-amount', '[class*=price]', '[class*=gia]'];

  for (const cardSelector of cardSelectors) {
    $(cardSelector).each((_, card) => {
      let name = null;
      let price = null;
      for (const ns of nameSelectors) {
        const el = $(card).find(ns).first();
        if (el.length) {
          name = cleanText(el.attr('title') || el.text());
          if (name && name.length > 3) break;
        }
      }
      for (const ps of priceSelectors) {
        const el = $(card).find(ps).first();
        if (el.length) {
          price = cleanPrice(el.text());
          if (price !== null) break;
        }
      }
      if (name && price !== null) products.push({ name, price });
    });
  }
  return dedupe(products);
}

async function tryJsonApi(url) {
  try {
    const { json } = await fetchUrl(url, true);
    if (!json) return null;
    const products = findProductsInJson(json);
    if (!products.length) return null;
    return { source: 'api', api: url, products };
  } catch {
    return null;
  }
}

async function extractFromWebsite(inputUrl) {
  const parsed = new URL(inputUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('URL phải bắt đầu bằng http:// hoặc https://');

  const baseUrl = getBaseUrl(inputUrl);

  // 1) Nếu link nhập vào là JSON API trực tiếp.
  const direct = await tryJsonApi(inputUrl);
  if (direct) return direct;

  // 2) Fetch HTML trang đầu.
  const first = await fetchUrl(inputUrl, false);
  const html = first.text || '';

  // Nếu response đầu là JSON nhưng chưa match ở trên.
  if (first.json) {
    const products = findProductsInJson(first.json);
    if (products.length) return { source: 'api', api: inputUrl, products };
  }

  // 3) API phổ biến + API nhúng trong HTML.
  const candidates = [
    ...extractApiUrlsFromHtml(html, baseUrl),
    ...commonApiUrls(baseUrl)
  ];
  const uniqueCandidates = [...new Set(candidates)].slice(0, 60);

  for (const apiUrl of uniqueCandidates) {
    const hit = await tryJsonApi(apiUrl);
    if (hit) return hit;
  }

  // 4) Crawl nhẹ link danh mục rồi thử HTML và API nhúng trong danh mục.
  const categoryLinks = extractCategoryLinksFromHtml(html, baseUrl, 12);
  const htmlProducts = [];
  for (const link of categoryLinks) {
    try {
      const page = await fetchUrl(link, false);
      htmlProducts.push(...extractHtmlCardProducts(page.text));

      const moreApis = extractApiUrlsFromHtml(page.text, baseUrl).slice(0, 20);
      for (const apiUrl of moreApis) {
        const hit = await tryJsonApi(apiUrl);
        if (hit) return hit;
      }
    } catch {}
  }

  // 5) Fallback HTML trang chính + category.
  htmlProducts.push(...extractHtmlCardProducts(html));
  const products = dedupe(htmlProducts);
  if (products.length) return { source: 'html', api: null, products };

  return { source: 'none', api: null, products: [] };
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Chỉ hỗ trợ POST' });

  try {
    const { url } = req.body || {};
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'Thiếu URL' });

    const result = await extractFromWebsite(url.trim());
    return res.status(200).json({
      ok: result.products.length > 0,
      source: result.source,
      api: result.api,
      count: result.products.length,
      products: result.products
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err), products: [] });
  }
};
