// What the words round a number say it is, in the 11 languages, for a price a model has quoted (quoted.ts).
// Everything here is in folded form (foldChars, punctuation as spaces). The lists that let a price through are short on
// purpose: a word that is in none of them is doubt.

/** Same length out as in: case and Latin accents aside, full width as plain. */
export function foldChars(s: string): string {
  return s.replace(/[^\x00-\x7f]/g, (ch) => {
    const base = ch.toLowerCase().normalize("NFKD");
    return base.length === 1 ? (base === "ı" ? "i" : base) : /^[a-z]\p{M}*$/u.test(base) ? (base[0] as string) : ch;
  }).toLowerCase();
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** One pattern of "a|b|c" lists: whole words, longest first; in scripts without spaces wherever they stand. */
function anyOf(...lists: string[]): string {
  const all = lists.flatMap((l) => l.match(/(?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\]|[^|])+/g) ?? []).sort((a, b) => b.length - a.length);
  const spaced = all.filter((w) => !CJK.test(w));
  const other = all.filter((w) => CJK.test(w));
  return [...(spaced.length > 0 ? [`(?<!\\p{L})(?:${spaced.join("|")})(?!\\p{L})`] : []), ...other].join("|");
}
const within = (...lists: string[]) => new RegExp(anyOf(...lists), "gu");

// ---- What may stand beside the price of the product ----

// That a number is the price now. parsePrice knows the plainest of these too.
const NOW = [
  "now|only|just|each|our price|sale|sale price|offer|offer price|deal|deal price|today s price|todays price|special price|current price(?: is)?|online price|web price|your price|one time purchase|today|buy new|new|price|buy now",
  "nur|jetzt|unser preis|ihr preis|dein preis|angebot|angebotspreis|aktionspreis|sonderpreis|verkaufspreis|preis|neu",
  "seulement|maintenant|notre prix|prix promo|prix reduit|votre prix|prix de vente|prix special|prix actuel|prix|promo|neuf",
  "solo|ahora|nuestro precio|precio de oferta|precio oferta|oferta|precio especial|precio de venta|precio final|tu precio|precio actual|precio|nuevo",
  "ora|adesso|il nostro prezzo|prezzo scontato|prezzo speciale|prezzo di vendita|il tuo prezzo|in offerta|offerta|prezzo|nuovo",
  "apenas|agora|por|seu preco|nosso preco|preco promocional|preco de venda|preco especial|preco|a vista|novo",
  "sadece|simdi|indirimli fiyati?|kampanyali fiyati?|satis fiyati|guncel fiyati?|fiyati?|yeni",
  "только|сейчас|наша цена|цена со скидкой|цена|новый",
  "税込|販売価格|現在価格|セール価格|特価|価格|新品|판매가격|판매가|할인가|현재가|새상품|신품|现价|售价|促销价|优惠价|特价|价格|全新|仅|只需",
];
const IN_STOCK_WORDS = [
  "in stock|add to (?:basket|cart|bag)|buy now|auf lager|sofort (?:lieferbar|verfugbar)|in den warenkorb|en stock|ajouter au panier|anadir al carrito|anadir a la cesta|agregar al carrito|comprar ahora",
  "disponibile|aggiungi al carrello|em estoque|adicionar ao carrinho|stokta|sepete ekle|hemen al|в наличии|в корзину|купить",
  "在庫あり|カートに入れる|재고 ?있음|장바구니(?: ?담기)?|有货|现货|加入购物车",
];
const FREE_SHIPPING = [
  "(?:with )?free (?:uk |standard |next day |home )?(?:delivery|shipping|postage|returns)|(?:incl|inc|including) (?:delivery|shipping|postage)",
  "versandkostenfrei|kostenlose[rn]? (?:versand|lieferung)|gratis ?versand|inkl versand|zzgl versand(?:kosten)?",
  "livraison (?:offerte|gratuite|incluse)|frais de port offerts|envio (?:gratis|gratuito|incluido)|spedizione (?:gratuita|gratis|inclusa)|frete gratis",
  "(?:ucretsiz|bedava) kargo|kargo (?:bedava|ucretsiz|dahil)|бесплатная доставка|доставка бесплатно",
  "送料(?:無料|込み?)|무료 ?배송|包邮|免运费",
];
// Offers to pay the price in parts, without an amount of their own.
const IN_PARTS = [
  "(?:ou )?(?:em )?ate \\d+ ?x sem juros|(?:o )?(?:hasta )?(?:en )?\\d+ (?:cuotas|meses|plazos) sin intereses|(?:ou |payable )?en \\d+ ?(?:x|fois) sans frais|o in \\d+ rate senza interessi|or pay in \\d+",
];
// Tax that is in it, points it earns, what it is the price of, and Brazil's way of paying.
const BESIDE = [
  "impuestos incluidos|tasse incluse|impostos inclusos|taxes included|tax included|per item|per unit|pro stuck|je stuck|l unite|за шт|(?:a vista )?no pix(?: com)?",
  "\\d+ ?ポイント|\\d+ (?:points|puntos|punti|pontos|puan)",
];
export const BEFORE_PRICE = within(...NOW, ...IN_STOCK_WORDS);
export const AFTER_PRICE = within(...NOW, ...IN_STOCK_WORDS, ...FREE_SHIPPING, ...IN_PARTS, ...BESIDE);

