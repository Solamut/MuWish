export const eligible = wish => !wish.deleted && !wish.hidden && wish.status === 'pending'
const statusNames = { pending: '待處理', active: '目前', skipped: '已跳過', committed: '已掛' }

export function rosterRow(wish, state) {
  const selected = [state.activeWishId, state.selected].includes(wish.wishId)
  const skipped = wish.status === 'skipped'
  return {
    selectLabel: '選取：' + wish.nickname,
    hiddenLabel: '隱藏：' + wish.nickname,
    status: wish.deleted ? '已刪除' : selected ? '目前' : statusNames[wish.status],
    canChoose: eligible(wish) && !state.retrieval && ['IDLE', 'WAIT_NEXT', 'READY_FINISH', 'DRAWING'].includes(state.phase),
    canSkip: skipped || (!state.animation && !state.retrieval && state.phase !== 'SEALED' && ['pending', 'active'].includes(wish.status)),
  }
}

export class Roster {
  selected = new Set()
  showDeleted = false
  wishes = []

  update(s) {
    if (this.eventId !== s.eventId) {
      this.eventId = s.eventId
      this.selected.clear()
      this.showDeleted = false
    }
    this.wishes = s.wishes
    this.rows = s.wishes.filter(w => !w.deleted)
    const available = new Set(this.rows.map(w => w.wishId))
    for (const id of this.selected) if (!available.has(id)) this.selected.delete(id)
  }

  rows = []
  get visible() { return this.showDeleted ? this.wishes : this.rows }
  get allChecked() {
    if (!this.selected.size) return false
    return this.selected.size === this.rows.length || 'indeterminate'
  }
  select(id, checked) {
    if (checked) this.selected.add(id)
    else this.selected.delete(id)
  }
  selectAll(checked) {
    this.selected = new Set(checked ? this.rows.map(w => w.wishId) : [])
  }
  canMove(direction) {
    return this.rows.some((w, i) => this.selected.has(w.wishId) && this.rows[i + direction] && !this.selected.has(this.rows[i + direction].wishId))
  }
  order(direction) {
    const ids = this.rows.map(w => w.wishId)
    for (let i = direction < 0 ? 1 : ids.length - 2; i >= 0 && i < ids.length; i -= direction) {
      const other = i + direction
      if (this.selected.has(ids[i]) && !this.selected.has(ids[other])) [ids[i], ids[other]] = [ids[other], ids[i]]
    }
    let i = 0
    return this.wishes.map(w => w.deleted ? w.wishId : ids[i++])
  }
}
