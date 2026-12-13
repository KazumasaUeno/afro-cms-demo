/*
 * アバター枠の受け渡しページ（docs/design/IMPL_PLAN_SITE_AVATAR.md LA-1 / P-3 / P-7）。クラシック script（モジュールにしない）。
 * 親（CMS）から {type:'afro:after', html, agentId} を 1 回だけ受け取り、安全化した HTML で文書を置き換えて widget の script を足す。
 * 下の 2 つの定数の行は、デプロイの検査と開発用サーバが書き換える（1 行ずつ。形を変えない）。
 */
const CMS_ORIGINS = ['https://afro-cms-4a6ff.web.app', 'https://afro-cms-4a6ff.firebaseapp.com'];
const ABS_ORIGIN = 'https://agent-base-single.vercel.app';

(function () {
  'use strict';
  var done = false;
  var ID_RE = /^[A-Za-z0-9]{10}$/;
  var DROP_TAGS = ['script', 'iframe', 'object', 'embed', 'base', 'form', 'frame', 'frameset', 'link', 'applet', 'portal', 'fencedframe'];
  var URL_ATTRS = ['href', 'src', 'action', 'formaction', 'xlink:href', 'srcset', 'poster', 'background', 'data', 'cite', 'codebase', 'longdesc', 'manifest', 'icon'];

  function bad(value) {
    var v = String(value).replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]+/g, '').toLowerCase();
    return v.indexOf('javascript:') !== -1 || v.indexOf('vbscript:') !== -1 || v.indexOf('data:text/html') !== -1;
  }

  function sanitize(doc) {
    var all, i, j, el, attrs, name;
    all = doc.querySelectorAll(DROP_TAGS.join(','));
    for (i = 0; i < all.length; i++) if (all[i].parentNode) all[i].parentNode.removeChild(all[i]);
    all = doc.querySelectorAll('meta[http-equiv]');
    for (i = 0; i < all.length; i++) if (all[i].parentNode) all[i].parentNode.removeChild(all[i]);
    all = doc.querySelectorAll('set,animate');
    for (i = 0; i < all.length; i++) {
      var an = all[i].getAttribute('attributeName') || '';
      if (/href/i.test(an) && all[i].parentNode) all[i].parentNode.removeChild(all[i]);
    }
    all = doc.querySelectorAll('*');
    for (i = 0; i < all.length; i++) {
      el = all[i];
      attrs = Array.prototype.slice.call(el.attributes);
      for (j = 0; j < attrs.length; j++) {
        name = attrs[j].name.toLowerCase();
        if (name.indexOf('on') === 0) { el.removeAttribute(attrs[j].name); continue; }
        if (URL_ATTRS.indexOf(name) !== -1 && bad(attrs[j].value)) el.removeAttribute(attrs[j].name);
      }
      var tag = el.localName;
      if (tag === 'a' || tag === 'area') {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
        el.removeAttribute('ping');
      }
    }
  }

  function render(html, agentId) {
    var parsed = new DOMParser().parseFromString(String(html), 'text/html');
    sanitize(parsed);
    document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
    if (!ID_RE.test(String(agentId))) return;
    var s = document.createElement('script');
    s.src = ABS_ORIGIN + '/widget.js';
    s.setAttribute('data-agent-id', String(agentId));
    document.body.appendChild(s);
  }

  window.addEventListener('message', function (event) {
    if (done) return;
    if (event.source !== window.parent) return;
    if (CMS_ORIGINS.indexOf(event.origin) === -1) return;
    var d = event.data;
    if (!d || typeof d !== 'object' || d.type !== 'afro:after' || typeof d.html !== 'string') return;
    done = true;
    render(d.html, d.agentId);
  });

  window.parent.postMessage({ type: 'afro:frame-ready' }, '*');
})();
