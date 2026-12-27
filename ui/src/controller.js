import { eligible, Roster } from './roster.js'

const phaseNames = {
  IDLE: '待機', DELIVERY: '演出中 · 送籤', DRAWING: '書寫中', COMMITTING: '存檔中', FOCUS: '演出中 · 祝福',
  FLYING: '演出中 · 飛入', SETTLING: '演出中 · 掛定', HANDOFF: '演出中 · 交接', WAIT_NEXT: '等待送籤',
  READY_FINISH: '可完成儀式', SEALED: '已封存',
}
const csvHeader = '暱稱,願望'
const rehearsalCSV = [csvHeader, '星芽,願家人安好', '月棠,一起看海', '小栗,新工作順利', '晴禾,完成畫冊', '冬柚,明年再見'].join('\r\n')
export const modeHash = mode => mode === 'test' ? '#test' : ''
export const importTemplate = () => new Blob(['\uFEFF', csvHeader, '\r\n'], {type: 'text/csv;charset=utf-8'})

export class Controller {
  state = null
  busy = false
  connected = false
  live = false
  moreOpen = false
  csvOpen = false
  csv = ''
  csvGeneration = 0
  importResult = ''
  output = ''
  connectionMessage = ''
  error = ''
  notice = ''
  version = 0
  listeners = new Set()
  roster = new Roster()
  slot = ''

