import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Action, Panel, Field, Check, Disclosure, row } from './fields'
import { previewScene } from './media'

const fields = [
  ['x','左側 X',0,1290], ['y','頂端 Y',0,900], ['width','寬度',80,1370], ['height','高度',160,1080],
  ['rows','列數（0 自動）',0,100], ['cols','欄數（0 自動）',0,100], ['spacing','間距 px',0,40,'any'],
  ['angle','角度 ±°',0,3,0.1], ['overlap','水平重疊 %',0,12,0.1],
]
function configFor(values) {
  const config = {}
  for (const [name] of fields) {
    if (values[name] === '') throw Error('請檢查掛架數值範圍')
    config[name] = Number(values[name]) / (name === 'overlap' ? 100 : 1)
  }
  return WishLayout.configure(config)
}
function Rack({app, mask}) {
  const s = app.state, preview = useRef(null), form = useRef(null)
  const revision = s?.eventId + '/' + s?.layoutRevision
  const [draft, setDraft] = useState(null), [info, setInfo] = useState('正在讀取掛架。')
  const values = draft?.revision === revision ? draft.values : null
  const setValues = values => setDraft(values && {revision, values})
  const saved = Object.fromEntries(fields.map(([name]) => [name, s ? s.layout[name] * (name === 'overlap' ? 100 : 1) : '']))
  useEffect(() => {
    if (!s || app.live) return
    let cancelled = false
    async function draw() {
      try {
        if (values && !form.current.checkValidity()) throw Error('請檢查掛架數值範圍')
        const result = await previewScene(s, values ? configFor(values) : s.layout, !!values, mask, app.client)
        if (!cancelled) { preview.current.replaceChildren(...result.nodes); setInfo(result.info) }
      } catch (e) { if (!cancelled) setInfo(e.message) }
    }
    draw()
    return () => { cancelled = true }
  }, [app.client, app.live, s?.cards, s?.slots, s?.wishes, s?.locked, s?.layout, mask, values])
  function apply(e) {
    e.preventDefault()
    app.run(async () => {
      if (!form.current.checkValidity()) throw Error('請檢查掛架數值範圍')
      const config = configFor(values || saved)
      const confirm = !!(s.locked || app.cards.some(c => c.slot) || app.activeEvent)
      if (confirm && !app.services.confirm('套用此排版會重新配置掛點及已掛卡片。確認套用？')) return
      await app.command('layout', {config, confirm})
      setValues(null)
    })
  }
  return <>
    <svg ref={preview} className="aspect-video w-full max-w-lg rounded-sm border border-wood bg-secondary" viewBox="0 0 1920 1080" role="img" aria-label="掛點、信籤與內容保護範圍"/>
    <p className="text-sm text-muted-foreground">{info}</p>
    <Disclosure className="border-t" label="調整掛架">
      <form ref={form} noValidate onSubmit={apply} className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{fields.map(([name,label,min,max,step]) =>
          <Field key={name} id={'layout-' + name} label={label}><Input type="number" id={'layout-' + name} name={name}
            min={min} max={max} step={step || 1} required value={(values || saved)[name]}
            onChange={e => setValues({...saved, ...values, [name]: e.target.value})}/></Field>)}</div>
        <div className={row}>
          {!s?.animation && <><Action type="submit" disabled={!app.ready}>套用排版</Action>
            <Action disabled={!app.ready} onClick={() => app.perform('layout', {locked: !s.locked}, s.locked && '解除掛架鎖定？')}>{s?.locked ? '解鎖掛架' : '鎖定掛架'}</Action></>}
          <Action disabled={!app.ready} onClick={() => setValues(null)}>還原表單</Action>
        </div>
      </form>
    </Disclosure>
  </>
}

const sounds = {master:'主音量', float:'浮籤', blessing:'祝福', hang:'掛定風鈴', finish:'封存'}
function Volume({app, name, label}) {
  const input = useRef(null)
  const value = Math.round(100 * (app.state?.settings[name] ?? 0))
  useEffect(() => { input.current.value = value }, [value, app.ready])
  useEffect(() => {
    const node = input.current
    const save = () => app.perform('settings', {settings: {[name]: Number(node.value)/100}})
    node.addEventListener('change', save)
    return () => node.removeEventListener('change', save)
  }, [app, name])
  return <div className="grid grid-cols-[5rem_minmax(3rem,1fr)_4rem] items-center gap-2">
    <Label htmlFor={'volume-' + name}>{label}</Label><input ref={input} id={'volume-' + name} className="h-11 w-full" type="range" min="0" max="100" disabled={!app.ready}/>
    {name !== 'master' && <Action aria-label={'試播' + label} disabled={!app.ready} onClick={() => app.services.sound.play(name).catch(e => app.problem(e.message))}>試播</Action>}
  </div>
}

export function Scene({app}) {
  const s = app.state, [mask, setMask] = useState(true)
  const [memorial, setMemorial] = useState('')
  useEffect(() => { setMemorial(s?.memorial || '') }, [s?.eventId, s?.memorial])
  useEffect(() => { if (s) app.services.sound.configure(s.settings) }, [s?.settings])
  return <Panel><section aria-labelledby="scene-title" className="grid gap-3">
    <div className={row + ' justify-between'}><h3 id="scene-title">場景預覽</h3><Check id="protect" label="顯示保護區" checked={mask} onCheckedChange={setMask}/></div>
    <Rack app={app} mask={mask}/>
    <Disclosure className="border-t" label="播放音量">
      {Object.entries(sounds).map(([name,label]) => <Volume key={name} app={app} name={name} label={label}/>)}
      <Check id="sound-mute" label="全部靜音" disabled={!app.ready} checked={!!s?.settings.mute} onCheckedChange={mute => app.perform('settings', {settings: {mute}})}/>
    </Disclosure>
    <Disclosure className="border-t" label="封存文字與彩排">
      <Field id="memorial-text" label="架下紀念文字"><Input id="memorial-text" maxLength={100} value={memorial} onChange={e => setMemorial(e.target.value)}/></Field>
      <div className={row + ' mt-3'}><Action disabled={!app.ready} onClick={() => app.perform('settings', {memorial})}>儲存紀念文字</Action>
        {app.mode === 'test' && <Action disabled={!app.ready} onClick={() => app.resetTest()}>重設彩排活動</Action>}</div>
    </Disclosure>
  </section></Panel>
}
