/* Bonsai Stays website chat. Vanilla JS, no guest booking data. */
(function () {
if (window.__bonsaiChat) return;
window.__bonsaiChat = 1;
var host = location.hostname;
var remote = host !== 'bonsaistays.com' && host !== 'www.bonsaistays.com' && host.slice(-12) !== '.netlify.app' && host !== 'localhost';
var ROOT = remote ? 'https://bonsaistays.com' : '';
var API = ROOT + '/.netlify/functions/chat';
var cfg = window.BonsaiChat || {};
var tag = document.querySelector('script[src*="chat-widget.js"]');
function attr(n) { return (tag && tag.getAttribute(n)) || ''; }
var source = cfg.source || attr('data-source') || (remote ? 'hub' : 'website');
var presetName = cfg.name || attr('data-name') || '';
var presetEmail = cfg.email || attr('data-email') || '';
var presetRole = cfg.role || attr('data-role') || '';
var KEY = 'bonsai_chat_token';
var SEEN = 'bonsai_chat_seen';
var GREET = 'bonsai_chat_greet';
var MAX = 1000;
var token = '';
var pollTimer = 0;
var open = false;
var lastSeen = 0;
try { token = localStorage.getItem(KEY) || ''; } catch (e) { token = ''; }
try { lastSeen = Number(localStorage.getItem(SEEN) || 0) || 0; } catch (e) { lastSeen = 0; }
function esc(s) {
return String(s == null ? '' : s)
.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
var css = document.createElement('style');
css.textContent = '#bcw-btn,#bcw-panel,#bcw-greet{font-family:Inter,system-ui,sans-serif;z-index:2147483000}'
+ '#bcw-btn{position:fixed;right:calc(20px + env(safe-area-inset-right,0px));bottom:calc(20px + env(safe-area-inset-bottom,0px) + var(--bcw-lift,0px));width:60px;height:60px;border:0;border-radius:50%;background:var(--green-deep,#3F2E22);color:#fff;box-shadow:0 10px 28px rgba(63,46,34,.28);cursor:pointer;display:flex;align-items:center;justify-content:center;transition:transform .18s ease}'
+ '#bcw-btn:hover{transform:scale(1.06)}'
+ '#bcw-btn svg{width:28px;height:28px;fill:#fff}'
+ '#bcw-dot{display:none;position:absolute;top:4px;right:4px;width:12px;height:12px;border-radius:50%;background:#E24B4B;border:2px solid #fff}'
+ '#bcw-btn.unread #bcw-dot{display:block}'
+ '#bcw-greet{display:none;position:fixed;right:calc(90px + env(safe-area-inset-right,0px));bottom:calc(32px + env(safe-area-inset-bottom,0px) + var(--bcw-lift,0px));background:#fff;color:#2A241C;border:1px solid #E6DDD0;border-radius:999px;padding:8px 12px 8px 14px;box-shadow:0 8px 24px rgba(63,46,34,.16);font-size:.82rem;align-items:center;gap:8px}'
+ '#bcw-greet.show{display:flex}'
+ '#bcw-greet button{border:0;background:transparent;color:#6F675C;cursor:pointer;font-size:1rem;line-height:1}'
+ '#bcw-panel{position:fixed;right:calc(20px + env(safe-area-inset-right,0px));bottom:calc(92px + env(safe-area-inset-bottom,0px) + var(--bcw-lift,0px));width:360px;height:520px;background:#FBF7F1;border:1px solid #E6DDD0;border-radius:16px;box-shadow:0 16px 40px rgba(63,46,34,.2);display:none;flex-direction:column;overflow:hidden}'
+ '#bcw-panel.open{display:flex}'
+ '#bcw-hd{background:var(--green-deep,#3F2E22);color:#F6F0E6;padding:12px 14px;display:flex;align-items:center;gap:10px}'
+ '#bcw-hd img{height:36px;width:36px;object-fit:cover;border-radius:6px}'
+ '#bcw-hd strong{display:block;font-family:"Playfair Display",serif;font-size:1.02rem;font-weight:600}'
+ '#bcw-hd span{font-size:.74rem;opacity:.88}'
+ '#bcw-min{margin-left:auto;border:0;background:transparent;color:#F6F0E6;font-size:1.2rem;cursor:pointer;line-height:1}'
+ '#bcw-bd{flex:1;overflow:auto;padding:12px;background:#F6F0E6}'
+ '.bcw-m{max-width:82%;margin:0 0 8px;padding:8px 11px;border-radius:14px;font-size:.86rem;line-height:1.45;white-space:pre-wrap;word-break:break-word}'
+ '.bcw-v{margin-left:auto;background:var(--green-deep,#3F2E22);color:#fff;border-bottom-right-radius:4px}'
+ '.bcw-s{background:#E8E4DE;color:#2A241C;border-bottom-left-radius:4px}'
+ '.bcw-n{font-size:.68rem;color:#6F675C;margin:-4px 0 8px}'
+ '#bcw-ft{padding:10px;border-top:1px solid #E6DDD0;background:#FBF7F1}'
+ '#bcw-ft input,#bcw-ft textarea{width:100%;box-sizing:border-box;border:1.5px solid #E6DDD0;border-radius:999px;padding:9px 12px;font:inherit;margin:0 0 8px;background:#fff;color:#2A241C}'
+ '#bcw-row{display:flex;gap:8px;align-items:flex-end}'
+ '#bcw-row textarea{margin:0;border-radius:18px;resize:none}'
+ '#bcw-go{border:0;border-radius:50%;width:40px;height:40px;background:var(--green-deep,#3F2E22);color:#fff;cursor:pointer;flex-shrink:0;font-size:1rem}'
+ '#bcw-start,#bcw-human{border:0;border-radius:10px;padding:8px 12px;font-weight:700;cursor:pointer}'
+ '#bcw-start{background:var(--green-deep,#3F2E22);color:#fff;width:100%}'
+ '#bcw-human{background:transparent;color:#5A4333;width:100%;margin-top:6px;font-weight:600}'
+ '#bcw-err{color:#9a3412;font-size:.75rem;min-height:1em}'
+ '#bcw-brand{display:block;margin-top:8px;font-size:.7rem;color:#6F675C;text-align:center}'
+ '@media (max-width:640px){#bcw-panel.open{inset:0;width:100%;height:100%;border-radius:0;bottom:0;right:0;padding-bottom:calc(env(safe-area-inset-bottom,0px) + var(--bcw-lift,0px))}#bcw-greet{right:calc(16px + env(safe-area-inset-right,0px));bottom:calc(90px + env(safe-area-inset-bottom,0px) + var(--bcw-lift,0px))}}';
document.head.appendChild(css);
var btn = document.createElement('button');
btn.id = 'bcw-btn';
btn.type = 'button';
btn.setAttribute('aria-label', 'Open chat');
btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg><span id="bcw-dot"></span>';
var greet = document.createElement('div');
greet.id = 'bcw-greet';
greet.innerHTML = '<span>Questions? Chat with us</span><button type="button" aria-label="Dismiss greeting">×</button>';
var panel = document.createElement('div');
panel.id = 'bcw-panel';
panel.setAttribute('role', 'dialog');
panel.setAttribute('aria-label', 'Bonsai Stays chat');
panel.innerHTML = '<div id="bcw-hd"><img src="' + ROOT + '/PhotosLogos/Logo White.png" alt="Bonsai Stays" /><div><strong>Bonsai Stays</strong><span id="bcw-sub">We typically reply in a few minutes</span></div><button id="bcw-min" type="button" aria-label="Minimize chat">˅</button></div>'
+ '<div id="bcw-bd"></div><div id="bcw-ft"></div>';
document.body.appendChild(btn);
document.body.appendChild(greet);
document.body.appendChild(panel);
var bodyEl = panel.querySelector('#bcw-bd');
var footEl = panel.querySelector('#bcw-ft');
var subEl = panel.querySelector('#bcw-sub');
var composerMode = '';
function setFooter(html) { footEl.innerHTML = html + '<span id="bcw-brand">Bonsai Stays</span>'; }
function showStart() {
if (presetName && presetEmail) {
composerMode = 'start';
bodyEl.innerHTML = '<p style="font-size:.88rem;color:#5C5348;margin:8px 4px 12px">Starting chat…</p>';
setFooter('<div id="bcw-err"></div>');
startChat(presetName, presetEmail);
return;
}
composerMode = 'start';
bodyEl.innerHTML = '<p style="font-size:.88rem;color:#5C5348;margin:8px 4px 12px">Share your name and email, then send a message. A person can join if you ask.</p>';
setFooter('<input id="bcw-name" maxlength="80" placeholder="Your name" autocomplete="name" />'
+ '<input id="bcw-email" maxlength="160" placeholder="Email" type="email" autocomplete="email" />'
+ '<div id="bcw-err"></div><button id="bcw-start" type="button">Start chat</button>');
footEl.querySelector('#bcw-start').onclick = startChat;
}
function showComposer(closed) {
var mode = closed ? 'closed' : 'chat';
if (composerMode === mode && footEl.querySelector(closed ? '#bcw-start' : '#bcw-text')) return;
composerMode = mode;
if (closed) {
setFooter('<div id="bcw-err">This chat is closed.</div><button id="bcw-start" type="button">Start a new chat</button>');
footEl.querySelector('#bcw-start').onclick = function () {
token = '';
composerMode = '';
try { localStorage.removeItem(KEY); } catch (e) {}
showStart();
};
return;
}
setFooter('<div id="bcw-row"><textarea id="bcw-text" maxlength="' + MAX + '" rows="1" placeholder="Write a message…"></textarea>'
+ '<button id="bcw-go" type="button" aria-label="Send">➤</button></div>'
+ '<div id="bcw-err"></div><button id="bcw-human" type="button">Talk to a person</button>');
footEl.querySelector('#bcw-go').onclick = sendMsg;
footEl.querySelector('#bcw-human').onclick = askHuman;
footEl.querySelector('#bcw-text').onkeydown = function (e) {
if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMsg(); }
};
}
function markSeen(messages) {
var latest = lastSeen;
(messages || []).forEach(function (m) {
var t = Date.parse(m.created_at || '') || 0;
if (t > latest) latest = t;
});
lastSeen = latest;
try { localStorage.setItem(SEEN, String(lastSeen)); } catch (e) {}
btn.classList.remove('unread');
}
function noteUnread(messages) {
if (open) { markSeen(messages); return; }
var unread = (messages || []).some(function (m) {
return m.sender !== 'visitor' && (Date.parse(m.created_at || '') || 0) > lastSeen;
});
btn.classList.toggle('unread', unread);
}
function render(data) {
var conv = data.conversation || {};
subEl.textContent = conv.code ? ('Chat ' + conv.code) : 'We typically reply in a few minutes';
var html = '';
(data.messages || []).forEach(function (m) {
var mine = m.sender === 'visitor';
html += '<div class="bcw-m ' + (mine ? 'bcw-v' : 'bcw-s') + '">' + esc(m.content) + '</div>';
if (!mine && m.staff_name) html += '<div class="bcw-n">' + esc(m.staff_name) + '</div>';
else if (!mine && m.sender === 'bot') html += '<div class="bcw-n">Bonsai Stays</div>';
});
bodyEl.innerHTML = html || '<p style="color:#6F675C;font-size:.85rem">No messages yet.</p>';
bodyEl.scrollTop = bodyEl.scrollHeight;
showComposer(conv.status === 'closed');
noteUnread(data.messages);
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
function startChat(presetN, presetE) {
if (typeof presetN !== 'string') { presetN = ''; presetE = ''; }
var nameEl = footEl.querySelector('#bcw-name');
var emailEl = footEl.querySelector('#bcw-email');
var name = (presetN || (nameEl && nameEl.value) || '').trim();
var email = (presetE || (emailEl && emailEl.value) || '').trim();
if (!name || !email) { err('Name and email are required'); return; }
err('');
api({ action: 'start', name: name, email: email, source: source, role: presetRole }).then(function (res) {
if (!res.ok) {
if (presetN && !footEl.querySelector('#bcw-name')) { presetName = ''; presetEmail = ''; showStart(); }
err(res.body.error || 'Could not start chat');
return;
}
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
if (!token) return;
api({ action: 'poll', token: token }).then(function (res) {
if (res.status === 401) {
token = '';
try { localStorage.removeItem(KEY); } catch (e) {}
if (open) showStart();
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
function visibleBox(el) {
if (!el) return null;
var style = getComputedStyle(el);
if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null;
var rect = el.getBoundingClientRect();
if (rect.width < 8 || rect.height < 8) return null;
return rect;
}
function liftWidget() {
var lift = 0;
var nodes = document.querySelectorAll('[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],.mobile-book-bar,.sticky-book,.booking-bar,[data-booking-bar]');
Array.prototype.forEach.call(nodes, function (el) {
if (el.id && el.id.indexOf('bcw-') === 0) return;
var rect = visibleBox(el);
if (!rect) return;
if (rect.bottom > window.innerHeight - 8 && rect.top < window.innerHeight) {
lift = Math.max(lift, Math.ceil(window.innerHeight - rect.top + 8));
}
});
Array.prototype.forEach.call(document.querySelectorAll('body *'), function (el) {
if (el.id && String(el.id).indexOf('bcw-') === 0) return;
if (el.closest && el.closest('#bcw-panel,#bcw-btn,#bcw-greet')) return;
var style = getComputedStyle(el);
if (style.position !== 'fixed' && style.position !== 'sticky') return;
var rect = visibleBox(el);
if (!rect || rect.top < window.innerHeight * 0.55) return;
if (rect.bottom >= window.innerHeight - 4) lift = Math.max(lift, Math.ceil(window.innerHeight - rect.top + 8));
});
document.documentElement.style.setProperty('--bcw-lift', lift + 'px');
}
function openPanel() {
open = true;
panel.classList.add('open');
greet.classList.remove('show');
btn.setAttribute('aria-label', 'Close chat');
btn.classList.remove('unread');
if (!token) { showStart(); return; }
api({ action: 'poll', token: token }).then(function (res) {
if (!res.ok) { showStart(); return; }
render(res.body);
markSeen(res.body.messages);
startPoll();
}).catch(function () { showStart(); });
}
function closePanel() {
open = false;
panel.classList.remove('open');
btn.setAttribute('aria-label', 'Open chat');
}
function dismissGreet() {
greet.classList.remove('show');
try { localStorage.setItem(GREET, '1'); } catch (e) {}
}
btn.onclick = function () { open ? closePanel() : openPanel(); };
panel.querySelector('#bcw-min').onclick = closePanel;
greet.querySelector('button').onclick = function (e) { e.stopPropagation(); dismissGreet(); };
greet.onclick = function () { dismissGreet(); openPanel(); };
try {
if (!localStorage.getItem(GREET)) {
setTimeout(function () { if (!open) greet.classList.add('show'); }, 3000);
}
} catch (e) {}
liftWidget();
window.addEventListener('resize', liftWidget);
setInterval(liftWidget, 1500);
if (token) { poll(); startPoll(); }
window.BonsaiChat = {
source: source, name: presetName, email: presetEmail, role: presetRole,
toggle: function () { open ? closePanel() : openPanel(); },
open: openPanel,
};
})();
