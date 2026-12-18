import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Action, Check, Disclosure, Field, FieldSelect, Panel, row } from './fields'
import { SelectItem } from '@/components/ui/select'
import { Toggle } from '@/components/ui/toggle'
import { changeTool } from './Live'
import { attachImage, exportPNG } from './media'

function cardName(card, s) {
  return (card.slot ? '掛點 ' + card.slotId : '待掛稿') + '　' + s.wishes.find(w => w.wishId === card.wishId)?.nickname + '　v' + card.contentVersion
}
function DrawingOptions({app}) {
  const s = app.state, d = s.draft, editor = app.editor, slot = useRef(null)
  useEffect(() => {
    if (app.focusSlot && app.moreOpen) { app.focusSlot = false; slot.current?.focus() }
  }, [app.focusSlot, app.moreOpen])
  const edit = (op, fields) => app.run(() => app.edit(op, fields))
  return <section className="grid min-w-0 content-start gap-3"><h3>書寫設定</h3><div className={row}>
    <Toggle disabled={!app.ready} pressed={!!editor?.stampMode} variant="outline"
      onPressedChange={pressed => app.run(() => changeTool(app, 'pen', pressed))}>手動蓋章</Toggle>
    {(d?.actions.length > 0 || editor?.dirty) && <Action disabled={!app.ready} onClick={() => app.run(() => {
      if (app.services.confirm('清除目前畫面？可用復原筆畫取回。')) return app.edit('clear')
    })}>清除畫面</Action>}</div>
    <Field id="name-mode" label="暱稱"><FieldSelect id="name-mode" disabled={!app.ready} value={d?.nameMode || 'handwrite'} onValueChange={nameMode => edit('setNameMode', {nameMode})}>
      <SelectItem value="handwrite">親筆書寫</SelectItem><SelectItem value="auto">自動填入</SelectItem></FieldSelect></Field>
    <Check id="full-text" label="填入願望全文" disabled={!app.ready} checked={!!d?.showText} onCheckedChange={value => edit('showText', {value})}/>
    <Check id="auto-stamp" label="自動蓋章" disabled={!app.ready} checked={!!d?.autoStamp} onCheckedChange={auto => edit('stamp', {auto})}/>
    <Field id="image-file" label="匯入圖片（PNG／JPEG）"><Input type="file" id="image-file" accept="image/png,image/jpeg" disabled={!app.ready}
      onChange={e => { const file = e.target.files[0]; e.target.value = ''; if (file) attachImage(app, file) }}/></Field>
    <fieldset className="min-w-0 space-y-3 rounded-md border p-3"><legend>指定掛點與尺寸</legend>
      <Field id="slot" label="掛點"><FieldSelect id="slot" ref={slot} value={app.slot || 'auto'} onValueChange={value => { app.slot = value === 'auto' ? '' : value; app.emit() }}>
        <SelectItem value="auto">自動選擇</SelectItem>{app.slots.map(slot => <SelectItem key={slot.slotId} value={String(slot.slotId)}>掛點 {slot.slotId}</SelectItem>)}</FieldSelect></Field>
      <Field id="shrink" label="信籤大小"><FieldSelect id="shrink" value={app.shrink} onValueChange={value => { app.shrink = value; app.emit() }}>
        <SelectItem value="1">原尺寸</SelectItem><SelectItem value=".85">85%</SelectItem><SelectItem value=".7">70%</SelectItem><SelectItem value=".5">50%</SelectItem></FieldSelect></Field>
    </fieldset>
  </section>
}
function ShowOptions({app}) {
  const s = app.state, resume = !!s?.draft?.publicPaused, sealed = s?.phase === 'SEALED'
  return <section><h3>演出操作</h3>
    <Check id="auto-next" label="自動送下一張" disabled={!app.ready} checked={!!s?.autoNext} onCheckedChange={value => app.perform('setAutoNext', {value})}/>
    <div className={row}>
      {app.drawing && <Action disabled={!app.ready} onClick={() => app.run(() => {
        if (app.services.confirm(resume ? '將整張目前草稿重新公開？' : '暫停公開目前草稿？')) return app.edit(resume ? 'resumePublic' : 'pausePublic', {confirm: resume})
      })}>{resume ? '恢復公開' : '暫停公開'}</Action>}
      {app.drawing && !s.retrieval && <Action disabled={!app.ready} onClick={() => app.perform('skip', {wishId: s.activeWishId}, '跳過目前投稿並保留草稿？')}>跳過投稿</Action>}
      <Action disabled={!app.ready} onClick={() => app.perform('settings', {settings: {mute: !s.settings.mute}})}>{s?.settings.mute ? '解除靜音' : '靜音'}</Action>
      <Action disabled={!app.ready} onClick={() => app.perform(sealed ? 'reopen' : 'finish', {confirm: true}, sealed ? '重新開啟封存活動？' : '結束送籤並封存？未處理投稿與草稿會保留。')}>{sealed ? '重新開啟活動' : '完成儀式'}</Action>
      {s?.retrieval && !s.animation && <Action disabled={!app.ready} onClick={() => app.perform('cancelRetrieve', {}, '放棄這次取回的修改並恢復原卡？')}>取消取回</Action>}
    </div>
  </section>
}
function Cards({app}) {
  return <section className="grid content-start gap-3"><h3>已保存信籤</h3>
    <Field id="card-list" label="指定卡片"><FieldSelect id="card-list" value={app.card?.cardId || ''} onValueChange={value => { app.cardId = value; app.emit() }}>
      {app.cards.map(c => <SelectItem key={c.cardId} value={c.cardId}>{cardName(c, app.state)}</SelectItem>)}</FieldSelect></Field>
    <div className={row}>
      {app.card?.slot && <Action disabled={!app.ready} onClick={() => app.retrieve()}>取回修改</Action>}
      <Action disabled={!app.ready} onClick={() => app.perform('undoLastCard', {}, '撤銷最近掛定的信籤，將投稿放回待處理？')}>撤銷上一張</Action>
      <Action disabled={!app.ready} onClick={() => app.perform('deleteCard', {cardId: app.card.cardId}, '從掛架移除所選信籤？原始檔將保留。')}>刪除指定卡</Action>
    </div></section>
}
function Export({app}) {
  const [kind, setKind] = useState('wall4k'), [personal, setPersonal] = useState('')
  const [transparent, setTransparent] = useState(true), [bg, setBg] = useState('#f5e6c7')
  const cards = app.personalCards, cardId = (cards.find(c => c.cardId === personal) || cards[0])?.cardId || ''
  return <section className="grid content-start gap-3"><h3>公開紀念圖</h3>
    <Field id="export-kind" label="輸出種類"><FieldSelect id="export-kind" value={kind} onValueChange={setKind}>
      <SelectItem value="wall4k">4K 全架（3840 × 2160）</SelectItem><SelectItem value="wall1080">全架（1920 × 1080）</SelectItem>
      <SelectItem value="personal">指定個人信籤</SelectItem><SelectItem value="archive">信籤典藏排版</SelectItem></FieldSelect></Field>
    {kind === 'personal' && <Field id="personal-card" label="個人信籤"><FieldSelect id="personal-card" value={cardId} onValueChange={setPersonal}>
      {cards.map(c => <SelectItem key={c.cardId} value={c.cardId}>{cardName(c, app.state)}</SelectItem>)}</FieldSelect></Field>}
    <div className={row}><Check id="transparent" label="透明背景" checked={transparent} onCheckedChange={setTransparent}/>
      <Label htmlFor="bg">背景色</Label><input type="color" className="h-11 w-12" id="bg" value={bg} disabled={transparent} onChange={e => setBg(e.target.value)}/></div>
    <Action className="justify-self-start" disabled={!app.ready || (kind === 'personal' && !cardId)}
      onClick={() => app.run(() => exportPNG(app, {kind, cardId, background: transparent ? null : bg}))}>儲存並下載 PNG</Action>
  </section>
}
function Backup({app}) {
  const [file, setFile] = useState(null), input = useRef(null)
  return <section className="grid content-start gap-3"><h3>私有活動備份</h3><p>ZIP 包含所有投稿、隱藏設定、草稿與原圖。</p>
    <Action className="justify-self-start" disabled={!app.ready} onClick={() => app.run(async () => {
      const result = await app.command('backup')
      app.output = '私有 ZIP 已儲存於 ' + result.location
      app.inform('完整活動備份已存檔。')
    })}>建立私有 ZIP</Action>
    <Field id="zip-file" label="還原至新活動"><Input ref={input} type="file" id="zip-file" accept=".zip,application/zip" onChange={e => setFile(e.target.files[0])}/></Field>
    {file && <Action className="justify-self-start" disabled={!app.ready} onClick={() => app.run(async () => {
      if (!app.services.confirm('從此 ZIP 建立新活動並切換？目前活動資料夾會保留。')) return
      await app.newEvent('restoreBackup', {uploadId: await app.client.upload(file)})
      input.current.value = ''
      setFile(null)
    })}>從 ZIP 還原</Action>}
  </section>
}
export function More({app}) {
  const s = app.state
  return <Panel className="mt-5"><Disclosure id="more-actions" label={app.moreLabel} open={app.moreOpen}
    onOpenChange={open => { app.moreOpen = open; app.emit() }}>
    {app.live && <><div className="grid gap-5 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
      {app.drawing && <DrawingOptions app={app}/>}<ShowOptions app={app}/>
      {app.cards.length > 0 && !s.animation && !s.retrieval && <Cards app={app}/>}
    </div><h3 className="mt-5 mb-3 border-t pt-4">匯出與備份</h3></>}
    <div className="grid gap-6 md:grid-cols-2"><Export app={app}/><Backup app={app}/></div>
    <p className="mt-3 wrap-anywhere" aria-live="polite">{app.output}</p>
  </Disclosure></Panel>
}
