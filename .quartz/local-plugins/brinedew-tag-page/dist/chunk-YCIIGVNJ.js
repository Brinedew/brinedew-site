// ../../../node_modules/.pnpm/github-slugger@2.0.0/node_modules/github-slugger/index.js
var own = Object.hasOwnProperty;

// ../../../node_modules/.pnpm/@quartz-community+utils@0.1_a1b824781d239cd11f3ca8dfeb35df81/node_modules/@quartz-community/utils/dist/path.js
function simplifySlug(fp) {
  const res = stripSlashes(trimSuffix(fp, "index"), true);
  return res.length === 0 ? "/" : res;
}
function joinSegments(...args) {
  if (args.length === 0) {
    return "";
  }
  let joined = args.filter((segment) => segment !== "" && segment !== "/").map((segment) => stripSlashes(segment)).join("/");
  const first = args[0];
  const last = args[args.length - 1];
  if (first?.startsWith("/")) {
    joined = "/" + joined;
  }
  if (last?.endsWith("/")) {
    joined = joined + "/";
  }
  return joined;
}
function endsWith(s2, suffix) {
  return s2 === suffix || s2.endsWith("/" + suffix);
}
function trimSuffix(s2, suffix) {
  if (endsWith(s2, suffix)) {
    s2 = s2.slice(0, -suffix.length);
  }
  return s2;
}
function stripSlashes(s2, onlyStripPrefix) {
  if (s2.startsWith("/")) {
    s2 = s2.substring(1);
  }
  if (!onlyStripPrefix && s2.endsWith("/")) {
    s2 = s2.slice(0, -1);
  }
  return s2;
}
function getAllSegmentPrefixes(path) {
  const segments = path.split("/");
  const results = [];
  for (let i2 = 0; i2 < segments.length; i2++) {
    results.push(segments.slice(0, i2 + 1).join("/"));
  }
  return results;
}
function pathToRoot(slug2) {
  let rootPath = slug2.split("/").filter((x2) => x2 !== "").slice(0, -1).map((_2) => "..").join("/");
  if (rootPath.length === 0) {
    rootPath = ".";
  }
  return rootPath;
}
function resolveRelative(current, target) {
  const res = joinSegments(pathToRoot(current), simplifySlug(target));
  return res;
}

// src/archive.ts
function archiveStatus(page) {
  const draft = page.frontmatter?.draft;
  return draft === true || draft === "true" ? "draft" : "published";
}
function archiveDate(page) {
  if (!page.defaultDateType) return void 0;
  return page.dates?.[page.defaultDateType];
}
var byArchiveDate = (left, right) => {
  const leftDate = archiveDate(left);
  const rightDate = archiveDate(right);
  if (leftDate && rightDate) return rightDate.getTime() - leftDate.getTime();
  if (leftDate) return -1;
  if (rightDate) return 1;
  const leftTitle = left.frontmatter?.title?.toLowerCase() ?? "";
  const rightTitle = right.frontmatter?.title?.toLowerCase() ?? "";
  return leftTitle.localeCompare(rightTitle);
};
function partitionArchive(pages, sort = byArchiveDate) {
  const ordered = [...pages].sort(sort);
  return {
    published: ordered.filter((page) => archiveStatus(page) === "published"),
    drafts: ordered.filter((page) => archiveStatus(page) === "draft")
  };
}

