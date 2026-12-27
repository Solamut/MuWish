import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell, TableCaption } from '@/components/ui/table'
import { Action, Panel, Check, Disclosure, Field, row } from './fields'
import { importTemplate } from './controller'
import { download } from './media'
import { rosterRow } from './roster'
import { Scene } from './Scene'

function Roster({app}) {
  const roster = app.roster, selected = roster.selected
  function change(fn) { fn(); app.emit() }
  async function retainFocus(node, operation) {
    await operation()
    if (document.activeElement === document.body) {
      const target = node.isConnected && !node.matches(':disabled') ? node : document.getElementById('show-deleted')
      target?.focus({preventScroll: true})
    }
  }
  let order = 0
  return <Panel><fieldset id="roster" disabled={!app.ready} className="grid min-w-0 gap-3">
    <legend className="sr-only">投稿可見性與排序</legend>
    <div className={row + ' justify-between'}>
      <div><strong>{roster.rows.length} 筆投稿</strong> · <span className="text-muted-foreground" aria-live="polite">已選 {selected.size} 筆</span></div>
      <Check id="show-deleted" label="顯示已刪除" checked={roster.showDeleted} onCheckedChange={v => change(() => { roster.showDeleted = v })}/>
    </div>
    <div className={row} role="group" aria-label="選取投稿的操作">
      {[
        ['批次隱藏', 'setHidden', {hidden: true}], ['取消隱藏', 'setHidden', {hidden: false}], ['刪除', 'deleteWishes', {}],
      ].map(([label, op, fields]) => <Action key={label} disabled={!selected.size} onClick={e => retainFocus(e.currentTarget, () => app.batch(op, fields, label))}>{label}</Action>)}
      {[-1,1].map(d => <Action key={d} disabled={!roster.canMove(d)} onClick={e => retainFocus(e.currentTarget, () => app.move(d))}>{d < 0 ? '上移' : '下移'}</Action>)}
    </div>
    <Table containerProps={{tabIndex: 0, role: 'region', 'aria-label': '投稿名冊'}} className="min-w-[42rem] border-separate border-spacing-0">
      <TableCaption className="sr-only">投稿順序、可見性與處理狀態</TableCaption>
      <TableHeader className="sticky top-0 z-10 bg-muted"><TableRow>
        <TableHead scope="col"><Checkbox id="select-all" aria-label="選取所有未刪除投稿" disabled={!roster.rows.length} checked={roster.allChecked} onCheckedChange={v => change(() => roster.selectAll(v))}/></TableHead>
        {['順序','暱稱','願望','隱藏','狀態','操作'].map(col => <TableHead key={col} scope="col">{col}</TableHead>)}
      </TableRow></TableHeader>
      <TableBody id="roster-rows">
        {roster.visible.map(w => {
          const r = rosterRow(w, app.state), id = w.wishId, skipped = w.status === 'skipped'
          const action = (label, op, fields, enabled = true) => <Action size="sm" disabled={!enabled} aria-label={label + '：' + w.nickname}
            onClick={e => retainFocus(e.currentTarget, () => app.rowAction(w, label, op, fields))}>{label}</Action>
          return <TableRow key={id} className={w.hidden ? 'bg-muted/50 text-muted-foreground' : ''}>
            <TableCell><Checkbox disabled={!!w.deleted} aria-label={r.selectLabel} checked={selected.has(id)} onCheckedChange={v => change(() => roster.select(id, v))}/></TableCell>
            <TableCell>{w.deleted ? '—' : ++order}</TableCell><TableHead scope="row" className="max-w-40 whitespace-normal wrap-anywhere">{w.nickname}</TableHead>
            <TableCell className="max-w-xs whitespace-pre-wrap wrap-anywhere">{w.wishText}
              <div>{[...(w.flags || []), ...(w.hidden ? ['隱藏'] : [])].map(flag => <span className="mr-1 inline-block bg-accent px-1 text-xs text-primary" key={flag}>{flag}</span>)}</div>
            </TableCell>
            <TableCell><Checkbox id={id + '-hidden'} disabled={!!w.deleted} aria-label={r.hiddenLabel} checked={!!w.hidden}
              onCheckedChange={v => retainFocus(document.getElementById(id + '-hidden'), () => app.perform('setHidden', {wishIds: [id], hidden: v}))}/></TableCell>
            <TableCell>{r.status}</TableCell><TableCell><div className={row}>
              {w.deleted ? action('復原', 'restoreWishes', {wishIds: [id]}) : <>
                {action('選為目前投稿', 'select', {wishId: id}, r.canChoose)}
                {action(skipped ? '恢復' : '跳過', skipped ? 'restore' : 'skip', {wishId: id}, r.canSkip)}
              </>}
            </div></TableCell>
          </TableRow>
        })}
      </TableBody>
    </Table>
    {!roster.visible.length && <p className="text-muted-foreground">貼上或匯入 CSV 即可加入投稿。</p>}
  </fieldset></Panel>
}

