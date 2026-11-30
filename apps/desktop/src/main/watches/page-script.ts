/**
 * The one script a watch runs in a page: it only looks. Evaluated in a world
 * of its own, so the page's code can't change what the functions here do. The
 * page still owns the elements: `<img name="body">` or a form's
 * `<input name="closest">` hides the property of that name, hence the
 * prototypes' own getters. Each part stands alone: one that fails leaves its
 * own answer empty.
 */

import { CONTENT_SCRIPT, type ContentNode } from "@vunemi/browser";
import type { PageData } from "./product.js";

export type PageScriptResult = Omit<PageData, "status" | "markdown"> & { tree: ContentNode[] };

/**
 * An expression giving a PageScriptResult.
 *
 * Microdata is read from the Product and Offer items themselves: a price
 * belongs to the nearest item, and that to its product. Left out where the
 * page tells them apart: related products, products in lists, in another
 * product, or in a block named for it that doesn't hold the page's heading;
 * prices struck out; and an AggregateOffer's lowPrice, which is "from".
 */
export const PAGE_SCRIPT = String.raw`(function () {
  var TEXT = 200000, LD_BLOCKS = 100, LD_CHARS = 500000, LINKS = 2000, MICRO = 500, SCAN = 10000, VALUE = 300, HREF = 4000, HREFS = 500000, NODES = 20000;
  function part(read, otherwise) { try { return read(); } catch (e) { return otherwise; } }
  function getter(proto, name) { return Object.getOwnPropertyDescriptor(proto, name).get; }
  function body() { return getter(Document.prototype, "body").call(document); }
  function one(sel, root) { return root ? Element.prototype.querySelector.call(root, sel) : Document.prototype.querySelector.call(document, sel); }
  function all(sel, root) { return root ? Element.prototype.querySelectorAll.call(root, sel) : Document.prototype.querySelectorAll.call(document, sel); }
  function attr(el, name) { return Element.prototype.getAttribute.call(el, name); }
  function closest(el, sel) { return Element.prototype.closest.call(el, sel); }
  function parent(el) { return getter(Node.prototype, "parentElement").call(el); }
  function tag(el) { return getter(Element.prototype, "tagName").call(el); }
  function textOf(el) { return getter(Node.prototype, "textContent").call(el) || ""; }
  function shown(el) { return Element.prototype.checkVisibility.call(el, { visibilityProperty: true }); }
  function trim(s, max) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max); }
  function each(list, max, f) { for (var i = 0; i < list.length && i < max; i++) f(list[i]); }
  function distinct(values) { return values.filter(function (v, i) { return values.indexOf(v) === i; }); }
  /** The one value there is; none where the page says two things. */
  function only(values) { var d = distinct(values); return d.length === 1 ? d[0] : undefined; }

  function tree() {
    var doc = { body: body(), querySelector: function (s) { return one(s); }, querySelectorAll: function (s) { return all(s); } };
    return trimmed((${CONTENT_SCRIPT})(doc).tree);
  }
  /** The tree held to size: its text is, already; what its links and pictures carry, and how many nodes there are, is not. */
  function trimmed(nodes) {
    var left = NODES, chars = HREFS;
    function fits(s, max) { if (s.length > max || s.length > chars) return ""; chars -= s.length; return s; }
    return (function copy(list) {
      var out = [];
      for (var i = 0; i < list.length && left > 0; i++) {
        var n = list[i];
        left--;
        if (n.t === "img") out.push({ t: "img", alt: fits(n.alt.slice(0, VALUE), VALUE) });
        else if (n.t === "a") out.push({ t: "a", href: fits(n.href, HREF), kids: copy(n.kids) });
        else if (n.kids) out.push(Object.assign({}, n, { kids: copy(n.kids) }));
        else out.push(n);
      }
      return out;
    })(nodes);
  }

  function structured() {
    var out = [], left = LD_CHARS;
    each(all('script[type*="ld+json" i]'), SCAN, function (s) {
      var t = textOf(s);
      // A block cut short would no longer parse.
      if (out.length >= LD_BLOCKS || !t.trim() || t.length > left) return;
      left -= t.length;
      out.push(t);
    });
    return out;
  }

  function meta() {
    function values(end) {
      var out = [];
      each(all("meta[content]"), SCAN, function (m) {
        var name = (attr(m, "property") || attr(m, "name") || "").trim().toLowerCase();
        // A sale price beside the price makes two, and the tags don't say which holds today.
        if (name === "product:price:" + end || name === "og:price:" + end || name === "product:sale_price:" + end) out.push(trim(attr(m, "content"), VALUE));
      });
      return out.filter(Boolean);
    }
    var price = only(values("amount").map(function (v) { var n = Number(v); return isNaN(n) ? v : String(n); }));
    var currency = only(values("currency"));
    var out = {};
    if (price !== undefined) out.price = price;
    if (currency !== undefined) out.currency = currency;
    return out;
  }

  var RELATED = /related|similar|carousel|recommend|upsell|up-sell|cross-?sell|also-?(?:bought|viewed|like)|recently-?viewed|you-?may/i;
  function types(el) { return (attr(el, "itemtype") || "").split(/\s+/).map(function (t) { var m = /^https?:\/\/(?:www\.)?schema\.org\/([A-Za-z]+)\/?$/i.exec(t); return m ? m[1].toLowerCase() : ""; }); }
  function is(el, re) { return types(el).some(function (t) { return re.test(t); }); }
  var PRODUCT = /^(?:product|productgroup|productmodel|individualproduct|someproducts)$/;
  var OFFER = /^(?:offer|aggregateoffer|offerforpurchase)$/;
  var LIST = /^(?:itemlist|offercatalog|listitem|searchresultspage|collectionpage)$/;
  function props(el) { return (attr(el, "itemprop") || "").split(/\s+/).map(function (p) { return p.toLowerCase(); }); }
  /** The item a property belongs to. */
  function owner(el) { var p = parent(el); return p ? closest(p, "[itemscope]") : null; }
  function named(item, prop) {
    var out = [];
    each(all('[itemprop~="' + prop + '" i]', item), 50, function (el) { if (owner(el) === item) out.push(value(el)); });
    return out.filter(Boolean);
  }
  function value(el) {
    var v = attr(el, "content");
    if (v == null) v = attr(el, "href");
    if (v == null && /^(?:DATA|METER)$/.test(tag(el))) v = attr(el, "value");
    if (v == null) v = textOf(el).slice(0, 2000);
    return trim(v, VALUE);
  }
  function besides(item) {
    for (var el = item; el && tag(el) !== "BODY" && tag(el) !== "HTML"; el = parent(el)) {
      if (el !== item && /^(?:ASIDE|NAV|FOOTER)$/.test(tag(el))) return true;
      if (RELATED.test((attr(el, "id") || "") + " " + (attr(el, "class") || "")) && tag(el) !== "H1" && !one("h1", el)) return true;
    }
    return false;
  }
  /** The product an item is of (itself where it is an offer of none), or null where it is not the page's own. */
  function ofPage(item) {
    var top = item;
    for (var el = item; el; el = owner(el)) {
      if (is(el, LIST)) return null;
      var up = owner(el), ps = props(el);
      if (ps.some(function (p) { return /^(?:isrelatedto|issimilarto|isaccessoryorsparepartfor|isconsumablefor|itemlistelement)$/.test(p); })) return null;
      // A product inside a product is another one, unless it is its variant or what its offer offers.
      if (is(el, PRODUCT)) {
        top = el;
        if (ps.indexOf("hasvariant") < 0 && ps.indexOf("itemoffered") < 0 && ps.indexOf("mainentity") < 0) for (var o = up; o; o = owner(o)) if (is(o, PRODUCT)) return null;
      }
    }
    return besides(top) ? null : top;
  }
  function micro() {
    var items = [], found = [], out = [];
    each(all('[itemprop~="price" i], [itemprop~="availability" i]'), SCAN, function (el) {
      var item = owner(el);
      if (!item || (!is(item, OFFER) && !is(item, PRODUCT)) || closest(el, "del, s, strike")) return;
      var at = items.indexOf(item);
      if (at < 0) { if (items.length >= MICRO) return; at = items.push(item) - 1; found.push({ price: [], availability: [] }); }
      each(props(el), 10, function (p) { if (p === "price" || p === "availability") found[at][p].push(value(el)); });
    });
    for (var i = 0; i < items.length; i++) {
      var item = items[i], product = ofPage(item);
      if (!product) continue;
      var prices = is(item, /^aggregateoffer$/) && (named(item, "lowPrice").length || named(item, "highPrice").length) ? [] : distinct(found[i].price.filter(Boolean));
      var entry = {}, currency = only(named(item, "priceCurrency").concat(item !== product && !named(item, "priceCurrency").length ? named(product, "priceCurrency") : []));
      var availability = only(found[i].availability.filter(Boolean)), gtin = code(item) || code(product);
      if (currency) entry.currency = currency;
      if (gtin) entry.gtin = gtin;
      if (availability) entry.availability = availability;
      // Two prices of one offer stay two: that is doubt, and not for this script to settle.
      (prices.length ? prices : availability ? [undefined] : []).forEach(function (p) {
        var e = Object.assign({}, entry);
        if (p !== undefined) e.price = p;
        if (out.length < MICRO) out.push(e);
      });
    }
    return out;
  }
  function code(item) {
    var kinds = ["gtin13", "gtin14", "gtin", "gtin12", "gtin8"];
    for (var i = 0; i < kinds.length; i++) { var v = named(item, kinds[i]); if (v.length) return only(v); }
  }

  // Turned into text once here, where one nested too deep costs only itself.
  var content = part(function () { var t = tree(); JSON.stringify(t); return t; }, []);
  function links() {
    var inside = {}, out = [], chars = HREFS;
    (function mark(nodes) {
      nodes.forEach(function (n) { if (n.t === "a" && n.href) inside["u" + n.href] = 1; if (n.kids) mark(n.kids); });
    })(content);
    each(all("a[href]"), SCAN, function (a) {
      if (out.length >= LINKS || typeof a.href !== "string" || !/^https?:/i.test(a.href) || a.href.length > HREF || a.href.length > chars || !shown(a)) return;
      var text = trim(a.innerText, VALUE);
      if (!text) return;
      chars -= a.href.length;
      // Beside the content, the same address may also stand in a menu.
      var main = inside["u" + a.href] === 1 && !closest(a, "nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], [role=complementary]");
      out.push({ href: a.href, text: text, main: main });
    });
    return out;
  }

  return {
    url: part(function () { return location.href; }, ""),
    title: part(function () { return trim(getter(Document.prototype, "title").call(document), 1000); }, ""),
    whole: part(function () { return getter(HTMLElement.prototype, "innerText").call(body()).slice(0, TEXT); }, ""),
    ld: part(structured, []),
    micro: part(micro, []),
    meta: part(meta, {}),
    links: part(links, []),
    hasPassword: part(function () { return Array.prototype.some.call(all('input[type="password" i]'), shown); }, false),
    tree: content
  };
})()`;
