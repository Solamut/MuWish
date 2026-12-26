import { useLayoutEffect, useRef } from 'react'
import { Label } from '@/components/ui/label'
import { Action, Panel, row } from './fields'
import { Toggle } from '@/components/ui/toggle'
import { Editor } from './editor'
import { DrawingOptions } from './More'

export function changeTool(app, tool, stamp) {
  app.editor.tool = tool
  app.editor.stampMode = stamp
  if (stamp) {
    app.editor.ring(null)
    app.inform('點選信籤上的位置蓋章。')
  } else app.emit()
}

function WritingPad({app}) {
  const paper = useRef(null), ring = useRef(null)
  useLayoutEffect(() => {
    const editor = new Editor(app, paper.current, new WishPaper.Sheet(paper.current), WishBrush, position => {
      const node = ring.current
      if (!node) return
      node.hidden = !position
      if (position) Object.assign(node.style, {left: position.x + 'px', top: position.y + 'px',
        width: position.diameter + 'px', height: position.diameter + 'px'})
    })
    app.editor = editor
    return () => { app.editor = null }
  }, [app])
  const s = app.state, editor = app.editor
  return <section className="min-w-0" aria-label="手寫板">
    <div className="grid min-h-64 place-items-center border-y border-wood bg-secondary p-2 [&>*]:col-start-1 [&>*]:row-start-1">
      <canvas id="paper" ref={paper} width="1600" height="1400" aria-label="祈願信籤手寫板"
        className="block aspect-[8/7] h-auto max-h-[clamp(360px,62vh,760px)] w-auto max-w-full cursor-crosshair touch-none"
        onPointerDown={e => editor?.down(e.nativeEvent)} onPointerMove={e => editor?.move(e.nativeEvent)}
        onPointerLeave={() => editor?.ring(null)} onPointerCancel={e => editor?.end(e.pointerId)}
        onPointerUp={e => editor?.end(e.pointerId)} onLostPointerCapture={e => editor?.end(e.pointerId)}/>
      <div ref={ring} id="brush-ring" hidden aria-hidden="true" className="pointer-events-none fixed z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground bg-card/25 ring-1 ring-card"/>
      {!app.drawing && <p className="pointer-events-none bg-accent px-3 py-2">{s?.phase === 'SEALED' ? '活動已封存' : s?.animation ? '正在交接信籤' : '送籤後可書寫'}</p>}
    </div>
    {app.drawing && editor && <div className={row + ' mt-3'} aria-label="手寫工具" role="group">
      <Action disabled={!app.ready || !(s.draft?.actions.length || editor.dirty)} onClick={() => app.run(() => app.edit('undo'))}>復原筆畫</Action>
      <Action disabled={!app.ready || !s.draft?.redo?.length} onClick={() => app.run(() => app.edit('redo'))}>重做筆畫</Action>
      <Label htmlFor="color">筆色</Label><input className="h-11 w-12" type="color" id="color" disabled={!app.ready} value={editor.color}
        onChange={e => { editor.color = e.target.value; app.emit() }}/>
      <Label htmlFor="width">筆寬</Label><input className="h-11 w-28" type="range" id="width" min="2" max="65" disabled={!app.ready} value={editor.width}
        onChange={e => { editor.width = Number(e.target.value); app.emit() }}/>
      <Toggle disabled={!app.ready} pressed={editor.tool === 'eraser'} variant="outline"
        onPressedChange={pressed => app.run(() => changeTool(app, pressed ? 'eraser' : 'pen', false))}>橡皮擦</Toggle>
    </div>}
  </section>
}

export function Live({app}) {
  const s = app.state, current = app.current, next = app.next
  const remaining = app.upcoming.length + (current && !s.retrieval ? 1 : 0)
  return <section aria-labelledby="live-title">
    <div className={row + ' my-5 justify-between'}><h2 id="live-title">祈福書寫</h2>
      {s && <p className="text-muted-foreground">已掛 {app.cards.filter(c => c.slot).length} 張 · 剩餘 {remaining} 筆 · 約 {Math.ceil(remaining*57/60)} 分鐘</p>}</div>
    <div className="grid items-start gap-5 md:grid-cols-[minmax(14rem,.8fr)_minmax(0,1.6fr)]">
      <div className="grid gap-5"><Panel><h3>目前投稿</h3><h4 className="font-serif text-2xl font-semibold wrap-anywhere">{current?.nickname || (s?.phase === 'SEALED' ? '活動已封存' : '尚未送籤')}</h4>
        <p className="font-serif text-lg whitespace-pre-wrap wrap-anywhere">{app.currentText}</p>
        <hr/><h3>下一筆</h3><p className="wrap-anywhere text-muted-foreground">{next ? next.nickname + '　' + next.wishText : '無待處理投稿'}</p>
        {s?.phase === 'IDLE' && <div><p id="live-start-reason">{app.startReason}</p>{app.upcoming.length > 0 &&
          <Action aria-describedby="live-start-reason" disabled={!app.canStart} onClick={() => app.start()}>開始祈福</Action>}</div>}
        <div className={row}>{app.showNext && <Action disabled={!app.ready} onClick={() => app.perform('next')}>送下一張</Action>}
          {s?.animation && <Action disabled={!app.ready} onClick={() => app.skipAnimation()}>跳過動畫</Action>}</div>
      </Panel>{app.drawing && <Panel><DrawingOptions app={app}/></Panel>}</div>
      <WritingPad app={app}/>
    </div>
    <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-center gap-3 border-t bg-card px-4 pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))]">
      <span className="max-w-[45%] text-sm text-muted-foreground" id="commit-status">{app.commitReason}</span>
      <Action primary className="min-w-[clamp(9rem,25vw,23rem)] text-lg" disabled={!app.canCommit} aria-describedby="commit-status" onClick={() => app.commit()}>掛上許願牆</Action>
    </div>
  </section>
}
