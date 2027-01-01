/* Bonsai Stays website chat. Vanilla JS, no guest booking data. */
(function () {
  if (window.__bonsaiChat) return;
  window.__bonsaiChat = 1;
  var API = '/.netlify/functions/chat';
  var KEY = 'bonsai_chat_token';
  var MAX = 1000;
  var token = '';
  var pollTimer = 0;
  var open = false;

  try { token = localStorage.getItem(KEY) || ''; } catch (e) { token = ''; }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var css = document.createElement('style');
  css.textContent = '#bcw-btn,#bcw-panel{font-family:Inter,system-ui,sans-serif;z-index:2147483000}'
    + '#bcw-btn{position:fixed;left:18px;bottom:18px;width:58px;height:58px;border:0;border-radius:50%;background:#3F2E22;color:#F6F0E6;box-shadow:0 8px 24px rgba(63,46,34,.28);cursor:pointer;font-size:22px}'
    + '#bcw-panel{position:fixed;left:18px;bottom:86px;width:min(360px,calc(100vw - 24px));height:min(520px,calc(100vh - 120px));background:#FBF7F1;border:1px solid #E6DDD0;border-radius:18px;box-shadow:0 16px 40px rgba(63,46,34,.2);display:none;flex-direction:column;overflow:hidden}'
    + '#bcw-panel.open{display:flex}'
    + '#bcw-hd{background:#3F2E22;color:#F6F0E6;padding:14px 16px}'
    + '#bcw-hd strong{display:block;font-family:"Playfair Display",serif;font-size:1.05rem;font-weight:600}'
    + '#bcw-hd span{font-size:.75rem;opacity:.85}'
    + '#bcw-bd{flex:1;overflow:auto;padding:12px;background:#F6F0E6}'
    + '.bcw-m{max-width:82%;margin:0 0 8px;padding:8px 11px;border-radius:14px;font-size:.86rem;line-height:1.45;white-space:pre-wrap;word-break:break-word}'
    + '.bcw-v{margin-left:auto;background:#3F2E22;color:#F6F0E6;border-bottom-right-radius:4px}'
    + '.bcw-s{background:#fff;border:1px solid #E6DDD0;color:#2A241C;border-bottom-left-radius:4px}'
    + '.bcw-n{font-size:.68rem;color:#6F675C;margin:-4px 0 8px}'
    + '#bcw-ft{padding:10px;border-top:1px solid #E6DDD0;background:#FBF7F1}'
    + '#bcw-ft input,#bcw-ft textarea{width:100%;box-sizing:border-box;border:1.5px solid #E6DDD0;border-radius:10px;padding:8px 10px;font:inherit;margin:0 0 8px;background:#fff;color:#2A241C}'
    + '#bcw-ft button{border:0;border-radius:10px;padding:8px 12px;font-weight:700;cursor:pointer}'
    + '#bcw-go{background:#3F2E22;color:#F6F0E6;width:100%}'
    + '#bcw-human{background:transparent;color:#5A4333;width:100%;margin-top:6px;font-weight:600}'
    + '#bcw-err{color:#9a3412;font-size:.75rem;min-height:1em}'
    + '#bcw-priv{display:block;margin-top:8px;font-size:.72rem;color:#6F675C}'
    + '#bcw-priv a{color:#5A4333;text-decoration:underline}';
  document.head.appendChild(css);

  var btn = document.createElement('button');
  btn.id = 'bcw-btn';
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Open chat');
  btn.textContent = '💬';

  var panel = document.createElement('div');
  panel.id = 'bcw-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Bonsai Stays chat');
  panel.innerHTML = '<div id="bcw-hd"><strong>Chat with us</strong><span id="bcw-sub">We usually reply in a few minutes</span></div>'
    + '<div id="bcw-bd"></div><div id="bcw-ft"></div>';

  document.body.appendChild(btn);
  document.body.appendChild(panel);

  var bodyEl = panel.querySelector('#bcw-bd');
  var footEl = panel.querySelector('#bcw-ft');
  var subEl = panel.querySelector('#bcw-sub');

  var composerMode = '';
  function setFooter(html) { footEl.innerHTML = html; }

  function privacyNote() {
    return '<span id="bcw-priv">By chatting you agree to our <a href="/privacy.html" target="_blank" rel="noopener">privacy policy</a>.</span>';
  }

  function showStart() {
    composerMode = 'start';
    bodyEl.innerHTML = '<p style="font-size:.88rem;color:#5C5348;margin:8px 4px 12px">Share your name and email, then send a message. A person can join if you ask.</p>';
    setFooter('<input id="bcw-name" maxlength="80" placeholder="Your name" autocomplete="name" />'
      + '<input id="bcw-email" maxlength="160" placeholder="Email" type="email" autocomplete="email" />'
      + '<div id="bcw-err"></div><button id="bcw-go" type="button">Start chat</button>' + privacyNote());
    footEl.querySelector('#bcw-go').onclick = startChat;
  }

  function showComposer(closed) {
    var mode = closed ? 'closed' : 'chat';
    if (composerMode === mode && footEl.querySelector(closed ? '#bcw-go' : '#bcw-text')) return;
    composerMode = mode;
    if (closed) {
      setFooter('<div id="bcw-err">This chat is closed.</div><button id="bcw-go" type="button">Start a new chat</button>' + privacyNote());
      footEl.querySelector('#bcw-go').onclick = function () {
        token = '';
        composerMode = '';
        try { localStorage.removeItem(KEY); } catch (e) {}
        showStart();
      };
      return;
    }
    setFooter('<textarea id="bcw-text" maxlength="' + MAX + '" rows="2" placeholder="Write a message…"></textarea>'
      + '<div id="bcw-err"></div><button id="bcw-go" type="button">Send</button>'
      + '<button id="bcw-human" type="button">Talk to a person</button>' + privacyNote());
    footEl.querySelector('#bcw-go').onclick = sendMsg;
    footEl.querySelector('#bcw-human').onclick = askHuman;
    footEl.querySelector('#bcw-text').onkeydown = function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMsg(); }
    };
  }

  function render(data) {
    var conv = data.conversation || {};
    subEl.textContent = conv.code ? ('Chat ' + conv.code) : 'We usually reply in a few minutes';
    var html = '';
    (data.messages || []).forEach(function (m) {
      var mine = m.sender === 'visitor';
      html += '<div class="bcw-m ' + (mine ? 'bcw-v' : 'bcw-s') + '">' + esc(m.content) + '</div>';
      if (!mine && m.staff_name) html += '<div class="bcw-n">' + esc(m.staff_name) + '</div>';
      else if (!mine && m.sender === 'bot') html += '<div class="bcw-n">Bonsai assistant</div>';
    });
    bodyEl.innerHTML = html || '<p style="color:#6F675C;font-size:.85rem">No messages yet.</p>';
    bodyEl.scrollTop = bodyEl.scrollHeight;
    showComposer(conv.status === 'closed');
  }

  function err(msg) {
    var el = footEl.querySelector('#bcw-err');
    if (el) el.textContent = msg || '';
  }

  function api(payload) {
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers['X-Chat-Token'] = token;
    return fetch(API, { method: 'POST', headers: headers, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); });
  }

  function startChat() {
    var name = (footEl.querySelector('#bcw-name').value || '').trim();
    var email = (footEl.querySelector('#bcw-email').value || '').trim();
    if (!name || !email) { err('Name and email are required'); return; }
    err('');
    api({ action: 'start', name: name, email: email }).then(function (res) {
      if (!res.ok) { err(res.body.error || 'Could not start chat'); return; }
      token = res.body.token;
      try { localStorage.setItem(KEY, token); } catch (e) {}
      render(res.body);
      startPoll();
    }).catch(function () { err('Could not start chat'); });
  }

  function sendMsg() {
    var box = footEl.querySelector('#bcw-text');
    var text = (box && box.value || '').trim();
    if (!text) return;
    if (text.length > MAX) { err('Please keep messages under ' + MAX + ' characters'); return; }
    err('');
    api({ action: 'send', token: token, content: text }).then(function (res) {
      if (!res.ok) { err(res.body.error || 'Could not send'); return; }
      if (box) box.value = '';
      render(res.body);
    }).catch(function () { err('Could not send'); });
  }

  function askHuman() {
    api({ action: 'human', token: token }).then(function (res) {
      if (!res.ok) { err(res.body.error || 'Could not reach the team'); return; }
      render(res.body);
    }).catch(function () { err('Could not reach the team'); });
  }

  function poll() {
    if (!token || !open) return;
    api({ action: 'poll', token: token }).then(function (res) {
      if (res.status === 401) {
        token = '';
        try { localStorage.removeItem(KEY); } catch (e) {}
        showStart();
        return;
      }
      if (res.ok) render(res.body);
    }).catch(function () {});
  }

  function startPoll() {
    stopPoll();
    pollTimer = setInterval(poll, 3000);
  }
  function stopPoll() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = 0;
  }

  function openPanel() {
    open = true;
    panel.classList.add('open');
    btn.setAttribute('aria-label', 'Close chat');
    if (!token) { showStart(); return; }
    api({ action: 'poll', token: token }).then(function (res) {
      if (!res.ok) { showStart(); return; }
      render(res.body);
      startPoll();
    }).catch(function () { showStart(); });
  }

  function closePanel() {
    open = false;
    panel.classList.remove('open');
    btn.setAttribute('aria-label', 'Open chat');
    stopPoll();
  }

  btn.onclick = function () { open ? closePanel() : openPanel(); };
  window.BonsaiChat = {
    toggle: function () { open ? closePanel() : openPanel(); },
    open: openPanel,
  };
})();