/** "20% off", "(-20 %)", "Save 20%". On folded text with its punctuation. */
export const PERCENT_OFF = /(?:(?<!\p{L})(?:save|spare|sparen sie|du sparst|economisez|ahorra|risparmia|economize)\s+)?[-–−]?\s?(?:%\s?\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s?%)(?:\s*(?:off|saved|gespart|rabatt|gunstiger|reduziert|de reduction|de remise|de descuento|dto|di sconto|de desconto|indirim(?:li)?|скидк[аи]|オフ|引き|할인|折扣)(?!\p{L}))?/gu;

// ---- What another number is ----

/** An old price; a saving; a part of the price (one payment, 100 g, without tax); its total in payments; another cost, as delivery. */
export type Role = "old" | "save" | "part" | "total" | "aside";

// An old, recommended or other shops' price: higher than the price now.
const OLD = [
  "was|were|original price was|rrp|srp|msrp|(?:recommended )?retail(?: price| value)?|list(?: price)?|regular(?: price)?|reg|original(?: price)?|originally|usual(?: price)?|usually|old price|previous price|previously|typical price|normally|before|compared? (?:at|to)|reduced from",
  "statt|uvp|unverb preisempf|unverbindliche preisempfehlung|vorher|bisher|bisheriger preis|fruher|alter preis|normalpreis|listenpreis|war|zuvor",
  "au lieu de|ancien prix|prix conseille|prix barre|prix d origine|prix public|prix normal|prix habituel|avant|etait|antes|pvpr?|pvp recomendado|precio (?:anterior|recomendado|original|normal|habitual|de lista)|en lugar de",
  "prima|era|anziche|invece di|prezzo (?:consigliato|precedente|normale|pieno|di listino)|listino|de|preco (?:de lista|sugerido|anterior|original|normal)",
  "eski|eski fiyati?|onceki|onceki fiyati?|liste|liste fiyati?|tavsiye edilen|tavsiye edilen fiyat|piyasa fiyati?|normal fiyati?|было|раньше|вместо|старая цена|прежняя цена|обычная цена|без скидки|рекомендованная цена",
  "通常価格|定価|参考価格|メーカー希望小売価格|希望小売価格|メーカー価格|元値|旧価格|정가|정상가|원가|소비자가|시중가|原价|市场价|建议零售价|划线价|吊牌价|日常价|官方指导价",
];
const SAVE = [
  "save|you save|saving|spare|sie sparen|du sparst|ersparnis|vous economisez|economisez|economie|remise|ahorra|ahorras|ahorro|risparmi|risparmia|risparmio|economize|tasarruf|kazanciniz|экономия|выгода|節約|お得|할인액|절약|立省|直降|节省|已省",
];
// One of several payments, or the price of a part.
const PARTS = [
  "(?:or |ou |oder |o |ya da |veya |или )?(?:in |en |em )?(?:up to |ate )?\\d+ ?(?:x|interest free payments|monthly payments|payments|instal?lments|raten|rate|cuotas|plazos|parcelas|fois|mensualites|taksit)(?: of| a| de| da| zu| von)?",
];
const MONTHS = "\\d+ ?(?:months?|monate|mois|meses|mesi|ay|месяц\\p{L}*|か月|ヶ月|개월|个月)";
const PER = `(?:for|over|pendant|sur|fur|uber|por|durante|per) ${MONTHS}|per (?:month|week|year|\\d+ ?(?:g|ml|kg|l)|kg|g|l|litre|liter|100)|each month|a (?:month|week|year)|monthly|pm|mo|(?:pro|je|im) (?:monat|woche|jahr|\\d+ ?(?:g|ml)|kg|liter|l)|monatlich|monatl|mtl|par mois|al mes|por mes|al mese|por \\d+ ?(?:g|ml)|ayda|aylik|в месяц|в мес`;
// Without its tax.
const NET = "(?:ex|excl|excluding|exc|before|plus|without) (?:vat|tax|gst)|net|netto|zzgl (?:\\d+ )?(?:mwst|ust)|ohne mwst|exkl mwst|hors tax(?:e|es)|ht|sin iva|mas iva|iva (?:no incluido|excluido|esclusa|escluso)|senza iva|piu iva|sem (?:impostos|iva)|kdv haric|arti kdv|без ндс|税抜き?|税別|부가세 ?별도|不含税|未税";
// Another cost, or the order a free delivery takes.
const COST = "(?:earn|get|collect) \\d+ (?:\\p{L}+ )?points(?: worth)?|(?:standard |next day |home |express )?(?:delivery|shipping|postage)(?: fee| costs?| from)?|versand(?:kosten)?|lieferung|livraison|frais de port|envio|gastos de envio|spedizione|spese di spedizione|frete|kargo(?: ucreti)?|доставка|送料|配送料|배송비?|运费|deposit|pfand|eco ?part(?:icipation)?|dont|gift wrap|warranty|care plan|적립금?|ポイント";
const OVER = "(?:free )?(?:delivery|shipping|returns|orders?|spend|versand|versandkostenfrei|lieferung|livraison|envio|spedizione|frete|kargo|доставка)[\\p{L} ]{0,30} (?:over|above|from|ab|uber|des|a partir de|desde|oltre|acima de|от)";
const END = (...lists: string[]) => new RegExp(`(?:${anyOf(...lists)})\\s*$`, "u");
const START = (...lists: string[]) => new RegExp(`^\\s*(?:${anyOf(...lists)})`, "u");
const BEFORE: [Role, RegExp][] = [["part", END(...PARTS, NET)], ["aside", END(COST, OVER)], ["save", END(...SAVE)], ["old", END(...OLD)]];
const AFTER: [Role, RegExp][] = [["total", START("(?:em |en |in )?(?:ate |hasta )?\\d+ ?x")], ["part", START(PER, NET)], ["aside", START(`(?:for |de |d |fur )?(?:${COST}|eco ?part(?:icipation)?)`)], ["old", START("rrp|srp|msrp|uvp")]];
const THRESHOLD = END(OVER);
/** The role a number's label gives it; undefined where it gives none. */
export const roleBefore = (s: string): Role | undefined => BEFORE.find(([, re]) => re.test(s))?.[0];
export const roleAfter = (s: string): Role | undefined => AFTER.find(([, re]) => re.test(s))?.[0];
/** An amount of another cost that depends on the order, whatever it is. */
export const isThreshold = (s: string): boolean => THRESHOLD.test(s);
/** The label of the next number, at the end of the words between two. */
export const NEXT_LABEL = new RegExp(`(?:(?<!\\p{L})(?:or|ou|oder|o|ya da|veya|или)\\s+)?(?:${anyOf(...PARTS, ...SAVE, ...OLD, NET)})\\s*$|(?<!\\p{L})(?:or|ou|oder|o|ya da|veya|или)\\s*$`, "u");

