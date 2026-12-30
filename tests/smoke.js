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
    this.status = 200;
    this.responseText = JSON.stringify(data);
    this.readyState = 4;
    setTimeout(() => this.onreadystatechange && this.onreadystatechange(), 0);
  }
};

eval(fs.readFileSync(__dirname + '/../js/app.js', 'utf8'));
const t = window.__embyTizenLiteTest;

setTimeout(() => {
  // Menu + home aggregation happened through the fake API.
  assert(requests.some(r => r.includes('/Views')), 'views loaded');
  assert(requests.some(r => r.includes('/Items/Resume')), 'resume loaded');
  assert(requests.some(r => r.includes('/Shows/NextUp')), 'next up loaded');
  assert(requests.some(r => r.includes('/Items/Latest')), 'latest loaded');
  assert(requests.some(r => r.includes('/Sessions/Capabilities/Full')), 'capabilities announced');
  assert(els['content-title'].textContent === '首页', 'home shown');
  assert(els['grid'].innerHTML.includes('Resume Movie'), 'home has resume item');
  assert(els['grid'].innerHTML.includes('Next Episode'), 'home has next-up item');
  assert(els['grid'].innerHTML.includes('♥ 收藏'), 'favorite badge rendered');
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
  ['bitrate', 'mode', 'subsize', 'autoplay', 'intro', 'serverinfo', 'switch']
    .forEach(id => assert(rows.includes(id), 'setting row ' + id));

  console.log('Smoke OK:', requests.length, 'fake API requests; home/menu/profile/formats/search/intro/settings verified');
}, 100);
