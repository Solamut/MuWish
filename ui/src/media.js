export async function cardImages(s, wish, client, scene = WishScene, paper = WishPaper, exporter = WishExport) {
  const original = scene.canvas(1000, 1800)
  await new paper.Sheet(original).show(s.draft.draftId, s.draft, wish, s.theme, client)
  const thumb = scene.canvas(200, 360)
  thumb.getContext('2d').drawImage(original, 0, 0, 200, 360)
  return {original: await exporter.png(original), thumb: await exporter.png(thumb)}
}

export function download(blob, filename) {
  const link = document.createElement('a'), url = URL.createObjectURL(blob)
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function attachImage(app, file) {
  return app.run(async () => {
    if (!['image/png','image/jpeg'].includes(file.type)) throw Error('請選擇 PNG 或 JPEG')
    if (file.size > 24 * 1024 * 1024) throw Error('圖片上限為 24 MiB')
    const bitmap = await createImageBitmap(file), surface = WishScene.canvas(1000, 1800)
    try {
      const scale = Math.min(surface.width / bitmap.width, surface.height / bitmap.height)
      const w = bitmap.width * scale, h = bitmap.height * scale
      surface.getContext('2d').drawImage(bitmap, (1000-w)/2, (1800-h)/2, w, h)
    } finally { bitmap.close() }
    const uploadId = await app.client.upload(await WishExport.png(surface))
    await app.edit('attachImage', {uploadId})
  })
}

export async function exportPNG(app, options) {
  const frozen = structuredClone(app.state)
  app.inform('正在逐張合成紀念圖…')
  const surface = await WishExport.render(frozen, options, {canvas: WishScene.canvas, rack: WishScene.drawRack,
    decode: async ref => {
      const url = await app.client.image(ref, false)
      return createImageBitmap(await (await fetch(url)).blob())
    }})
  const blob = await WishExport.png(surface), uploadId = await app.client.upload(blob)
  const result = await app.command('saveExport', {uploadId, width: surface.width, height: surface.height, expectedRev: frozen.rev})
  download(blob, 'MuWish-' + options.kind + '.png')
  app.output = '紀念圖已儲存於 ' + result.location
  app.inform('紀念圖已存檔並送交下載。')
}

export async function previewScene(s, config, dirty, mask, client, scene = WishScene, layout = WishLayout) {
  const slots = dirty ? layout.plan(s.wishes.filter(w => !w.deleted && !w.hidden && w.status !== 'skipped').length, config, s.eventId) : s.slots
  const placed = s.cards.filter(c => !c.deleted && c.slot), bySlot = new Map()
  for (const card of placed) {
    const slot = dirty ? layout.place(slots, [...bySlot.values()], card.inkBounds, config, null) : card.slot
    if (!slot) throw Error('此布局無法容納全部筆跡，請增加掛區或間距')
    bySlot.set(slot.slotId, {...card, slot})
  }
  await scene.assets()
  const blank = scene.svgURL(scene.blank(s.theme)), w = s.theme.writing
  const nodes = [scene.rack(config, slots, s.theme), scene.image(blank, w.x - w.width/2, w.y, w.width, w.height)]
  for (const slot of [...slots].sort((a,b) => a.z - b.z)) {
    const card = bySlot.get(slot.slotId), position = card?.slot || slot, node = scene.cardImage(position, blank)
    nodes.push(node)
    if (card) client.image(card.thumbRef).then(url => node.firstChild.setAttribute('href', url)).catch(() => {})
    if (mask) for (const r of [layout.safe, card?.inkBounds].filter(Boolean)) {
      nodes.push(scene.svg('polygon', {points: layout.polygon(position, r).map(p => p.join(',')).join(' '),
        fill: 'none', stroke: r === layout.safe ? '#407562' : '#903a36', 'stroke-width': 2,
        'stroke-dasharray': r === layout.safe ? '5 3' : 'none'}))
    }
  }
  return {nodes, info: slots.length + ' 個掛點 · ' + (dirty ? '預覽中，尚未套用' : s.locked ? '掛架已鎖定' : '掛架可編輯') + (mask ? ' · 虛線為保護區，紅線為筆跡範圍' : '')}
}
