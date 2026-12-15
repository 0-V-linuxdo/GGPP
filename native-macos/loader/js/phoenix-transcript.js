(function () {
  if (window.__ggppPhoenixBoot) {
    return;
  }
  window.__ggppPhoenixBoot = true;

  var cfg = {
    navigator: true,
    stars: true,
    betterLinks: false,
    linkifyDomains: true,
    linkColor: "#4a9eff",
    userQuotes: false,
    userQuotesItalic: true,
    autoCollapse: false,
    collapseMinLines: 8,
    collapsePreviewLines: 4,
    betterQuotes: true
  };
  var lastState = null;
  var starIds = {};
  var rail = null;
  var hover = null;
  var quoteBtn = null;
  var pendingQuote = "";
  var observer = null;

  function post(payload) {
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ggpp) {
        window.webkit.messageHandlers.ggpp.postMessage(payload);
      }
    } catch (err) {}
  }

  function scroller() {
    return document.querySelector('[data-testid="chat-transcript-scroller"]');
  }

  function immersiveOpen() {
    return Boolean(
      document.querySelector('[class*="canvas"], [class*="Canvas"], [class*="immersive"], [class*="Immersive"]')
    );
  }

  function messagesOf(state) {
    if (!state || !state.chat || !Array.isArray(state.chat.messages)) {
      return [];
    }
    return state.chat.messages;
  }

  function chatIdOf(state) {
    return state && state.chat && state.chat.chatId ? String(state.chat.chatId) : "";
  }

  function roleOf(msg, index) {
    var role = String(msg.role || msg.author || msg.sender || msg.type || "").toLowerCase();
    if (role.indexOf("user") >= 0 || role.indexOf("query") >= 0) {
      return "user";
    }
    if (role.indexOf("model") >= 0 || role.indexOf("assistant") >= 0 || role.indexOf("response") >= 0) {
      return "model";
    }
    if (msg.isUserMessage === true) {
      return "user";
    }
    return index % 2 === 0 ? "user" : "model";
  }

  function idOf(msg, index) {
    return String(msg.messageId || msg.messageID || msg.id || msg.rowId || index);
  }

  function snippetOf(msg, index) {
    var text = msg.text || msg.promptText || msg.markdown || msg.plainText || msg.snippet || "";
    if (text && typeof text === "object") {
      text = text.value || text.string || text.text || "";
    }
    text = String(text || "").replace(/\s+/g, " ").trim();
    if (!text) {
      text = "Message " + (index + 1);
    }
    return text.slice(0, 88);
  }

  function rowNodes() {
    var root = scroller();
    if (!root) {
      return [];
    }
    var marked = root.querySelectorAll("[data-message-id], [data-row-id], [data-turn-id]");
    if (marked.length >= 2) {
      return Array.prototype.slice.call(marked);
    }
    var kids = [];
    for (var i = 0; i < root.children.length; i += 1) {
      var el = root.children[i];
      if (el && el.offsetHeight >= 20) {
        kids.push(el);
      }
    }
    return kids;
  }

  function ensureStyle() {
    var style = document.getElementById("ggpp-phoenix-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "ggpp-phoenix-style";
      document.documentElement.appendChild(style);
    }
    var linkColor = /^#[0-9a-f]{6}$/i.test(cfg.linkColor || "") ? cfg.linkColor : "#4a9eff";
    var css =
      ".ggpp-phoenix-rail{position:fixed;right:2px;top:72px;bottom:72px;width:10px;z-index:2147483000;display:flex;flex-direction:column;justify-content:space-between;pointer-events:auto;}" +
      ".ggpp-phoenix-tick{flex:1 1 auto;min-height:4px;margin:1px 2px;border:0;border-radius:2px;background:color-mix(in srgb, currentColor 28%, transparent);cursor:pointer;padding:0;}" +
      ".ggpp-phoenix-tick.user{background:color-mix(in srgb, currentColor 45%, transparent);}" +
      ".ggpp-phoenix-tick.starred{box-shadow:inset 0 0 0 1px #ff7a17;}" +
      ".ggpp-phoenix-hover{position:fixed;right:16px;max-width:280px;max-height:240px;overflow:auto;z-index:2147483001;padding:8px 10px;border-radius:10px;background:Canvas;color:CanvasText;box-shadow:0 8px 24px rgb(0 0 0 / 22%);font:12px/16px system-ui,sans-serif;}" +
      ".ggpp-phoenix-hover button{all:unset;display:block;width:100%;padding:4px 0;cursor:pointer;}" +
      ".ggpp-phoenix-star{position:absolute;top:6px;right:8px;width:18px;height:18px;border:0;border-radius:9px;background:transparent;color:#ff7a17;cursor:pointer;z-index:5;font-size:14px;line-height:18px;}" +
      ".ggpp-phoenix-host{position:relative;}" +
      ".ggpp-phoenix-quote{position:fixed;z-index:2147483002;padding:5px 10px;border:0;border-radius:14px;background:CanvasText;color:Canvas;font:500 12px/16px system-ui,sans-serif;box-shadow:0 4px 16px rgb(0 0 0 / 24%);cursor:pointer;}" +
      ".ggpp-phoenix-quote[hidden]{display:none;}" +
      ".ggpp-phoenix-uq{display:block;border-inline-start:3px solid currentColor;padding-inline-start:10px;opacity:.85;" + (cfg.userQuotesItalic ? "font-style:italic;" : "") + "}" +
      ".ggpp-phoenix-cb-collapsed{overflow:hidden !important;max-height:calc(" + Math.max(0, Number(cfg.collapsePreviewLines) || 4) + " * 1.5em + 20px) !important;}" +
      ".ggpp-phoenix-cb-toggle{all:unset;display:block;width:100%;text-align:center;padding:4px 0;font:500 11px/16px system-ui,sans-serif;opacity:.78;cursor:pointer;}";
    if (cfg.betterLinks) {
      css += "a[href]{color:" + linkColor + " !important;text-decoration-color:" + linkColor + " !important;}";
    }
    style.textContent = css;
  }

  function ensureRail() {
    ensureStyle();
    if (rail && rail.isConnected) {
      return rail;
    }
    rail = document.createElement("div");
    rail.className = "ggpp-phoenix-rail";
    rail.setAttribute("data-ggpp", "rail");
    hover = document.createElement("div");
    hover.className = "ggpp-phoenix-hover";
    hover.hidden = true;
    document.documentElement.appendChild(rail);
    document.documentElement.appendChild(hover);
    return rail;
  }

  function hideRail() {
    if (rail) {
      rail.style.display = "none";
    }
    if (hover) {
      hover.hidden = true;
    }
  }

  function jump(index) {
    var nodes = rowNodes();
    if (nodes[index]) {
      nodes[index].scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    var root = scroller();
    var list = messagesOf(lastState);
    if (!root || !list.length) {
      return;
    }
    var max = Math.max(0, root.scrollHeight - root.clientHeight);
    root.scrollTop = list.length <= 1 ? 0 : (index / (list.length - 1)) * max;
  }

  function renderRail() {
    if (!cfg.navigator || immersiveOpen()) {
      hideRail();
      return;
    }
    var list = messagesOf(lastState);
    if (list.length < 2 && rowNodes().length < 2) {
      hideRail();
      return;
    }
    if (list.length < 2) {
      list = rowNodes().map(function (_, i) { return { id: i }; });
    }
    var host = ensureRail();
    host.style.display = "flex";
    host.textContent = "";
    list.forEach(function (msg, index) {
      var tick = document.createElement("button");
      tick.type = "button";
      tick.className = "ggpp-phoenix-tick " + roleOf(msg, index);
      if (starIds[idOf(msg, index)]) {
        tick.className += " starred";
      }
      tick.title = snippetOf(msg, index);
      tick.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        jump(index);
      });
      host.appendChild(tick);
    });
    hover.innerHTML = "";
    list.forEach(function (msg, index) {
      var row = document.createElement("button");
      row.type = "button";
      row.textContent = (roleOf(msg, index) === "user" ? "You · " : "Gemini · ") + snippetOf(msg, index);
      row.addEventListener("click", function () {
        jump(index);
        hover.hidden = true;
      });
      hover.appendChild(row);
    });
    host.onmouseenter = function () {
      hover.hidden = false;
      var rect = host.getBoundingClientRect();
      hover.style.top = Math.max(72, rect.top) + "px";
    };
    host.onmouseleave = function () {
      hover.hidden = true;
    };
  }

  function starButton(on) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ggpp-phoenix-star";
    btn.textContent = on ? "★" : "☆";
    btn.setAttribute("aria-label", on ? "Unstar" : "Star");
    return btn;
  }

  function renderStars() {
    var nodes = rowNodes();
    var list = messagesOf(lastState);
    nodes.forEach(function (node, index) {
      if (!cfg.stars) {
        var old = node.querySelector(":scope > .ggpp-phoenix-star");
        if (old) {
          old.remove();
        }
        return;
      }
      var msg = list[index] || {};
      var id = node.getAttribute("data-message-id") || idOf(msg, index);
      var role = roleOf(msg, index);
      node.classList.add("ggpp-phoenix-host");
      var btn = node.querySelector(":scope > .ggpp-phoenix-star");
      if (!btn) {
        btn = starButton(Boolean(starIds[id]));
        btn.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          var next = !starIds[id];
          if (next) {
            starIds[id] = true;
          } else {
            delete starIds[id];
          }
          btn.textContent = next ? "★" : "☆";
          post({
            type: "star",
            chatId: chatIdOf(lastState),
            id: id,
            on: next,
            role: role,
            snippet: snippetOf(msg, index)
          });
          renderRail();
        });
        node.appendChild(btn);
      } else {
        btn.textContent = starIds[id] ? "★" : "☆";
      }
    });
  }

  function applyBetterLinks() {
    if (!cfg.betterLinks || !cfg.linkifyDomains) {
      return;
    }
    var root = scroller();
    if (!root) {
      return;
    }
    var domainRe = /\b((?:www\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|io|dev|app|co|ai|gov|edu|me|xyz|gg|tv|cc|so|is|info|tech|pro|site|store|cloud|online|icu|top|be|ly|sh|to|fm|am|us|uk|ca|de|fr|es|it|nl|jp|cn|ru|br|au|in|eu)(?:\/[^\s<>"')\]},，。]*)?)\b/gi;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var todo = [];
    for (var n = walker.nextNode(); n; n = walker.nextNode()) {
      var parent = n.parentElement;
      if (!parent || parent.closest("a, code, pre, button, .ggpp-phoenix-bl")) {
        continue;
      }
      if (domainRe.test(n.textContent || "")) {
        todo.push(n);
      }
      domainRe.lastIndex = 0;
    }
    todo.forEach(function (node) {
      var text = node.textContent || "";
      var frag = document.createDocumentFragment();
      var last = 0;
      var m;
      domainRe.lastIndex = 0;
      while ((m = domainRe.exec(text)) !== null) {
        frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        var a = document.createElement("a");
        a.href = "https://" + m[1];
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.className = "ggpp-phoenix-bl";
        a.textContent = m[1];
        frag.appendChild(a);
        last = m.index + m[1].length;
      }
      frag.appendChild(document.createTextNode(text.slice(last)));
      node.replaceWith(frag);
    });
  }

  function applyUserQuotes() {
    var nodes = rowNodes();
    var list = messagesOf(lastState);
    nodes.forEach(function (node, index) {
      var role = roleOf(list[index] || {}, index);
      if (role !== "user") {
        return;
      }
      var lines = node.querySelectorAll("p, div");
      lines.forEach(function (el) {
        if (!cfg.userQuotes) {
          el.classList.remove("ggpp-phoenix-uq");
          return;
        }
        if (el.children.length === 0 && /^\s*>\s?/.test(el.textContent || "")) {
          el.classList.add("ggpp-phoenix-uq");
        }
      });
    });
  }

  function applyAutoCollapse() {
    var root = scroller();
    if (!root) {
      return;
    }
    var pres = root.querySelectorAll("pre");
    pres.forEach(function (pre) {
      if (!cfg.autoCollapse) {
        pre.classList.remove("ggpp-phoenix-cb-collapsed");
        var old = pre.parentElement && pre.parentElement.querySelector(":scope > .ggpp-phoenix-cb-toggle");
        if (old) {
          old.remove();
        }
        return;
      }
      if (pre.dataset.ggppCollapseInit) {
        return;
      }
      var lines = (pre.textContent || "").split("\n").length;
      if (lines <= (Number(cfg.collapseMinLines) || 8)) {
        return;
      }
      pre.dataset.ggppCollapseInit = "1";
      pre.classList.add("ggpp-phoenix-cb-collapsed");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ggpp-phoenix-cb-toggle";
      var sync = function () {
        btn.textContent = pre.classList.contains("ggpp-phoenix-cb-collapsed")
          ? "Show all " + lines + " lines"
          : "Collapse";
      };
      sync();
      btn.addEventListener("click", function () {
        pre.classList.toggle("ggpp-phoenix-cb-collapsed");
        sync();
      });
      pre.after(btn);
    });
  }

  function ensureQuoteButton() {
    if (quoteBtn && quoteBtn.isConnected) {
      return quoteBtn;
    }
    ensureStyle();
    quoteBtn = document.createElement("button");
    quoteBtn.type = "button";
    quoteBtn.className = "ggpp-phoenix-quote";
    quoteBtn.textContent = "❝ Quote";
    quoteBtn.hidden = true;
    quoteBtn.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });
    quoteBtn.addEventListener("click", function () {
      if (pendingQuote) {
        post({ type: "quote", text: pendingQuote });
      }
      quoteBtn.hidden = true;
      var s = window.getSelection();
      if (s) {
        s.removeAllRanges();
      }
    });
    document.documentElement.appendChild(quoteBtn);
    return quoteBtn;
  }

  function placeQuoteButton() {
    if (!cfg.betterQuotes) {
      if (quoteBtn) {
        quoteBtn.hidden = true;
      }
      return;
    }
    var sel = window.getSelection();
    var text = sel ? String(sel).trim() : "";
    if (!text || !sel || sel.isCollapsed || !sel.rangeCount) {
      if (quoteBtn) {
        quoteBtn.hidden = true;
      }
      return;
    }
    var btn = ensureQuoteButton();
    pendingQuote = text;
    var r = sel.getRangeAt(0).getBoundingClientRect();
    btn.hidden = false;
    btn.style.left = Math.min(window.innerWidth - 96, Math.max(8, r.left + r.width / 2 - 36)) + "px";
    btn.style.top = (r.top > 44 ? r.top - 34 : r.bottom + 8) + "px";
  }

  function scan() {
    ensureStyle();
    renderRail();
    renderStars();
    applyBetterLinks();
    applyUserQuotes();
    applyAutoCollapse();
  }

  function onState(next) {
    if (!next) {
      return;
    }
    lastState = next;
    post({
      type: "state",
      chatId: chatIdOf(next),
      messages: messagesOf(next).length
    });
    scan();
  }

  function wrapReceive() {
    var current = window.__janusReceiveState;
    function wrap(fn) {
      if (typeof fn !== "function" || fn.__ggpp) {
        return fn;
      }
      var wrapped = function (next) {
        try {
          onState(next);
        } catch (err) {}
        return fn.apply(this, arguments);
      };
      wrapped.__ggpp = true;
      return wrapped;
    }
    try {
      Object.defineProperty(window, "__janusReceiveState", {
        configurable: true,
        enumerable: true,
        get: function () {
          return current;
        },
        set: function (fn) {
          current = wrap(fn);
        }
      });
      if (current) {
        current = wrap(current);
      }
    } catch (err) {
      if (current) {
        window.__janusReceiveState = wrap(current);
      }
    }
  }

  function watchScroller() {
    var root = scroller();
    if (!root || observer) {
      return;
    }
    observer = new MutationObserver(function () {
      scan();
    });
    observer.observe(root, { childList: true, subtree: true });
  }

  function onKey(event) {
    if (!cfg.navigator || immersiveOpen()) {
      return;
    }
    var target = event.target;
    if (target && (target.closest("input, textarea, [contenteditable='true']"))) {
      return;
    }
    var list = messagesOf(lastState);
    var count = Math.max(list.length, rowNodes().length);
    if (count < 2) {
      return;
    }
    var key = event.key;
    if (key !== "ArrowUp" && key !== "ArrowDown" && key !== "Home" && key !== "End") {
      return;
    }
    event.preventDefault();
    var root = scroller();
    var idx = 0;
    if (root && count) {
      idx = Math.round((root.scrollTop / Math.max(1, root.scrollHeight - root.clientHeight)) * (count - 1));
    }
    if (key === "ArrowUp") {
      idx = Math.max(0, idx - 1);
    } else if (key === "ArrowDown") {
      idx = Math.min(count - 1, idx + 1);
    } else if (key === "Home") {
      idx = 0;
    } else {
      idx = count - 1;
    }
    jump(idx);
  }

  wrapReceive();
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("mouseup", function () {
    setTimeout(placeQuoteButton, 15);
  });
  document.addEventListener("scroll", function () {
    if (quoteBtn) {
      quoteBtn.hidden = true;
    }
  }, true);
  setInterval(function () {
    watchScroller();
    if (!lastState && window.__JANUS_INITIAL_SNAPSHOT__) {
      try {
        onState(window.__JANUS_INITIAL_SNAPSHOT__);
      } catch (err) {}
    } else {
      scan();
    }
  }, 800);

  window.GGPPPhoenix = {
    version: "0.2",
    onState: onState,
    scan: scan,
    setConfig: function (next) {
      cfg.navigator = next.navigator !== false;
      cfg.stars = next.stars !== false;
      cfg.betterLinks = next.betterLinks === true;
      cfg.linkifyDomains = next.linkifyDomains !== false;
      cfg.linkColor = next.linkColor || "#4a9eff";
      cfg.userQuotes = next.userQuotes === true;
      cfg.userQuotesItalic = next.userQuotesItalic !== false;
      cfg.autoCollapse = next.autoCollapse === true;
      cfg.collapseMinLines = Number(next.collapseMinLines) || 8;
      cfg.collapsePreviewLines = Number(next.collapsePreviewLines) || 4;
      cfg.betterQuotes = next.betterQuotes !== false;
      scan();
    },
    setStars: function (ids) {
      starIds = {};
      (ids || []).forEach(function (id) {
        starIds[String(id)] = true;
      });
      scan();
    }
  };

  post({ type: "ready", href: String(location.href || "") });
})();
