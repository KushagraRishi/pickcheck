# Adds a smooth transition to every slide: push up at section starts, fade elsewhere.
import re, shutil, sys, zipfile
src = sys.argv[1] if len(sys.argv) > 1 else 'PickCheck.pptx'
tmp = src + '.tmp'
PUSH = {2, 5, 7, 9}  # PickCheck sections: problem, solution, proof, closing
zin = zipfile.ZipFile(src); zout = zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED)
for item in zin.infolist():
    if item.filename.endswith('/'):
        continue  # skip folder entries; cloud services choke on them
    data = zin.read(item.filename)
    m = re.match(r'ppt/slides/slide(\d+)\.xml$', item.filename)
    if m:
        n = int(m.group(1)); x = data.decode('utf-8')
        tr = '<p:transition spd="med"><p:push dir="u"/></p:transition>' if n in PUSH else '<p:transition spd="med"><p:fade/></p:transition>'
        if '<p:transition' not in x:
            x = x.replace('</p:clrMapOvr>', '</p:clrMapOvr>' + tr, 1) if '</p:clrMapOvr>' in x else x.replace('</p:cSld>', '</p:cSld>' + tr, 1)
        data = x.encode('utf-8')
    if item.filename.startswith('ppt/slideMasters/') and item.filename.endswith('.xml'):
        # pptxgenjs's default master uses an en dash as a level 2 and 4 bullet; use a dot instead
        data = data.decode('utf-8').replace('<a:buChar char="\u2013"/>', '<a:buChar char="\u2022"/>').encode('utf-8')
    zout.writestr(item, data)
zout.close(); shutil.move(tmp, src)
print('transitions added to', src)