// ../../../node_modules/.pnpm/preact@10.29.8_preact-render-to-string@6.8.3/node_modules/preact/dist/preact.mjs
var n;
var l;
var u;
var t;
var i;
var r;
var o;
var e;
var f;
var c;
var a;
var s;
var h;
var p;
var v;
var y;
var d = {};
var w = [];
var _ = /acit|ex(?:s|g|n|p|$)|rph|grid|ows|mnc|ntw|ine[ch]|zoo|^ord|itera/i;
var g = Array.isArray;
function m(n2, l2) {
  for (var u3 in l2) n2[u3] = l2[u3];
  return n2;
}
function b(n2) {
  n2 && n2.parentNode && n2.parentNode.removeChild(n2);
}
function x(n2, t2, i2, r2, o2) {
  var e2 = { type: n2, props: t2, key: i2, ref: r2, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: null == o2 ? ++u : o2, __i: -1, __u: 0 };
  return null == o2 && null != l.vnode && l.vnode(e2), e2;
}
function S(n2) {
  return n2.children;
}
function C(n2, l2) {
  this.props = n2, this.context = l2;
}
function $(n2, l2) {
  if (null == l2) return n2.__ ? $(n2.__, n2.__i + 1) : null;
  for (var u3; l2 < n2.__k.length; l2++) if (null != (u3 = n2.__k[l2]) && null != u3.__e) return u3.__e;
  return "function" == typeof n2.type ? $(n2) : null;
}
function I(n2) {
  if (n2.__P && n2.__d) {
    var u3 = n2.__v, t2 = u3.__e, i2 = [], r2 = [], o2 = m({}, u3);
    o2.__v = u3.__v + 1, l.vnode && l.vnode(o2), q(n2.__P, o2, u3, n2.__n, n2.__P.namespaceURI, 32 & u3.__u ? [t2] : null, i2, null == t2 ? $(u3) : t2, !!(32 & u3.__u), r2), o2.__v = u3.__v, o2.__.__k[o2.__i] = o2, D(i2, o2, r2), u3.__e = u3.__ = null, o2.__e != t2 && P(o2);
  }
}
function P(n2) {
  if (null != (n2 = n2.__) && null != n2.__c) return n2.__e = n2.__c.base = null, n2.__k.some(function(l2) {
    if (null != l2 && null != l2.__e) return n2.__e = n2.__c.base = l2.__e;
  }), P(n2);
}
function A(n2) {
  (!n2.__d && (n2.__d = true) && i.push(n2) && !H.__r++ || r != l.debounceRendering) && ((r = l.debounceRendering) || o)(H);
}
function H() {
  try {
    for (var n2, l2 = 1; i.length; ) i.length > l2 && i.sort(e), n2 = i.shift(), l2 = i.length, I(n2);
  } finally {
    i.length = H.__r = 0;
  }
}
function L(n2, l2, u3, t2, i2, r2, o2, e2, f3, c2, a2) {
  var s2, h2, p2, v2, y2, _2, g2 = t2 && t2.__k || w, m2 = l2.length;
  for (f3 = T(u3, l2, g2, f3, m2), s2 = 0; s2 < m2; s2++) null != (p2 = u3.__k[s2]) && (h2 = -1 != p2.__i && g2[p2.__i] || d, p2.__i = s2, _2 = q(n2, p2, h2, i2, r2, o2, e2, f3, c2, a2), v2 = p2.__e, p2.ref && h2.ref != p2.ref && (h2.ref && J(h2.ref, null, p2), a2.push(p2.ref, p2.__c || v2, p2)), null == y2 && null != v2 && (y2 = v2), 4 & p2.__u ? (f3 = j(p2, f3, n2), h2.__e && (h2.__e = null)) : "function" == typeof p2.type && void 0 !== _2 ? f3 = _2 : v2 && (f3 = v2.nextSibling), p2.__u &= -7);
  return u3.__e = y2, f3;
}
function T(n2, l2, u3, t2, i2) {
  var r2, o2, e2, f3, c2, a2 = u3.length, s2 = a2, h2 = 0;
  for (n2.__k = new Array(i2), r2 = 0; r2 < i2; r2++) null != (o2 = l2[r2]) && "boolean" != typeof o2 && "function" != typeof o2 ? ("string" == typeof o2 || "number" == typeof o2 || "bigint" == typeof o2 || o2.constructor == String ? o2 = n2.__k[r2] = x(null, o2, null, null, null) : g(o2) ? o2 = n2.__k[r2] = x(S, { children: o2 }, null, null, null) : void 0 === o2.constructor && o2.__b > 0 ? o2 = n2.__k[r2] = x(o2.type, o2.props, o2.key, o2.ref ? o2.ref : null, o2.__v) : n2.__k[r2] = o2, f3 = r2 + h2, o2.__ = n2, o2.__b = n2.__b + 1, e2 = null, -1 != (c2 = o2.__i = O(o2, u3, f3, s2)) && (s2--, (e2 = u3[c2]) && (e2.__u |= 2)), null == e2 || null == e2.__v ? (-1 == c2 && (i2 > a2 ? h2-- : i2 < a2 && h2++), "function" != typeof o2.type && (o2.__u |= 4)) : c2 != f3 && (c2 == f3 - 1 ? h2-- : c2 == f3 + 1 ? h2++ : (c2 > f3 ? h2-- : h2++, o2.__u |= 4))) : n2.__k[r2] = null;
  if (s2) for (r2 = 0; r2 < a2; r2++) null != (e2 = u3[r2]) && 0 == (2 & e2.__u) && (e2.__e == t2 && (t2 = $(e2)), K(e2, e2));
  return t2;
}
function j(n2, l2, u3) {
  var t2, i2;
  if ("function" == typeof n2.type) {
    for (t2 = n2.__k, i2 = 0; t2 && i2 < t2.length; i2++) t2[i2] && (t2[i2].__ = n2, l2 = j(t2[i2], l2, u3));
    return l2;
  }
  n2.__e != l2 && (l2 && n2.type && !l2.parentNode && (l2 = $(n2)), l2 = u3.insertBefore(n2.__e, l2 || null));
  do {
    l2 = l2 && l2.nextSibling;
  } while (null != l2 && 8 == l2.nodeType);
  return l2;
}
function O(n2, l2, u3, t2) {
  var i2, r2, o2, e2 = n2.key, f3 = n2.type, c2 = l2[u3], a2 = null != c2 && 0 == (2 & c2.__u);
  if (null === c2 && null == e2 || a2 && e2 == c2.key && f3 == c2.type) return u3;
  if (t2 > (a2 ? 1 : 0)) {
    for (i2 = u3 - 1, r2 = u3 + 1; i2 >= 0 || r2 < l2.length; ) if (null != (c2 = l2[o2 = i2 >= 0 ? i2-- : r2++]) && 0 == (2 & c2.__u) && e2 == c2.key && f3 == c2.type) return o2;
  }
  return -1;
}
function z(n2, l2, u3) {
  "-" == l2[0] ? n2.setProperty(l2, null == u3 ? "" : u3) : n2[l2] = null == u3 ? "" : "number" != typeof u3 || _.test(l2) ? u3 : u3 + "px";
}
function N(n2, l2, u3, t2, i2) {
  var r2, o2;
  n: if ("style" == l2) if ("string" == typeof u3) n2.style.cssText = u3;
  else {
    if ("string" == typeof t2 && (n2.style.cssText = t2 = ""), t2) for (l2 in t2) u3 && l2 in u3 || z(n2.style, l2, "");
    if (u3) for (l2 in u3) t2 && u3[l2] == t2[l2] || z(n2.style, l2, u3[l2]);
  }
  else if ("o" == l2[0] && "n" == l2[1]) r2 = l2 != (l2 = l2.replace(s, "$1")), o2 = l2.toLowerCase(), l2 = o2 in n2 || "onFocusOut" == l2 || "onFocusIn" == l2 ? o2.slice(2) : l2.slice(2), n2.l || (n2.l = {}), n2.l[l2 + r2] = u3, u3 ? t2 ? u3[a] = t2[a] : (u3[a] = h, n2.addEventListener(l2, r2 ? v : p, r2)) : n2.removeEventListener(l2, r2 ? v : p, r2);
  else {
    if ("http://www.w3.org/2000/svg" == i2) l2 = l2.replace(/xlink(H|:h)/, "h").replace(/sName$/, "s");
    else if ("width" != l2 && "height" != l2 && "href" != l2 && "list" != l2 && "form" != l2 && "tabIndex" != l2 && "download" != l2 && "rowSpan" != l2 && "colSpan" != l2 && "role" != l2 && "popover" != l2 && l2 in n2) try {
      n2[l2] = null == u3 ? "" : u3;
      break n;
    } catch (n3) {
    }
    "function" == typeof u3 || (null == u3 || false === u3 && "-" != l2[4] ? n2.removeAttribute(l2) : n2.setAttribute(l2, "popover" == l2 && 1 == u3 ? "" : u3));
  }
}
function V(n2) {
  return function(u3) {
    if (this.l) {
      var t2 = this.l[u3.type + n2];
      if (null == u3[c]) u3[c] = h++;
      else if (u3[c] < t2[a]) return;
      return t2(l.event ? l.event(u3) : u3);
    }
  };
}
function q(n2, u3, t2, i2, r2, o2, e2, f3, c2, a2) {
  var s2, h2, p2, v2, y2, d2, _2, k, x2, M, I2, P2, A2, H2, T2, j2, F = u3.type;
  if (void 0 !== u3.constructor) return null;
  128 & t2.__u && (c2 = !!(32 & t2.__u), o2 = [f3 = u3.__e = t2.__e]), (s2 = l.__b) && s2(u3);
  n: if ("function" == typeof F) {
    h2 = e2.length;
    try {
      if (x2 = u3.props, M = F.prototype && F.prototype.render, I2 = (s2 = F.contextType) && i2[s2.__c], P2 = s2 ? I2 ? I2.props.value : s2.__ : i2, t2.__c ? k = (p2 = u3.__c = t2.__c).__ = p2.__E : (M ? u3.__c = p2 = new F(x2, P2) : (u3.__c = p2 = new C(x2, P2), p2.constructor = F, p2.render = Q), I2 && I2.sub(p2), p2.state || (p2.state = {}), p2.__n = i2, v2 = p2.__d = true, p2.__h = [], p2._sb = []), M && null == p2.__s && (p2.__s = p2.state), M && null != F.getDerivedStateFromProps && (p2.__s == p2.state && (p2.__s = m({}, p2.__s)), m(p2.__s, F.getDerivedStateFromProps(x2, p2.__s))), y2 = p2.props, d2 = p2.state, p2.__v = u3, v2) M && null == F.getDerivedStateFromProps && null != p2.componentWillMount && p2.componentWillMount(), M && null != p2.componentDidMount && p2.__h.push(p2.componentDidMount);
      else {
        if (M && null == F.getDerivedStateFromProps && x2 !== y2 && null != p2.componentWillReceiveProps && p2.componentWillReceiveProps(x2, P2), u3.__v == t2.__v || !p2.__e && null != p2.shouldComponentUpdate && false === p2.shouldComponentUpdate(x2, p2.__s, P2)) {
          u3.__v != t2.__v && (p2.props = x2, p2.state = p2.__s, p2.__d = false), u3.__e = t2.__e, u3.__k = t2.__k, u3.__k.some(function(n3) {
            n3 && (n3.__ = u3);
          }), w.push.apply(p2.__h, p2._sb), p2._sb = [], p2.__h.length && e2.push(p2), f3 = $(t2);
          break n;
        }
        null != p2.componentWillUpdate && p2.componentWillUpdate(x2, p2.__s, P2), M && null != p2.componentDidUpdate && p2.__h.push(function() {
          p2.componentDidUpdate(y2, d2, _2);
        });
      }
      if (p2.context = P2, p2.props = x2, p2.__P = n2, p2.__e = false, A2 = l.__r, H2 = 0, M) p2.state = p2.__s, p2.__d = false, A2 && A2(u3), s2 = p2.render(p2.props, p2.state, p2.context), w.push.apply(p2.__h, p2._sb), p2._sb = [];
      else do {
        p2.__d = false, A2 && A2(u3), s2 = p2.render(p2.props, p2.state, p2.context), p2.state = p2.__s;
      } while (p2.__d && ++H2 < 25);
      p2.state = p2.__s, null != p2.getChildContext && (i2 = m(m({}, i2), p2.getChildContext())), M && !v2 && null != p2.getSnapshotBeforeUpdate && (_2 = p2.getSnapshotBeforeUpdate(y2, d2)), T2 = null != s2 && s2.type === S && null == s2.key ? E(s2.props.children) : s2, f3 = L(n2, g(T2) ? T2 : [T2], u3, t2, i2, r2, o2, e2, f3, c2, a2), p2.base = u3.__e, u3.__u &= -161, p2.__h.length && e2.push(p2), k && (p2.__E = p2.__ = null);
    } catch (n3) {
      if (e2.length = h2, u3.__v = null, c2 || null != o2) {
        if (n3.then) {
          for (u3.__u |= c2 ? 160 : 128; f3 && 8 == f3.nodeType && f3.nextSibling; ) f3 = f3.nextSibling;
          null != o2 && (o2[o2.indexOf(f3)] = null), u3.__e = f3;
        } else if (null != o2) for (j2 = o2.length; j2--; ) b(o2[j2]);
      } else u3.__e = t2.__e;
      null == u3.__k && (u3.__k = t2.__k || []), n3.then || B(u3), l.__e(n3, u3, t2);
    }
  } else null == o2 && u3.__v == t2.__v ? (u3.__k = t2.__k, u3.__e = t2.__e) : f3 = u3.__e = G(t2.__e, u3, t2, i2, r2, o2, e2, c2, a2);
  return (s2 = l.diffed) && s2(u3), 128 & u3.__u ? void 0 : f3;
}
function B(n2) {
  n2 && (n2.__c && (n2.__c.__e = true), n2.__k && n2.__k.some(B));
}
function D(n2, u3, t2) {
  for (var i2 = 0; i2 < t2.length; i2++) J(t2[i2], t2[++i2], t2[++i2]);
  l.__c && l.__c(u3, n2), n2.some(function(u4) {
    try {
      n2 = u4.__h, u4.__h = [], n2.some(function(n3) {
        n3.call(u4);
      });
    } catch (n3) {
      l.__e(n3, u4.__v);
    }
  });
}
function E(n2) {
  return "object" != typeof n2 || null == n2 || n2.__b > 0 ? n2 : g(n2) ? n2.map(E) : void 0 !== n2.constructor ? null : m({}, n2);
}
function G(u3, t2, i2, r2, o2, e2, f3, c2, a2) {
  var s2, h2, p2, v2, y2, w2, _2, m2 = i2.props || d, k = t2.props, x2 = t2.type;
  if ("svg" == x2 ? o2 = "http://www.w3.org/2000/svg" : "math" == x2 ? o2 = "http://www.w3.org/1998/Math/MathML" : o2 || (o2 = "http://www.w3.org/1999/xhtml"), null != e2) {
    for (s2 = 0; s2 < e2.length; s2++) if ((y2 = e2[s2]) && "setAttribute" in y2 == !!x2 && (x2 ? y2.localName == x2 : 3 == y2.nodeType)) {
      u3 = y2, e2[s2] = null;
      break;
    }
  }
  if (null == u3) {
    if (null == x2) return document.createTextNode(k);
    u3 = document.createElementNS(o2, x2, k.is && k), c2 && (l.__m && l.__m(t2, e2), c2 = false), e2 = null;
  }
  if (null == x2) m2 === k || c2 && u3.data == k || (u3.data = k);
  else {
    if (e2 = "textarea" == x2 && null != k.defaultValue ? null : e2 && n.call(u3.childNodes), !c2 && null != e2) for (m2 = {}, s2 = 0; s2 < u3.attributes.length; s2++) m2[(y2 = u3.attributes[s2]).name] = y2.value;
    for (s2 in m2) y2 = m2[s2], "dangerouslySetInnerHTML" == s2 ? p2 = y2 : "children" == s2 || s2 in k || "value" == s2 && "defaultValue" in k || "checked" == s2 && "defaultChecked" in k || N(u3, s2, null, y2, o2);
    for (s2 in k) y2 = k[s2], "children" == s2 ? v2 = y2 : "dangerouslySetInnerHTML" == s2 ? h2 = y2 : "value" == s2 ? w2 = y2 : "checked" == s2 ? _2 = y2 : c2 && "function" != typeof y2 || m2[s2] === y2 || N(u3, s2, y2, m2[s2], o2);
    if (h2) c2 || p2 && (h2.__html == p2.__html || h2.__html == u3.innerHTML) || (u3.innerHTML = h2.__html), t2.__k = [];
    else if (p2 && (u3.innerHTML = ""), L("template" == t2.type ? u3.content : u3, g(v2) ? v2 : [v2], t2, i2, r2, "foreignObject" == x2 ? "http://www.w3.org/1999/xhtml" : o2, e2, f3, e2 ? e2[0] : i2.__k && $(i2, 0), c2, a2), null != e2) for (s2 = e2.length; s2--; ) b(e2[s2]);
    c2 && "textarea" != x2 || (s2 = "value", "progress" == x2 && null == w2 ? u3.removeAttribute("value") : null != w2 && (w2 !== u3[s2] || "progress" == x2 && !w2 || "option" == x2 && w2 != m2[s2]) && N(u3, s2, w2, m2[s2], o2), s2 = "checked", null != _2 && _2 != u3[s2] && N(u3, s2, _2, m2[s2], o2));
  }
  return u3;
}
function J(n2, u3, t2) {
  try {
    if ("function" == typeof n2) {
      var i2 = "function" == typeof n2.__u;
      i2 && n2.__u(), i2 && null == u3 || (n2.__u = n2(u3));
    } else n2.current = u3;
  } catch (n3) {
    l.__e(n3, t2);
  }
}
function K(n2, u3, t2) {
  var i2, r2;
  if (l.unmount && l.unmount(n2), (i2 = n2.ref) && (i2.current && i2.current != n2.__e || J(i2, null, u3)), null != (i2 = n2.__c)) {
    if (i2.componentWillUnmount) try {
      i2.componentWillUnmount();
    } catch (n3) {
      l.__e(n3, u3);
    }
    i2.base = i2.__P = i2.__n = null;
  }
  if (i2 = n2.__k) for (r2 = 0; r2 < i2.length; r2++) i2[r2] && K(i2[r2], u3, t2 || "function" != typeof n2.type);
  t2 || b(n2.__e), n2.__c = n2.__ = n2.__e = void 0;
}
function Q(n2, l2, u3) {
  return this.constructor(n2, u3);
}
n = w.slice, l = { __e: function(n2, l2, u3, t2) {
  for (var i2, r2, o2; l2 = l2.__; ) if ((i2 = l2.__c) && !i2.__) try {
    if ((r2 = i2.constructor) && null != r2.getDerivedStateFromError && (i2.setState(r2.getDerivedStateFromError(n2)), o2 = i2.__d), null != i2.componentDidCatch && (i2.componentDidCatch(n2, t2 || {}), o2 = i2.__d), o2) return i2.__E = i2;
  } catch (l3) {
    n2 = l3;
  }
  throw n2;
} }, u = 0, t = function(n2) {
  return null != n2 && void 0 === n2.constructor;
}, C.prototype.setState = function(n2, l2) {
  var u3;
  u3 = null != this.__s && this.__s != this.state ? this.__s : this.__s = m({}, this.state), "function" == typeof n2 && (n2 = n2(m({}, u3), this.props)), n2 && m(u3, n2), null != n2 && this.__v && (l2 && this._sb.push(l2), A(this));
}, C.prototype.forceUpdate = function(n2) {
  this.__v && (this.__e = true, n2 && this.__h.push(n2), A(this));
}, C.prototype.render = S, i = [], o = "function" == typeof Promise ? Promise.prototype.then.bind(Promise.resolve()) : setTimeout, e = function(n2, l2) {
  return n2.__v.__b - l2.__v.__b;
}, H.__r = 0, f = Math.random().toString(8), c = "__d" + f, a = "__a" + f, s = /(PointerCapture)$|Capture$/i, h = 0, p = V(false), v = V(true), y = 0;

