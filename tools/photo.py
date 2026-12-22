"""Takes pictures of the game for checking how it looks. Needs playwright.
   npx vite build --mode photo --outDir /tmp/photo && python3 tools/photo.py shot.png seed x y steps dirx diry dark beast [w h]"""
import asyncio, sys
from playwright.async_api import async_playwright
async def main(shots):
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        for s in shots:
            a = s.split(','); w, h = (int(a[9]), int(a[10])) if len(a) > 10 else (1280, 720)
            pg = await b.new_page(viewport={'width': w, 'height': h})
            pg.on('pageerror', lambda e: print('ERROR', str(e)[:800]))
            pg.on('console', lambda m: None if 'ReadPixels' in m.text else print(m.type, m.text[:800]))
            await pg.goto('file:///tmp/photo/index.html')
            await pg.wait_for_function('window.photo')
            await pg.evaluate(f"photo.go({a[1]},{a[2]},{a[3]}); photo.run({a[4]},{a[5]},{a[6]},{a[7]},{'true' if a[8]=='1' else 'false'})")
            await pg.evaluate("document.body.classList.add('sailing')")
            await pg.wait_for_timeout(1600)
            # draw again right before the picture: the browser clears a canvas between frames
            data = await pg.evaluate(f"(photo.run(1,{a[5]},{a[6]},{a[7]},false), document.getElementById('sea').toDataURL('image/png'))")
            import base64; open(a[0], 'wb').write(base64.b64decode(data.split(',')[1]))
            await pg.close()
        await b.close()
asyncio.run(main(sys.argv[1:]))
