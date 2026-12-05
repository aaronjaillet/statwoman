import os, shutil, stat, zipfile, pathlib, plistlib
# paths come from this repo: app/ is the program, launchers/ the launchers, download/ gets the zips
REPO=pathlib.Path(__file__).resolve().parent.parent
SRC=REPO/'app'; L=REPO/'launchers'; OUTDIR=REPO/'download'
import tempfile; DIST=pathlib.Path(tempfile.mkdtemp(prefix='statwoman-pkg-'))
# every .js/.json/.md in app/ (so a new module like fanlink.js is never left out), plus the folders
PROG=sorted({f.name for f in SRC.iterdir() if f.suffix in ('.js','.json','.md')} | {'public','assets','excel'})
def copy_prog(dst):
    dst.mkdir(parents=True)
    for n in PROG:
        s=SRC/n
        (shutil.copytree(s,dst/n) if s.is_dir() else shutil.copy2(s,dst/n))
import json; VERSION=json.load(open(SRC/'version.json'))['version']
# ---- Mac app bundle
app=DIST/'mac'/'StatWoman.app'/'Contents'
(app/'MacOS').mkdir(parents=True); (app/'Resources').mkdir()
copy_prog(app/'Resources'/'app')
shutil.copy2(L/'mac_launcher.sh',app/'MacOS'/'StatWoman'); os.chmod(app/'MacOS'/'StatWoman',0o755)
shutil.copy2(L/'StatWoman.icns',app/'Resources'/'StatWoman.icns')
plistlib.dump({'CFBundleName':'StatWoman','CFBundleDisplayName':'StatWoman','CFBundleExecutable':'StatWoman','CFBundleIdentifier':'com.statwoman.app',
  'CFBundleIconFile':'StatWoman','CFBundlePackageType':'APPL','CFBundleShortVersionString':VERSION,'CFBundleVersion':VERSION,
  'LSMinimumSystemVersion':'10.15','NSHighResolutionCapable':True,'NSDocumentsFolderUsageDescription':'StatWoman keeps your game, Captivate files, logos and headshots in Documents/StatWoman.'},open(app/'Info.plist','wb'))
(DIST/'mac'/'Read me first.txt').write_text(open(L/'readme_mac.txt').read())
# ---- Windows folder
w=DIST/'win'/'StatWoman'
copy_prog(w/'app'); shutil.copy2(L/'StatWoman.ico',w/'app'/'StatWoman.ico')
shutil.copy2(L/'win_launcher.vbs',w/'StatWoman.vbs')
(w/'Read me first.txt').write_text(open(L/'readme_win.txt').read().replace('\n','\r\n'))
def zipdir(root, out):
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        for p in sorted(root.rglob('*')):
            rel=p.relative_to(root)
            if any(x in ('games','output') for x in rel.parts): continue
            zi=zipfile.ZipInfo(str(rel)+('/' if p.is_dir() else ''), date_time=__import__('time').localtime()[:6])
            mode=p.stat().st_mode
            zi.external_attr=(stat.S_IMODE(mode)|(stat.S_IFDIR if p.is_dir() else stat.S_IFREG))<<16
            if p.is_dir(): zi.external_attr|=0x10; z.writestr(zi,b'')
            else: zi.compress_type=zipfile.ZIP_DEFLATED; z.writestr(zi,p.read_bytes())
OUTDIR.mkdir(exist_ok=True)
zipdir(DIST/'mac', OUTDIR/'StatWoman-Mac.zip')
zipdir(DIST/'win', OUTDIR/'StatWoman-Windows.zip')
shutil.rmtree(DIST,ignore_errors=True)
print('built', VERSION)
