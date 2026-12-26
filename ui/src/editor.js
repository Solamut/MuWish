// The sheet paints immediately. Each queued batch keeps its command ID and revision across retries.
export class Editor {
  queue = []
  painted = -1
  revision = 0
  ack = 0
  tool = 'pen'
  stampMode = false
  color = '#3a231c'
  width = 12

  constructor(controller, canvas, sheet, brush, ring) {
    Object.assign(this, {controller, canvas, sheet, brush, ring})
  }
  get dirty() { return !!(this.stroke || this.queue.length || this.sending) }

  async render(s) {
    if (this.dirty) return
    const drawing = s.phase === 'DRAWING' && s.draft
    const key = s.eventId + '/' + (drawing ? s.activeWishId : 'idle')
    if (key !== this.owner) {
      this.sheet.reset()
      this.owner = key
      this.painted = -1
      this.ack = 0
    }
    if (!drawing) {
      if (!this.sheet.ready) await this.sheet.show(key, {actions: []}, null, s.theme, this.controller.client)
      return
    }
    const d = s.draft
    if (d.draftRevision < this.ack) return
    this.revision = d.draftRevision
    if (this.painted === this.revision && this.lastDraft === d && this.sheet.ready) return
    await this.sheet.show(key, d, this.controller.current, s.theme, this.controller.client)
    if (this.owner === key && !this.dirty) {
      this.painted = d.draftRevision
      this.lastDraft = d
    }
  }

  down(e) {
    const app = this.controller, s = app.state
    if (!app.live || !app.ready || !app.drawing || this.stroke || this.failure || !this.sheet.ready ||
        this.owner !== s.eventId + '/' + s.activeWishId || !e.isPrimary || e.button !== 0) return
    e.preventDefault()
    const p = this.point(e, e.pointerType)
    if (this.stampMode) return app.run(() => app.edit('stamp', p))
    this.canvas.setPointerCapture(e.pointerId)
    this.stroke = {pointer: e.pointerId, eventId: s.eventId, wishId: s.activeWishId, strokeId: crypto.randomUUID(),
      tool: this.tool, color: this.color, width: this.width / 1000, points: [p], queued: 0}
    this.sheet.local(this.stroke, 0)
    this.painted = -1
    app.emit()
    this.schedule()
    this.cursor(e)
  }
  point(e, type) {
    return this.brush.point(e.clientX, e.clientY, e.pressure, this.canvas.getBoundingClientRect(), type)
  }
  cursor(e) {
    if (this.stampMode || !this.controller.drawing || !this.sheet.ready) return this.ring(null)
    const p = e.pointerType === 'pen' && !e.buttons ? 1 : this.point(e, e.pointerType).p
    const d = this.brush.diameter({width: this.width / 1000}, {p}) * this.canvas.getBoundingClientRect().width
    this.ring({x: e.clientX, y: e.clientY, diameter: Math.max(4, d)})
  }
  move(e) {
    this.cursor(e)
    const a = this.stroke
    if (!a || a.pointer !== e.pointerId) return
    const start = a.points.length, samples = e.getCoalescedEvents?.()
    for (const p of samples?.length ? samples : [e]) a.points.push(this.point(p, e.pointerType))
    this.sheet.local(a, start)
    this.schedule()
  }
  schedule() {
    if (!this.timer) this.timer = setTimeout(() => {
      this.timer = 0
      this.collect()
      this.pump().catch(() => {})
    }, 40)
  }
  collect() {
    const a = this.stroke
    if (!a) return
    while (a.queued < a.points.length) {
      const points = a.points.slice(a.queued, a.queued + 1024)
      a.queued += points.length
      this.queue.push({cmdId: crypto.randomUUID(), eventId: a.eventId, wishId: a.wishId,
        strokeId: a.strokeId, color: a.color, width: a.width, tool: a.tool, points})
    }
  }
  end(pointer = this.stroke?.pointer) {
    if (!this.stroke || pointer !== this.stroke.pointer) return
    this.collect()
    this.stroke = null
    if (this.canvas.hasPointerCapture(pointer)) this.canvas.releasePointerCapture(pointer)
    clearTimeout(this.timer)
    this.timer = 0
    this.pump().catch(() => {})
    this.controller.emit()
  }
  pump() {
    if (this.sending) return this.sending
    if (this.failure) return Promise.reject(this.failure)
    if (!this.queue.length) return Promise.resolve()
    this.sending = this.send().catch(error => {
      this.failure = error
      this.controller.problem('筆跡尚未送達。' + error.message)
      throw error
    }).finally(() => { this.sending = null; this.controller.emit() })
    return this.sending
  }
  async send() {
    while (this.queue.length) {
      const batch = this.queue[0], client = this.controller.client
      if (!client.state) throw Error('請恢復連線再重送筆跡')
      if (client.state.eventId !== batch.eventId) return this.discard()
      batch.draftRevision ??= this.revision
      let result
      try { result = await client.command('strokes', batch) }
      catch (e) {
        if (['wish', 'event'].includes(e.reason)) return this.discard()
        throw e
      }
      this.ack = this.revision = result.draftRevision
      this.queue.shift()
    }
  }
  // Another page hung, skipped or replaced this card, so the remaining ink has nowhere to go.
  discard() {
    const pointer = this.stroke?.pointer
    this.queue = []
    this.stroke = this.owner = null
    if (pointer !== undefined && this.canvas.hasPointerCapture(pointer)) this.canvas.releasePointerCapture(pointer)
    this.controller.problem('這張籤已在另一個分頁掛上、跳過或更換，最後幾筆沒有存入。')
    setTimeout(() => this.controller.sync().catch(() => {}))
  }
  async flush() {
    this.end()
    this.failure = null
    await this.pump()
    if (this.queue.length) throw Error('請先重送尚未存檔的筆跡')
  }
}

export function commitShortcut(e, composing, app) {
  if (!app.live || !app.canCommit || !e.ctrlKey || e.key !== 'Enter' || e.repeat || composing ||
      e.isComposing || e.keyCode === 229 || e.target.closest('input,textarea,select,[role=combobox],[role=listbox],[role=checkbox],[contenteditable]:not([contenteditable="false"])')) return
  e.preventDefault()
  return app.commit()
}