// Labels on a line of their own, beside those above: what stands below is not the product's price new, paid at once.
const OTHER = [
  "used|open box|refurbished|members?|member price|members price|subscribe|subscription|bundle|warranty|gift wrap|express|from|prices? from|starting at|deposit|delivery|shipping|postage|value|basket|total saving|saved?|other sellers|lowest in \\d+ days|per month|monthly|finance|trade in",
  "gebraucht|ab|pfand|anzahlung|versand|versandkosten|lieferung|d occasion|occasion|a partir de|des|livraison|frais de port|segunda mano|de segunda mano|desde|envio|usato|da|a partire da|spedizione|prezzo piu basso|usado|frete",
  "ikinci el|son \\d+ gun(?:un en dusuk fiyati)?|kargo|pesinat|б у|от|с|доставка|中古|送料|ポイント|月々|月額|중고|배송비|월|적립|二手|运费|券后|月供",
];
const ROLE_WORDS = within(...OLD, ...SAVE, ...OTHER, PER, ...PARTS);
const SUFFIX_LINE = new RegExp(`^(?:${anyOf(PER, "rrp|srp|msrp|uvp|pvpr|listenpreis|list price")})$`, "u");
/** Whether a line says nothing but what the number below it is. */
export const isRoleLine = (s: string): boolean => /[\p{L}\p{N}]/u.test(s) && s.replace(BEFORE_PRICE, " ").replace(ROLE_WORDS, " ").trim() === "" && s.search(ROLE_WORDS) >= 0;
// Words of another condition, another sort of sale or another cost, wherever they stand on a short line beside the number.
const NOT_IT = [
  "used|pre ?owned|second ?hand|refurbished|renewed|open box|bid|bids|auction|cashback|minimum|min order|trade in|trade|deposit|delivery|shipping|postage|gift wrap|warranty|insurance|care plan|members?|club|subscribe|subscription|bundle|pay monthly|per month|monthly|instal?lments?|voucher|coupon|subtotal|basket|sample|gift ?card|clubcard|rent|hire|up to|you save|points",
  "gebraucht|zwischensumme|muster|gutschein|sous total|echantillon|carte cadeau|subtotale|campione|muestra|amostra|ara toplam|numune|подытог|小計|소계|小计|zustand gebraucht|generaluberholt|gebot|auktion|mindestbestellwert|mindestens|anzahlung|pfand|versand(?:kosten)?|lieferung|versicherung|mitglieder|monatlich|raten?|bis zu|miete",
  "d occasion|occasion|reconditionnee?|enchere|encheres|minimum de commande|reprise|acompte|livraison|frais de port|assurance|abonnes|par mois|jusqu a|location|segunda mano|reacondicionado|puja|subasta|pedido minimo|entrega|envio|seguro|socios|al mes|hasta|alquiler",
  "usato|ricondizionato|offerta minima|asta|ordine minimo|permuta|acconto|spedizione|assicurazione|al mese|fino a|noleggio|usado|seminovo|recondicionado|lance|leilao|pedido minimo|entrada|frete|seguro|por mes|ate|aluguel",
  "ikinci el|yenilenmis|teklif|acik artirma|minimum|asgari|takas|pesinat|kargo|sigorta|aylik|taksit|kiralik|б у|бу|восстановленный|ставка|аукцион|минимальн\\p{L}*|обмен|доставка|страховка|в месяц|аренда",
  "中古|整備済|入札|オークション|最低|下取り|送料|保険|月々|レンタル|중고|리퍼|입찰|경매|최소|보상판매|배송비|보험|월|대여|二手|翻新|竞拍|出价|起拍|最低|以旧换新|运费|保险|每月|租",
];
const NOT_IT_WORDS = new RegExp(anyOf(...NOT_IT, NET, COST, PER), "u");
// Common words, at the end of the line only: "Prices from", "Get up to".
const NOT_IT_END = END("from|ab|da|desde|des|a partir de|от|с|up to|over|before|was|save|just from");
const HARMLESS = within(...FREE_SHIPPING, "home delivery in stock|(?:inkl|incl|inc) (?:mwst|vat|versand)");
/** Whether a short line right above a number says it is something else. */
export const isLabelOfOther = (s: string): boolean => { const left = s.replace(HARMLESS, " ").trim(); return NOT_IT_WORDS.test(left) || NOT_IT_END.test(left) || isRoleLine(left); };
const BELOW = new RegExp(`^(?:${MONTHS}$|for \\d+ (?:weeks|years)|\\d+ ?x|x ?\\d+|per \\p{L}+|sem juros|sin intereses|sans frais|${anyOf(PER, NET)})|${anyOf("used|pre ?owned|second ?hand|refurbished|open box|bids?|auction|cashback|trade|gebraucht|gebot|occasion|enchere|segunda mano|puja|usato|asta|usado|seminovo|lance|ikinci el|teklif|б у|ставка|中古|入札|중고|입찰|二手|出价")}`, "u");
/** Whether the line right below a number does. */
export const isTailOfOther = (s: string): boolean => BELOW.test(s.trim());
/** ... what the number above it is. */
export const isSuffixLine = (s: string): boolean => SUFFIX_LINE.test(s.trim());
/** Phrases that say so wherever they stand on the line above. */
export const ROLE_PHRASE = new RegExp(anyOf("rrp|msrp|recommended retail price|retail price|list price|old price|previous price|original price|uvp|unverbindliche preisempfehlung|listenpreis|prix conseille|prix barre|precio recomendado|precio anterior|prezzo consigliato|prezzo di listino|preco sugerido|tavsiye edilen|eski fiyat|liste fiyati|рекомендованная цена|старая цена|希望小売|参考価格|通常価格|권장|소비자가|建议零售|市场价"), "u");