  constructor(services, mode) {
    this.services = services
    this.client = services.newClient(mode === 'follow' ? 'live' : mode)
  }
  subscribe = fn => { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  snapshot = () => this.version
  emit = () => { this.version++; for (const fn of this.listeners) fn() }
  get mode() { return this.client.mode }
  get obsLink() { return 'overlay.html#follow' }
  get ready() { return this.connected && !this.busy && !!this.state }
  get drawing() { return this.state?.phase === 'DRAWING' }
  get activeEvent() { return this.live || (this.state && this.state.phase !== 'IDLE') }
  get current() { return this.state?.wishes.find(w => w.wishId === this.state.activeWishId) }
  get currentText() { return this.current?.wishText || (this.state?.phase === 'IDLE' ? '按「開始祈福」後由啾桃送上第一張。' : '') }
  get upcoming() { return this.state?.wishes.filter(eligible) || [] }
  get next() {
    const pending = this.upcoming
    return pending.find(w => w.wishId === (this.state.animation?.nextWishId || this.state.selected)) || pending[0]
  }
  get cards() { return this.state?.cards.filter(c => !c.deleted && (c.slot || c.wishId !== this.state.activeWishId)) || [] }
  get personalCards() {
    return this.cards.filter(c => c.slot && this.state.wishes.some(w => w.cardId === c.cardId && !w.hidden && !w.deleted))
  }
  get card() { return this.cards.find(c => c.cardId === this.cardId) || this.cards[0] }
  get slots() {
    const used = new Set(this.cards.filter(c => c.slot && c.cardId !== this.state.retrieval?.cardId).map(c => c.slotId))
    return this.state?.slots.filter(slot => !used.has(slot.slotId)) || []
  }
  get moreLabel() { return this.live ? '更多操作' : '匯出與備份' }
  get showNext() { return ['WAIT_NEXT', 'READY_FINISH'].includes(this.state?.phase) && this.upcoming.length > 0 }
  get canStart() { return this.ready && this.state.phase === 'IDLE' && this.upcoming.length > 0 }
  get startReason() {
    if (!this.connected) return '等待連線'
    if (this.busy) return '正在處理操作'
    if (!this.state) return '正在讀取名冊'
    if (this.state.phase !== 'IDLE') return '目前階段：' + phaseNames[this.state.phase]
    if (!this.roster.rows.length) return '尚未匯入投稿'
    if (this.roster.rows.every(w => w.hidden)) return '全部投稿都已隱藏'
    return '可開始 ' + this.upcoming.length + ' 筆'
  }
  get canCommit() { return this.ready && !this.editor?.failure && this.drawing && !!this.state.draft && !this.state.draft.publicPaused }
  get commitReason() {
    if (!this.state && !this.connected && !this.connectionMessage) return '等待讀取活動'
    if (!this.connected) return '等待連線後才能掛籤'
    if (this.editor?.failure) return '請先重送未存檔的筆跡'
    if (this.busy) return '正在處理操作'
    if (this.state?.draft?.publicPaused) return '請在「更多操作」恢復公開後掛籤'
    if (this.canCommit) return 'Ctrl + Enter 掛籤'
    if (this.state?.animation) return '等啾桃完成交接後即可書寫'
    return {IDLE: '開始祈福後才能掛籤', WAIT_NEXT: '請先送下一張', READY_FINISH: '投稿已處理完畢', SEALED: '活動已封存'}[this.state?.phase] || '等候書寫中的投稿'
  }
  get alert() {
    return this.connectionMessage || (this.editor?.failure && '筆跡尚未存檔。' + this.editor.failure.message) || this.error || this.state?.storageWarning || ''
  }
  get showReconnect() { return !!(this.connectionMessage || this.editor?.failure || this.retryable || (!this.error && this.state?.storageWarning)) }
  problem(message, retryable = false) {
    this.error = message
    this.retryable = retryable
    this.notice = ''
    this.emit()
  }
  inform(message = '') {
    this.notice = message
    this.error = ''
    this.retryable = false
    this.emit()
  }
  view(live) {
    if (this.live !== live) this.moreOpen = false
    this.live = live
    this.emit()
  }

  async render(s) {
    const hasWishes = s.wishes.some(w => !w.deleted)
    if (s.eventId !== this.eventId || hasWishes !== this.hadWishes) this.csvOpen = !hasWishes
    if (s.eventId !== this.eventId) {
      this.eventId = s.eventId
      this.importResult = this.output = this.slot = ''
      this.preview = this.cardId = null
      this.csvGeneration++
    }
    this.hadWishes = hasWishes
    this.state = s
    this.roster.update(s)
    if (this.slot && !this.slots.some(slot => String(slot.slotId) === this.slot)) this.slot = ''
    this.emit()
    await this.editor?.render(s)
  }
  async sync(minRev = 0) {
    const mine = this.client
    await mine.synchronize()
    if (mine.state && mine.state.rev < minRev) await mine.synchronize()
    if (mine === this.client && mine.state) await this.render(mine.state)
  }
  async command(op, fields = {}) {
    const result = await this.client.command(op, fields)
    await this.sync(result.rev)
    return result
  }
  // Another page may add ink between reading the draft and changing it.
  async retry(fn) {
    const wishId = this.state.activeWishId
    for (let left = 5; ; left--) {
      if (!this.drawing || !this.state.draft || this.state.activeWishId !== wishId) throw Error('請先送籤並等待書寫開始')
      try { return await fn() }
      catch (e) {
        if (e.reason !== 'stale' || !left) throw e
        await this.sync()
      }
    }
  }
  edit(op, fields = {}) {
    const send = () => this.command(op, {...fields, wishId: this.state.activeWishId, draftRevision: this.state.draft.draftRevision})
    // Resuming publishes the draft as it was checked, so it must not cover later changes.
    return op === 'resumePublic' ? send() : this.retry(send)
  }
  async run(fn, commit = false) {
    if (!this.ready || !this.client.state) return
    const {eventId, activeWishId} = this.client.state
    this.busy = true
    this.inform()
    try {
      await this.editor?.flush()
      await this.sync()
      if (eventId !== this.state.eventId || activeWishId !== this.state.activeWishId) throw Error('活動或目前投稿已更換，請核對後重試')
      await fn()
    } catch (e) {
      this.problem((commit ? '掛籤未獲確認。' : '') + e.message, commit || e.status === 503 || e.name === 'TypeError')
    } finally {
      this.busy = false
      this.emit()
    }
  }
  perform(op, fields, prompt) {
    return this.run(() => {
      if (!prompt || this.services.confirm(prompt)) return this.command(op, fields)
    })
  }
  start() {
    return this.run(async () => {
      if (!this.activeEvent || this.services.confirm('開始送出第一張信籤？')) {
        await this.follow()
        await this.command('start')
        this.view(true)
      }
    })
  }
  skipAnimation() {
    return this.perform('skipAnimation', {animationId: this.state.animation.animationId}, this.activeEvent && '立即完成目前交接？')
  }
  batch(op, fields, label) {
    const wishIds = [...this.roster.selected]
    if (!wishIds.length) return
    const prompt = (this.mode === 'live' || op === 'deleteWishes') && '對已選的 ' + wishIds.length + ' 筆投稿執行「' + label + '」？'
    return this.perform(op, {wishIds, ...fields}, prompt)
  }
  move(direction) {
    return this.perform('reorder', {ids: this.roster.order(direction)}, this.mode === 'live' && '調整已選的 ' + this.roster.selected.size + ' 筆投稿順序？')
  }
  rowAction(wish, label, op, fields) {
    return this.perform(op, fields, this.mode === 'live' && '對「' + wish.nickname + '」執行「' + label + '」？')
  }
  retrieve() { return this.perform('retrieve', {cardId: this.card?.cardId}, '取回所選信籤修改？原卡會保留到重新掛定。') }

  setCSV(value) {
    this.csv = value
    this.csvGeneration++
    this.csvError = ''
    this.preview = null
    clearTimeout(this.csvTimer)
    if (this.connected && value.trim()) this.csvTimer = setTimeout(() => this.checkCSV(), 300)
    this.emit()
  }
  testCSV() {
    if (this.mode === 'test' && (!this.csv || this.services.confirm('以五筆虛構彩排投稿取代輸入框內的 CSV？'))) this.setCSV(rehearsalCSV)
  }
  async checkCSV() {
    clearTimeout(this.csvTimer)
    const generation = ++this.csvGeneration, csv = this.csv, mine = this.client
    if (!this.connected || !csv.trim()) return
    try {
      const report = await mine.command('import', {csv})
      if (generation !== this.csvGeneration || mine !== this.client) return
      this.preview = {...report, csv}
      this.csvError = ''
    } catch (e) {
      if (generation !== this.csvGeneration || mine !== this.client) return
      this.preview = null
      this.csvError = e.message
    }
    this.emit()
  }
  get importLabel() { return this.preview ? '確認匯入 ' + this.preview.rows.length + ' 筆' : '確認匯入' }
  importCSV() {
    return this.run(async () => {
      const report = this.preview
      if (!report?.rows.length || report.csv !== this.csv) throw Error('請先預覽至少一筆有效投稿')
      if (!this.services.confirm('確認將 ' + report.rows.length + ' 筆有效投稿加入名冊？')) return
      const result = await this.command('import', {csv: report.csv, confirm: true})
      if (this.csv === report.csv) this.setCSV('')
      this.importResult = '已匯入 ' + result.imported + ' 筆投稿' + (result.skipped ? '，略過 ' + result.skipped + ' 筆錯誤資料' : '') + '。'
      this.inform(this.importResult)
    })
  }
  commit() {
    return this.run(async () => {
      const result = await this.retry(() => this.hang())
      this.slot = ''
      if (result.pending) {
        this.moreOpen = true
        this.focusSlot = true
        this.problem('已保存待掛稿。請指定空位或確認重新排版後再掛。')
      } else this.inform('信籤已存檔。')
    }, true)
  }
  async hang() {
    const s = this.state, wish = this.current
    if (!wish || s.draft.publicPaused) throw Error('目前無法掛籤')
    const fields = {wishId: wish.wishId, cardId: wish.cardId, draftRevision: s.draft.draftRevision}
    if (this.slot) fields.slotId = Number(this.slot)
    const images = await this.services.cardImages(s, wish, this.client)
    this.inform('正在保存原圖與縮圖…')
    fields.originalUpload = await this.client.upload(images.original)
    fields.thumbUpload = await this.client.upload(images.thumb)
    return this.command('commit', fields)
  }
  async newEvent(op, fields = {}) {
    await this.client.command(op, {...fields, confirm: true})
    this.client.state = null
    this.client.images.clear()
    await this.sync()
    this.setCSV(this.csv)
    this.inform('已切換至新活動。')
  }
  resetTest() {
    if (this.mode === 'test') return this.run(() => {
      if (this.services.confirm('重設彩排活動？目前彩排的投稿與信籤會從畫面清空，換成全新的彩排活動。正式活動不受影響。')) return this.newEvent('resetTest')
    })
  }
  connectionFailed(e) {
    this.connected = false
    this.connectionMessage = e.reason === 'replaced' ? e.message : '無法連線到 OneComme，正在重試。' + e.message
    this.emit()
  }
  reconnect() {
    if (this.connected && this.editor?.failure) return this.run(() => this.inform('筆跡已重送。'))
    return this.connect()
  }
  // The page is about to reload into a new version. Returns what to keep, or nothing while it cannot leave.
  leave() {
    if (this.busy) return
    this.editor?.end()
    if (this.editor?.sending) return
    const kept = {live: this.live, csv: this.csv, ink: this.editor?.queue || []}
    if (this.editor) this.editor.queue = []
    return kept
  }
  arrive(kept) {
    this.live = !!kept.live
    this.csv = kept.csv || ''
    this.ink = kept.ink
  }
  // Ink drawn while OneComme was closed is sent before the sheet is shown.
  async resendInk() {
    const {editor, ink} = this
    this.ink = null
    if (!ink?.length || !editor) return
    editor.queue = ink
    try { await editor.pump() }
    catch (e) {
      editor.queue = []
      editor.failure = null
      this.problem('更新前最後幾筆沒有存入，請補寫。' + e.message)
      return
    }
    await this.client.synchronize()
  }
  // Viewer pages opened with #follow show the event last chosen in a control page.
  follow() { return this.client.command('follow') }
  async connect(mode = this.mode) {
    this.closed = false
    clearTimeout(this.reconnectTimer)
    const prior = this.client
    prior.stop()
    const mine = this.services.newClient(mode)
    mine.sessionId = prior.sessionId
    this.client = mine
    if (this.alert) this.connectionMessage = '正在重新連線到 OneComme…'
    this.connected = false
    this.emit()
    try {
      await mine.claim()
      if (mine !== this.client || this.closed) return
      if (this.followed !== mode) {
        await this.follow()
        this.followed = mode
      }
      await mine.poll(async (s, change) => {
        if (mine !== this.client || this.closed) return
        const recovered = !this.connected
        this.connected = true
        this.connectionMessage = ''
        if (recovered) this.inform()
        if (this.ink) { await this.resendInk(); s = mine.state || s }
        if (recovered || change.changed || (s.phase === 'DRAWING' && this.editor?.painted !== s.draft?.draftRevision)) await this.render(s)
        if (recovered && this.csv.trim()) this.setCSV(this.csv)
      }, e => {
        if (mine !== this.client || this.closed) return
        this.connectionFailed(e)
      })
    } catch (e) {
      if (mine !== this.client || this.closed) return
      this.connectionFailed(e)
      this.reconnectTimer = setTimeout(() => this.connect(mode), 1500)
    }
  }
  async switchMode(mode) {
    if (this.busy || !this.services.confirm('切換活動？已存的正式與彩排資料會各自保留。')) return
    this.busy = true
    this.emit()
    try {
      await this.editor?.flush()
      if (this.editor?.dirty) throw Error('尚有未送達筆跡')
      this.state = null
      this.roster = new Roster()
      this.output = ''
      this.setCSV('')
      if (this.editor) {
        this.editor.tool = 'pen'
        this.editor.stampMode = false
        this.editor.sheet.reset()
        this.editor.owner = null
      }
      this.services.replaceHash(modeHash(mode))
      this.connect(mode)
    } catch (e) { this.problem(e.message) }
    finally { this.busy = false; this.emit() }
  }
  stop() {
    this.closed = true
    clearTimeout(this.reconnectTimer)
    clearTimeout(this.csvTimer)
    this.csvGeneration++
    this.client.stop()
    this.client.release()
  }
}
