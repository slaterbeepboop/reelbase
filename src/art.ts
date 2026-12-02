const svg = (colors: [string, string], title: string, w: number, h: number) => {
  const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${colors[0]}"/><stop offset="1" stop-color="${colors[1]}"/>
</linearGradient>
<radialGradient id="v" cx="0.28" cy="0.2" r="0.9">
<stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/><stop offset="1" stop-color="#000000" stop-opacity="0.55"/>
</radialGradient>
</defs>
<rect width="${w}" height="${h}" fill="url(#g)"/>
<rect width="${w}" height="${h}" fill="url(#v)"/>
<text x="${w * 0.07}" y="${h * 0.9}" fill="#ffffff" fill-opacity="0.92"
font-family="Archivo, Helvetica, Arial, sans-serif" font-size="${Math.round(w / 11)}" font-weight="700">${title}</text>
</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(body)}`
}

export const sampleArt = {
  landscape: (colors: [string, string], title: string) => svg(colors, title, 640, 360),
  poster: (colors: [string, string], title: string) => svg(colors, title, 400, 600),
}