// ../../../node_modules/.pnpm/preact@10.29.8_preact-render-to-string@6.8.3/node_modules/preact/jsx-runtime/dist/jsxRuntime.mjs
var f2 = 0;
function u2(e2, t2, n2, o2, i2, u3) {
  t2 || (t2 = {});
  var a2, c2, p2 = t2;
  if ("ref" in p2) for (c2 in p2 = {}, t2) "ref" == c2 ? a2 = t2[c2] : p2[c2] = t2[c2];
  var l2 = { type: e2, props: p2, key: n2, ref: a2, __k: null, __: null, __b: 0, __e: null, __c: null, constructor: void 0, __v: --f2, __i: -1, __u: 0, __source: i2, __self: u3 };
  if ("function" == typeof e2 && (a2 = e2.defaultProps)) for (c2 in a2) void 0 === p2[c2] && (p2[c2] = a2[c2]);
  return l.vnode && l.vnode(l2), l2;
}

// src/components/PageList.tsx
function PageList({ fileData, allFiles, pages, limit, sort }) {
  const ordered = [...pages ?? allFiles].sort(sort ?? byArchiveDate);
  const list = limit ? ordered.slice(0, limit) : ordered;
  return /* @__PURE__ */ u2("ul", { class: "tag-page-list", children: list.map((page) => {
    const date = archiveDate(page);
    return /* @__PURE__ */ u2("li", { children: /* @__PURE__ */ u2(
      "a",
      {
        class: "internal internal-link",
        href: resolveRelative(fileData.slug, page.slug),
        children: [
          /* @__PURE__ */ u2("span", { children: page.frontmatter?.title }),
          date && /* @__PURE__ */ u2("time", { datetime: date.toISOString(), children: date.getFullYear() })
        ]
      }
    ) });
  }) });
}