function CsvImport({app}) {
  const report = app.preview
  async function readFile(e) {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      if (file.size > WishAPI.maxCSVBytes) throw Error('CSV 上限為 700 KiB，請分批匯入')
      const mine = app.client, value = await file.text()
      if (mine !== app.client) return
      app.setCSV(value)
      await app.checkCSV()
    } catch (error) { app.problem(error.message) }
  }
  return <Panel><section aria-label="CSV 匯入"><Disclosure open={app.csvOpen}
    onOpenChange={open => { app.csvOpen = open; app.emit() }}
    label={<>匯入投稿 <span className="text-sm font-normal text-muted-foreground">{app.importResult}</span></>}>
    <div className="grid gap-4">
      <Table className="caption-top"><TableCaption className="mt-0 pb-2 text-left font-semibold text-foreground">CSV 欄位與填法</TableCaption>
        <TableHeader><TableRow><TableHead scope="col">欄位名稱</TableHead><TableHead scope="col">用途與可填值</TableHead></TableRow></TableHeader>
        <TableBody>{[
          ['暱稱 / nickname','必填，建議 12 字以內。'], ['願望 / wish','必填，建議 20 字以內。'],
          ['隱藏 / hidden','選填。1 或 yes 隱藏；0、no 或留白可見。'],
        ].map(([name, help]) => <TableRow key={name}><TableHead scope="row">{name}</TableHead><TableCell className="whitespace-normal">{help}</TableCell></TableRow>)}</TableBody>
      </Table>
      <p>投稿預設會送籤、公開展示及匯出。勾選「隱藏」即可排除該筆。舊版額外欄位會略過，超長或相同投稿只加標記。</p>
      <div><p>最小格式範例</p><pre className="mt-1 bg-muted px-3 py-2">{'暱稱,願望\n星芽,願家人安好'}</pre></div>
      <div className={row}><Action disabled={app.busy} onClick={() => download(importTemplate(), '祈願投稿範本.csv')}>下載 CSV 範本</Action>
        {app.mode === 'test' && <Action disabled={!app.ready} onClick={() => app.testCSV()}>填入測試資料</Action>}</div>
      <Field id="csv-file" label="UTF-8 CSV 檔案"><Input id="csv-file" type="file" accept=".csv,text/csv" onChange={readFile}/></Field>
      <Field id="csv" label="貼上 CSV"><Textarea id="csv" rows={4} placeholder="暱稱,願望" value={app.csv} onChange={e => app.setCSV(e.target.value)}/></Field>
      <div className={row}><Action disabled={!app.ready} onClick={() => app.checkCSV()}>預覽並檢查</Action>
        <Action disabled={!app.ready || !report?.rows.length} onClick={() => app.importCSV()}>{app.importLabel}</Action></div>
      <div aria-live="polite" className="max-h-76 overflow-auto wrap-anywhere">{app.csvError || (report && <>
        <p>可匯入 {report.rows.length} 筆{report.errors.length ? '。以下錯誤不會匯入。' : '。'}</p>
        <ol className="list-decimal pl-6">{[...report.errors, ...report.rows.map(w => [w.nickname, w.wishText, ...(w.hidden ? ['隱藏'] : []), ...w.flags].join('　'))].map((note,i) => <li key={i}>{note}</li>)}</ol>
      </>)}</div>
    </div>
  </Disclosure></section></Panel>
}

export function Prepare({app}) {
  return <section aria-labelledby="prepare-title">
    <div className={row + ' my-5 justify-between'}><h2 id="prepare-title">投稿名冊</h2>
      <div className={row}><span className="text-sm text-muted-foreground" id="prepare-start-reason">{app.startReason}</span>
        <Action primary aria-describedby="prepare-start-reason" disabled={!app.canStart} onClick={() => app.start()}>開始祈福</Action></div></div>
    {app.state?.install?.notes.map(note => <p key={note} className="my-3 rounded-md border border-wood bg-secondary px-4 py-3 wrap-anywhere">{note}</p>)}
    {!app.live && <Roster app={app}/>}
    <div className="mt-5 grid items-start gap-5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,.8fr)]">
      <CsvImport app={app}/><Scene app={app}/>
    </div>
  </section>
}
