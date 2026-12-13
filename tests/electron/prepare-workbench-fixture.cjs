// Builds only synthetic fixtures before Electron starts its event loop.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const fixture = process.argv[2];
const photos = path.join(fixture, 'photos'), userData = path.join(fixture, 'userdata');
const importSource = path.join(fixture, 'import-source'), importDestination = path.join(fixture, 'import-destination');
const namedFixtures = Object.fromEntries(['reconcile-a','reconcile-b','classification','duplicates','mixed-media','import-empty-target'].map(name => [name,path.join(fixture,name)]));
Object.assign(namedFixtures, { photos, 'import-source':importSource, 'import-destination':importDestination });
for (const directory of [photos,userData,importSource,importDestination]) fs.mkdirSync(directory,{recursive:true});
const desktopHome = path.join(fixture, 'desktop-home'), applications = path.join(desktopHome, 'applications');
fs.mkdirSync(applications, { recursive: true });
fs.mkdirSync(path.join(fixture, 'desktop-system'));
const desktopEntry = name => `[Desktop Entry]\nType=Application\nName=${name}\nExec=/usr/bin/false %f\nCategories=Graphics;Photography;\n`;
fs.writeFileSync(path.join(applications, 'viewer.desktop'), desktopEntry('合成图像查看器'));
const linkedEntry = path.join(desktopHome, 'linked-entry');
fs.writeFileSync(linkedEntry, desktopEntry('合成链接查看器'));
fs.symlinkSync(linkedEntry, path.join(applications, 'linked.desktop'));
const oversizedEntry = path.join(applications, 'oversized.desktop');
fs.writeFileSync(oversizedEntry, desktopEntry('超大配置应用')); fs.truncateSync(oversizedEntry, 1024 * 1024 + 1);
const pipe = path.join(desktopHome, 'pipe'); execFileSync('mkfifo', [pipe]);
fs.symlinkSync(pipe, path.join(applications, 'linked-pipe.desktop'));
execFileSync('mkfifo', [path.join(applications, 'blocked.desktop')]);
(async () => {
  const source = process.env.PHOTO_QA_SAMPLE
    ? fs.readFileSync(process.env.PHOTO_QA_SAMPLE)
    : await require('sharp')({ create: { width: 800, height: 540, channels: 3, background: '#647982' } }).jpeg().toBuffer();
  const sample = await require('sharp')(source).withExif({ IFD0: {
    Make: 'Panasonic', Model: 'DC-S5M2', Software: 'Ver.3.7',
    // EXIF ImageDescription is ASCII; Chinese rendering is covered by filenames and UI tests.
    ImageDescription: 'Photography metadata layout regression: long keys and complete values must remain readable',
  }, IFD2: { ExposureTime: '1/250', FNumber: '56/10', ISOSpeedRatings: '400' } }).jpeg().toBuffer();
  for (let i = 0; i < 600; i++) fs.writeFileSync(path.join(photos, `IMG_${String(i).padStart(4, '0')}.JPG`), sample);
  fs.mkdirSync(path.join(photos, '中文子目录_晨光'));
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(photos, '中文子目录_晨光', `MORNING_${i}.JPG`), sample);
  fs.mkdirSync(path.join(photos, '中文子目录_晨光', '已复核'));
  fs.writeFileSync(path.join(photos, '中文子目录_晨光', '已复核', 'CHECKED.JPG'), sample);
  fs.writeFileSync(path.join(importSource, 'FIRST.JPG'), sample);
  fs.writeFileSync(path.join(importSource, 'SECOND.JPG'), sample);
  fs.writeFileSync(path.join(importSource, 'SECOND.JPG.xmp'), '<xmp>fixture</xmp>');
  fs.writeFileSync(path.join(importSource, 'readme.txt'), 'independent file');
  fs.writeFileSync(path.join(importDestination, 'FIRST.JPG'), 'existing target must remain unchanged');
  for (const directory of Object.values(namedFixtures)) fs.mkdirSync(directory,{recursive:true});
  const writePhoto = (folder, name) => fs.writeFileSync(path.join(namedFixtures[folder],name),sample);
  for (const name of ['MATCH.JPG','ONLY_A.JPG','CONFLICT.JPG','CONFLICT.jpeg']) writePhoto('reconcile-a',name);
  for (const name of ['MATCH.JPG','ONLY_B.JPG']) writePhoto('reconcile-b',name);
  writePhoto('classification','SHOOT.JPG');
  fs.writeFileSync(path.join(namedFixtures.classification,'SHOOT.JPG.xmp'),'<xmp>sidecar</xmp>');
  fs.writeFileSync(path.join(namedFixtures.classification,'keep.txt'),'keep in place');
  for (const folder of ['DCIM/100_A','DCIM/101_A','PROXY']) fs.mkdirSync(path.join(namedFixtures.classification,folder),{recursive:true});
  fs.writeFileSync(path.join(namedFixtures.classification,'DCIM/100_A/PANA0001.JPG'),sample);
  fs.writeFileSync(path.join(namedFixtures.classification,'DCIM/101_A/PANA0002.JPG'),sample);
  for (const folder of ['a','b']) fs.mkdirSync(path.join(namedFixtures.duplicates,folder));
  fs.writeFileSync(path.join(namedFixtures.duplicates,'a/COPY.JPG'),sample);
  fs.writeFileSync(path.join(namedFixtures.duplicates,'b/COPY.JPG'),sample);
  fs.writeFileSync(path.join(namedFixtures.duplicates,'b/COPY.JPG.xmp'),'<xmp>kept companion</xmp>');
  fs.writeFileSync(path.join(namedFixtures.duplicates,'a/UNIQUE.JPG'),Buffer.concat([sample,Buffer.from('unique')]));
  writePhoto('mixed-media','LANDSCAPE.JPG');
  writePhoto('mixed-media','2026-10-16_川西秋季外拍_客户精选待交付_高山与湖泊日落连拍_保留原始文件名_第二轮人工复核_版本03.JPG');
  fs.writeFileSync(path.join(namedFixtures['mixed-media'],'PORTRAIT.JPG'),await require('sharp')(sample).rotate(90).jpeg().toBuffer());
  fs.writeFileSync(path.join(namedFixtures['mixed-media'],'BROKEN.RW2'),'invalid RAW fixture');
  fs.writeFileSync(path.join(namedFixtures['mixed-media'],'README.TXT'),'unknown format preview');
  if (fs.existsSync('/usr/bin/ffmpeg')) execFileSync('/usr/bin/ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc=size=320x180:rate=12','-t','1','-c:v','libx264','-pix_fmt','yuv420p','-threads','1','-y',path.join(namedFixtures['mixed-media'],'CLIP.MP4')]);
  fs.writeFileSync(path.join(userData, 'preferences.json'), JSON.stringify({
    lastWorkspace: 'browser', theme: 'dark', reconcile: { extensionsA: ['JPG'], extensionsB: ['RW2'] },
    browser: { root: photos, currentDirectory: photos, sortField: 'name', sortDirection: 'asc' },
    duplicates: { extensions: ['JPG'], includeHidden: false }, importer: { includeHidden: false }, sidecarExtensions: ['XMP', 'ACR', 'PP3'],
  }));
  if (process.env.PHOTO_QA_RECOVERY === 'classification') fs.writeFileSync(path.join(userData,'classification-recovery.json'),'{invalid fixture');
  if (process.env.PHOTO_QA_RECOVERY === 'import') fs.writeFileSync(path.join(userData,'import-recovery-plan.json'),'{invalid fixture');
  if (process.env.PHOTO_QA_RECOVERY === 'settings') fs.writeFileSync(path.join(userData,'preferences.json'),'{invalid fixture');
})().catch(error => { console.error(error); process.exitCode=1; });
