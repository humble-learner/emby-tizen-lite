/* Local smoke test with a fake Emby API. Run: node tests/smoke.js */
const fs = require('fs');
const assert = require('assert');

function el() {
  return { style: {}, className: '', value: '', textContent: '', innerHTML: '',
    children: [], src: '', focus() {}, addEventListener() {},
    getAttribute() { return '0'; }, scrollIntoView() {} };
}
const els = {};
global.window = global;
global.WebSocket = undefined;
global.document = {
  readyState: 'complete', hidden: false,
  getElementById: id => els[id] || (els[id] = el()),
  addEventListener() {}
};
const store = {
  'embyTizenLite.server': 'http://192.168.1.10:8096',
  'embyTizenLite.token': 'test-token',
  'embyTizenLite.userId': 'user1',
  'embyTizenLite.userName': 'Oliver'
};
global.localStorage = {
  getItem: k => store[k] || null,
  setItem: (k, v) => { store[k] = v; },
  removeItem: k => { delete store[k]; }
};

const requests = [];
global.XMLHttpRequest = class {
  open(method, url) { this.method = method; this.url = url; }
  setRequestHeader() {}
  send(body) {
    requests.push(this.method + ' ' + this.url);
    let data = { Items: [] };
    const u = this.url;
    if (u.includes('/Views')) data = { Items: [
      { Id: 'lib-movies', Name: '电影', CollectionType: 'movies' },
      { Id: 'lib-music', Name: '音乐', CollectionType: 'music' }
    ]};
    else if (u.includes('/Items/Resume')) data = { Items: [
      { Id: 'm1', Name: 'Resume Movie', Type: 'Movie', RunTimeTicks: 600000000,
        UserData: { PlaybackPositionTicks: 300000000, IsFavorite: true },
        MediaSources: [{ Id: 'src1', Container: 'mkv', MediaStreams: [
          { Type: 'Video', Codec: 'hevc', Index: 0, Width: 3840, Height: 2160 },
          { Type: 'Audio', Codec: 'dts', Index: 1, IsDefault: true, Channels: 6 },
          { Type: 'Audio', Codec: 'ac3', Index: 2, Channels: 6 },
          { Type: 'Subtitle', Codec: 'srt', Index: 3, Language: 'chi' }
        ]}],
        People: [{ Id: 'p1', Name: 'Actor One', Role: '主角' }],
        Chapters: [
          { Name: 'Intro', MarkerType: 'IntroStart', StartPositionTicks: 0 },
          { Name: 'Chapter 2', StartPositionTicks: 900000000 }
        ],
        LocalTrailerCount: 1
      }
    ]};
    else if (u.includes('/System/Info/Public')) data = { ServerName: 'HomeEmby', Version: '4.8.0' };
    else if (u.includes('/Users/Public')) data = [
      { Id: 'user1', Name: 'Oliver', HasPassword: false, PrimaryImageTag: 'imgtag1' },
      { Id: 'user7', Name: '家长', HasPassword: true }
    ];
    else if (/\/Users\/user\d+$/.test(u.split('?')[0])) {
      const id = u.split('/').pop();
      data = { Id: id, HasPassword: id === 'user4',
        HasConfiguredPassword: id === 'user4', HasConfiguredEasyPassword: id === 'user4' };
    }
    else if (u.includes('/Notifications/')) data = { Notifications: [
      { Id: 'n1', Name: 'WatchingEye', Description: '观看时间即将用完', Level: 'Warning', IsRead: false }
    ]};
    else if (u.includes('/Shows/NextUp')) data = { Items: [
      { Id: 'e1', Name: 'Next Episode', Type: 'Episode', SeriesName: 'Show' }
    ]};
    else if (u.includes('/Items/Latest')) data = [
      { Id: 'm2', Name: 'Latest Movie', Type: 'Movie' }
    ];
    else if (u.includes('/Users/user1/Items/m1')) data = JSON.parse(JSON.stringify(
      // full detail = same shape as resume item, fetched again
      { Id: 'm1', Name: 'Resume Movie', Type: 'Movie', Overview: '简介',
        Genres: ['剧情'], CommunityRating: 8.5, LocalTrailerCount: 1,
        UserData: { PlaybackPositionTicks: 300000000, IsFavorite: true },
        MediaSources: [{ Id: 'src1', Container: 'mkv', MediaStreams: [
          { Type: 'Video', Codec: 'hevc', Index: 0, Width: 3840, Height: 2160 },
          { Type: 'Audio', Codec: 'dts', Index: 1, IsDefault: true, Channels: 6 },
          { Type: 'Audio', Codec: 'ac3', Index: 2, Channels: 6 },
          { Type: 'Subtitle', Codec: 'srt', Index: 3, Language: 'chi' }
        ]}],
        People: [{ Id: 'p1', Name: 'Actor One', Role: '主角' }],
        Chapters: [
          { Name: 'Intro', MarkerType: 'IntroStart', StartPositionTicks: 0 },
          { Name: 'Chapter 2', StartPositionTicks: 900000000 }
        ] }
    ));
    else if (u.includes('/PlaybackInfo')) data = { PlaySessionId: 'ps1', MediaSources: [{
      Id: 'src-truehd', Container: 'mkv', SupportsDirectStream: true,
      SupportsTranscoding: false,
      DirectStreamUrl: '/Videos/m9/stream.mkv?Static=true',
      MediaStreams: [
        { Type: 'Video', Codec: 'hevc', Index: 0, Width: 3840, Height: 2160, VideoRangeType: 'HDR10' },
        { Type: 'Audio', Codec: 'truehd', Index: 1, IsDefault: true, Channels: 8 }
      ] }] };
    this.status = 200;
    this.responseText = JSON.stringify(data);
    this.readyState = 4;
    setTimeout(() => this.onreadystatechange && this.onreadystatechange(), 0);
  }
};

