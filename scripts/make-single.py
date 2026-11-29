import glob, re
html = open('/home/hatch/workspace/hot-miamilike/dist-single/index.html').read()
js = glob.glob('/home/hatch/workspace/hot-miamilike/dist-single/assets/*.js')[0]
css = glob.glob('/home/hatch/workspace/hot-miamilike/dist-single/assets/*.css')[0]
html = re.sub(r'<script type="module"[^>]*src="[^"]*"[^>]*></script>',
              lambda m: '<script type="module">\n' + open(js).read() + '\n</script>', html)
html = re.sub(r'<link rel="stylesheet"[^>]*href="[^"]*"[^>]*>',
              lambda m: '<style>\n' + open(css).read() + '\n</style>', html)
out = '/home/hatch/workspace/velvet-trigger-single.html'
open(out, 'w').write(html)
print('single-file ok:', len(html), 'bytes')
