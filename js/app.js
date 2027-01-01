/* Emby Tizen Lite 0.10.21
 * Design goal: do not claim codecs Samsung TVs cannot decode.
 * MKV is a container, not a codec. Compatible MKV direct-streams through
 * AVPlay; DTS/TrueHD/PGS etc. are deliberately absent from the device
 * profile so Emby remuxes/transcodes only what is necessary. If AVPlay
 * still rejects a direct stream, playback retries once as forced HLS.
 */
(function () {
'use strict';

var VERSION = '0.10.21';
var COMPATIBLE_AUDIO = ['eac3','ac3','aac','mp3','opus','vorbis','flac','alac','wma','wmav2','wmav1','mp2','pcm_s16le','pcm_s24le','pcm_s16be','adpcm_ima_wav','adpcm_ms','cook'];
var TEXT_SUBTITLES = ['srt','subrip','ass','ssa','vtt','webvtt','mov_text','text','ttxt','smi','sami','sub','microdvd'];
var IMAGE_SUBTITLES = ['pgssub','pgs','dvdsub','vobsub','dvb_subtitle','xsub','hdmv_pgs_subtitle'];

var state = {
  view: 'login',
  server: '', token: '', userId: '', userName: '', accounts: [], accountKey: '', removeArmed: false, pendingAccountKey: '', deleteArmedKey: '', loginMode: 'host', hostServer: '', hostName: '',
  publicUsers: [], accountRows: [], hosts: [], deleteHostArmed: -1, credentialManual: false, searchOpen: false,
  deviceId: load('deviceId') || makeId(),
  menu: [], menuIndex: 0,
  items: [], gridIndex: 0, focusArea: 'grid',
  browseStack: [], currentTitle: '',
  detailItem: null, detailSource: null, detailActions: [], detailIndex: 0,
  audioIndex: null, subtitleIndex: -1, playMode: 'auto',
  player: null, playing: null, cues: [], cueOffsetMs: 0,
  osdTimer: null, progressTimer: null, lastReportAt: 0,
  diagnostics: '暂无播放诊断',
  libraries: [], currentQuery: null, sortBy: 'SortName', sortOrder: 'Ascending',
  filter: 'all', toolbarIndex: 0, searchTerm: '',
  settings: loadSettings(), settingsIndex: 0, serverInfo: '',
  detailPicker: null, sourceIndex: 0, chapterIndex: 0,
  queue: [], queueIndex: -1, shuffle: false, repeat: 'off',
  photoItems: [], photoIndex: 0, slideshowTimer: null,
  nextTimer: null, socket: null, socketRetry: null, speed: 1,
  toasts: [], seenNotifications: {}, lastLibraryToastAt: 0
};
function defaultSettings() {
  return { maxBitrate: 120000000, playMode: 'auto', subtitleSize: 44,
    subtitleBg: false, autoplayNext: true, introSkip: 'ask', notifications: true };
}
function loadSettings(accountKey) {
  try {
    var raw = (accountKey && localStorage.getItem('embyTizenLite.settings.' + accountKey)) ||
      localStorage.getItem('embyTizenLite.settings');
    var parsed = raw ? JSON.parse(raw) : {};
    var d = defaultSettings();
    for (var k in d) if (parsed[k] !== undefined) d[k] = parsed[k];
    return d;
  } catch (e) { return defaultSettings(); }
}
function saveSettings() {
  save('settings', JSON.stringify(state.settings));
  if (state.accountKey) save('settings.' + state.accountKey, JSON.stringify(state.settings));
  applySubtitleStyle();
}
function applySubtitleStyle() {
  var el = $('subtitle');
  if (!el) return;
  el.style.fontSize = state.settings.subtitleSize + 'px';
  el.className = state.settings.subtitleBg ? 'with-bg' : '';
}
save('deviceId', state.deviceId);

function $(id) { return document.getElementById(id); }
function load(k) { try { return localStorage.getItem('embyTizenLite.' + k); } catch (e) { return null; } }
function save(k, v) { try { if (v == null) localStorage.removeItem('embyTizenLite.' + k); else localStorage.setItem('embyTizenLite.' + k, v); } catch (e) {} }
function makeId() { return 'emby-tizen-' + Math.random().toString(16).slice(2) + Date.now().toString(16); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function lower(s) { return String(s || '').toLowerCase(); }
function contains(list, v) { return list.indexOf(lower(v)) >= 0; }
function fmtTime(ms) {
  if (!isFinite(ms) || ms < 0) ms = 0;
  var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return (h ? h + ':' + p(m) : m) + ':' + p(sec);
}
function normalizeServer(raw) {
  // Login form only asks for IP:port (typing http:// on a TV is painful);
  // a full URL is still accepted for https / reverse-proxy setups.
  var s = String(raw || '').replace(/^\s+|\s+$/g, '').replace(/\/+$/, '');
  if (!s || s === '192.168.' || s === '192.168') return '';
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  // Default Emby port when only an IP/host was typed.
  if (/^https?:\/\/[^\/:]+$/i.test(s)) s += ':8096';
  return s;
}
function serverDisplay(server) {
  // What the login form shows: bare IP:port for http, full URL for https.
  var s = String(server || '');
  if (/^http:\/\//i.test(s)) return s.replace(/^http:\/\//i, '');
  return s || '192.168.';
}
function joinUrl(path) {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  if (path.charAt(0) !== '/') path = '/' + path;
  // Server may be entered as http://host:8096/emby (reverse-proxy prefix).
  // PlaybackInfo URLs are usually /videos/... and need that prefix, while
  // URLs already starting /emby/ must not get it twice.
  if (/\/emby$/i.test(state.server) && !/^\/emby\//i.test(path)) return state.server + path;
  var m = state.server.match(/^(https?:\/\/[^\/]+)/i);
  if (/\/emby$/i.test(state.server) && m) return m[1] + path;
  return state.server + path;
}
function withApiKey(url) {
  if (!state.token || /[?&]api_key=/i.test(url)) return url;
  return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'api_key=' + encodeURIComponent(state.token);
}
function authHeader() {
  var h = 'Emby Client="Emby Tizen Lite", Device="Samsung TV", DeviceId="' + state.deviceId + '", Version="' + VERSION + '"';
  if (state.token) h += ', Token="' + state.token + '"';
  return h;
}
function api(method, path, body, callback) {
  var xhr = new XMLHttpRequest();
  xhr.open(method, joinUrl(path), true);
  xhr.timeout = 30000;
  xhr.setRequestHeader('X-Emby-Authorization', authHeader());
  if (state.token) xhr.setRequestHeader('X-Emby-Token', state.token);
  if (body != null) xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.onreadystatechange = function () {
    if (xhr.readyState !== 4) return;
    var data = null;
    if (xhr.responseText) { try { data = JSON.parse(xhr.responseText); } catch (e) {} }
    if (xhr.status >= 200 && xhr.status < 300) callback(null, data, xhr);
    else callback(new Error('HTTP ' + xhr.status + (xhr.responseText ? '：' + xhr.responseText.slice(0, 180) : '')), data, xhr);
  };
  xhr.onerror = function () { callback(new Error('无法连接服务器，请检查地址、端口和电视网络')); };
  xhr.ontimeout = function () { callback(new Error('连接服务器超时')); };
  xhr.send(body == null ? null : JSON.stringify(body));
}
function apiText(url, callback) {
  var xhr = new XMLHttpRequest();
  xhr.open('GET', withApiKey(joinUrl(url)), true);
  xhr.timeout = 30000;
  xhr.setRequestHeader('X-Emby-Authorization', authHeader());
  if (state.token) xhr.setRequestHeader('X-Emby-Token', state.token);
  xhr.onreadystatechange = function () {
    if (xhr.readyState !== 4) return;
    if (xhr.status >= 200 && xhr.status < 300) callback(null, xhr.responseText || '');
    else callback(new Error('HTTP ' + xhr.status));
  };
  xhr.onerror = function () { callback(new Error('字幕下载失败')); };
  xhr.send(null);
}
function imageUrl(item, type, width) {
  if (!item) return '';
  var tag = item.ImageTags && item.ImageTags[type];
  if (!tag && type === 'Primary' && item.SeriesPrimaryImageTag && item.SeriesId) {
    return withApiKey(joinUrl('/Items/' + item.SeriesId + '/Images/Primary?maxWidth=' + width + '&tag=' + encodeURIComponent(item.SeriesPrimaryImageTag)));
  }
  if (!tag) return '';
  return withApiKey(joinUrl('/Items/' + item.Id + '/Images/' + type + '?maxWidth=' + width + '&tag=' + encodeURIComponent(tag)));
}
function showView(name) {
  state.view = name;
  ['login','browse','detail','player','settings','photo'].forEach(function (v) {
    $(v + '-view').className = 'view' + (v === name ? '' : ' hidden');
  });
  $('app').style.background = name === 'player' ? 'transparent' : '';
}

/* ---------------- Device profile: the MKV fix ---------------- */
function deviceProfile(forceH264Transcode) {
  return {
    Name: 'Emby Tizen Lite (Samsung AVPlay)',
    SupportedMediaTypes: 'Audio,Photo,Video',
    MaxStreamingBitrate: state.settings.maxBitrate,
    MaxStaticBitrate: state.settings.maxBitrate,
    MusicStreamingTranscodingBitrate: 320000,
    DirectPlayProfiles: [
      {
        // Modern containers. MKV itself is supported by AVPlay; the codec
        // lists are the gate: no dts/dca/truehd/mlp here, so those files
        // cannot direct-play into a black screen; Emby must remux/transcode
        // only the incompatible part. HEVC is declared only where Samsung
        // documents it (MKV/MP4/TS family); HEVC in other containers is
        // remuxed by the server instead of failing on the TV.
        Container: 'mkv,mp4,m4v,mov,ts,m2ts,mts,tp,trp',
        Type: 'Video',
        VideoCodec: 'h264,hevc,h265,av1,mpeg4,vc1,mpeg2video,mpeg1video,mjpeg',
        AudioCodec: COMPATIBLE_AUDIO.join(',')
      },
      {
        // Legacy containers/codecs Samsung TVs document (AVI/DivX, WMV/ASF,
        // FLV, VOB/VRO, 3GP, RMVB...). Newer models dropped some of these
        // (WMV/VC-1/WMA from 2025, RMVB from 2026); if AVPlay rejects one,
        // playback automatically retries once as forced HLS transcode, so
        // every format still plays, direct where possible.
        Container: 'avi,divx,mpg,mpeg,vob,vro,flv,f4v,asf,wmv,3gp,3g2,svi,rmvb,rm',
        Type: 'Video',
        VideoCodec: 'h264,mpeg4,mpeg2video,mpeg1video,vc1,wmv3,wmv2,wmv1,mjpeg,h263,flv1,vp6,msmpeg4v3,msmpeg4v2,msmpeg4v1,rv40,rv30,rv20',
        AudioCodec: COMPATIBLE_AUDIO.join(',')
      },
      {
        Container: 'webm,ogv',
        Type: 'Video',
        VideoCodec: 'vp8,vp9,av1',
        AudioCodec: 'opus,vorbis'
      },
      { Container: 'mp3,aac,flac,opus,ogg,oga,wav,m4a,m4b,wma', Type: 'Audio',
        AudioCodec: 'mp3,aac,flac,opus,vorbis,alac,wma,wmav2,wmav1,mp2,pcm_s16le,pcm_s24le' }
    ],
    TranscodingProfiles: [
      {
        // Codec order picks the encode target when the server must
        // re-encode (copying works for any listed codec). H.264 first:
        // this profile targets a phone-hosted Emby server, where software
        // HEVC encoding cannot run in real time, while HEVC sources still
        // stream-copy untouched when only audio/container needs fixing.
        Container: 'ts', Type: 'Video', Protocol: 'hls', Context: 'Streaming',
        VideoCodec: forceH264Transcode ? 'h264' : 'h264,hevc', AudioCodec: 'aac,ac3,eac3',
        MaxAudioChannels: '6', MinSegments: 1, SegmentLength: 6,
        BreakOnNonKeyFrames: true
      },
      {
        Container: 'mp4', Type: 'Video', Protocol: 'http', Context: 'Streaming',
        VideoCodec: 'h264', AudioCodec: 'aac,ac3', MaxAudioChannels: '6'
      },
      {
        // Unsupported music formats (APE, DSF/DFF, AIFF, DTS audio files...)
        // transcode to AAC instead of failing.
        Container: 'ts', Type: 'Audio', Protocol: 'hls', Context: 'Streaming',
        AudioCodec: 'aac', MaxAudioChannels: '2'
      },
      {
        Container: 'mp3', Type: 'Audio', Protocol: 'http', Context: 'Streaming',
        AudioCodec: 'mp3', MaxAudioChannels: '2'
      }
    ],
    CodecProfiles: [
      {
        Type: 'Video', Codec: 'h264',
        Conditions: [
          { Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '10', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'Width', Value: '4096', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'Height', Value: '2160', IsRequired: false }
        ]
      },
      {
        Type: 'Video', Codec: 'hevc',
        Conditions: [
          { Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '10', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'Width', Value: '4096', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'Height', Value: '2160', IsRequired: false }
        ]
      },
      {
        Type: 'Video', Codec: 'av1,vp9',
        Conditions: [
          { Condition: 'LessThanEqual', Property: 'Width', Value: '4096', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'Height', Value: '2160', IsRequired: false }
        ]
      },
      {
        // Legacy codecs are only documented up to Full HD on Samsung TVs;
        // anything larger goes through server transcoding.
        Type: 'Video', Codec: 'mpeg4,mpeg2video,mpeg1video,vc1,wmv3,wmv2,wmv1,mjpeg,h263,flv1,vp6,rv40,rv30',
        Conditions: [
          { Condition: 'LessThanEqual', Property: 'Width', Value: '1920', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'Height', Value: '1080', IsRequired: false }
        ]
      },
      {
        Type: 'Audio',
        Conditions: [
          { Condition: 'LessThanEqual', Property: 'AudioChannels', Value: '6', IsRequired: false }
        ]
      }
    ],
    SubtitleProfiles: [
      { Format: 'vtt', Method: 'External' },
      { Format: 'webvtt', Method: 'External' },
      { Format: 'srt', Method: 'External' },
      { Format: 'subrip', Method: 'External' },
      { Format: 'ass', Method: 'External' },
      { Format: 'ssa', Method: 'External' },
      { Format: 'mov_text', Method: 'External' },
      { Format: 'ttxt', Method: 'External' },
      { Format: 'smi', Method: 'External' },
      { Format: 'sami', Method: 'External' },
      { Format: 'sub', Method: 'External' },
      { Format: 'microdvd', Method: 'External' },
      { Format: 'text', Method: 'External' },
      // Image subtitles cannot be rendered as text; burn-in is the only
      // reliable route, and selecting one therefore forces transcoding.
      { Format: 'pgssub', Method: 'Encode' },
      { Format: 'pgs', Method: 'Encode' },
      { Format: 'hdmv_pgs_subtitle', Method: 'Encode' },
      { Format: 'dvdsub', Method: 'Encode' },
      { Format: 'vobsub', Method: 'Encode' },
      { Format: 'dvb_subtitle', Method: 'Encode' },
      { Format: 'xsub', Method: 'Encode' }
    ]
  };
}
function streamsOf(source, type) {
  return ((source && source.MediaStreams) || []).filter(function (s) { return lower(s.Type) === type; });
}
function chooseAudio(source) {
  var audios = streamsOf(source, 'audio');
  if (!audios.length) return null;
  var i, s;
  // Prefer a track the TV can decode, even if DTS/TrueHD is the default.
  for (i = 0; i < audios.length; i++) {
    s = audios[i];
    if (s.IsDefault && contains(COMPATIBLE_AUDIO, s.Codec) && (s.Channels || 2) <= 6) return s.Index;
  }
  var ranked = audios.slice().sort(function (a, b) {
    function score(x) {
      var idx = COMPATIBLE_AUDIO.indexOf(lower(x.Codec));
      var v = idx >= 0 ? 100 - idx : 0;
      if (x.IsDefault) v += 10;
      if (/chi|zho|中文|国语|普通话/i.test((x.Language || '') + ' ' + (x.DisplayTitle || ''))) v += 5;
      return v;
    }
    return score(b) - score(a);
  });
  return ranked[0].Index;
}
function chooseSubtitle(source) {
  var subs = streamsOf(source, 'subtitle');
  var i, s;
  for (i = 0; i < subs.length; i++) {
    s = subs[i];
    if (contains(TEXT_SUBTITLES, s.Codec) && /chi|zho|中文|简体|繁体/i.test((s.Language || '') + ' ' + (s.DisplayTitle || ''))) return s.Index;
  }
  for (i = 0; i < subs.length; i++) {
    if (subs[i].IsDefault && contains(TEXT_SUBTITLES, subs[i].Codec)) return subs[i].Index;
  }
  return -1;
}
function streamLabel(s) {
  if (!s) return '无';
  return (s.DisplayTitle || ((s.Language || '') + ' ' + (s.Codec || ''))) +
    (s.Channels ? ' · ' + s.Channels + 'ch' : '') +
    (s.Width ? ' · ' + s.Width + '×' + s.Height : '');
}


/* ---------------- Multi-user accounts ----------------
 * Saved accounts: [{server,userId,userName,username,token,lastUsed}].
 * Passwords are never stored. Switching reuses the saved token; an
 * expired token drops back to the picker with the form prefilled.
 * Settings (bitrate/subtitles/...) are kept per account. */
function accountKeyOf(a) { return a.server + '|' + a.userId; }
function loadAccounts() {
  var list = [];
  try { list = JSON.parse(load('accounts') || '[]') || []; } catch (e) { list = []; }
  if (!list.length && load('server') && load('token') && load('userId')) {
    // Migrate the pre-0.4.0 single saved login.
    list = [{ server: load('server'), userId: load('userId'), userName: load('userName') || '',
      username: load('username') || '', token: load('token'), lastUsed: Date.now() }];
  }
  state.accounts = list.filter(function (a) { return a && a.server && a.userId; });
  state.accountKey = load('activeAccount') || '';
  saveAccounts();
  return state.accounts;
}
function loadHosts() {
  try { state.hosts = JSON.parse(load('hosts') || '[]') || []; }
  catch (e) { state.hosts = []; }
  // Seed from saved accounts so existing hosts appear as cards too.
  state.accounts.forEach(function (a) {
    if (!state.hosts.some(function (h) { return h.server === a.server; })) {
      state.hosts.push({ server: a.server, name: '', lastUsed: a.lastUsed || 0 });
    }
  });
  state.hosts.sort(function (a, b) { return (b.lastUsed || 0) - (a.lastUsed || 0); });
}
function recordHost(server, name) {
  if (!server) return;
  var found = null;
  state.hosts.forEach(function (h) { if (h.server === server) found = h; });
  if (found) { if (name) found.name = name; found.lastUsed = Date.now(); }
  else state.hosts.unshift({ server: server, name: name || '', lastUsed: Date.now() });
  state.hosts.sort(function (a, b) { return (b.lastUsed || 0) - (a.lastUsed || 0); });
  save('hosts', JSON.stringify(state.hosts));
}
function deleteHost(hostIndex) {
  if (state.deleteHostArmed === hostIndex) {
    var removed = state.hosts.splice(hostIndex, 1)[0];
    state.deleteHostArmed = -1;
    save('hosts', JSON.stringify(state.hosts));
    state.accounts = state.accounts.filter(function (a) { return a.server !== removed.server; });
    saveAccounts();
    renderHostCards();
    focusLogin(0);
    setLoginStatus('已删除主机 ' + serverDisplay(removed.server));
  } else {
    state.deleteHostArmed = hostIndex;
    setLoginStatus('再按一次确认删除该主机（其保存账号一并删除）');
  }
}

var hostMenu = null;
function openHostMenu(hostIndex) {
  var h = state.hosts[hostIndex];
  if (!h) return;
  hostMenu = { index: hostIndex, sel: 0, armed: false };
  renderHostMenu();
}
function renderHostMenu() {
  var el = $('host-menu');
  if (!hostMenu) { el.className = 'hidden'; el.innerHTML = ''; return; }
  var h = state.hosts[hostMenu.index];
  var items = ['连接', hostMenu.armed ? '确认删除？' : '删除', '修改'];
  el.className = '';
  el.innerHTML = '<div class="track-title">' + esc(h.name || 'Emby 主机') +
    ' <span class="muted small">' + esc(serverDisplay(h.server)) + '</span></div>' +
    items.map(function (label, i) {
      return '<div class="track-item' + (i === hostMenu.sel ? ' focused' : '') + '">' +
        esc(label) + '</div>';
    }).join('') +
    '<div class="track-hint">↑/↓ 选择　确认执行　返回关闭</div>';
}
function closeHostMenu() { hostMenu = null; renderHostMenu(); }
function applyHostMenu() {
  if (!hostMenu) return;
  var h = state.hosts[hostMenu.index];
  if (!h) { closeHostMenu(); return; }
  var disp = serverDisplay(h.server);
  var m = disp.match(/^([^:\/]+):(\d+)$/);
  if (hostMenu.sel === 0) {
    closeHostMenu();
    $('server').value = m ? m[1] : disp;
    $('port').value = m ? m[2] : '8096';
    connectHost();
  } else if (hostMenu.sel === 1) {
    if (!hostMenu.armed) { hostMenu.armed = true; renderHostMenu(); return; }
    var idx = hostMenu.index;
    closeHostMenu();
    state.deleteHostArmed = idx;
    deleteHost(idx);
  } else {
    closeHostMenu();
    hostFormOpen = true;
    $('host-form').className = '';
    $('server').value = m ? m[1] : disp;
    $('port').value = m ? m[2] : '8096';
    setLoginStatus('修改 IP/端口后按「连接主机」，保存后覆盖该主机');
    focusLogin(state.hosts.length + 1);
  }
}

var hostFormOpen = false;
function showHostForm() {
  hostFormOpen = true;
  $('host-form').className = '';
  $('server').value = '192.168.';
  $('port').value = '8096';
  focusLogin(state.hosts.length + 1);
}
function hideHostForm() {
  hostFormOpen = false;
  var f = $('host-form');
  if (f) f.className = 'hidden';
}
function renderHostCards() {
  var el = $('host-list');
  if (!el) return;
  el.innerHTML = state.hosts.map(function (h, i) {
    return '<div class="host-col"><button class="host-card" data-host="' + i + '">' +
      '<span class="host-icon">▣</span>' +
      '<span class="card-name">' + esc(h.name || 'Emby 主机') + '</span>' +
      '<span class="muted small">' + esc(serverDisplay(h.server)) + '</span></button></div>';
  }).join('') + '<div class="host-col"><button class="host-card add-host" data-addhost="1">' +
    '<span class="host-icon">＋</span><span class="card-name">添加主机</span>' +
    '<span class="muted small">输入 IP 和端口</span></button></div>';
  var nodes = el.querySelectorAll ? el.querySelectorAll('button') : el.children;
  for (var i = 0; i < nodes.length; i++) (function (node) {
    if (node.getAttribute && node.getAttribute('data-addhost') != null) {
      node.onclick = function () { showHostForm(); };
    } else if (node.getAttribute && node.getAttribute('data-host') != null) {
      node.onclick = function () { openHostMenu(+node.getAttribute('data-host')); };
    }
  })(nodes[i]);
}
function saveAccounts() {
  save('accounts', JSON.stringify(state.accounts));
  save('activeAccount', state.accountKey || null);
}
function upsertAccount(a) {
  var key = accountKeyOf(a), found = false;
  state.accounts = state.accounts.map(function (x) {
    if (accountKeyOf(x) === key) { found = true; return a; }
    return x;
  });
  if (!found) state.accounts.push(a);
  state.accounts.sort(function (x, y) { return (y.lastUsed || 0) - (x.lastUsed || 0); });
  saveAccounts();
}
function findAccount(key) {
  for (var i = 0; i < state.accounts.length; i++)
    if (accountKeyOf(state.accounts[i]) === key) return state.accounts[i];
  return null;
}
function applyAccount(a) {
  state.server = a.server; state.token = a.token || '';
  state.userId = a.userId; state.userName = a.userName || a.username || '';
  state.accountKey = accountKeyOf(a);
  a.lastUsed = Date.now();
  state.settings = loadSettings(state.accountKey);
  applySubtitleStyle();
  save('server', state.server); save('token', state.token || null);
  save('userId', state.userId); save('userName', state.userName);
  save('username', a.username || state.userName);
  upsertAccount(a);
}
function closeSocket() {
  if (state.socket) { try { state.socket.close(); } catch (e) {} state.socket = null; }
  if (state.socketRetry) { clearTimeout(state.socketRetry); state.socketRetry = null; }
}
function accountRequiresCredential(a) {
  // Server-side password or PIN (easy password) set -> prompt on every
  // switch into this user. Unknown (migrated account, flags not fetched
  // yet) is treated as requiring input until the server says otherwise.
  if (!a) return false;
  if (a.hasPassword === undefined && a.hasPin === undefined) return true;
  return !!(a.hasPassword || a.hasPin);
}
function recordUserFlags(a, user) {
  if (!user) return;
  a.hasPassword = !!(user.HasConfiguredPassword || user.HasPassword);
  a.hasPin = !!user.HasConfiguredEasyPassword;
  if (user.PrimaryImageTag) a.imageTag = user.PrimaryImageTag;
}
function refreshAccountFlags(a, callback) {
  if (!a.token) { callback(a, null); return; }
  var prevServer = state.server, prevToken = state.token;
  state.server = a.server; state.token = a.token;
  api('GET', '/Users/' + a.userId, null, function (err, user) {
    state.server = prevServer; state.token = prevToken;
    if (!err && user) { recordUserFlags(a, user); upsertAccount(a); }
    callback(a, err);
  });
}
function promptAccountCredential(a) {
  state.pendingAccountKey = accountKeyOf(a);
  state.hostServer = a.server;
  $('server').value = serverDisplay(a.server);
  $('username').value = a.username || a.userName || '';
  $('password').value = '';
  showCredentialScreen(a.userName || a.username, false);
  setLoginStatus('用户 ' + (a.userName || a.username) + ' 设置了密码/PIN，请输入后登录');
}
function switchAccount(key) {
  var a = findAccount(key);
  if (!a) return false;
  if (key === state.accountKey && state.token && state.view !== 'login') {
    showView('browse'); renderGrid();
    return true; // already this user, unlocked
  }
  refreshAccountFlags(a, function (acct, refreshErr) {
    if (accountRequiresCredential(acct)) { promptAccountCredential(acct); return; }
    if (!acct.token || (refreshErr && /HTTP 401/.test(refreshErr.message))) {
      // No password/PIN and no saved token: authenticate silently.
      state.server = acct.server; state.token = '';
      api('POST', '/Users/AuthenticateByName',
        { Username: acct.username || acct.userName, Pw: '' }, function (err, data) {
          if (err || !data) { promptAccountCredential(acct); return; }
          acct.token = data.AccessToken;
          recordUserFlags(acct, data.User);
          closeSocket(); applyAccount(acct); enterBrowse();
        });
      return;
    }
    state.pendingAccountKey = '';
    closeSocket();
    applyAccount(acct);
    enterBrowse();
  });
  return true;
}
function removeAccount(key) {
  var wasActive = key === state.accountKey;
  state.accounts = state.accounts.filter(function (a) { return accountKeyOf(a) !== key; });
  save('settings.' + key, null);
  if (wasActive) {
    closeSocket();
    state.token = ''; state.userId = ''; state.accountKey = '';
    save('token', null); save('userId', null);
  }
  saveAccounts();
  return wasActive;
}
/* ---- Host connect -> account management (like the official client) ----
 * Step 1: enter host IP:port and connect. Step 2: a new screen lists
 * the host's accounts (public users from /Users/Public merged with saved
 * accounts) to switch / add / delete. Password/PIN users get a
 * credential screen; passwordless users enter directly. */
function setLoginMode(mode) {
  state.loginMode = mode;
  var sections = { host: 'host-section', accounts: 'account-section', credential: 'credential-section' };
  for (var k in sections) {
    var el = $(sections[k]);
    if (el) el.className = k === mode ? '' : 'hidden';
  }
  var title = $('login-title');
  if (title) title.innerHTML = mode === 'accounts' ? '账号<span>管理</span>' :
    mode === 'credential' ? (state.credentialManual ? '添加<span>用户</span>' : '输入<span>密码/PIN</span>') :
    'Emby <span>Tizen Lite</span>';
  var hint = $('login-hint');
  if (hint) hint.textContent = mode === 'host'
    ? '主机卡片确认键打开菜单（连接/删除/修改）；点「＋添加主机」输入 IP 和端口，端口默认 8096。'
    : mode === 'accounts'
    ? '遥控器：方向键移动，确认键进入账号，返回键回上一级。'
    : '密码只用于登录，不保存；只保存主机地址和登录令牌。返回键回账号列表。';
  showView('login');
}
function apiPublic(server, path, callback) {
  var xhr = new XMLHttpRequest();
  xhr.open('GET', server + path, true);
  xhr.timeout = 15000;
  xhr.setRequestHeader('X-Emby-Authorization',
    'Emby Client="Emby Tizen Lite", Device="Samsung TV", DeviceId="' + state.deviceId + '", Version="' + VERSION + '"');
  xhr.onreadystatechange = function () {
    if (xhr.readyState !== 4) return;
    var data = null;
    try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch (e) {}
    if (xhr.status >= 200 && xhr.status < 300) callback(null, data);
    else callback(new Error('HTTP ' + xhr.status), data);
  };
  xhr.onerror = function () { callback(new Error('无法连接主机')); };
  xhr.ontimeout = function () { callback(new Error('连接主机超时')); };
  xhr.send();
}
function connectHost() {
  var ip = $('server').value.replace(/^\s+|\s+$/g, '');
  var port = ($('port').value || '8096').replace(/[^0-9]/g, '') || '8096';
  var raw = /^(https?:\/\/|[^\/]+:\d+)/i.test(ip) ? ip : ip + ':' + port;
  var server = normalizeServer(raw);
  if (!server) { setLoginStatus('请填写主机 IP:端口，如 192.168.1.10:8096'); return; }
  setLoginStatus('正在连接主机 ' + serverDisplay(server) + ' …');
  apiPublic(server, '/System/Info/Public', function (err, info) {
    if (err) { setLoginStatus('连接主机失败：' + err.message + '，请检查 IP:端口'); return; }
    state.hostServer = server;
    state.hostName = (info && info.ServerName) || '';
    recordHost(server, state.hostName);
    showAccountManagement(server);
  });
}
function showAccountManagement(server) {
  state.hostServer = server || state.hostServer || state.server;
  state.deleteArmedKey = '';
  setLoginMode('accounts');
  var line = $('host-line');
  if (line) line.textContent = '已连接主机：' + (state.hostName ? state.hostName + ' · ' : '') +
    serverDisplay(state.hostServer);
  setLoginStatus('正在获取账号列表…');
  renderAccountList();
  focusLogin(0);
  apiPublic(state.hostServer, '/Users/Public', function (err, users) {
    state.publicUsers = (!err && users) ? users : [];
    renderAccountList();
    setLoginStatus(err ? '获取账号列表失败，请返回检查主机' : '');
    focusLogin(0);
  });
}
function buildAccountRows() {
  var rows = [], seen = {};
  (state.publicUsers || []).forEach(function (u) {
    var saved = null;
    state.accounts.forEach(function (a) {
      if (a.server === state.hostServer && a.userId === u.Id) saved = a;
    });
    seen[u.Id] = true;
    rows.push({ name: u.Name, userId: u.Id, imageTag: u.PrimaryImageTag || (saved && saved.imageTag) || '',
      token: saved ? saved.token : '', savedKey: saved ? accountKeyOf(saved) : '',
      requires: !!(u.HasPassword || u.HasConfiguredPassword || u.HasConfiguredEasyPassword),
      current: saved && accountKeyOf(saved) === state.accountKey,
      expired: saved && !saved.token });
  });
  // Saved accounts on this host that are not public (hidden users).
  state.accounts.forEach(function (a) {
    if (a.server === state.hostServer && !seen[a.userId]) {
      rows.push({ name: a.userName || a.username, userId: a.userId,
        imageTag: a.imageTag || '', token: a.token || '',
        savedKey: accountKeyOf(a), requires: accountRequiresCredential(a),
        current: accountKeyOf(a) === state.accountKey, expired: !a.token });
    }
  });
  return rows;
}
function renderAccountList() {
  var el = $('account-list');
  if (!el) return;
  state.accountRows = buildAccountRows();
  el.innerHTML = '<div class="card-grid">' + state.accountRows.map(function (r, i) {
    return '<button class="user-card" data-row="' + i + '">' +
      (r.imageTag
        ? '<img class="avatar-img" src="' + esc(state.hostServer + '/Users/' + r.userId +
            '/Images/Primary?tag=' + encodeURIComponent(r.imageTag) +
            (r.token ? '&api_key=' + encodeURIComponent(r.token) : '')) + '">'
        : '<span class="avatar big">' + esc((r.name || '?').charAt(0).toUpperCase()) + '</span>') +
      '<span class="card-name">' + esc(r.name) + '</span>' +
      '<span class="muted small">' + (r.current ? '当前用户' :
        r.requires ? '需密码/PIN' : r.expired ? '已过期' : '直接进入') + '</span></button>';
  }).join('') +
    '<button class="user-card" data-changehost="1"><span class="avatar big">⇄</span>' +
    '<span class="card-name">更换主机</span>' +
    '<span class="muted small">' + esc(serverDisplay(state.hostServer)) + '</span></button></div>';
  var nodes = el.querySelectorAll ? el.querySelectorAll('button') : el.children;
  for (var i = 0; i < nodes.length; i++) (function (node) {
    if (!node.getAttribute) return;
    if (node.getAttribute('data-row') != null) {
      node.onclick = function () { selectAccountRow(state.accountRows[+node.getAttribute('data-row')]); };
    } else if (node.getAttribute('data-adduser') != null) {
      node.onclick = function () { startAddUser(); };
    } else if (node.getAttribute('data-changehost') != null) {
      node.onclick = function () { showHostScreen(); };
    }
  })(nodes[i]);
}
function selectAccountRow(row) {
  if (!row) return;
  if (row.savedKey) { switchAccount(row.savedKey); return; }
  if (row.requires) {
    $('username').value = row.name;
    $('password').value = '';
    showCredentialScreen(row.name, false);
    setLoginStatus('用户 ' + row.name + ' 设置了密码/PIN，请输入后登录');
    return;
  }
  // Passwordless public user: enter directly.
  $('username').value = row.name;
  $('password').value = '';
  login();
}
function showCredentialScreen(name, manual) {
  state.credentialManual = !!manual;
  var t = $('credential-title');
  if (t) t.textContent = manual ? '添加用户' : ('账号：' + name);
  var uRow = $('username-row');
  if (uRow) uRow.className = manual ? '' : 'hidden';
  setLoginMode('credential');
  focusLogin(manual ? 0 : 0);
}
function startAddUser() {
  state.deleteArmedKey = '';
  $('username').value = '';
  $('password').value = '';
  showCredentialScreen('', true);
  setLoginStatus('添加用户：输入用户名和密码后登录（无密码用户密码留空）');
}
function showHostScreen() {
  state.deleteArmedKey = '';
  var disp = serverDisplay(state.hostServer || state.server);
  var m = disp.match(/^([^:\/]+):(\d+)$/);
  $('server').value = m ? m[1] : disp;
  $('port').value = m ? m[2] : '8096';
  hideHostForm();
  renderHostCards();
  setLoginMode('host');
  setLoginStatus('');
  focusLogin(0);
}
function showAccountPicker(status) {
  if (state.server && (state.token || state.hostServer)) {
    showAccountManagement(state.hostServer || state.server);
    if (status) setLoginStatus(status);
  } else {
    showHostScreen();
    if (status) setLoginStatus(status);
  }
}

/* ---------------- Notifications / toasts ----------------
 * Server notifications (NotificationAdded over WebSocket, unread list via
 * REST), remote DisplayMessage commands (e.g. WatchingEye time-limit
 * warnings), server restart notices and playback failures all surface as
 * toasts over any view. Info toasts auto-dismiss; warning/error stay
 * until the user presses OK (or Back). Dismissing a server notification
 * marks it read on the server. */
function showToast(title, text, level, timeoutMs, notificationId, notificationUserId) {
  if (state.settings && state.settings.notifications === false && level !== 'error') return null;
  var toast = { id: makeId(), title: title || '通知', text: text || '',
    level: level || 'info', notificationId: notificationId || null,
    notificationUserId: notificationUserId || null, timer: null };
  // Dedupe identical visible toasts (e.g. repeated LibraryChanged).
  for (var i = 0; i < state.toasts.length; i++) {
    if (state.toasts[i].title === toast.title && state.toasts[i].text === toast.text) return state.toasts[i];
  }
  state.toasts.push(toast);
  if (state.toasts.length > 5) dismissToast(state.toasts[0].id, true);
  var ms = timeoutMs != null ? timeoutMs : (toast.level === 'info' ? 8000 : 0);
  if (ms > 0) toast.timer = setTimeout(function () { dismissToast(toast.id); }, ms);
  renderToasts();
  return toast;
}
function dismissToast(id, silent) {
  var idx = -1;
  for (var i = 0; i < state.toasts.length; i++) if (state.toasts[i].id === id) idx = i;
  if (idx < 0) return false;
  var toast = state.toasts.splice(idx, 1)[0];
  if (toast.timer) clearTimeout(toast.timer);
  if (!silent && toast.notificationId && (toast.notificationUserId || state.userId)) {
    api('POST', '/Notifications/' + (toast.notificationUserId || state.userId) + '/Read',
      { Ids: [toast.notificationId] }, function () {});
  }
  renderToasts();
  return true;
}
function dismissTopToast() {
  if (!state.toasts.length) return false;
  return dismissToast(state.toasts[state.toasts.length - 1].id);
}
function renderToasts() {
  var el = $('toasts');
  if (!el) return;
  el.innerHTML = state.toasts.slice(-3).map(function (t) {
    return '<div class="toast toast-' + t.level + '" data-toast="' + t.id + '">' +
      '<div class="toast-title">' + esc(t.title) + '</div>' +
      (t.text ? '<div class="toast-text">' + esc(t.text) + '</div>' : '') +
      '<div class="toast-hint">按确认键关闭</div></div>';
  }).join('');
  el.className = state.toasts.length ? '' : 'hidden';
  var nodes = el.children || [];
  for (var i = 0; i < nodes.length; i++) (function (node) {
    if (node.getAttribute && node.getAttribute('data-toast')) {
      node.onclick = function () { dismissToast(node.getAttribute('data-toast')); };
    }
  })(nodes[i]);
}
function notificationLevel(level) {
  var l = lower(level || '');
  if (l.indexOf('error') >= 0 || l === '2') return 'error';
  if (l.indexOf('warn') >= 0 || l === '1') return 'warning';
  return 'info';
}
function showServerNotification(n) {
  if (!n || (n.Id && state.seenNotifications[n.Id])) return;
  if (state.settings && state.settings.notifications === false) return;
  if (n.Id) state.seenNotifications[n.Id] = true;
  // Wait for the remote OK key at every level: auto-dismissing would
  // also mark the notification read on the server unseen.
  showToast(n.Name || '服务器通知', n.Description || '',
    notificationLevel(n.Level), 0, n.Id || null, n.UserId || state.userId);
}
function fetchNotifications() {
  if (!state.userId || !state.token) return;
  if (state.settings && state.settings.notifications === false) return;
  api('GET', '/Notifications/' + state.userId + '?IsRead=false&Limit=10', null, function (err, data) {
    if (err || !data) return;
    var list = data.Notifications || data.Items || [];
    // Oldest first so the newest ends up on top.
    list.slice().reverse().forEach(showServerNotification);
  });
}
function showDiagnostics() {
  var d = $('diagnostics');
  d.className = '';
  if (state.diagTimer) clearTimeout(state.diagTimer);
  state.diagTimer = setTimeout(function () { d.className = 'hidden'; }, 6000);
}
function playbackFail(message) {
  $('player-status').textContent = message + '。按确认键关闭提醒，再按返回键退出，信息键看诊断。';
  showToast('无法播放', message, 'error', 0);
}

/* ---------------- Login & browsing ---------------- */
function setLoginStatus(t) { $('login-status').textContent = t || ''; }
function login() {
  state.server = state.hostServer || normalizeServer($('server').value);
  var user = $('username').value.replace(/^\s+|\s+$/g, '');
  var pass = $('password').value;
  if (!state.server || !user) { setLoginStatus('请填写用户名'); return; }
  setLoginStatus('正在登录…');
  state.token = '';
  api('POST', '/Users/AuthenticateByName', { Username: user, Pw: pass }, function (err, data) {
    if (err) { setLoginStatus('登录失败：' + err.message); return; }
    $('password').value = '';
    var acct = { server: state.server, userId: data.User.Id,
      userName: data.User.Name || user, username: user,
      token: data.AccessToken, lastUsed: Date.now() };
    recordUserFlags(acct, data.User);
    state.pendingAccountKey = '';
    applyAccount(acct);
    enterBrowse();
  });
}
function logout() {
  // Connected host -> account management screen; session stays valid
  // until another account is chosen, Back returns to browsing.
  state.hostServer = state.server;
  $('username').value = '';
  $('password').value = '';
  showAccountManagement(state.server);
}
function enterBrowse() {
  showView('browse');
  $('user-line').textContent = state.userName + '\n' + state.server;
  state.browseStack = [];
  loadMenu();
}
var ITEM_FIELDS = 'Fields=Overview,MediaSources,MediaStreams,ProductionYear,RunTimeTicks,Genres,People,Studios,Chapters,DateCreated,CommunityRating,OfficialRating&EnableUserData=true&ImageTypeLimit=1';
function loadMenu() {
  $('content-status').textContent = '正在加载媒体库…';
  api('GET', '/Users/' + state.userId + '/Views', null, function (err, data) {
    if (err) {
      if (/HTTP 401/.test(err.message)) {
        var cur = findAccount(state.accountKey);
        if (cur) { cur.token = ''; saveAccounts(); }
        state.token = ''; save('token', null);
        showAccountPicker('登录已过期，请选择用户或重新登录');
        return;
      }
      $('content-status').textContent = '加载失败：' + err.message; return;
    }
    state.libraries = data.Items || [];
    state.menu = [
      { Id: '__home', Name: '首页', Kind: 'home' },
      { Id: '__search', Name: '搜索', Kind: 'search' },
      { Id: '__mymedia', Name: '我的媒体', Kind: 'mymedia' },
      { Id: '__resume', Name: '继续观看', Kind: 'resume' },
      { Id: '__nextup', Name: '下一集', Kind: 'nextup' },
      { Id: '__latest', Name: '最新添加', Kind: 'latest' },
      { Id: '__suggestions', Name: '为你推荐', Kind: 'suggestions' },
      { Id: '__favorites', Name: '收藏', Kind: 'favorites' },
      { Id: '__playlists', Name: '播放列表', Kind: 'playlists' },
      { Id: '__collections', Name: '合集', Kind: 'collections' },
      { Id: '__genres', Name: '类型', Kind: 'genres' },
      { Id: '__studios', Name: '工作室', Kind: 'studios' },
      { Id: '__people', Name: '人物', Kind: 'people' },
      { Id: '__livetv', Name: '直播电视', Kind: 'livetv' },
      { Id: '__guide', Name: '节目单', Kind: 'guide' },
      { Id: '__recordings', Name: '录制', Kind: 'recordings' },
      { Id: '__timers', Name: '录制计划', Kind: 'timers' }
    ].concat(state.libraries.map(function (v) {
      return { Id: v.Id, Name: v.Name, Kind: 'library', CollectionType: v.CollectionType };
    })).concat([
      { Id: '__settings', Name: '设置', Kind: 'settings' },
      { Id: '__logout', Name: '用户管理', Kind: 'logout' }
    ]);
    state.menuIndex = 0;
    renderMenu();
    openMenuItem(state.menu[0], true);
    announceCapabilities();
    connectSocket();
    fetchNotifications();
  });
}
function menuIcon(m) {
  var icons = { home:'⌂', search:'⌕', mymedia:'▦', resume:'▶', nextup:'⏵',
    latest:'✦', suggestions:'♥', favorites:'★', playlists:'☰', collections:'▤',
    genres:'♪', studios:'⬢', people:'☺', livetv:'▣', guide:'☰', recordings:'●',
    timers:'◷', settings:'⚙', logout:'☺', library:'▦' };
  var byType = { movies:'🎬', tvshows:'▣', music:'♪', photos:'▧', homevideos:'▶',
    playlists:'☰', boxsets:'▤', livetv:'▣', books:'▤' };
  if (m.Kind === 'library' && byType[lower(m.CollectionType || '')]) return byType[lower(m.CollectionType || '')];
  return icons[m.Kind] || '▸';
}
function renderMenu() {
  var start = Math.max(0, Math.min(state.menuIndex - 5, Math.max(0, state.menu.length - 11)));
  var visible = state.menu.slice(start, start + 11);
  $('menu').innerHTML = visible.map(function (m, vi) {
    var i = start + vi;
    var cls = 'menu-item' + (i === state.menuIndex ? ' active' : '') +
      (state.focusArea === 'menu' && i === state.menuIndex ? ' focused' : '');
    return '<div class="' + cls + '" data-menu="' + i + '"><span class="menu-icon">' +
        menuIcon(m) + '</span><span>' + esc(m.Name) + '</span></div>';
  }).join('');
  var nodes = $('menu').children;
  for (var i = 0; i < nodes.length; i++) (function (node) {
    node.onclick = function () {
      state.menuIndex = +node.getAttribute('data-menu');
      state.focusArea = 'menu';
      openMenuItem(state.menu[state.menuIndex]);
    };
  })(nodes[i]);
  renderToolbar();
}
function sortLabel() {
  return ({SortName:'名称', DateCreated:'添加时间', ProductionYear:'年份',
    CommunityRating:'评分', PremiereDate:'首播日期', Random:'随机'})[state.sortBy] || state.sortBy;
}
function filterLabel() {
  return ({all:'全部', unwatched:'未看', watched:'已看', favorite:'收藏', resumable:'可继续'})[state.filter];
}
function renderToolbar() {
  if (!$('tool-sort')) return;
  $('tool-sort').textContent = '排序：' + sortLabel() + (state.sortOrder === 'Descending' ? ' ↓' : ' ↑');
  $('tool-filter').textContent = '筛选：' + filterLabel();
  var els = [$('tool-search'), $('tool-sort'), $('tool-filter'), $('tool-refresh')];
  els.forEach(function (el, i) {
    el.className = state.focusArea === 'toolbar' && i === state.toolbarIndex ? 'focused' : '';
  });
}
function genericItemsPath(opts) {
  opts = opts || {};
  var q = [];
  if (opts.parentId) q.push('ParentId=' + encodeURIComponent(opts.parentId));
  if (opts.recursive) q.push('Recursive=true');
  if (opts.includeTypes) q.push('IncludeItemTypes=' + encodeURIComponent(opts.includeTypes));
  if (opts.searchTerm) q.push('SearchTerm=' + encodeURIComponent(opts.searchTerm));
  if (opts.genreId) q.push('GenreIds=' + encodeURIComponent(opts.genreId));
  if (opts.studioId) q.push('StudioIds=' + encodeURIComponent(opts.studioId));
  if (opts.personId) q.push('PersonIds=' + encodeURIComponent(opts.personId));
  if (opts.albumArtistId) q.push('AlbumArtistIds=' + encodeURIComponent(opts.albumArtistId));
  if (opts.artistId) q.push('ArtistIds=' + encodeURIComponent(opts.artistId));
  var filters = [];
  if (opts.filters) filters.push(opts.filters);
  if (state.filter === 'unwatched') filters.push('IsUnplayed');
  if (state.filter === 'watched') filters.push('IsPlayed');
  if (state.filter === 'favorite') filters.push('IsFavorite');
  if (state.filter === 'resumable') filters.push('IsResumable');
  if (filters.length) q.push('Filters=' + encodeURIComponent(filters.join(',')));
  q.push('SortBy=' + encodeURIComponent(opts.sortBy || state.sortBy));
  q.push('SortOrder=' + encodeURIComponent(state.sortOrder));
  q.push('Limit=' + (opts.limit || 300));
  q.push(ITEM_FIELDS);
  return '/Users/' + state.userId + '/Items?' + q.join('&');
}
function loadQuery(title, path, meta, keepFocus) {
  state.currentTitle = title;
  state.currentQuery = meta || { title: title, path: path };
  loadItems(path, title, keepFocus);
}
function reloadCurrentQuery() {
  var q = state.currentQuery;
  if (!q) return;
  if (q.generic) loadQuery(q.title, genericItemsPath(q.generic), q);
  else if (q.menu) openMenuItem(q.menu);
  else loadQuery(q.title, q.path, q);
}
function openMenuItem(m, keepFocus) {
  if (!m) return;
  if (m.Kind === 'logout') { logout(); return; }
  if (m.Kind === 'settings') { openSettings(); return; }
  state.browseStack = [];
  var generic = null, path = null;
  switch (m.Kind) {
    case 'home': loadHome(keepFocus); return;
    case 'search':
      openSearchPopup();
      return;
    case 'mymedia':
      state.currentTitle = '我的媒体';
      state.currentQuery = { title: '我的媒体', menu: m };
      state.items = state.libraries.map(function (v) {
        return { Id:v.Id, Name:v.Name, Type:'LibraryView', CollectionType:v.CollectionType, ImageTags:v.ImageTags };
      });
      state.gridIndex = 0;
      if (!keepFocus) state.focusArea = 'grid';
      $('content-title').textContent = '我的媒体';
      $('content-status').textContent = state.items.length + ' 个媒体库';
      renderGrid();
      return;
    case 'resume':
      path = '/Users/' + state.userId + '/Items/Resume?Limit=60&MediaTypes=Video&' + ITEM_FIELDS; break;
    case 'nextup':
      path = '/Shows/NextUp?UserId=' + state.userId + '&Limit=60&' + ITEM_FIELDS; break;
    case 'latest':
      path = '/Users/' + state.userId + '/Items/Latest?Limit=60&' + ITEM_FIELDS; break;
    case 'suggestions':
      generic = { recursive:true, includeTypes:'Movie,Series', sortBy:'IsFavoriteOrLiked,Random', limit:60 }; break;
    case 'favorites':
      generic = { recursive:true, filters:'IsFavorite',
        includeTypes:'Movie,Series,Episode,MusicAlbum,Audio,BoxSet,Playlist' }; break;
    case 'playlists':
      generic = { recursive:true, includeTypes:'Playlist' }; break;
    case 'collections':
      generic = { recursive:true, includeTypes:'BoxSet' }; break;
    case 'genres':
      path = '/Genres?UserId=' + state.userId + '&SortBy=SortName&' + ITEM_FIELDS; break;
    case 'studios':
      path = '/Studios?UserId=' + state.userId + '&SortBy=SortName&' + ITEM_FIELDS; break;
    case 'people':
      path = '/Persons?UserId=' + state.userId + '&SortBy=SortName&Limit=300&' + ITEM_FIELDS; break;
    case 'livetv':
      path = '/LiveTv/Channels?UserId=' + state.userId + '&Fields=CurrentProgram,Overview&EnableUserData=true&ImageTypeLimit=1'; break;
    case 'guide': {
      var now = new Date(), later = new Date(now.getTime() + 6 * 3600000);
      path = '/LiveTv/Programs?UserId=' + state.userId +
        '&MinEndDate=' + encodeURIComponent(now.toISOString()) +
        '&MaxStartDate=' + encodeURIComponent(later.toISOString()) +
        '&SortBy=StartDate&Limit=300&Fields=Overview&EnableUserData=true&ImageTypeLimit=1';
      break;
    }
    case 'recordings':
      path = '/LiveTv/Recordings?UserId=' + state.userId + '&' + ITEM_FIELDS; break;
    case 'timers':
      path = '/LiveTv/Timers?UserId=' + state.userId; break;
    case 'library':
      openLibrary(m); return;
    default:
      generic = { parentId: m.Id };
  }
  if (generic) loadQuery(m.Name, genericItemsPath(generic), { title:m.Name, generic:generic, menu:m }, keepFocus);
  else loadQuery(m.Name, path, { title:m.Name, path:path, menu:m }, keepFocus);
}
function libraryCategory(v) {
  var map = { movies:'电影', tvshows:'剧集', music:'音乐', photos:'照片',
    homevideos:'家庭视频', boxsets:'合集', playlists:'播放列表',
    livetv:'直播电视', books:'图书', mixed:'媒体库' };
  return map[lower(v.CollectionType || '')] || '媒体库';
}
function loadHome(keepFocus) {
  state.currentTitle = '首页';
  state.currentQuery = { title:'首页', menu: state.menu[0] };
  $('content-title').textContent = '首页';
  var order = ['movies','tvshows','music','photos','homevideos','boxsets','playlists','livetv','books'];
  var libs = (state.libraries || []).slice().sort(function (a, b) {
    var ia = order.indexOf(lower(a.CollectionType || ''));
    var ib = order.indexOf(lower(b.CollectionType || ''));
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  state.items = libs.map(function (v) {
    return { Id:v.Id, Name:v.Name, Type:'LibraryView', CollectionType:v.CollectionType,
      ImageTags:v.ImageTags, _section: libraryCategory(v) };
  });
  state.gridIndex = 0;
  if (!keepFocus) state.focusArea = 'grid';
  $('content-status').textContent = state.items.length
    ? '该用户的媒体库文件夹（按类别展示）' : '该用户暂无媒体库';
  renderGrid();
}
function openLibrary(m) {
  var type = lower(m.CollectionType);
  if (type === 'music') {
    state.currentTitle = m.Name;
    state.currentQuery = { title:m.Name, menu:m };
    state.items = [
      { Id:m.Id, Name:'专辑', Type:'MusicSection', Section:'albums', LibraryId:m.Id },
      { Id:m.Id, Name:'艺术家', Type:'MusicSection', Section:'artists', LibraryId:m.Id },
      { Id:m.Id, Name:'歌曲', Type:'MusicSection', Section:'songs', LibraryId:m.Id },
      { Id:m.Id, Name:'播放列表', Type:'MusicSection', Section:'playlists', LibraryId:m.Id }
    ];
    state.gridIndex = 0; state.focusArea = 'grid';
    $('content-title').textContent = m.Name;
    $('content-status').textContent = '音乐';
    renderGrid();
    return;
  }
  if (type === 'livetv') { openMenuItem({ Name:m.Name, Kind:'livetv' }); return; }
  if (type === 'playlists') {
    var g1 = { parentId:m.Id, recursive:true, includeTypes:'Playlist' };
    loadQuery(m.Name, genericItemsPath(g1), { title:m.Name, generic:g1, menu:m }); return;
  }
  if (type === 'boxsets' || type === 'collections') {
    var g2 = { parentId:m.Id, recursive:true, includeTypes:'BoxSet' };
    loadQuery(m.Name, genericItemsPath(g2), { title:m.Name, generic:g2, menu:m }); return;
  }
  if (type === 'photos' || type === 'homevideos') {
    var g3 = { parentId:m.Id, recursive:true,
      includeTypes: type === 'photos' ? 'Photo,Folder' : 'Video,Movie,Folder' };
    loadQuery(m.Name, genericItemsPath(g3), { title:m.Name, generic:g3, menu:m }); return;
  }
  var inc = type === 'tvshows' ? 'Series' : type === 'movies' ? 'Movie' :
    'Movie,Series,Video,MusicVideo';
  var g = { parentId:m.Id, recursive:true, includeTypes:inc };
  loadQuery(m.Name, genericItemsPath(g), { title:m.Name, generic:g, menu:m });
}
function openSearchPopup() {
  state.searchOpen = true;
  $('search-overlay').className = '';
  setTimeout(function () { if ($('search-input').focus) $('search-input').focus(); }, 50);
}
function closeSearchPopup() {
  state.searchOpen = false;
  $('search-overlay').className = 'hidden';
  if ($('search-input').blur) $('search-input').blur();
}
function doSearch() {
  closeSearchPopup();
  state.searchTerm = $('search-input').value.replace(/^\s+|\s+$/g, '');
  if (!state.searchTerm) { $('content-status').textContent = '请输入搜索关键词'; return; }
  var g = { recursive:true, searchTerm:state.searchTerm,
    includeTypes:'Movie,Series,Episode,MusicAlbum,MusicArtist,Audio,BoxSet,Playlist,Person,Photo' };
  loadQuery('搜索：' + state.searchTerm, genericItemsPath(g), { title:'搜索：' + state.searchTerm, generic:g });
}
function runToolbarAction() {
  if (state.toolbarIndex === 0) openSearchPopup();
  else if (state.toolbarIndex === 1) {
    var sorts = ['SortName','DateCreated','ProductionYear','CommunityRating','PremiereDate','Random'];
    var next = sorts[(sorts.indexOf(state.sortBy) + 1) % sorts.length];
    if (next === 'SortName' && state.sortBy !== 'SortName') state.sortOrder = 'Ascending';
    else if (next === state.sortBy) state.sortOrder = state.sortOrder === 'Ascending' ? 'Descending' : 'Ascending';
    state.sortBy = next;
    renderToolbar(); reloadCurrentQuery();
  } else if (state.toolbarIndex === 2) {
    var filters = ['all','unwatched','watched','favorite','resumable'];
    state.filter = filters[(filters.indexOf(state.filter) + 1) % filters.length];
    renderToolbar(); reloadCurrentQuery();
  } else reloadCurrentQuery();
}
function loadItems(path, title, keepFocus) {
  $('content-title').textContent = title;
  $('content-status').textContent = '加载中…';
  api('GET', path, null, function (err, data) {
    if (err) {
      $('content-status').textContent = '加载失败：' + err.message +
        (/LiveTv/.test(path) ? '（直播电视/录制可能需要 Emby Premiere 且服务器已配置调谐器）' : '');
      state.items = []; renderGrid(); return;
    }
    state.items = Array.isArray(data) ? data : (data.Items || []);
    // Timers are not library items; normalise for the grid/detail flow.
    state.items.forEach(function (item) {
      if (item.ProgramInfo && !item.Name) item.Name = item.ProgramInfo.Name;
      if (item.ChannelId && item.StartDate && !item.Type) item.Type = 'Timer';
    });
    state.gridIndex = 0;
    if (!keepFocus) state.focusArea = 'grid';
    $('content-status').textContent = state.items.length ? state.items.length + ' 项' : '这里还没有内容';
    renderGrid();
  });
}
function itemSubtitle(item) {
  if (item._section) return item._section;
  if (item.Type === 'Episode') return (item.SeriesName || '') + ' S' + (item.ParentIndexNumber || '?') + 'E' + (item.IndexNumber || '?');
  if (item.Type === 'Audio') return (item.AlbumArtist || (item.Artists || []).join(', ') || item.Album || '歌曲');
  if (item.Type === 'MusicAlbum') return item.AlbumArtist || '专辑';
  if (item.Type === 'TvChannel') {
    return (item.Number ? item.Number + ' · ' : '') +
      (item.CurrentProgram ? item.CurrentProgram.Name : '直播频道');
  }
  if (item.Type === 'Program') {
    return (item.ChannelName || '') + ' · ' + (item.StartDate ? new Date(item.StartDate).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : '');
  }
  if (item.Type === 'Timer') return (item.ChannelName || '') + ' · ' + (item.StartDate ? new Date(item.StartDate).toLocaleString() : '录制计划');
  return [item.ProductionYear, item.Type, item.CommunityRating ? '★ ' + item.CommunityRating : '']
    .filter(Boolean).join(' · ');
}
function renderGrid() {
  renderMenu();
  $('grid').innerHTML = state.items.map(function (item, i) {
    var img = imageUrl(item, 'Primary', 420) || imageUrl(item, 'Thumb', 420);
    var pct = 0;
    if (item.UserData && item.RunTimeTicks && item.UserData.PlaybackPositionTicks) {
      pct = Math.min(100, item.UserData.PlaybackPositionTicks * 100 / item.RunTimeTicks);
    }
    var badges = '';
    if (item.UserData && item.UserData.IsFavorite) badges += '<span class="badge fav">♥ 收藏</span>';
    if (item.UserData && item.UserData.Played) badges += '<span class="badge">已看</span>';
    if (item.UserData && item.UserData.UnplayedItemCount) badges += '<span class="badge">' + item.UserData.UnplayedItemCount + ' 未看</span>';
    return '<div class="card' + (state.focusArea === 'grid' && i === state.gridIndex ? ' focused' : '') + '" data-item="' + i + '">' +
      (img ? '<img src="' + esc(img) + '">' : '<img alt="">') +
      '<div class="title">' + esc(item.Name || '未命名') + '</div>' +
      '<div class="sub">' + badges + esc(itemSubtitle(item)) + '</div>' +
      (pct > 1 ? '<div class="progress-mini"><i style="width:' + pct + '%"></i></div>' : '') +
      '</div>';
  }).join('');
  var nodes = $('grid').children;
  for (var i = 0; i < nodes.length; i++) (function (idx) {
    nodes[idx].onclick = function () { state.gridIndex = idx; state.focusArea = 'grid'; activateItem(state.items[idx]); };
  })(i);
  var focused = nodes[state.gridIndex];
  if (focused && focused.scrollIntoView) focused.scrollIntoView({ block: 'nearest' });
}
function pushBrowse(title, generic, path) {
  state.browseStack.push({ title: state.currentTitle, items: state.items,
    gridIndex: state.gridIndex, query: state.currentQuery });
  if (generic) loadQuery(title, genericItemsPath(generic), { title:title, generic:generic });
  else loadQuery(title, path, { title:title, path:path });
}
function activateItem(item) {
  if (!item) return;
  var type = item.Type;
  if (type === 'LibraryView') { openLibrary(item); return; }
  if (type === 'MusicSection') {
    state.browseStack.push({ title: state.currentTitle, items: state.items, gridIndex: state.gridIndex, query: state.currentQuery });
    if (item.Section === 'artists') {
      loadQuery('艺术家', '/Artists/AlbumArtists?ParentId=' + item.LibraryId + '&UserId=' + state.userId +
        '&Recursive=true&SortBy=SortName&' + ITEM_FIELDS, { title:'艺术家' });
    } else {
      var inc = item.Section === 'albums' ? 'MusicAlbum' : item.Section === 'songs' ? 'Audio' : 'Playlist';
      var g = { parentId:item.LibraryId, recursive:true, includeTypes:inc };
      loadQuery(item.Name, genericItemsPath(g), { title:item.Name, generic:g });
    }
    return;
  }
  if (type === 'Series') {
    pushBrowse(item.Name, null, '/Shows/' + item.Id + '/Seasons?UserId=' + state.userId + '&' + ITEM_FIELDS);
  } else if (type === 'Season') {
    pushBrowse(item.Name, null, '/Shows/' + item.SeriesId + '/Episodes?SeasonId=' + item.Id +
      '&UserId=' + state.userId + '&' + ITEM_FIELDS);
  } else if (type === 'MusicArtist') {
    pushBrowse(item.Name, { albumArtistId:item.Id, recursive:true, includeTypes:'MusicAlbum' });
  } else if (type === 'MusicAlbum') {
    pushBrowse(item.Name, { parentId:item.Id, recursive:true, includeTypes:'Audio' });
  } else if (type === 'BoxSet' || item.IsFolder) {
    pushBrowse(item.Name, { parentId:item.Id, recursive:true,
      includeTypes:'Movie,Series,Video,MusicVideo' });
  } else if (type === 'Playlist') {
    pushBrowse(item.Name, null, '/Playlists/' + item.Id + '/Items?UserId=' + state.userId + '&' + ITEM_FIELDS);
  } else if (type === 'Genre') {
    pushBrowse(item.Name, { genreId:item.Id, recursive:true, includeTypes:'Movie,Series,MusicAlbum' });
  } else if (type === 'Studio') {
    pushBrowse(item.Name, { studioId:item.Id, recursive:true, includeTypes:'Movie,Series' });
  } else if (type === 'Person') {
    pushBrowse(item.Name, { personId:item.Id, recursive:true, includeTypes:'Movie,Series,Episode' });
  } else if (type === 'Photo') {
    openPhoto(item);
  } else if (type === 'Audio') {
    var songs = state.items.filter(function (x) { return x.Type === 'Audio'; });
    playQueue(songs.length ? songs : [item], Math.max(0, songs.indexOf(item)), false);
  } else {
    openDetail(item);
  }
}
function browseBack() {
  var prev = state.browseStack.pop();
  if (!prev) {
    if (state.currentTitle !== '首页') { openMenuItem(state.menu[0]); return true; }
    logout(); // back to account selection for this host
    return true;
  }
  state.currentTitle = prev.title;
  state.items = prev.items;
  state.gridIndex = prev.gridIndex || 0;
  state.currentQuery = prev.query;
  state.focusArea = 'grid';
  $('content-title').textContent = prev.title;
  $('content-status').textContent = state.items.length + ' 项';
  renderGrid();
  return true;
}

/* ---------------- Detail ---------------- */
function openDetail(item) {
  state.detailItem = item;
  state.detailPicker = null;
  state.detailIndex = 0;
  state.sourceIndex = 0;
  state.chapterIndex = 0;
  state.playMode = state.settings.playMode;
  showView('detail');
  $('detail-status').textContent = '正在加载详情…';
  renderDetailShell(item);
  // Fetch the full item: cast, genres, chapters, versions, ratings.
  if (item.Id && item.Type !== 'Timer') {
    api('GET', '/Users/' + state.userId + '/Items/' + item.Id + '?' + ITEM_FIELDS, null, function (err, full) {
      if (!err && full && state.detailItem && state.detailItem.Id === item.Id) {
        // Preserve live-TV fields the generic item endpoint may omit.
        if (item.CurrentProgram) full.CurrentProgram = item.CurrentProgram;
        if (item.ChannelId) full.ChannelId = item.ChannelId;
        if (item.ChannelName) full.ChannelName = item.ChannelName;
        if (item.StartDate) full.StartDate = item.StartDate;
        if (item.EndDate) full.EndDate = item.EndDate;
        state.detailItem = full;
      }
      setupDetailSource();
      renderDetailShell(state.detailItem);
      renderDetail();
      $('detail-status').textContent = '';
    });
  } else {
    setupDetailSource();
    renderDetail();
    $('detail-status').textContent = '';
  }
}
function setupDetailSource() {
  var sources = (state.detailItem && state.detailItem.MediaSources) || [];
  state.detailSource = sources[state.sourceIndex] || sources[0] || null;
  state.audioIndex = state.detailSource ? chooseAudio(state.detailSource) : null;
  state.subtitleIndex = state.detailSource ? chooseSubtitle(state.detailSource) : -1;
}
function renderDetailShell(item) {
  $('detail-title').textContent = item.Name || '';
  var meta = [item.ProductionYear, item.Type,
    item.RunTimeTicks ? fmtTime(item.RunTimeTicks / 10000) : '',
    item.CommunityRating ? '★ ' + item.CommunityRating : '',
    item.OfficialRating || '',
    (item.Genres || []).join(' / ')].filter(Boolean).join(' · ');
  if (item.Type === 'Episode') meta = (item.SeriesName || '') + ' S' + (item.ParentIndexNumber || '?') +
    'E' + (item.IndexNumber || '?') + ' · ' + meta;
  if (item.CurrentProgram) meta += ' · 正在播：' + item.CurrentProgram.Name;
  if (item.StartDate && item.Type === 'Program') meta += ' · ' + new Date(item.StartDate).toLocaleString();
  $('detail-meta').textContent = meta;
  var people = (item.People || []).slice(0, 8).map(function (p) {
    return p.Name + (p.Role ? '（' + p.Role + '）' : p.Type ? '（' + p.Type + '）' : '');
  });
  $('detail-people').textContent = people.length ? '演职员：' + people.join('、') : '';
  $('detail-overview').textContent = item.Overview || (item.CurrentProgram && item.CurrentProgram.Overview) || '';
  $('detail-poster').src = imageUrl(item, 'Primary', 640) || '';
  var backdrop = imageUrl(item, 'Backdrop', 1600);
  $('detail-backdrop').style.backgroundImage = backdrop ? 'url("' + backdrop.replace(/"/g, '') + '")' : '';
}
function findStream(source, type, index) {
  var list = streamsOf(source, type);
  for (var i = 0; i < list.length; i++) if (list[i].Index === index) return list[i];
  return null;
}
function isPlayable(item) {
  return ['Movie','Episode','Video','Trailer','TvChannel','Program','Recording','Audio','MusicVideo']
    .indexOf(item.Type) >= 0 || !!(item.MediaSources && item.MediaSources.length);
}
function renderDetail() {
  var item = state.detailItem, src = state.detailSource;
  var lines = [];
  if (src) {
    var v = streamsOf(src, 'video')[0];
    var sources = item.MediaSources || [];
    lines.push('容器：' + (src.Container || '?') + (v ? '　视频：' + streamLabel(v) : '') +
      (sources.length > 1 ? '　版本 ' + (state.sourceIndex + 1) + '/' + sources.length : ''));
    lines.push('音轨：' + streamLabel(findStream(src, 'audio', state.audioIndex)));
    lines.push('字幕：' + (state.subtitleIndex < 0 ? '关闭' : streamLabel(findStream(src, 'subtitle', state.subtitleIndex))));
    var audio = findStream(src, 'audio', state.audioIndex);
    if (audio && !contains(COMPATIBLE_AUDIO, audio.Codec)) {
      lines.push(sourceIsDolbyVision(src)
        ? '提示：杜比视界 + ' + audio.Codec + ' 三星电视都不能直解，播放时服务器转码为 H.264 + 兼容音频（手机服务器转码 4K 可能缓冲）。'
        : '提示：' + audio.Codec + ' 电视不能直接解码，播放时服务器会自动转码音频（视频尽量直通）。');
    }
    var sub = findStream(src, 'subtitle', state.subtitleIndex);
    if (sub && contains(IMAGE_SUBTITLES, sub.Codec)) lines.push('提示：图形字幕需要服务器烧录，会触发转码。');
  }
  if (item.Chapters && item.Chapters.length) {
    var ch = item.Chapters[state.chapterIndex % item.Chapters.length];
    lines.push('章节 ' + item.Chapters.length + ' 个，当前选择：' + (ch.Name || '章节') +
      ' @ ' + fmtTime((ch.StartPositionTicks || 0) / 10000));
  }
  $('detail-streams').textContent = lines.join('\n');

  if (state.detailPicker) {
    state.detailActions = state.detailPicker.options.map(function (o, i) {
      return { id:'picker', label:o.label, optionIndex:i };
    }).concat([{ id:'picker-cancel', label:'取消' }]);
  } else {
    var resumeTicks = item.UserData && item.UserData.PlaybackPositionTicks;
    var fav = item.UserData && item.UserData.IsFavorite;
    var played = item.UserData && item.UserData.Played;
    state.detailActions = [];
    if (isPlayable(item)) {
      state.detailActions.push({ id:'play', label: item.Type === 'TvChannel' ? '▶ 观看直播' :
        resumeTicks > 0 ? '▶ 继续播放 ' + fmtTime(resumeTicks / 10000) : '▶ 播放' });
      if (item.Type !== 'TvChannel') state.detailActions.push({ id:'restart', label:'从头播放' });
    }
    if (['Series','Season','MusicAlbum','Playlist','BoxSet'].indexOf(item.Type) >= 0) {
      state.detailActions.push({ id:'playall', label:'▶ 全部播放' });
      state.detailActions.push({ id:'shuffle', label:'随机播放' });
    }
    if ((item.MediaSources || []).length > 1) state.detailActions.push({ id:'version', label:'切换版本' });
    if (src && streamsOf(src, 'audio').length) state.detailActions.push({ id:'audio', label:'切换音轨' });
    if (src && streamsOf(src, 'subtitle').length) state.detailActions.push({ id:'subtitle', label:'切换字幕' });
    if (item.Chapters && item.Chapters.length) {
      state.detailActions.push({ id:'chapter', label:'选择章节' });
      state.detailActions.push({ id:'chapter-play', label:'从所选章节播放' });
    }
    state.detailActions.push({ id:'mode', label:'播放模式：' +
      ({auto:'自动（推荐）', transcode:'强制转码', direct:'仅直连'})[state.playMode] });
    if (item.Type !== 'Timer') {
      state.detailActions.push({ id:'favorite', label: fav ? '♥ 取消收藏' : '♡ 收藏' });
      state.detailActions.push({ id:'played', label: played ? '标为未看' : '标为已看' });
      state.detailActions.push({ id:'add-playlist', label:'加入播放列表' });
      state.detailActions.push({ id:'add-collection', label:'加入合集' });
      state.detailActions.push({ id:'similar', label:'相似内容' });
      if (item.People && item.People.length) state.detailActions.push({ id:'people', label:'演职员作品' });
      if (item.LocalTrailerCount || item.SpecialFeatureCount || item.RemoteTrailers) {
        state.detailActions.push({ id:'extras', label:'预告片 / 花絮' });
      }
    }
    if (item.Type === 'Program' || (item.Type === 'TvChannel' && item.CurrentProgram)) {
      state.detailActions.push({ id:'record', label:'● 录制此节目' });
      state.detailActions.push({ id:'record-series', label:'● 录制整季/系列' });
    }
    if (item.Type === 'Timer') state.detailActions.push({ id:'cancel-timer', label:'取消录制计划' });
    if (item.Type === 'Recording') state.detailActions.push({ id:'delete-recording', label:'删除录制' });
    state.detailActions.push({ id:'back', label:'返回' });
  }
  state.detailIndex = Math.max(0, Math.min(state.detailIndex, state.detailActions.length - 1));
  $('detail-actions').innerHTML = state.detailActions.map(function (a, i) {
    return '<button data-action="' + i + '" class="' + (i === 0 ? 'primary ' : '') +
      (i === state.detailIndex ? 'focused' : '') + '">' + esc(a.label) + '</button>';
  }).join('');
  var nodes = $('detail-actions').children;
  for (var i = 0; i < nodes.length; i++) (function (idx) {
    nodes[idx].onclick = function () { state.detailIndex = idx; runDetailAction(); };
  })(i);
}
function cycleStream(type) {
  var list = streamsOf(state.detailSource, type);
  if (!list.length) { $('detail-status').textContent = '没有可选的' + (type === 'audio' ? '音轨' : '字幕'); return; }
  if (type === 'subtitle') {
    var options = [-1].concat(list.map(function (s) { return s.Index; }));
    state.subtitleIndex = options[(options.indexOf(state.subtitleIndex) + 1) % options.length];
  } else {
    var idxs = list.map(function (s) { return s.Index; });
    state.audioIndex = idxs[(idxs.indexOf(state.audioIndex) + 1) % idxs.length];
  }
  renderDetail();
}
function browseFromDetail(title, generic, path) {
  showView('browse');
  state.browseStack.push({ title: state.currentTitle, items: state.items,
    gridIndex: state.gridIndex, query: state.currentQuery });
  if (generic) loadQuery(title, genericItemsPath(generic), { title:title, generic:generic });
  else loadQuery(title, path, { title:title, path:path });
}
function toggleFavorite() {
  var item = state.detailItem;
  var isFav = item.UserData && item.UserData.IsFavorite;
  api(isFav ? 'DELETE' : 'POST',
    '/Users/' + state.userId + '/FavoriteItems/' + item.Id, null, function (err) {
      if (err) { $('detail-status').textContent = '操作失败：' + err.message; return; }
      item.UserData = item.UserData || {};
      item.UserData.IsFavorite = !isFav;
      $('detail-status').textContent = isFav ? '已取消收藏' : '已收藏';
      renderDetail();
    });
}
function togglePlayed() {
  var item = state.detailItem;
  var played = item.UserData && item.UserData.Played;
  api(played ? 'DELETE' : 'POST',
    '/Users/' + state.userId + '/PlayedItems/' + item.Id, null, function (err) {
      if (err) { $('detail-status').textContent = '操作失败：' + err.message; return; }
      item.UserData = item.UserData || {};
      item.UserData.Played = !played;
      if (!played) item.UserData.PlaybackPositionTicks = 0;
      $('detail-status').textContent = played ? '已标为未看' : '已标为已看';
      renderDetail();
    });
}
function openAddPicker(kind) {
  var isPlaylist = kind === 'playlist';
  var g = { recursive:true, includeTypes: isPlaylist ? 'Playlist' : 'BoxSet' };
  $('detail-status').textContent = '正在加载' + (isPlaylist ? '播放列表' : '合集') + '…';
  api('GET', genericItemsPath(g), null, function (err, data) {
    if (err) { $('detail-status').textContent = '加载失败：' + err.message; return; }
    var items = data.Items || [];
    state.detailPicker = {
      kind: kind,
      options: items.map(function (x) { return { label:x.Name, id:x.Id }; })
        .concat([{ label:'＋ 新建' + (isPlaylist ? '播放列表' : '合集') + '并加入', id:'__new' }])
    };
    state.detailIndex = 0;
    $('detail-status').textContent = '选择要加入的' + (isPlaylist ? '播放列表' : '合集');
    renderDetail();
  });
}
function runPicker(option) {
  var kind = state.detailPicker.kind;
  if (kind === 'people') {
    state.detailPicker = null;
    browseFromDetail(option.name + ' 的作品',
      { personId:option.id, recursive:true, includeTypes:'Movie,Series,Episode' });
    return;
  }
  var item = state.detailItem;
  state.detailPicker = null;
  function done(msg) { $('detail-status').textContent = msg; renderDetail(); }
  if (option.id === '__new') {
    var name = encodeURIComponent((item.Name || 'Emby') + (kind === 'playlist' ? ' 播放列表' : ' 合集'));
    var path = kind === 'playlist'
      ? '/Playlists?UserId=' + state.userId + '&Name=' + name + '&Ids=' + item.Id
      : '/Collections?UserId=' + state.userId + '&Name=' + name + '&Ids=' + item.Id;
    api('POST', path, null, function (err) {
      done(err ? '创建失败：' + err.message : '已创建并加入');
    });
  } else {
    var addPath = kind === 'playlist'
      ? '/Playlists/' + option.id + '/Items?UserId=' + state.userId + '&Ids=' + item.Id
      : '/Collections/' + option.id + '/Items?Ids=' + item.Id;
    api('POST', addPath, null, function (err) {
      done(err ? '加入失败：' + err.message : '已加入「' + option.label + '」');
    });
  }
  renderDetail();
}
function collectPlayable(item, callback) {
  var path = null;
  if (item.Type === 'Series') path = '/Shows/' + item.Id + '/Episodes?UserId=' + state.userId + '&' + ITEM_FIELDS;
  else if (item.Type === 'Season') path = '/Shows/' + item.SeriesId + '/Episodes?SeasonId=' + item.Id + '&UserId=' + state.userId + '&' + ITEM_FIELDS;
  else if (item.Type === 'Playlist') path = '/Playlists/' + item.Id + '/Items?UserId=' + state.userId + '&' + ITEM_FIELDS;
  else path = genericItemsPath({ parentId:item.Id, recursive:true,
    includeTypes:'Episode,Movie,Video,Audio,MusicVideo', limit:500 });
  api('GET', path, null, function (err, data) {
    if (err) { callback(err, []); return; }
    var items = (Array.isArray(data) ? data : (data.Items || []))
      .filter(function (x) { return isPlayable(x); });
    callback(null, items);
  });
}
function scheduleRecording(series) {
  var item = state.detailItem;
  var program = item.Type === 'Program' ? item : item.CurrentProgram;
  if (!program || !program.Id) { $('detail-status').textContent = '没有可录制的节目信息'; return; }
  $('detail-status').textContent = '正在创建录制计划…';
  api('GET', '/LiveTv/Timers/Defaults?ProgramId=' + encodeURIComponent(program.Id), null, function (err, defaults) {
    if (err) { $('detail-status').textContent = '录制失败：' + err.message + '（可能需要 Premiere）'; return; }
    var timer = defaults || {};
    timer.ProgramId = program.Id;
    if (program.ChannelId) timer.ChannelId = program.ChannelId;
    api('POST', series ? '/LiveTv/SeriesTimers' : '/LiveTv/Timers', timer, function (err2) {
      $('detail-status').textContent = err2 ? '录制失败：' + err2.message : '已创建录制计划';
    });
  });
}
function runDetailAction() {
  var a = state.detailActions[state.detailIndex];
  var item = state.detailItem;
  if (!a) return;
  switch (a.id) {
    case 'picker': runPicker(state.detailPicker.options[a.optionIndex]); break;
    case 'picker-cancel': state.detailPicker = null; state.detailIndex = 0; renderDetail(); break;
    case 'play':
      if (item.Type === 'Program' && item.ChannelId) {
        openDetail({ Id:item.ChannelId, Name:item.ChannelName || '直播频道', Type:'TvChannel', CurrentProgram:item });
      } else startPlayback(item, false, false);
      break;
    case 'restart': startPlayback(item, true, false); break;
    case 'playall': case 'shuffle':
      $('detail-status').textContent = '正在准备播放队列…';
      collectPlayable(item, function (err, items) {
        if (err || !items.length) { $('detail-status').textContent = '没有可播放的内容'; return; }
        playQueue(items, 0, a.id === 'shuffle');
      });
      break;
    case 'version': {
      var sources = item.MediaSources || [];
      state.sourceIndex = (state.sourceIndex + 1) % sources.length;
      setupDetailSource(); renderDetail(); break;
    }
    case 'audio': cycleStream('audio'); break;
    case 'subtitle': cycleStream('subtitle'); break;
    case 'chapter':
      state.chapterIndex = (state.chapterIndex + 1) % item.Chapters.length;
      renderDetail(); break;
    case 'chapter-play': {
      var ch = item.Chapters[state.chapterIndex % item.Chapters.length];
      startPlayback(item, true, false, ch.StartPositionTicks || 0); break;
    }
    case 'mode':
      state.playMode = state.playMode === 'auto' ? 'transcode' : (state.playMode === 'transcode' ? 'direct' : 'auto');
      renderDetail(); break;
    case 'favorite': toggleFavorite(); break;
    case 'played': togglePlayed(); break;
    case 'add-playlist': openAddPicker('playlist'); break;
    case 'add-collection': openAddPicker('collection'); break;
    case 'similar':
      browseFromDetail('相似：' + item.Name, null,
        '/Items/' + item.Id + '/Similar?UserId=' + state.userId + '&Limit=60&' + ITEM_FIELDS); break;
    case 'people':
      state.detailPicker = { kind:'people', options: item.People.map(function (p) {
        return { label:p.Name + (p.Role ? '（' + p.Role + '）' : ''), id:p.Id, name:p.Name };
      }) };
      state.detailIndex = 0;
      $('detail-status').textContent = '选择演职员';
      renderDetail(); break;
    case 'extras': {
      $('detail-status').textContent = '正在加载预告片 / 花絮…';
      var extraItems = [], extraDone = 0;
      ['LocalTrailers', 'SpecialFeatures'].forEach(function (kind) {
        api('GET', '/Users/' + state.userId + '/Items/' + item.Id + '/' + kind + '?' + ITEM_FIELDS,
          null, function (err, data) {
            if (!err) {
              (Array.isArray(data) ? data : (data.Items || [])).forEach(function (x) {
                if (!extraItems.some(function (y) { return y.Id === x.Id; })) extraItems.push(x);
              });
            }
            if (++extraDone === 2) {
              if (!extraItems.length) { $('detail-status').textContent = '没有本地预告片或花絮'; return; }
              showView('browse');
              state.browseStack.push({ title: state.currentTitle, items: state.items,
                gridIndex: state.gridIndex, query: state.currentQuery });
              state.currentTitle = '预告片 / 花絮：' + item.Name;
              state.items = extraItems; state.gridIndex = 0; state.focusArea = 'grid';
              $('content-title').textContent = state.currentTitle;
              $('content-status').textContent = extraItems.length + ' 项';
              renderGrid();
            }
          });
      });
      break;
    }
    case 'record': scheduleRecording(false); break;
    case 'record-series': scheduleRecording(true); break;
    case 'cancel-timer':
      api('DELETE', '/LiveTv/Timers/' + item.Id, null, function (err) {
        $('detail-status').textContent = err ? '取消失败：' + err.message : '已取消录制计划';
      }); break;
    case 'delete-recording':
      api('DELETE', '/LiveTv/Recordings/' + item.Id, null, function (err) {
        $('detail-status').textContent = err ? '删除失败：' + err.message : '已删除录制';
      }); break;
    case 'back': showView('browse'); renderGrid(); break;
  }
}

/* ---------------- Playback negotiation ---------------- */
function sourceIsDolbyVision(source) {
  var v = source ? streamsOf(source, 'video')[0] : null;
  if (!v) return false;
  var tag = lower([v.VideoRangeType, v.VideoRange, v.ExtendedVideoType,
    v.ExtendedVideoSubType, v.Profile, v.DisplayTitle, v.Title].join(' '));
  return tag.indexOf('dovi') >= 0 || tag.indexOf('dolby') >= 0;
}
function startPlayback(item, fromStart, forceTranscodeRetry, overrideTicks) {
  var startTicks = overrideTicks || 0;
  if (!overrideTicks && !fromStart && item.UserData && item.UserData.PlaybackPositionTicks) startTicks = item.UserData.PlaybackPositionTicks;
  if (forceTranscodeRetry && state.playing && !overrideTicks) startTicks = Math.floor(state.playing.positionMs * 10000);
  var forced = forceTranscodeRetry || state.playMode === 'transcode';
  var isDV = sourceIsDolbyVision(state.detailSource);
  var body = {
    UserId: state.userId,
    DeviceProfile: deviceProfile(false),
    StartTimeTicks: startTicks,
    EnableDirectPlay: !forced && !isDV,
    EnableDirectStream: !forced && !isDV,
    EnableTranscoding: state.playMode !== 'direct' || forced,
    AllowVideoStreamCopy: true, // DV forced to H.264 via transcoding profile above
    AllowAudioStreamCopy: true,
    AutoOpenLiveStream: true,
    IsPlayback: true,
    MaxStreamingBitrate: state.settings.maxBitrate
  };
  if (state.audioIndex != null) body.AudioStreamIndex = state.audioIndex;
  // Only tell the server about image subtitles (burn-in). Text subtitles
  // are rendered client-side; sending their index makes Emby burn them
  // in with a full video transcode that also drops the input seek, so
  // audio switches/seeks restart from the beginning very slowly.
  var selSub = state.detailSource ? findStream(state.detailSource, 'subtitle', state.subtitleIndex) : null;
  if (selSub && contains(IMAGE_SUBTITLES, selSub.Codec)) body.SubtitleStreamIndex = state.subtitleIndex;
  if (state.detailSource && state.detailSource.Id) body.MediaSourceId = state.detailSource.Id;

  showView('player');
  $('player-status').textContent = isDV ? '杜比视界：视频直通 HDR10 层，服务器转码音频后播放…' :
    forceTranscodeRetry ? '直连失败，正在改用服务器转码重试…' : '正在协商播放方式…';
  $('subtitle').textContent = '';
  api('POST', '/Items/' + item.Id + '/PlaybackInfo', body, function (err, data) {
    if (err) {
      playbackFail('获取播放信息失败：' + err.message);
      return;
    }
    var source = data && data.MediaSources && data.MediaSources[0];
    if (!source) { playbackFail('服务器没有返回可播放的媒体源'); return; }
    var playSessionId = data.PlaySessionId || makeId();
    function proceed(source, playSessionId) {
    var url = '', method = '';
    var selAudio = findStream(source, 'audio', state.audioIndex) ||
      streamsOf(source, 'audio')[0];
    // TrueHD/DTS (or DV) must never fall through to DirectStreamUrl just
    // because the server included one: the TV would play it silently and
    // the HLS fallback below would never be reached.
    var needsTranscode = isDV || forced ||
      (item.Type !== 'Audio' && selAudio && !contains(COMPATIBLE_AUDIO, selAudio.Codec));
    if (source.TranscodingUrl && (needsTranscode || !source.SupportsDirectStream)) {
      url = withApiKey(joinUrl(source.TranscodingUrl));
      // Ensure the transcode starts at the requested offset (audio-track
      // switch / seek restart); some responses omit StartTimeTicks and
      // playback then restarts from the beginning.
      if (startTicks > 0 && url.indexOf('StartTimeTicks=') < 0) {
        url += (url.indexOf('?') >= 0 ? '&' : '?') + 'StartTimeTicks=' + startTicks;
      }
      method = 'Transcode';
    } else if (needsTranscode && item.Type !== 'Audio') {
      url = withApiKey(joinUrl('/Videos/' + item.Id + '/master.m3u8' +
        '?MediaSourceId=' + encodeURIComponent(source.Id) +
        '&DeviceId=' + encodeURIComponent(state.deviceId) +
        '&PlaySessionId=' + encodeURIComponent(playSessionId) +
        '&VideoCodec=' + 'hevc,h264' + '&AudioCodec=aac&MaxAudioChannels=6' +
        '&MaxStreamingBitrate=' + Math.min(state.settings.maxBitrate, 16000000) +
        '&StartTimeTicks=' + startTicks +
        (state.audioIndex != null ? '&AudioStreamIndex=' + state.audioIndex : '') +
        '&TranscodeReasons=VideoCodecNotSupported,AudioCodecNotSupported'));
      method = 'Transcode';
    } else if (source.DirectStreamUrl) {
      url = withApiKey(joinUrl(source.DirectStreamUrl));
      method = 'DirectStream';
    } else if (source.TranscodingUrl) {
      url = withApiKey(joinUrl(source.TranscodingUrl));
      method = 'Transcode';
    } else {
      var ext = source.Container ? '.' + lower(source.Container).split(',')[0] : '';
      if (item.Type === 'Audio') {
        url = withApiKey(joinUrl('/Audio/' + item.Id + '/universal?UserId=' + state.userId +
          '&DeviceId=' + encodeURIComponent(state.deviceId) +
          '&MaxStreamingBitrate=' + state.settings.maxBitrate +
          '&Container=mp3,aac,m4a,m4b,flac,opus,ogg,oga,wav,wma&TranscodingContainer=ts&TranscodingProtocol=hls&AudioCodec=aac' +
          '&PlaySessionId=' + encodeURIComponent(playSessionId)));
        method = 'DirectStream';
      } else if (isDV || forced ||
          (function () { var a = findStream(source, 'audio', state.audioIndex) ||
            streamsOf(source, 'audio')[0];
            return a && !contains(COMPATIBLE_AUDIO, a.Codec); })()) {
        // Server returned no transcoding URL (SupportsTranscoding:false).
        // Ask for the HLS transcode endpoint directly: H.264 + AAC.
        url = withApiKey(joinUrl('/Videos/' + item.Id + '/master.m3u8' +
          '?MediaSourceId=' + encodeURIComponent(source.Id) +
          '&DeviceId=' + encodeURIComponent(state.deviceId) +
          '&PlaySessionId=' + encodeURIComponent(playSessionId) +
          '&VideoCodec=' + 'hevc,h264' + '&AudioCodec=aac&MaxAudioChannels=6' +
          '&MaxStreamingBitrate=' + Math.min(state.settings.maxBitrate, 16000000) +
          '&StartTimeTicks=' + startTicks +
          (state.audioIndex != null ? '&AudioStreamIndex=' + state.audioIndex : '') +
          '&TranscodeReasons=VideoCodecNotSupported,AudioCodecNotSupported'));
        method = 'Transcode';
      } else {
        url = withApiKey(joinUrl('/Videos/' + item.Id + '/stream' + ext +
          '?Static=true&MediaSourceId=' + encodeURIComponent(source.Id) +
          '&PlaySessionId=' + encodeURIComponent(playSessionId) +
          '&DeviceId=' + encodeURIComponent(state.deviceId)));
        method = 'DirectStream';
      }
    }
    var audio = findStream(source, 'audio', state.audioIndex) || streamsOf(source, 'audio')[0];
    var video = streamsOf(source, 'video')[0];
    var reasons = '';
    var m = url.match(/[?&]TranscodeReasons=([^&]+)/);
    if (m) reasons = decodeURIComponent(m[1]);
    state.diagnostics =
      '条目：' + (item.Name || item.Id) + '\n' +
      '容器：' + (source.Container || '?') + '　视频：' + (video ? video.Codec + ' ' + (video.Width || '') + '×' + (video.Height || '') : '?') + '\n' +
      '音轨：' + (audio ? audio.Codec + ' ' + (audio.Channels || '') + 'ch' : '?') + '\n' +
      '播放方式：' + method + (reasons ? '（' + reasons + '）' : '') + '\n' +
      'SupportsDirectStream：' + !!source.SupportsDirectStream + '　SupportsTranscoding：' + !!source.SupportsTranscoding + '\n' +
      '模式：' + state.playMode + (forceTranscodeRetry ? ' + 自动转码重试' : '') +
      '　杜比视界：' + (isDV ? '是（强制转码）' : '否');
    $('diagnostics').textContent = state.diagnostics;
    state.playing = {
      item: item, source: source, url: url, method: method,
      playSessionId: playSessionId, positionMs: startTicks / 10000,
      durationMs: (source.RunTimeTicks || item.RunTimeTicks || 0) / 10000,
      paused: false, retried: !!forceTranscodeRetry, startedAt: Date.now(),
      startTicks: startTicks
    };
    $('osd-title').textContent = item.Name || '';
    $('osd-info').textContent = method + ' · ' + (source.Container || '') +
      (video ? ' · ' + video.Codec : '') + (audio ? ' · ' + audio.Codec : '') +
      (reasons ? ' · ' + reasons : '');
    loadSubtitle(item, source, startTicks);
    applySubtitleStyle();
    openPlayer(url, startTicks / 10000, method);
    reportPlayback('Playing', 'TimeUpdate');
    startProgressTimer();
    showOsd();
    }
    if (source.RequiresOpening && source.OpenToken) {
      $('player-status').textContent = '正在打开直播流…';
      api('POST', '/LiveStreams/Open', {
        OpenToken: source.OpenToken, UserId: state.userId,
        PlaySessionId: playSessionId, ItemId: item.Id,
        DeviceProfile: deviceProfile(), StartTimeTicks: startTicks,
        EnableDirectPlay: !forced, EnableDirectStream: !forced,
        EnableTranscoding: state.playMode !== 'direct' || forced,
        MaxStreamingBitrate: state.settings.maxBitrate
      }, function (err2, openedData) {
        if (err2) { playbackFail('打开直播流失败：' + err2.message); return; }
        var opened = (openedData && openedData.MediaSource) || openedData;
        if (!opened) { playbackFail('直播流没有返回媒体源'); return; }
        proceed(opened, playSessionId);
      });
    } else proceed(source, playSessionId);
  });
}
function loadSubtitle(item, source, startTicks) {
  state.cues = []; state.cueOffsetMs = 0;
  $('subtitle').textContent = '';
  if (state.subtitleIndex == null || state.subtitleIndex < 0) return;
  var sub = findStream(source, 'subtitle', state.subtitleIndex);
  if (!sub || !contains(TEXT_SUBTITLES, sub.Codec)) return; // image subs are burned in
  // Always ask Emby for WebVTT: DeliveryUrl serves the native format
  // (ASS/SMI/SUB/...), which parseCues cannot read, so those subtitles
  // silently never appeared. The server converts any text subtitle to VTT.
  var url = '/Videos/' + item.Id + '/' + source.Id + '/Subtitles/' + sub.Index + '/Stream.vtt';
  // When transcoding from an offset, ask Emby for cues from that offset and
  // shift them back onto the absolute timeline.
  if (startTicks > 0 && state.playing && state.playing.method === 'Transcode') {
    url += (url.indexOf('?') >= 0 ? '&' : '?') + 'StartPositionTicks=' + startTicks;
    state.cueOffsetMs = startTicks / 10000;
  }
  apiText(url, function (err, text) {
    if (!err && text) state.cues = parseCues(text);
  });
}
function parseCues(text) {
  var cues = [];
  var blocks = String(text).replace(/\r/g, '').split(/\n\n+/);
  blocks.forEach(function (block) {
    var lines = block.split('\n').filter(function (l) { return l.trim() !== ''; });
    var timeLine = -1;
    for (var i = 0; i < lines.length; i++) if (lines[i].indexOf('-->') >= 0) { timeLine = i; break; }
    if (timeLine < 0) return;
    var parts = lines[timeLine].split('-->');
    function parseT(t) {
      var mm = t.trim().match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)/);
      if (!mm) return 0;
      return (((+mm[1] || 0) * 3600 + (+mm[2]) * 60 + (+mm[3])) * 1000) + (+mm[4]);
    }
    var body = lines.slice(timeLine + 1).join('\n')
      .replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '');
    if (body) cues.push({ start: parseT(parts[0]), end: parseT(parts[1]), text: body });
  });
  return cues;
}
function updateSubtitle(positionMs) {
  if (!state.cues.length) return;
  var t = positionMs - state.cueOffsetMs;
  var text = '';
  for (var i = 0; i < state.cues.length; i++) {
    if (t >= state.cues[i].start && t <= state.cues[i].end) { text = state.cues[i].text; break; }
    if (state.cues[i].start > t) break;
  }
  if ($('subtitle').textContent !== text) $('subtitle').textContent = text;
}

/* ---------------- AVPlay / HTML5 player ---------------- */
function hasAvPlay() {
  return !!(window.webapis && webapis.avplay && typeof webapis.avplay.open === 'function');
}
function openPlayer(url, startMs, method) {
  stopPlayerEngine();
  $('player-status').textContent = '正在打开播放器…';
  if (hasAvPlay()) {
    state.player = { engine: 'avplay' };
    try {
      webapis.avplay.open(url);
      webapis.avplay.setDisplayRect(0, 0, 1920, 1080);
      try { webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); } catch (e) {}
      try { webapis.avplay.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', 10); } catch (e) {}
      webapis.avplay.setListener({
        onbufferingstart: function () { $('player-status').textContent = '缓冲中…'; },
        onbufferingprogress: function (p) { $('player-status').textContent = '缓冲中 ' + p + '%'; },
        onbufferingcomplete: function () { $('player-status').textContent = ''; },
        oncurrentplaytime: function (ms) { onPosition(ms); },
        onstreamcompleted: function () { finishPlayback(true); },
        onerror: function (e) { onPlayerError('AVPlay 错误：' + e); },
        onerrormsg: function (e, msg) { onPlayerError('AVPlay 错误：' + e + ' ' + (msg || '')); }
      });
      webapis.avplay.prepareAsync(function () {
        $('player-status').textContent = '';
        try {
          var dur = webapis.avplay.getDuration();
          if (dur > 0 && state.playing) state.playing.durationMs = dur;
        } catch (e) {}
        webapis.avplay.play();
        // Seek locally for every method: Emby's HLS playlist starts at
        // segment 0 regardless of StartTimeTicks (ffmpeg gets no -ss),
        // so without this, audio switches/seeks restart from 0. AVPlay
        // seeking in the HLS timeline makes the server start ffmpeg at
        // the requested segment.
        if (startMs > 3000) {
          try { webapis.avplay.seekTo(Math.floor(startMs)); } catch (e) {}
        }
      }, function (e) { onPlayerError('AVPlay 准备失败：' + e); });
    } catch (e) {
      onPlayerError('AVPlay 打开失败：' + e.message);
    }
  } else {
    // Desktop/browser fallback for development; TVs use AVPlay above.
    var v = $('html-player');
    v.style.display = 'block';
    state.player = { engine: 'html5' };
    v.src = url;
    v.ontimeupdate = function () { onPosition(v.currentTime * 1000); };
    v.onended = function () { finishPlayback(true); };
    v.onerror = function () { onPlayerError('HTML5 播放器无法解码此流'); };
    v.oncanplay = function () {
      $('player-status').textContent = '';
      if (startMs > 3000) v.currentTime = startMs / 1000;
      v.play();
    };
  }
}
function onPosition(ms) {
  if (!state.playing) return;
  // HLS transcode timelines may restart at 0; normalise to absolute time.
  var absolute = ms;
  if (state.playing.method === 'Transcode' && state.playing.startTicks > 0 &&
      ms < state.playing.startTicks / 10000 - 60000) {
    absolute = ms + state.playing.startTicks / 10000;
  }
  // During a seek AVPlay reports old/new positions alternately; hold the
  // target on screen until reports settle near it.
  if (state.playing.seekLockUntil && Date.now() < state.playing.seekLockUntil &&
      Math.abs(absolute - state.playing.seekTargetMs) > 15000) {
    state.playing.lastPositionAt = Date.now();
    return;
  }
  state.playing.seekLockUntil = 0;
  state.playing.positionMs = absolute;
  state.playing.lastPositionAt = Date.now();
  if (absolute > (state.playing.startTicks || 0) / 10000 + 2000) {
    state.toasts = state.toasts.filter(function (t) { return t.level !== 'error'; });
    renderToasts();
  }
  var dur = state.playing.durationMs || 0;
  $('progress-bar').style.width = dur ? Math.min(100, absolute * 100 / dur) + '%' : '0';
  $('osd-time').textContent = fmtTime(absolute) + (dur ? ' / ' + fmtTime(dur) : '') +
    (state.playing.paused ? '　已暂停' : '');
  updateSubtitle(absolute);
  maybeIntroSkip(absolute);
}
function onPlayerError(message) {
  if (!state.playing) return;
  var advancing = state.playing.lastPositionAt &&
    Date.now() - state.playing.lastPositionAt < 5000 &&
    state.playing.positionMs > (state.playing.startTicks || 0) / 10000 + 2000;
  if (advancing) {
    state.diagnostics += '\n忽略错误（视频正在播放）：' + message;
    $('diagnostics').textContent = state.diagnostics;
    return;
  }
  var canRetry = !state.playing.retried && state.playing.method !== 'Transcode' && state.playMode !== 'direct';
  state.diagnostics += '\n错误：' + message + (canRetry ? '\n处理：自动改用强制转码重试一次' : '');
  $('diagnostics').textContent = state.diagnostics;
  if (canRetry) {
    var item = state.playing.item;
    stopPlayerEngine();
    startPlayback(item, false, true);
  } else {
    playbackFail(message);
    showDiagnostics();
  }
}
function togglePause() {
  if (!state.playing || !state.player) return;
  try {
    if (state.player.engine === 'avplay') {
      if (state.playing.paused) webapis.avplay.play(); else webapis.avplay.pause();
    } else {
      var v = $('html-player');
      if (state.playing.paused) v.play(); else v.pause();
    }
    state.playing.paused = !state.playing.paused;
    onPosition(state.playing.positionMs);
    reportPlayback('Progress', state.playing.paused ? 'Pause' : 'Unpause');
    showOsd();
  } catch (e) {}
}
function seekBy(deltaMs) {
  if (!state.playing || !state.player) return;
  var target = Math.max(0, state.playing.positionMs + deltaMs);
  if (state.playing.method === 'Transcode' || Math.abs(deltaMs) > 90000) {
    // Seeking a transcode, or jumping beyond buffered data, means
    // restarting the stream at the new offset.
    var item = state.playing.item;
    var wasTranscode = state.playing.method === 'Transcode';
    var oldSession = state.playing.playSessionId;
    stopPlayerEngine();
    if (wasTranscode && oldSession) {
      // Kill the old ffmpeg first; a second transcode on this server
      // while the first still runs makes PlaybackInfo return 500.
      api('DELETE', '/Videos/ActiveEncodings?DeviceId=' +
        encodeURIComponent(state.deviceId) + '&PlaySessionId=' +
        encodeURIComponent(oldSession), null, function () {
          setTimeout(function () {
            startPlayback(item, false, wasTranscode, Math.floor(target * 10000));
          }, 400);
        });
    } else {
      startPlayback(item, false, wasTranscode, Math.floor(target * 10000));
    }
    return;
  }
  try {
    if (state.player.engine === 'avplay') webapis.avplay.seekTo(Math.floor(target));
    else $('html-player').currentTime = target / 1000;
    state.playing.seekTargetMs = target;
    state.playing.seekLockUntil = Date.now() + 4000;
    state.playing.positionMs = target;
    $('osd-time').textContent = fmtTime(target) +
      (state.playing.durationMs ? ' / ' + fmtTime(state.playing.durationMs) : '');
    showOsd();
  } catch (e) {
    var it = state.playing.item;
    stopPlayerEngine();
    startPlayback(it, false, false, Math.floor(target * 10000));
  }
}
function stopPlayerEngine() {
  if (state.player && state.player.engine === 'avplay' && hasAvPlay()) {
    try { webapis.avplay.stop(); } catch (e) {}
    try { webapis.avplay.close(); } catch (e) {}
  }
  var v = $('html-player');
  try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
  v.style.display = 'none';
  state.player = null;
}
function playQueue(items, index, shuffle) {
  state.queue = items.slice();
  if (shuffle) {
    for (var i = state.queue.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = state.queue[i]; state.queue[i] = state.queue[j]; state.queue[j] = t;
    }
    index = 0;
  }
  state.shuffle = !!shuffle;
  state.queueIndex = index;
  var item = state.queue[index];
  if (!item) return;
  state.detailItem = item;
  state.sourceIndex = 0;
  setupDetailSource();
  state.playMode = state.settings.playMode;
  startPlayback(item, item.Type === 'Audio', false);
}
function playNextInQueue(delta) {
  if (!state.queue.length) return false;
  var next = state.queueIndex + delta;
  if (next < 0 || next >= state.queue.length) {
    if (state.repeat === 'all') next = (next + state.queue.length) % state.queue.length;
    else return false;
  }
  state.queueIndex = next;
  var item = state.queue[next];
  state.detailItem = item;
  state.sourceIndex = 0;
  setupDetailSource();
  startPlayback(item, true, false);
  return true;
}
function finishPlayback(completed) {
  var finishedItem = state.playing && state.playing.item;
  if (state.nextTimer) { clearTimeout(state.nextTimer); state.nextTimer = null; }
  if (state.playing) {
    if (completed && state.playing.durationMs) state.playing.positionMs = state.playing.durationMs;
    reportPlayback('Stopped', 'TimeUpdate');
    if (state.playing.method === 'Transcode') {
      api('DELETE', '/Videos/ActiveEncodings?DeviceId=' + encodeURIComponent(state.deviceId) +
        '&PlaySessionId=' + encodeURIComponent(state.playing.playSessionId), null, function () {});
    }
    if (state.playing.source && state.playing.source.LiveStreamId) {
      api('POST', '/LiveStreams/Close?LiveStreamId=' +
        encodeURIComponent(state.playing.source.LiveStreamId), null, function () {});
    }
  }
  if (state.progressTimer) { clearInterval(state.progressTimer); state.progressTimer = null; }
  stopPlayerEngine();
  state.playing = null;
  state.cues = [];
  if (completed && state.repeat === 'one' && finishedItem) {
    startPlayback(finishedItem, true, false);
    return;
  }
  if (completed && state.settings.autoplayNext && state.queue.length &&
      state.queueIndex >= 0 && state.queueIndex < state.queue.length - 1) {
    $('player-status').textContent = '5 秒后播放下一项：' + (state.queue[state.queueIndex + 1].Name || '');
    showView('player'); showOsd();
    state.nextTimer = setTimeout(function () { playNextInQueue(1); }, 5000);
    return;
  }
  if (completed && state.settings.autoplayNext && finishedItem && finishedItem.Type === 'Episode') {
    // Ask the server what is next up for this series.
    api('GET', '/Shows/NextUp?UserId=' + state.userId + '&SeriesId=' + finishedItem.SeriesId +
      '&Limit=1&' + ITEM_FIELDS, null, function (err, data) {
        var next = !err && data && data.Items && data.Items[0];
        if (next && next.Id !== finishedItem.Id) {
          state.queue = [finishedItem, next]; state.queueIndex = 0;
          $('player-status').textContent = '5 秒后播放下一集：' + next.Name;
          showView('player'); showOsd();
          state.nextTimer = setTimeout(function () { playNextInQueue(1); }, 5000);
        } else { showView('detail'); renderDetail(); }
      });
    showView('player');
    return;
  }
  showView('detail');
  renderDetail();
}
function reportPlayback(kind, eventName) {
  if (!state.playing) return;
  var p = state.playing;
  var body = {
    ItemId: p.item.Id,
    MediaSourceId: p.source.Id,
    PlaySessionId: p.playSessionId,
    PositionTicks: Math.floor(p.positionMs * 10000),
    RunTimeTicks: Math.floor((p.durationMs || 0) * 10000),
    IsPaused: !!p.paused,
    CanSeek: true,
    PlayMethod: p.method,
    AudioStreamIndex: state.audioIndex,
    SubtitleStreamIndex: state.subtitleIndex,
    EventName: eventName || 'TimeUpdate'
  };
  var path = kind === 'Playing' ? '/Sessions/Playing' :
    kind === 'Stopped' ? '/Sessions/Playing/Stopped' : '/Sessions/Playing/Progress';
  api('POST', path, body, function () {});
}
function startProgressTimer() {
  if (state.progressTimer) clearInterval(state.progressTimer);
  state.progressTimer = setInterval(function () {
    if (state.playing && !state.playing.paused) reportPlayback('Progress', 'TimeUpdate');
  }, 10000);
}
function showOsd() {
  $('osd').className = '';
  if (state.osdTimer) clearTimeout(state.osdTimer);
  state.osdTimer = setTimeout(function () { $('osd').className = 'hidden-osd'; }, 5000);
}

/* ---------------- Settings, photos, remote control ---------------- */
function settingsRows() {
  var s = state.settings;
  return [
    { id:'bitrate', label:'最大码率', value: Math.round(s.maxBitrate / 1000000) + ' Mbps' },
    { id:'mode', label:'默认播放模式', value: ({auto:'自动',transcode:'强制转码',direct:'仅直连'})[s.playMode] },
    { id:'subsize', label:'字幕大小', value: s.subtitleSize + 'px' },
    { id:'subbg', label:'字幕背景', value: s.subtitleBg ? '开' : '关' },
    { id:'autoplay', label:'自动播放下一集/下一项', value: s.autoplayNext ? '开' : '关' },
    { id:'intro', label:'跳过片头', value: ({ask:'提示（绿键跳过）',auto:'自动跳过',off:'关闭'})[s.introSkip] },
    { id:'notifications', label:'服务器通知提醒', value: s.notifications === false ? '关' : '开' },
    { id:'server', label:'服务器', value: state.server },
    { id:'user', label:'当前用户', value: state.userName },
    { id:'serverinfo', label:'服务器信息', value: state.serverInfo || '确认键获取' },
    { id:'usermgmt', label:'用户管理（已保存 ' + state.accounts.length + ' 个）', value: '切换 / 添加 / 删除' },
    { id:'back', label:'返回', value: '' }
  ];
}
function openSettings() {
  state.settingsIndex = 0;
  showView('settings');
  renderSettings();
}
function renderSettings() {
  var rows = settingsRows();
  $('settings-list').innerHTML = rows.map(function (r, i) {
    return '<div class="setting-row' + (i === state.settingsIndex ? ' focused' : '') + '" data-row="' + i + '">' +
      '<span>' + esc(r.label) + '</span><span class="value">' + esc(r.value) + '</span></div>';
  }).join('');
  var nodes = $('settings-list').children;
  for (var i = 0; i < nodes.length; i++) (function (idx) {
    nodes[idx].onclick = function () { state.settingsIndex = idx; runSetting(); };
  })(i);
}
function runSetting() {
  var row = settingsRows()[state.settingsIndex];
  var s = state.settings;
  switch (row.id) {
    case 'bitrate': {
      var rates = [120000000, 40000000, 20000000, 10000000, 5000000];
      s.maxBitrate = rates[(rates.indexOf(s.maxBitrate) + 1) % rates.length];
      break;
    }
    case 'mode':
      s.playMode = s.playMode === 'auto' ? 'transcode' : s.playMode === 'transcode' ? 'direct' : 'auto';
      break;
    case 'subsize': {
      var sizes = [36, 44, 54, 64];
      s.subtitleSize = sizes[(sizes.indexOf(s.subtitleSize) + 1) % sizes.length];
      break;
    }
    case 'subbg': s.subtitleBg = !s.subtitleBg; break;
    case 'notifications':
      s.notifications = s.notifications === false ? true : false;
      if (s.notifications) fetchNotifications();
      break;
    case 'autoplay': s.autoplayNext = !s.autoplayNext; break;
    case 'intro':
      s.introSkip = s.introSkip === 'ask' ? 'auto' : s.introSkip === 'auto' ? 'off' : 'ask';
      break;
    case 'serverinfo':
      $('settings-status').textContent = '正在获取…';
      api('GET', '/System/Info', null, function (err, data) {
        state.serverInfo = err ? '获取失败' :
          (data.ServerName || '') + ' · Emby ' + (data.Version || '') +
          (data.OperatingSystem ? ' · ' + data.OperatingSystem : '');
        $('settings-status').textContent = state.serverInfo;
        renderSettings();
      });
      return;
    case 'usermgmt': logout(); return;
    case 'back': showView('browse'); renderGrid(); return;
    default: return;
  }
  saveSettings();
  renderSettings();
}
function openPhoto(item) {
  state.photoItems = state.items.filter(function (x) { return x.Type === 'Photo'; });
  if (!state.photoItems.length) state.photoItems = [item];
  state.photoIndex = Math.max(0, state.photoItems.indexOf(item));
  showView('photo');
  renderPhoto();
}
function renderPhoto() {
  var item = state.photoItems[state.photoIndex];
  if (!item) return;
  $('photo-img').src = withApiKey(joinUrl('/Items/' + item.Id + '/Images/Primary?maxWidth=1920&maxHeight=1080'));
  $('photo-caption').textContent = (item.Name || '') + '　' +
    (state.photoIndex + 1) + '/' + state.photoItems.length +
    '　←/→ 切换　确认键 幻灯片' + (state.slideshowTimer ? '（播放中）' : '');
}
function movePhoto(delta) {
  var n = state.photoItems.length;
  state.photoIndex = (state.photoIndex + delta + n) % n;
  renderPhoto();
}
function toggleSlideshow() {
  if (state.slideshowTimer) {
    clearInterval(state.slideshowTimer);
    state.slideshowTimer = null;
  } else {
    state.slideshowTimer = setInterval(function () { movePhoto(1); }, 5000);
  }
  renderPhoto();
}
function announceCapabilities() {
  api('POST', '/Sessions/Capabilities/Full', {
    PlayableMediaTypes: ['Video', 'Audio', 'Photo'],
    SupportedCommands: ['MoveUp','MoveDown','MoveLeft','MoveRight','Select','Back',
      'ToggleFullscreen','GoHome','GoToSettings','DisplayMessage','SendString'],
    SupportsMediaControl: true,
    SupportsContentUploading: false,
    SupportsPersistentIdentifier: true,
    DeviceProfile: deviceProfile()
  }, function () {});
}
function connectSocket() {
  if (!state.token || !window.WebSocket) return;
  if (state.socket) { try { state.socket.close(); } catch (e) {} }
  var base = state.server.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  var url = base + '/embywebsocket?api_key=' + encodeURIComponent(state.token) +
    '&deviceId=' + encodeURIComponent(state.deviceId);
  try {
    var ws = new WebSocket(url);
    state.socket = ws;
    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      handleSocketMessage(msg);
    };
    ws.onclose = function () {
      if (state.socket === ws && state.token) {
        state.socketRetry = setTimeout(connectSocket, 15000);
      }
    };
  } catch (e) {}
}
function handleSocketMessage(msg) {
  var data = msg.Data || {};
  if (msg.MessageType === 'Playstate') {
    if (data.Command === 'Stop') finishPlayback(false);
    else if (data.Command === 'Pause' && state.playing && !state.playing.paused) togglePause();
    else if (data.Command === 'Unpause' && state.playing && state.playing.paused) togglePause();
    else if (data.Command === 'NextTrack') playNextInQueue(1);
    else if (data.Command === 'PreviousTrack') playNextInQueue(-1);
    else if (data.Command === 'Seek' && state.playing) {
      var target = (data.SeekPositionTicks || 0) / 10000;
      seekBy(target - state.playing.positionMs);
    }
  } else if (msg.MessageType === 'Play') {
    var ids = data.ItemIds || [];
    if (!ids.length) return;
    api('GET', '/Users/' + state.userId + '/Items/' + ids[0] + '?' + ITEM_FIELDS, null, function (err, item) {
      if (err || !item) return;
      state.detailItem = item;
      state.sourceIndex = 0;
      setupDetailSource();
      startPlayback(item, false, false, data.StartPositionTicks || 0);
    });
  } else if (msg.MessageType === 'NotificationAdded') {
    if (data && (data.Name || data.Description)) showServerNotification(data);
    else fetchNotifications();
  } else if (msg.MessageType === 'ServerRestarting') {
    showToast('服务器通知', '服务器正在重启，播放可能会中断', 'warning', 0);
  } else if (msg.MessageType === 'ServerShuttingDown') {
    showToast('服务器通知', '服务器正在关闭', 'error', 0);
  } else if (msg.MessageType === 'RestartRequired') {
    showToast('服务器通知', '服务器需要重启才能完成更新', 'warning', 0);
  } else if (msg.MessageType === 'LibraryChanged') {
    var added = (data.ItemsAdded || []).length;
    if (added && Date.now() - state.lastLibraryToastAt > 30000) {
      state.lastLibraryToastAt = Date.now();
      showToast('媒体库更新', '新增了 ' + added + ' 项内容', 'info', 6000);
    }
  } else if (msg.MessageType === 'UserDeleted') {
    if (String(data) === String(state.userId) || (data && data.Id === state.userId)) {
      showToast('账号通知', '当前用户已被服务器删除', 'error', 0);
    }
  } else if (msg.MessageType === 'GeneralCommand') {
    var name = data.Name;
    if (name === 'DisplayMessage' && data.Arguments) {
      // e.g. WatchingEye time-limit warnings and admin messages.
      showToast(data.Arguments.Header || '服务器消息', data.Arguments.Text || '',
        'warning', 0);
      showOsd();
    } else if (name === 'GoHome') { showView('browse'); openMenuItem(state.menu[0]); }
    else if (name === 'GoToSettings') openSettings();
    else if (name === 'SendString' && data.Arguments) {
      $('search-input').value = data.Arguments.String || '';
      showView('browse');
      doSearch();
    }
  }
}

var trackMenu = null;
function openTrackMenu(type) {
  if (!state.playing || !state.playing.source) return;
  var streams = streamsOf(state.playing.source, type);
  var options = streams.map(function (st) {
    return { index: st.Index, label: streamLabel(st) };
  });
  if (type === 'subtitle') options.unshift({ index: -1, label: '关闭字幕' });
  if (!options.length) {
    $('player-status').textContent = type === 'audio' ? '没有可选音轨' : '没有可选字幕';
    showOsd(); return;
  }
  var current = type === 'audio' ? state.audioIndex : state.subtitleIndex;
  var sel = 0;
  options.forEach(function (o, i) { if (o.index === current) sel = i; });
  trackMenu = { type: type, options: options, sel: sel };
  renderTrackMenu();
}
function renderTrackMenu() {
  var el = $('track-menu');
  if (!trackMenu) { el.className = 'hidden'; el.innerHTML = ''; return; }
  el.className = '';
  el.innerHTML = '<div class="track-title">' +
    (trackMenu.type === 'audio' ? '音轨 / 语言' : '字幕') + '</div>' +
    trackMenu.options.map(function (o, i) {
      var cur = o.index === (trackMenu.type === 'audio' ? state.audioIndex : state.subtitleIndex);
      return '<div class="track-item' + (i === trackMenu.sel ? ' focused' : '') + '">' +
        (cur ? '● ' : '○ ') + esc(o.label) + '</div>';
    }).join('') +
    '<div class="track-hint">↑/↓ 选择　确认切换　返回关闭</div>';
}
function closeTrackMenu() { trackMenu = null; renderTrackMenu(); }
function applyTrackMenu() {
  if (!trackMenu || !state.playing) return;
  var type = trackMenu.type;
  var chosen = trackMenu.options[trackMenu.sel].index;
  closeTrackMenu();
  if (type === 'subtitle') {
    state.subtitleIndex = chosen;
    // Text subtitles switch instantly without restarting the stream.
    loadSubtitle(state.playing.item, state.playing.source,
      state.playing.method === 'Transcode' ? (state.playing.startTicks || 0) : 0);
    $('player-status').textContent = chosen < 0 ? '字幕已关闭' : '字幕已切换';
    showOsd();
    return;
  }
  if (chosen === state.audioIndex) return;
  state.audioIndex = chosen;
  var item = state.playing.item;
  var posTicks = Math.floor(state.playing.positionMs * 10000);
  var wasTranscode = state.playing.method === 'Transcode';
  var oldSession = state.playing.playSessionId;
  $('player-status').textContent = '正在切换音轨…';
  stopPlayerEngine();
  if (wasTranscode && oldSession) {
    api('DELETE', '/Videos/ActiveEncodings?DeviceId=' +
      encodeURIComponent(state.deviceId) + '&PlaySessionId=' +
      encodeURIComponent(oldSession), null, function () {
        setTimeout(function () { startPlayback(item, true, true, posTicks); }, 400);
      });
  } else {
    startPlayback(item, true, wasTranscode, posTicks);
  }
}
function cyclePlaybackTrack(type) {
  if (!state.playing) return;
  var item = state.playing.item;
  var posTicks = Math.floor(state.playing.positionMs * 10000);
  state.detailItem = item;
  // detailSource may be the PlaybackInfo source; keep its stream list.
  if (state.playing.source) state.detailSource = state.playing.source;
  cycleStream(type);
  $('player-status').textContent = type === 'audio' ? '正在切换音轨…' : '正在切换字幕…';
  stopPlayerEngine();
  startPlayback(item, true, state.playing.method === 'Transcode', posTicks);
}
function cycleSpeed() {
  var speeds = [1, 1.25, 1.5, 2, 0.75];
  state.speed = speeds[(speeds.indexOf(state.speed) + 1) % speeds.length];
  try {
    if (state.player && state.player.engine === 'avplay') webapis.avplay.setSpeed(Math.round(state.speed * 100));
    else $('html-player').playbackRate = state.speed;
  } catch (e) {}
  $('player-status').textContent = '播放速度 ' + state.speed + '×';
  showOsd();
}
function introChapter(item) {
  var chapters = (item && item.Chapters) || [];
  for (var i = 0; i < chapters.length; i++) {
    var ch = chapters[i];
    var marker = lower(ch.MarkerType || ch.Name || '');
    if (marker.indexOf('intro') >= 0 || marker.indexOf('片头') >= 0 || marker === 'opening') {
      var end = chapters[i + 1] ? chapters[i + 1].StartPositionTicks : null;
      if (end) return { start: ch.StartPositionTicks || 0, end: end };
    }
  }
  return null;
}
function maybeIntroSkip(positionMs) {
  if (!state.playing || state.settings.introSkip === 'off') return;
  var intro = introChapter(state.playing.item);
  if (!intro) return;
  var posTicks = positionMs * 10000;
  if (posTicks >= intro.start && posTicks < intro.end - 10000000) {
    if (state.settings.introSkip === 'auto') {
      if (!state.playing._introSkipped) {
        state.playing._introSkipped = true;
        seekBy(intro.end / 10000 - positionMs);
      }
    } else {
      $('player-status').textContent = '按绿色键 / G 跳过片头';
    }
  }
}
function skipIntro() {
  if (!state.playing) return;
  var intro = introChapter(state.playing.item);
  if (intro) seekBy(intro.end / 10000 - state.playing.positionMs);
}

/* ---------------- Remote / keyboard ---------------- */
var loginFocus = 0;
function loginElements() {
  if (state.loginMode === 'host') {
    var hostEls = [];
    var hl = $('host-list');
    if (hl && hl.querySelectorAll) {
      var cards = hl.querySelectorAll('button');
      for (var hi = 0; hi < cards.length; hi++) hostEls.push(cards[hi]);
    }
    return hostFormOpen ? hostEls.concat([$('server'), $('port'), $('connect-btn')]) : hostEls;
  }
  if (state.loginMode === 'credential') {
    return state.credentialManual
      ? [$('username'), $('password'), $('login-btn'), $('credential-back')]
      : [$('password'), $('login-btn'), $('credential-back')];
  }
  var els = [];
  var list = $('account-list');
  var nodes = list && list.querySelectorAll ? list.querySelectorAll('button') : (list ? list.children : []);
  if (nodes) {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.getAttribute && (n.getAttribute('data-row') != null ||
          n.getAttribute('data-adduser') != null ||
          n.getAttribute('data-changehost') != null)) els.push(n);
    }
  }
  return els;
}
function focusLogin(idx) {
  if (state.loginMode === 'host' && hostFormOpen && idx <= state.hosts.length) hideHostForm();
  var els = loginElements();
  if (!els.length) { loginFocus = 0; return; }
  loginFocus = Math.max(0, Math.min(els.length - 1, idx));
  els.forEach(function (el, i) {
    var base = (el.id === 'login-btn' || el.id === 'connect-btn') ? 'primary' :
      (el.getAttribute && el.getAttribute('data-host') != null) ? 'host-card' :
      (el.getAttribute && el.getAttribute('data-delhost') != null) ? 'host-delete' :
      (el.getAttribute && (el.getAttribute('data-row') != null ||
        el.getAttribute('data-changehost') != null)) ? 'user-card' : '';
    el.className = base + (i === loginFocus ? ' focused' : '');
  });
  if (els[loginFocus].focus) els[loginFocus].focus();
  if (els[loginFocus].scrollIntoView) els[loginFocus].scrollIntoView({ block: 'nearest' });
}
function moveGrid(dx, dy) {
  var cols = 6;
  if (state.focusArea === 'toolbar') {
    if (dy > 0) state.focusArea = state.items.length ? 'grid' : 'menu';
    else if (dx !== 0) state.toolbarIndex = Math.max(0, Math.min(3, state.toolbarIndex + dx));
    renderGrid();
    return;
  }
  if (state.focusArea === 'menu') {
    if (dx > 0 && state.items.length) { state.focusArea = 'grid'; }
    else if (dy !== 0) {
      state.menuIndex = Math.max(0, Math.min(state.menu.length - 1, state.menuIndex + dy));
    }
    renderGrid();
    return;
  }
  var next = state.gridIndex + dx + dy * cols;
  if (dy < 0 && state.gridIndex < cols) { state.focusArea = 'toolbar'; renderGrid(); return; }
  if (dx < 0 && state.gridIndex % cols === 0) { state.focusArea = 'menu'; renderGrid(); return; }
  if (next >= 0 && next < state.items.length) state.gridIndex = next;
  renderGrid();
}
function onKey(e) {
  var code = e.keyCode || e.which;
  var key = e.key || '';
  var isBack = code === 10009 || code === 461 || key === 'Escape' || key === 'BrowserBack';
  var isEnter = code === 13 || key === 'Enter';
  var isInfo = code === 457 || key === 'i' || key === 'I' || key === 'Info';

  if (state.toasts.length && (isEnter || isBack)) {
    dismissTopToast();
    e.preventDefault(); return;
  }
  if (isInfo && (state.view === 'player' || state.view === 'detail')) {
    var d = $('diagnostics');
    if (state.view === 'player') { if (d.className === 'hidden') showDiagnostics(); else d.className = 'hidden'; }
    else $('detail-status').textContent = state.diagnostics;
    e.preventDefault(); return;
  }

  if (state.view === 'login') {
    if (hostMenu) {
      if (isBack) closeHostMenu();
      else if (code === 38) { hostMenu.sel = Math.max(0, hostMenu.sel - 1); hostMenu.armed = false; renderHostMenu(); }
      else if (code === 40) { hostMenu.sel = Math.min(2, hostMenu.sel + 1); hostMenu.armed = false; renderHostMenu(); }
      else if (isEnter) applyHostMenu();
      e.preventDefault(); return;
    }
    var els = loginElements();
    var focused = els[loginFocus];
    var rowIdx = focused && focused.getAttribute ? focused.getAttribute('data-row') : null;
    var row = rowIdx != null ? state.accountRows[+rowIdx] : null;
    if ((code === 403 || key === 'ColorF0Red') && state.loginMode === 'host' &&
        focused && focused.getAttribute && focused.getAttribute('data-host') != null) {
      deleteHost(+focused.getAttribute('data-host'));
      e.preventDefault(); return;
    }
    if (isBack) {
      if (state.loginMode === 'host' && hostFormOpen) { hideHostForm(); focusLogin(state.hosts.length); }
      else if (state.loginMode === 'credential') { showAccountManagement(state.hostServer); }
      else if (state.loginMode === 'accounts') { showHostScreen(); }
      else if (state.hostServer) { showAccountManagement(state.hostServer); }
      e.preventDefault();
    }
    else if (code === 40 || code === 38 || code === 39 || code === 37) {
      // Spatial navigation matching the on-screen layout.
      var dir = code === 40 ? 'down' : code === 38 ? 'up' : code === 39 ? 'right' : 'left';
      var cards = state.loginMode === 'host' ? state.hosts.length + 1 :
        state.loginMode === 'accounts' ? els.length : 0;
      var next = loginFocus;
      if (state.loginMode === 'credential') {
        next = loginFocus + (dir === 'down' || dir === 'right' ? 1 : -1);
      } else if (state.loginMode === 'host' && cards > 0) {
        // Rows: host cards, then IP/port/connect below.
        if (dir === 'right' || dir === 'left') {
          if (loginFocus < cards) {
            var col = loginFocus % 3;
            if (dir === 'right' && col < 2 && loginFocus + 1 < cards) next = loginFocus + 1;
            if (dir === 'left' && col > 0) next = loginFocus - 1;
          }
        } else if (dir === 'down') {
          if (loginFocus < cards) next = loginFocus + 3 < cards ? loginFocus + 3 : cards;
          else next = Math.min(els.length - 1, loginFocus + 1);
        } else { // up
          if (loginFocus < cards) next = loginFocus - 3 >= 0 ? loginFocus - 3 : loginFocus;
          else if (loginFocus === cards) next = Math.max(0, cards - 1);
          else next = loginFocus - 1;
        }
      } else if (dir === 'right' || dir === 'left') {
        if (loginFocus < cards) {
          var col2 = loginFocus % 3;
          if (dir === 'right' && col2 < 2 && loginFocus + 1 < cards) next = loginFocus + 1;
          if (dir === 'left' && col2 > 0) next = loginFocus - 1;
        }
      } else if (dir === 'down') {
        if (loginFocus < cards) next = loginFocus + 3 < cards ? loginFocus + 3 : cards;
        else next = Math.min(els.length - 1, loginFocus + 1);
      } else { // up
        if (loginFocus < cards) next = loginFocus - 3 >= 0 ? loginFocus - 3 : loginFocus;
        else if (loginFocus === cards) next = Math.max(0, cards - 1);
        else next = loginFocus - 1;
      }
      focusLogin(next);
      e.preventDefault();
    }
    else if (isEnter && focused && focused.getAttribute && focused.getAttribute('data-addhost') != null) {
      showHostForm();
      e.preventDefault();
    }
    else if (isEnter && focused && focused.getAttribute && focused.getAttribute('data-host') != null) {
      openHostMenu(+focused.getAttribute('data-host'));
      e.preventDefault();
    }
    else if (isEnter && focused === $('connect-btn')) { connectHost(); e.preventDefault(); }
    else if (isEnter && focused === $('login-btn')) { login(); e.preventDefault(); }
    else if (isEnter && focused === $('credential-back')) { showAccountManagement(state.hostServer); e.preventDefault(); }
    else if (isEnter && row) { selectAccountRow(row); e.preventDefault(); }
    else if (isEnter && focused && focused.getAttribute && focused.getAttribute('data-changehost') != null) {
      showHostScreen(); e.preventDefault();
    }
    else if (isEnter) { focusLogin(loginFocus + 1); e.preventDefault(); }
    return;
  }
  if (state.view === 'browse') {
    if (state.searchOpen) {
      if (isBack) { closeSearchPopup(); e.preventDefault(); }
      else if (isEnter) { doSearch(); e.preventDefault(); }
      return;
    }
    if (isBack) { if (!browseBack()) { /* stay */ } e.preventDefault(); }
    else if (code === 37) { moveGrid(-1, 0); e.preventDefault(); }
    else if (code === 39) { moveGrid(1, 0); e.preventDefault(); }
    else if (code === 38) { moveGrid(0, -1); e.preventDefault(); }
    else if (code === 40) { moveGrid(0, 1); e.preventDefault(); }
    else if (isEnter) {
      if (state.focusArea === 'menu') openMenuItem(state.menu[state.menuIndex]);
      else if (state.focusArea === 'toolbar') runToolbarAction();
      else activateItem(state.items[state.gridIndex]);
      e.preventDefault();
    }
    return;
  }
  if (state.view === 'settings') {
    if (isBack) { showView('browse'); renderGrid(); e.preventDefault(); }
    else if (code === 40) { state.settingsIndex = Math.min(settingsRows().length - 1, state.settingsIndex + 1); renderSettings(); e.preventDefault(); }
    else if (code === 38) { state.settingsIndex = Math.max(0, state.settingsIndex - 1); renderSettings(); e.preventDefault(); }
    else if (isEnter) { runSetting(); e.preventDefault(); }
    return;
  }
  if (state.view === 'photo') {
    if (isBack) {
      if (state.slideshowTimer) { clearInterval(state.slideshowTimer); state.slideshowTimer = null; }
      showView('browse'); renderGrid(); e.preventDefault();
    }
    else if (code === 37) { movePhoto(-1); e.preventDefault(); }
    else if (code === 39) { movePhoto(1); e.preventDefault(); }
    else if (isEnter) { toggleSlideshow(); e.preventDefault(); }
    return;
  }
  if (state.view === 'detail') {
    if (isBack) { showView('browse'); renderGrid(); e.preventDefault(); }
    else if (code === 39 || code === 40) {
      state.detailIndex = Math.min(state.detailActions.length - 1, state.detailIndex + 1); renderDetail(); e.preventDefault();
    } else if (code === 37 || code === 38) {
      state.detailIndex = Math.max(0, state.detailIndex - 1); renderDetail(); e.preventDefault();
    } else if (isEnter) { runDetailAction(); e.preventDefault(); }
    return;
  }
  if (state.view === 'player') {
    if (trackMenu) {
      if (isBack) closeTrackMenu();
      else if (code === 38) { trackMenu.sel = Math.max(0, trackMenu.sel - 1); renderTrackMenu(); }
      else if (code === 40) { trackMenu.sel = Math.min(trackMenu.options.length - 1, trackMenu.sel + 1); renderTrackMenu(); }
      else if (isEnter) applyTrackMenu();
      e.preventDefault(); return;
    }
    if (isBack && state.nextTimer) {
      clearTimeout(state.nextTimer); state.nextTimer = null;
      $('player-status').textContent = '';
      showView('detail'); renderDetail(); e.preventDefault();
    }
    else if (isBack) { finishPlayback(false); e.preventDefault(); }
    else if (isEnter && state.nextTimer) {
      clearTimeout(state.nextTimer); state.nextTimer = null;
      playNextInQueue(1); e.preventDefault();
    }
    else if (isEnter || code === 415 || code === 19 || code === 10252 || key === ' ') { togglePause(); e.preventDefault(); }
    else if (code === 37 || code === 412) { seekBy(-30000); e.preventDefault(); }
    else if (code === 39 || code === 417) { seekBy(30000); e.preventDefault(); }
    else if (code === 38) { openTrackMenu('audio'); e.preventDefault(); }
    else if (code === 40) { openTrackMenu('subtitle'); e.preventDefault(); }
    else if (code === 427 || code === 33) { playNextInQueue(1); e.preventDefault(); }
    else if (code === 428 || code === 34) { playNextInQueue(-1); e.preventDefault(); }
    else if (code === 404 || key === 'g' || key === 'G') { skipIntro(); e.preventDefault(); }
    else if (code === 403 || key === 'r' || key === 'R') { cycleSpeed(); e.preventDefault(); }
    else if (code === 405 || key === 'y' || key === 'Y') {
      state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
      $('player-status').textContent = '循环：' + ({off:'关',all:'全部',one:'单曲/单集'})[state.repeat];
      showOsd(); e.preventDefault();
    }
    else if (code === 413) { finishPlayback(false); e.preventDefault(); }
    else showOsd();
  }
}
function registerKeys() {
  try {
    if (window.tizen && tizen.tvinputdevice && tizen.tvinputdevice.registerKeyBatch) {
      tizen.tvinputdevice.registerKeyBatch([
        'MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop',
        'MediaRewind', 'MediaFastForward', 'Info', 'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue'
      ]);
    }
  } catch (e) {}
}
function init() {
  registerKeys();
  document.addEventListener('keydown', onKey);
  $('login-btn').onclick = login;
  $('connect-btn').onclick = connectHost;
  $('credential-back').onclick = function () { showAccountManagement(state.hostServer); };
  applySubtitleStyle();
  ['tool-search','tool-sort','tool-filter','tool-refresh'].forEach(function (id, i) {
    $(id).onclick = function () { state.focusArea = 'toolbar'; state.toolbarIndex = i + 1; runToolbarAction(); };
  });
  $('search-input').onkeydown = function (e) {
    if ((e.keyCode || e.which) === 13) { doSearch(); e.preventDefault(); e.stopPropagation(); }
  };
  loadAccounts();
  loadHosts();
  var active = findAccount(state.accountKey) ||
    state.accounts.filter(function (a) { return a.token; })[0];
  if (active) {
    state.hostServer = active.server;
    showAccountManagement(active.server);
  } else {
    state.server = load('server') || '';
    $('server').value = serverDisplay(state.server);
    showHostScreen();
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.view === 'player' && state.playing && !state.playing.paused) togglePause();
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

/* Exported only for local unit checks; harmless on the TV. */
window.__embyTizenLiteTest = {
  deviceProfile: deviceProfile,
  chooseAudio: chooseAudio,
  chooseSubtitle: chooseSubtitle,
  parseCues: parseCues,
  normalizeServer: normalizeServer,
  genericItemsPath: genericItemsPath,
  introChapter: introChapter,
  settingsRows: settingsRows,
  showToast: showToast,
  dismissTopToast: dismissTopToast,
  handleSocketMessage: handleSocketMessage,
  fetchNotifications: fetchNotifications,
  startAddUser: startAddUser,
  connectHost: connectHost,
  showAccountManagement: showAccountManagement,
  recordHost: recordHost,
  switchAccount: switchAccount,
  renderHostCards: renderHostCards,
  renderAccountList: renderAccountList,
  sourceIsDolbyVision: sourceIsDolbyVision,
  startPlayback: startPlayback,
  loadAccounts: loadAccounts,
  upsertAccount: upsertAccount,
  switchAccount: switchAccount,
  accountRequiresCredential: accountRequiresCredential,
  removeAccount: removeAccount,
  accountKeyOf: accountKeyOf,
  state: state
};
})();