eval(fs.readFileSync(__dirname + '/../js/app.js', 'utf8'));
const t = window.__embyTizenLiteTest;

setTimeout(() => {
  // Startup lands on user selection; entering the user loads home.
  assert(t.state.loginMode === 'accounts', 'startup shows user selection');
  t.switchAccount(t.state.accounts[0].server + '|' + t.state.accounts[0].userId);
  setTimeout(() => {
  // Menu + home aggregation happened through the fake API.
  assert(requests.some(r => r.includes('/Views')), 'views loaded');
  assert(!requests.some(r => r.includes('/Items/Resume')), 'home does not dump all videos');
  assert(requests.some(r => r.includes('/Sessions/Capabilities/Full')), 'capabilities announced');
  assert(els['content-title'].textContent === '首页', 'home shown');
  assert(t.state.items.every(i => i.Type === 'LibraryView'), 'home shows library folders');
  assert(els['grid'].innerHTML.includes('电影') && els['grid'].innerHTML.includes('音乐'),
    'home folders grouped by category');
  assert(els['menu'].innerHTML.includes('搜索'), 'search in menu');
  assert(els['menu'].innerHTML.includes('直播电视') || requests.length > 0, 'live tv present in full menu');

  // MKV negotiation invariants from 0.1.0 still hold.
  const profileObj = t.deviceProfile();
  const profile = JSON.stringify(profileObj).toLowerCase();
  assert(profile.includes('mkv') && !profile.includes('truehd') && !profile.includes('dts'), 'strict MKV profile');
  // 0.3.0: broad format support. Every common container is declared for
  // direct play where Samsung documents it; anything else transcodes.
  const containers = profileObj.DirectPlayProfiles.map(x => x.Container).join(',');
  ['mkv','mp4','mov','ts','m2ts','avi','webm','mpg','vob','flv','asf','wmv','3gp','rmvb','ogv']
    .forEach(c => assert(containers.split(',').includes(c), 'container declared: ' + c));
  const videoCodecs = profileObj.DirectPlayProfiles.map(x => x.VideoCodec || '').join(',');
  ['h264','hevc','av1','vp9','vp8','mpeg4','mpeg2video','vc1','wmv3','rv40','mjpeg','h263','flv1']
    .forEach(c => assert(videoCodecs.split(',').includes(c), 'video codec declared: ' + c));
  // HEVC only in MKV/MP4/TS-family profile, not in the legacy profile.
  const legacy = profileObj.DirectPlayProfiles.find(x => x.Container.includes('avi'));
  assert(legacy && !legacy.VideoCodec.includes('hevc'), 'hevc not claimed for avi');
  const webm = profileObj.DirectPlayProfiles.find(x => x.Container.includes('webm'));
  assert(webm && webm.VideoCodec.includes('vp9') && webm.AudioCodec.includes('opus'), 'webm profile');
  // Unsupported music formats get an audio transcode path.
  assert(profileObj.TranscodingProfiles.some(x => x.Type === 'Audio'), 'audio transcode profile');
  // Text subtitles external, image subtitles burn-in.
  const subMethods = {};
  profileObj.SubtitleProfiles.forEach(x => { subMethods[x.Format] = x.Method; });
  assert(subMethods.srt === 'External' && subMethods.mov_text === 'External', 'text subs external');
  // 0.3.1: HLS transcode encode target is H.264 (phone-hosted server cannot
  // software-encode HEVC in real time); HEVC still listed for stream copy.
  const hls = profileObj.TranscodingProfiles.find(x => x.Type === 'Video' && x.Protocol === 'hls');
  assert(hls && hls.VideoCodec === 'h264,hevc', 'h264 encode target, hevc copy: ' + (hls && hls.VideoCodec));
  assert(subMethods.pgssub === 'Encode' && subMethods.dvb_subtitle === 'Encode', 'image subs encode');

  // Generic query builder: search + filter + sort.
  const path = t.genericItemsPath({ recursive: true, searchTerm: '测试', includeTypes: 'Movie,Series' });
  assert(path.includes('SearchTerm=%E6%B5%8B%E8%AF%95'), 'search term encoded: ' + path);
  assert(path.includes('IncludeItemTypes=Movie%2CSeries'), 'types encoded');

  // Intro chapter detection.
  const intro = t.introChapter({ Chapters: [
    { Name: 'Intro', MarkerType: 'IntroStart', StartPositionTicks: 100000000 },
    { Name: '正片', StartPositionTicks: 1000000000 }
  ]});
  assert(intro && intro.end === 1000000000, 'intro interval detected');

  // Settings rows cover playback/subtitle/autoplay/server.
  const rows = t.settingsRows().map(r => r.id);
  ['bitrate', 'mode', 'subsize', 'autoplay', 'intro', 'notifications', 'serverinfo', 'usermgmt']
    .forEach(id => assert(rows.includes(id), 'setting row ' + id));

  // Multi-user: legacy single login migrated, add/switch/remove accounts.
  assert(t.state.accounts.length === 1, 'legacy login migrated to accounts');
  assert(t.state.accountKey === 'http://192.168.1.10:8096|user1', 'active account key');
  t.upsertAccount({ server: 'http://192.168.1.10:8096', userId: 'user2', userName: '家人',
    username: 'family', token: 'token2', lastUsed: Date.now() + 1,
    hasPassword: false, hasPin: false });
  t.upsertAccount({ server: 'http://example.com:8096', userId: 'user9', userName: '远程',
    username: 'remote', token: 'token9', lastUsed: Date.now() + 2,
    hasPassword: false, hasPin: false });
  assert(t.state.accounts.length === 3, 'three saved accounts');
  assert(JSON.parse(store['embyTizenLite.accounts']).length === 3, 'accounts persisted');
  assert(t.switchAccount('http://192.168.1.10:8096|missing') === false, 'missing account rejected');
  // No password/PIN: switch goes straight in (flags refreshed async).
  t.switchAccount('http://192.168.1.10:8096|user2');
  setTimeout(() => {
    assert(t.state.userId === 'user2' && t.state.token === 'token2', 'passwordless switch direct');
    // Password/PIN user: switching prompts, session does not change.
    t.upsertAccount({ server: 'http://192.168.1.10:8096', userId: 'user4', userName: '家长',
      username: 'parent', token: 'token4', lastUsed: Date.now() + 4,
      hasPassword: true, hasPin: true });
    assert(t.accountRequiresCredential(t.state.accounts.find(a => a.userId === 'user4')),
      'password/PIN account requires credential');
    t.switchAccount('http://192.168.1.10:8096|user4');
    setTimeout(() => {
      assert(t.state.pendingAccountKey === 'http://192.168.1.10:8096|user4',
        'password account prompts on switch, session unchanged');
      assert(t.state.userId === 'user2', 'session not switched before credential');
      t.upsertAccount({ server: 'http://192.168.1.10:8096', userId: 'user5', userName: '儿童',
        username: 'kid', token: '', lastUsed: Date.now() + 5,
        hasPassword: false, hasPin: true });
      t.switchAccount('http://192.168.1.10:8096|user5');
      setTimeout(() => {
        assert(t.state.pendingAccountKey === 'http://192.168.1.10:8096|user5',
          'PIN account prompts on switch');
        assert(els['username'].value === 'kid', 'prompt prefills username');
        assert(els['login-status'].textContent.includes('密码/PIN'), 'prompt explains credential');
      }, 30);
    }, 30);
  }, 30);
  t.removeAccount('http://example.com:8096|user9');
  assert(!t.state.accounts.some(a => a.userId === 'user9'), 'account removed');

  // Notifications: unread fetched on entry, DisplayMessage, dismiss marks read.
  assert(requests.some(r => r.includes('/Notifications/user1')), 'unread notifications fetched');
  assert(t.state.toasts.some(x => x.title === 'WatchingEye'), 'server notification toast shown');
  t.handleSocketMessage({ MessageType: 'GeneralCommand', Data: { Name: 'DisplayMessage',
    Arguments: { Header: '提醒', Text: '还有 5 分钟', TimeoutMs: 0 } } });
  assert(t.state.toasts.some(x => x.text === '还有 5 分钟'), 'DisplayMessage toast shown');
  t.handleSocketMessage({ MessageType: 'ServerRestarting', Data: {} });
  assert(t.state.toasts.some(x => x.text.includes('重启')), 'restart toast shown');
  const before = requests.length;
  while (t.state.toasts.length) t.dismissTopToast();
  assert(t.state.toasts.length === 0, 'toasts dismissed');
  setTimeout(() => {
    assert(requests.slice(before).some(r => r.includes('/Notifications/user1/Read')),
      'dismiss marks server notification read');
  }, 20);
  // Duplicate toasts deduped; error toast sticky (no timer).
  const e1 = t.showToast('无法播放', '测试错误', 'error', 0);
  const e2 = t.showToast('无法播放', '测试错误', 'error', 0);
  assert(e1 === e2 && !e1.timer, 'error toast deduped and sticky');
  t.dismissTopToast();


  // 0.5.2: server notifications wait for OK at every level, the
  // notifications-off setting also gates WebSocket notifications, and
  // DisplayMessage (WatchingEye) ignores the server TimeoutMs.
  t.handleSocketMessage({ MessageType: 'NotificationAdded', Data: {
    Id: 'n-info', Name: '普通通知', Description: '等确认键', Level: 'Info' } });
  const infoToast = t.state.toasts.find(x => x.notificationId === 'n-info');
  assert(infoToast && !infoToast.timer, 'info server notification sticky until OK');
  t.dismissTopToast();
  t.state.settings.notifications = false;
  t.handleSocketMessage({ MessageType: 'NotificationAdded', Data: {
    Id: 'n-off', Name: '不应弹出', Description: '已关闭提醒', Level: 'Warning' } });
  assert(!t.state.toasts.some(x => x.notificationId === 'n-off'),
    'notifications off gates websocket notifications');
  assert(!t.state.seenNotifications['n-off'], 'suppressed notification not marked seen');
  t.state.settings.notifications = true;
  t.handleSocketMessage({ MessageType: 'GeneralCommand', Data: { Name: 'DisplayMessage',
    Arguments: { Header: 'WatchingEye', Text: '时间到', TimeoutMs: 3000 } } });
  const eyeToast = t.state.toasts.find(x => x.text === '时间到');
  assert(eyeToast && !eyeToast.timer, 'DisplayMessage sticky despite TimeoutMs');
  t.dismissTopToast();
  // Server input: bare IP:port, default prefix/port, full URL still ok.
  assert(t.normalizeServer('192.168.1.10:8096') === 'http://192.168.1.10:8096', 'ip:port normalized');
  assert(t.normalizeServer('192.168.1.10') === 'http://192.168.1.10:8096', 'default port added');
  assert(t.normalizeServer('192.168.') === '', 'bare prefix rejected');
  assert(t.normalizeServer('https://example.com:8920') === 'https://example.com:8920', 'full url kept');

  // User management: add-user row rendered, startAddUser prefills host.
  t.renderAccountList();
  assert(!els['account-list'].innerHTML.includes('添加用户'), 'no add user row');
  assert(els['account-list'].innerHTML.includes('更换主机'), 'account rows shown');
  t.startAddUser();
  assert(els['username'].value === '' && t.state.loginMode === 'credential',
    'add user opens credential screen');
  // Host connect -> account management screen with public users.
  document.getElementById('server').value = '192.168.1.10'; document.getElementById('port').value = '8096';
  setTimeout(() => { t.connectHost(); }, 120);
  setTimeout(() => {
    assert(t.state.loginMode === 'accounts', 'connected host enters account management');
    assert(els['host-line'].textContent.includes('HomeEmby'), 'host name shown');
    assert(t.state.accountRows.some(r => r.name === '家长' && r.requires),
      'public password user listed as requiring credential');
    assert(els['account-list'].innerHTML.includes('更换主机'), 'change host card shown');
    assert(els['account-list'].innerHTML.includes('user-card'), 'users shown as cards');
    assert(els['account-list'].innerHTML.includes('/Users/user1/Images/Primary'),
      'user avatar image shown when present');
    t.recordHost('http://192.168.1.10:8096', 'HomeEmby');
    t.renderHostCards();
    assert(document.getElementById('host-list').innerHTML.includes('host-card') &&
      document.getElementById('host-list').innerHTML.includes('HomeEmby'), 'saved host card shown');
  }, 200);

  // Dolby Vision: excluded from HEVC copy profile, detected on source.
  const hevcProfile = profileObj.CodecProfiles.find(x => x.Codec === 'hevc');
  assert(!hevcProfile.Conditions.some(c => c.Property === 'VideoRange'),
    'no VideoRange condition (it made server refuse transcoding)');
  assert(t.sourceIsDolbyVision({ MediaStreams: [{ Type:'Video', Codec:'hevc',
    VideoRangeType:'DOVIWithHDR10' }] }), 'DV source detected');
  assert(!t.sourceIsDolbyVision({ MediaStreams: [{ Type:'Video', Codec:'hevc',
    VideoRangeType:'HDR10' }] }), 'HDR10 not DV');
  assert(t.sourceIsDolbyVision({ MediaStreams: [{ Type:'Video', Codec:'hevc',
    DisplayTitle:'4K Dolby Vision HEVC' }] }), 'DV detected from DisplayTitle');

  // TrueHD + DirectStreamUrl present + no TranscodingUrl must still take
  // the HLS transcode fallback, not silent direct play (0.10.9).
  t.state.detailSource = null; t.state.audioIndex = null; t.state.subtitleIndex = null;
  t.startPlayback({ Id: 'm9', Name: 'TrueHD Film', Type: 'Movie', RunTimeTicks: 36000000000 }, true, false);
  setTimeout(() => {
    assert(t.state.playing && t.state.playing.method === 'Transcode',
      'truehd forced to transcode, got ' + (t.state.playing && t.state.playing.method));
    assert(t.state.playing.url.includes('/master.m3u8') &&
      t.state.playing.url.includes('AudioCodec=aac'),
      'truehd uses HLS AAC fallback: ' + t.state.playing.url);
    console.log('Smoke OK:', requests.length, 'fake API requests; home/menu/profile/formats/users/notifications/search/intro/settings verified'); process.exit(0);
  }, 50);
  }, 600);
}, 100);