// src/styles/tagPage.scss
var tagPage_default = '.archive-index-shell {\n  --archive-rule: color-mix(in srgb, var(--dark) 18%, transparent);\n  --archive-muted: color-mix(in srgb, var(--dark) 66%, var(--light));\n}\n\n.archive-index {\n  box-sizing: border-box;\n  width: min(100%, 64rem);\n  margin: 0 auto;\n  padding: clamp(1.5rem, 4vw, 3.5rem) clamp(0rem, 2vw, 1rem) 2rem;\n}\n\n.archive-index__masthead {\n  padding-bottom: clamp(2rem, 5vw, 4rem);\n  border-bottom: 1px solid var(--archive-rule);\n}\n\n.archive-index__masthead h1 {\n  max-width: 11ch;\n  margin: 0;\n  font-size: clamp(3.4rem, 9vw, 7.4rem);\n  font-weight: 500;\n  line-height: 0.88;\n  letter-spacing: -0.035em;\n  text-wrap: balance;\n}\n\n.archive-index__dek {\n  max-width: 37rem;\n  margin: clamp(1.5rem, 3vw, 2.25rem) 0 0;\n  color: var(--secondary);\n  font-size: clamp(1.12rem, 1.8vw, 1.38rem);\n  line-height: 1.35;\n  text-wrap: pretty;\n}\n\n.archive-index__section {\n  padding: clamp(2.25rem, 5vw, 4rem) 0 0;\n}\n\n.archive-index__section + .archive-index__section {\n  margin-top: clamp(2.5rem, 7vw, 5.5rem);\n  border-top: 1px solid var(--archive-rule);\n}\n\n.archive-index__section-heading {\n  display: grid;\n  grid-template-columns: minmax(12rem, 0.8fr) minmax(16rem, 1.2fr);\n  gap: clamp(1rem, 4vw, 4rem);\n  align-items: end;\n  margin-bottom: clamp(1.25rem, 3vw, 2rem);\n}\n\n.archive-index__section-heading h2 {\n  margin: 0;\n  font-size: clamp(1.8rem, 3vw, 2.5rem);\n  font-weight: 500;\n  line-height: 1;\n  text-wrap: balance;\n}\n\n.archive-index__section-heading > p {\n  max-width: 34rem;\n  margin: 0;\n  color: var(--archive-muted);\n  font-size: 0.98rem;\n  line-height: 1.35;\n  text-wrap: pretty;\n}\n\n.archive-index__list {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  column-gap: clamp(1.5rem, 5vw, 4rem);\n  margin: 0;\n  padding: 0;\n  list-style: none;\n}\n\n.archive-index__entry {\n  min-width: 0;\n  border-top: 1px solid var(--archive-rule);\n}\n\n.archive-index__link {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr) auto;\n  gap: 1rem;\n  align-items: baseline;\n  min-height: 3.75rem;\n  padding: 0.78rem 0 0.82rem;\n  color: var(--dark);\n  text-decoration-color: color-mix(in srgb, var(--dark) 40%, transparent);\n  text-decoration-thickness: 1px;\n  text-underline-offset: 0.16em;\n}\n\n.archive-index__link:hover,\n.archive-index__link:focus-visible {\n  color: var(--tertiary);\n}\n\n.archive-index__title {\n  min-width: 0;\n  font-size: 1.08rem;\n  font-weight: 500;\n  line-height: 1.18;\n  text-wrap: pretty;\n}\n\n.archive-index__date {\n  color: var(--archive-muted);\n  font-size: 0.76rem;\n  font-variant-numeric: tabular-nums;\n  white-space: nowrap;\n}\n\n.archive-index__section--drafts .archive-index__title {\n  color: var(--secondary);\n  font-weight: 400;\n}\n\n.archive-index__section--drafts .archive-index__link:hover .archive-index__title,\n.archive-index__section--drafts .archive-index__link:focus-visible .archive-index__title {\n  color: var(--tertiary);\n}\n\n.archive-index__empty {\n  margin: 0;\n  padding: 1rem 0;\n  border-top: 1px solid var(--archive-rule);\n  color: var(--archive-muted);\n}\n\n.tag-page-listing,\n.tag-index {\n  padding-top: 2rem;\n}\n\n.tag-page-listing > header {\n  display: flex;\n  align-items: baseline;\n  justify-content: space-between;\n  gap: 2rem;\n  border-bottom: 1px solid var(--archive-rule, var(--lightgray));\n}\n\n.tag-page-list,\n.tag-index ul {\n  margin: 0;\n  padding: 0;\n  list-style: none;\n}\n\n.tag-page-list li {\n  border-bottom: 1px solid var(--lightgray);\n}\n\n.tag-page-list a {\n  display: flex;\n  justify-content: space-between;\n  gap: 1rem;\n  padding: 0.75rem 0;\n}\n\n@media (max-width: 800px) {\n  .archive-index {\n    padding-top: 1.25rem;\n  }\n  .archive-index__section-heading,\n  .archive-index__list {\n    grid-template-columns: minmax(0, 1fr);\n  }\n  .archive-index__section-heading {\n    align-items: start;\n  }\n  .archive-index__section-heading > p {\n    padding-left: 2rem;\n  }\n  .archive-index__masthead h1 {\n    font-size: clamp(3.2rem, 20vw, 5rem);\n  }\n}\n@media (max-width: 480px) {\n  .archive-index__link {\n    grid-template-columns: minmax(0, 1fr);\n    gap: 0.35rem;\n  }\n}\n.wiki-category-page {\n  margin-top: 0.5rem;\n}\n\n.wiki-category-page__header h1 {\n  margin-bottom: 1rem;\n  padding-bottom: 0.4rem;\n  border-bottom: 1px solid var(--lightgray);\n}\n\n.wiki-category-page__section {\n  margin: 1.5rem 0 2rem;\n}\n\n.wiki-category-page__section h2 {\n  font-size: 1.3rem;\n  margin: 0 0 0.35rem;\n  padding-bottom: 0.25rem;\n  border-bottom: 1px solid var(--lightgray);\n}\n\n.wiki-category-page__summary {\n  margin: 0 0 0.9rem;\n  color: var(--gray);\n  font-size: 0.92rem;\n}\n\n.wiki-category-page__subcats {\n  columns: 2 14rem;\n  column-gap: 2rem;\n  padding-left: 1.25rem;\n  margin: 0;\n}\n\n.wiki-category-page__subcats li {\n  break-inside: avoid;\n  margin-bottom: 0.25rem;\n}\n\n.wiki-category-page__count {\n  color: var(--gray);\n  font-size: 0.88em;\n}\n\n.wiki-category-page__columns {\n  columns: 3 13rem;\n  column-gap: 2rem;\n}\n\n.wiki-category-page__group {\n  break-inside: avoid;\n  margin-bottom: 1rem;\n}\n\n.wiki-category-page__group h3 {\n  margin: 0 0 0.25rem;\n  font-size: 1.05rem;\n  border-bottom: 1px solid var(--lightgray);\n  padding-bottom: 0.1rem;\n}\n\n.wiki-category-page__group ul {\n  margin: 0;\n  padding-left: 1.15rem;\n}\n\n.wiki-category-page__group li {\n  margin-bottom: 0.2rem;\n  line-height: 1.35;\n}\n\n.wiki-catlinks {\n  margin-top: 2rem;\n  padding: 0.55rem 0.85rem;\n  border: 1px solid var(--lightgray);\n  border-radius: 4px;\n  background-color: color-mix(in srgb, var(--lightgray) 22%, transparent);\n  font-size: 0.9rem;\n  line-height: 1.5;\n}\n\n.wiki-catlinks__label {\n  font-weight: 600;\n}\n\n.wiki-catlinks__list {\n  display: inline;\n  list-style: none;\n  margin: 0;\n  padding: 0;\n}\n\n.wiki-catlinks__list li {\n  display: inline;\n}\n\n.wiki-catlinks__list li + li::before {\n  content: " | ";\n  color: var(--gray);\n  padding: 0 0.2rem;\n}';