// ---- What a line says of the product ----

const IN_STOCK_LINE = new RegExp(`^(?:only )?(?:[1-9]\\d* )?(?:${anyOf(...IN_STOCK_WORDS, "add to trolley")})(?: now)?$`, "u");
/** Whether a line says it can be bought, and nothing else. */
export const isInStock = (s: string): boolean => IN_STOCK_LINE.test(s.trim());
const BUY_LINE = new RegExp(`^(?:${anyOf("add|add to (?:basket|cart|bag|trolley)|buy now|buy it now|buy|in den warenkorb|jetzt kaufen|kaufen|ajouter au panier|acheter|anadir al carrito|anadir a la cesta|agregar al carrito|comprar(?: ahora| agora)?|aggiungi al carrello|acquista|adicionar ao carrinho|sepete ekle|hemen al|в корзину|купить|カートに入れる|今すぐ買う|장바구니(?: ?담기)?|구매하기|加入购物车|立即购买")})$`, "u");
/** A button that buys what stands above it. */
export const isBuyLine = (s: string): boolean => BUY_LINE.test(s.trim());
const SOLD_WORDS = [
  "sold out|out of stock|unavailable|not available|no longer available|discontinued|ausverkauft|vergriffen|nicht (?:mehr )?(?:verfugbar|lieferbar|auf lager|vorratig)|epuisee?|indisponible|rupture|agotado|no disponible|sin (?:stock|existencias)",
  "esaurito|non disponibile|esgotado|indisponivel|fora de estoque|tukendi|stokta yok|stok(?:ta)? kalmadi|temin edilemiyor|нет в наличии|распродано?|закончил(?:ся|ось|ась)|売り切れ|売切|品切れ|在庫切れ|在庫なし|품절|매진|재고 ?없음|售罄|缺货|无货|已下架",
];
export const SOLD_OUT = new RegExp(anyOf(...SOLD_WORDS), "u");
/** Also that it may come back: no word of it being there. */
export const NOT_IN = new RegExp(anyOf(...SOLD_WORDS, "not (?:currently )?in stock|(?<!\\d)0 in stock|in stock (?:soon|no|from|on)|(?:expected|check if|where) in stock|when back|back in stock|when [\\p{L} ]{0,20}in stock|notify me|email me|coming soon|pre ?order|non in stock|pas en stock|bientot en stock|wieder auf lager"), "u");
/** Where other products begin. */
/** That it has no price here. */
export const NO_PRICE = new RegExp(anyOf("price on (?:request|application)|call for price|off sale|email me when|notify me|preis auf anfrage|prix sur demande|precio a consultar|prezzo su richiesta|preco sob consulta|fiyat sorunuz|fiyat icin arayin|цена по запросу|価格はお問い合わせ|가격 ?문의|价格面议"), "u");
export const OTHERS = new RegExp(
  `^\\s*(?:${anyOf("related|accessories|similar|recommended|zubehor|accessoires|accesorios|accessori|acessorios")})\\s*$|` +
  anyOf(
    "complete the look|complete your|shop the look|wear it with|style it with|you (?:may|might) also (?:like|need)|related (?:products|items)|similar (?:products|items)|customers also (?:bought|viewed)|people also (?:bought|viewed)|recommended (?:for you|products)|frequently bought together|bought together|more from|recently viewed|pairs well with|goes well with",
    "ahnliche (?:produkte|artikel)|das konnte (?:ihnen|dir) auch gefallen|kunden kauften auch|zuletzt angesehen|vous aimerez (?:aussi|peut etre)|produits similaires|vus recemment|tambien te puede (?:gustar|interesar)|productos (?:relacionados|similares)|vistos recientemente",
    "potrebbe(?:ro)? (?:anche )?(?:piacerti|interessarti)|prodotti (?:correlati|simili)|produtos (?:relacionados|similares|semelhantes)|voce tambem pode gostar|benzer urunler|ilgili urunler|bunlari da begenebilirsiniz|birlikte al\\p{L}*|son gezdikleri\\p{L}*",
    "похожие товары|вам может понравиться|с этим товаром покупают|недавно просмотренные|関連商品|おすすめ商品|こちらもおすすめ|最近チェックした商品|관련 ?상품|추천 ?상품|함께 본 상품|최근 본|相关商品|相关推荐|猜你喜欢|看了又看|推荐商品|最近浏览",
  ), "u");

// ---- Links between the name and the price that begin nothing else ----

/** "Visit the Lumo Store", in folded form. */
export const VISIT_STORE = new RegExp(anyOf("visit the [\\p{L}\\p{N} ]{1,60} store|besuche(?:n sie)? den [\\p{L}\\p{N} ]{1,60} store|visiter la boutique [\\p{L}\\p{N} ]{1,60}|visita la tienda de [\\p{L}\\p{N} ]{1,60}|visita lo store di [\\p{L}\\p{N} ]{1,60}|visite a loja [\\p{L}\\p{N} ]{1,60}|[\\p{L}\\p{N} ]{1,60} (?:store u|magazasini) ziyaret edin|посетите магазин [\\p{L}\\p{N} ]{1,60}") + "|のストアを表示|스토어 방문|访问.{1,60}(?:店|商店)", "u");
export const REVIEW_LINK = within("write a review|be the first to review|read (?:all )?reviews|out of|reviews|see all");