// src/components/ArchiveIndex.tsx
var archiveCopy = {
  "content/post": {
    description: "Long-form writing on molecular biology, aging, evolution, and the incentives around science.",
    draftDescription: "Public works in progress. These may contain gaps, rough edges, and conclusions that change."
  },
  "content/wiki": {
    description: "AI-assisted primers, lab notes, and memory aids for molecular cell biology.",
    draftDescription: "Open research notes. Useful now, but still being checked, expanded, or reorganized."
  }
};
function formatArchiveDate(date, locale) {
  return date.toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "2-digit"
  });
}
function ArchiveList({ pages, currentSlug, locale, emptyMessage }) {
  if (pages.length === 0) return /* @__PURE__ */ u2("p", { class: "archive-index__empty", children: emptyMessage });
  return /* @__PURE__ */ u2("ol", { class: "archive-index__list", children: pages.map((page) => {
    const date = archiveDate(page);
    return /* @__PURE__ */ u2("li", { class: "archive-index__entry", children: /* @__PURE__ */ u2(
      "a",
      {
        class: "archive-index__link internal internal-link",
        href: resolveRelative(currentSlug, page.slug),
        children: [
          /* @__PURE__ */ u2("span", { class: "archive-index__title", children: page.frontmatter?.title }),
          date && /* @__PURE__ */ u2("time", { class: "archive-index__date", datetime: date.toISOString(), children: formatArchiveDate(date, locale) })
        ]
      }
    ) });
  }) });
}
function ArchiveIndex({
  tag,
  title,
  pages,
  currentSlug,
  locale,
  sort
}) {
  const copy = archiveCopy[tag];
  const { published, drafts } = partitionArchive(pages, sort);
  const publishedId = `${tag.replaceAll("/", "-")}-published`;
  const draftsId = `${tag.replaceAll("/", "-")}-drafts`;
  return /* @__PURE__ */ u2("main", { class: "archive-index", children: [
    /* @__PURE__ */ u2("header", { class: "archive-index__masthead", children: [
      /* @__PURE__ */ u2("h1", { children: title }),
      /* @__PURE__ */ u2("p", { class: "archive-index__dek", children: copy.description })
    ] }),
    /* @__PURE__ */ u2(
      "section",
      {
        class: "archive-index__section archive-index__section--published",
        "aria-labelledby": publishedId,
        children: [
          /* @__PURE__ */ u2("div", { class: "archive-index__section-heading", children: [
            /* @__PURE__ */ u2("div", { children: /* @__PURE__ */ u2("h2", { id: publishedId, children: "Published" }) }),
            /* @__PURE__ */ u2("p", { children: [
              published.length,
              " finished ",
              published.length === 1 ? "piece" : "pieces"
            ] })
          ] }),
          /* @__PURE__ */ u2(
            ArchiveList,
            {
              pages: published,
              currentSlug,
              locale,
              emptyMessage: "No finished pieces yet."
            }
          )
        ]
      }
    ),
    /* @__PURE__ */ u2(
      "section",
      {
        class: "archive-index__section archive-index__section--drafts",
        "aria-labelledby": draftsId,
        children: [
          /* @__PURE__ */ u2("div", { class: "archive-index__section-heading", children: [
            /* @__PURE__ */ u2("div", { children: /* @__PURE__ */ u2("h2", { id: draftsId, children: "Working drafts" }) }),
            /* @__PURE__ */ u2("p", { children: copy.draftDescription })
          ] }),
          /* @__PURE__ */ u2(
            ArchiveList,
            {
              pages: drafts,
              currentSlug,
              locale,
              emptyMessage: "No working drafts right now."
            }
          )
        ]
      }
    )
  ] });
}

// src/components/TagContent.tsx
var editorialArchiveTags = /* @__PURE__ */ new Set(["content/post", "content/wiki"]);
function isListed(file) {
  return file.unlisted !== true;
}
function humanizeCategory(tag, displayNames) {
  if (displayNames?.[tag]) return displayNames[tag];
  if (tag === "category") return "Categories";
  const leaf = tag.includes("/") ? tag.slice(tag.lastIndexOf("/") + 1) : tag;
  const spaced = leaf.replace(/-/g, " ");
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : tag;
}
function getSortKey(file) {
  const fm = file.frontmatter;
  if (typeof fm?.sort_key === "string" && fm.sort_key.trim()) return fm.sort_key.trim();
  if (typeof fm?.title === "string" && fm.title.trim()) return fm.title.trim();
  return String(file.slug ?? "");
}
function getInitialBucket(sortKey) {
  const first = sortKey.trim().charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : "#";
}
var TagContent_default = ((options) => {
  const TagContent = (props) => {
    const { fileData, allFiles, cfg } = props;
    const slug2 = fileData.slug;
    if (!(slug2?.startsWith("tags/") || slug2 === "tags")) {
      throw new Error(`Component "TagContent" tried to render a non-tag page: ${slug2}`);
    }
    const tag = simplifySlug(slug2.slice("tags/".length));
    const pagesFor = (candidate) => allFiles.filter(isListed).filter(
      (file) => (file.frontmatter?.tags ?? []).flatMap(getAllSegmentPrefixes).includes(candidate)
    );
    if (editorialArchiveTags.has(tag)) {
      return /* @__PURE__ */ u2("div", { class: "popover-hint archive-index-shell", children: /* @__PURE__ */ u2(
        ArchiveIndex,
        {
          tag,
          title: fileData.frontmatter?.title ?? "Archive",
          pages: pagesFor(tag),
          currentSlug: slug2,
          locale: cfg.locale ?? "en-US",
          sort: options?.sort
        }
      ) });
    }
    if (tag === "/") {
      const tags = [
        ...new Set(
          allFiles.filter(isListed).flatMap((file) => file.frontmatter?.tags ?? []).flatMap(getAllSegmentPrefixes)
        )
      ].sort((left, right) => left.localeCompare(right));
      return /* @__PURE__ */ u2("main", { class: "tag-index", children: [
        /* @__PURE__ */ u2("h1", { children: fileData.frontmatter?.title ?? "Tags" }),
        /* @__PURE__ */ u2("ul", { children: tags.map((item) => /* @__PURE__ */ u2("li", { children: /* @__PURE__ */ u2("a", { class: "internal tag-link", href: `./${item}`, children: item }) })) })
      ] });
    }
    if (tag === "category" || tag.startsWith("category/")) {
      const listedFiles = allFiles.filter(isListed);
      const prefix = `${tag}/`;
      const allCategoryTags = new Set(
        listedFiles.flatMap((file) => file.frontmatter?.tags ?? []).flatMap(getAllSegmentPrefixes).filter((t2) => t2.startsWith("category/"))
      );
      const subcategories = [...allCategoryTags].filter((t2) => t2.startsWith(prefix) && !t2.slice(prefix.length).includes("/")).sort(
        (a2, b2) => humanizeCategory(a2, options?.displayNames).localeCompare(
          humanizeCategory(b2, options?.displayNames)
        )
      ).map((sub) => ({
        tag: sub,
        label: humanizeCategory(sub, options?.displayNames),
        count: pagesFor(sub).length,
        href: resolveRelative(slug2, `tags/${sub}`)
      }));
      const directPages = tag === "category" ? [] : listedFiles.filter((file) => (file.frontmatter?.tags ?? []).includes(tag)).sort((a2, b2) => getSortKey(a2).localeCompare(getSortKey(b2)));
      const pagesToShow = directPages.length > 0 || subcategories.length > 0 ? directPages : pagesFor(tag).sort((a2, b2) => getSortKey(a2).localeCompare(getSortKey(b2)));
      const groups = /* @__PURE__ */ new Map();
      for (const page of pagesToShow) {
        const bucket = getInitialBucket(getSortKey(page));
        const list = groups.get(bucket) ?? [];
        list.push(page);
        groups.set(bucket, list);
      }
      const sortedBuckets = [...groups.entries()].sort((a2, b2) => a2[0].localeCompare(b2[0]));
      const parentTag = tag === "category" ? null : tag.includes("/") ? tag.slice(0, tag.lastIndexOf("/")) : null;
      const heading = tag === "category" ? "Autowiki categories" : `Category: ${humanizeCategory(tag, options?.displayNames)}`;
      return /* @__PURE__ */ u2("main", { class: "wiki-category-page popover-hint", children: [
        /* @__PURE__ */ u2("header", { class: "wiki-category-page__header", children: /* @__PURE__ */ u2("h1", { children: heading }) }),
        subcategories.length > 0 && /* @__PURE__ */ u2("section", { class: "wiki-category-page__section", children: [
          /* @__PURE__ */ u2("h2", { children: "Subcategories" }),
          /* @__PURE__ */ u2("p", { class: "wiki-category-page__summary", children: [
            "This category has ",
            subcategories.length,
            " ",
            subcategories.length === 1 ? "subcategory" : "subcategories",
            "."
          ] }),
          /* @__PURE__ */ u2("ul", { class: "wiki-category-page__subcats", children: subcategories.map((sub) => /* @__PURE__ */ u2("li", { children: [
            /* @__PURE__ */ u2("a", { class: "internal", href: sub.href, children: sub.label }),
            " ",
            /* @__PURE__ */ u2("span", { class: "wiki-category-page__count", children: [
              "(",
              sub.count,
              ")"
            ] })
          ] })) })
        ] }),
        pagesToShow.length > 0 && /* @__PURE__ */ u2("section", { class: "wiki-category-page__section", children: [
          /* @__PURE__ */ u2("h2", { children: [
            'Pages in category "',
            humanizeCategory(tag, options?.displayNames),
            '"'
          ] }),
          /* @__PURE__ */ u2("p", { class: "wiki-category-page__summary", children: [
            "The following ",
            pagesToShow.length,
            " ",
            pagesToShow.length === 1 ? "page is" : "pages are",
            " in this category."
          ] }),
          /* @__PURE__ */ u2("div", { class: "wiki-category-page__columns", children: sortedBuckets.map(([letter, bucketPages]) => /* @__PURE__ */ u2("div", { class: "wiki-category-page__group", children: [
            /* @__PURE__ */ u2("h3", { children: letter }),
            /* @__PURE__ */ u2("ul", { children: bucketPages.map((page) => /* @__PURE__ */ u2("li", { children: /* @__PURE__ */ u2(
              "a",
              {
                class: "internal",
                href: resolveRelative(slug2, page.slug),
                children: page.frontmatter?.title ?? page.slug
              }
            ) })) })
          ] })) })
        ] }),
        parentTag && /* @__PURE__ */ u2("nav", { class: "wiki-catlinks", "aria-label": "Categories", children: [
          /* @__PURE__ */ u2(
            "a",
            {
              class: "internal wiki-catlinks__label",
              href: resolveRelative(slug2, "tags/category"),
              children: "Categories"
            }
          ),
          /* @__PURE__ */ u2("span", { class: "wiki-catlinks__colon", children: ": " }),
          /* @__PURE__ */ u2("ul", { class: "wiki-catlinks__list", children: /* @__PURE__ */ u2("li", { children: /* @__PURE__ */ u2(
            "a",
            {
              class: "internal",
              href: resolveRelative(slug2, `tags/${parentTag}`),
              children: humanizeCategory(parentTag, options?.displayNames)
            }
          ) }) })
        ] })
      ] });
    }
    const pages = pagesFor(tag);
    const listProps = { ...props, pages, sort: options?.sort };
    return /* @__PURE__ */ u2("main", { class: "tag-page-listing popover-hint", children: [
      /* @__PURE__ */ u2("header", { children: [
        /* @__PURE__ */ u2("h1", { children: fileData.frontmatter?.title ?? tag }),
        /* @__PURE__ */ u2("p", { children: pages.length === 1 ? "1 item" : `${pages.length} items` })
      ] }),
      /* @__PURE__ */ u2(PageList, { ...listProps })
    ] });
  };
  TagContent.css = tagPage_default;
  return TagContent;
});

export {
  joinSegments,
  getAllSegmentPrefixes,
  PageList,
  TagContent_default
};
