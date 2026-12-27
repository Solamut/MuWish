import { useEffect, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SelectItem } from '@/components/ui/select'
import { Controller } from './controller'
import { commitShortcut } from './editor'
import { attachImage, cardImages } from './media'
import { Action, FieldSelect, row } from './fields'
import { Prepare } from './Prepare'
import { Live } from './Live'
import { More } from './More'
import './index.css'

function Header({app}) {
  return <div className="border-b border-wood bg-[#47382f] text-[#fff5e5]">
    <div className="mx-auto flex max-w-[92.5rem] flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2 sm:justify-start sm:px-8 lg:px-12">
      <div className="flex flex-wrap items-baseline gap-x-2"><h1 className="font-serif text-xl font-semibold">MuWish</h1>
        <p className="text-sm text-[#e1b37c]">沐玖・半週年祈願錄</p></div>
      <nav aria-label="操作模式"><TabsList aria-label="操作模式" className="h-auto gap-1 bg-transparent p-0">
        {[['prepare', '準備'], ['live', '直播']].map(([value, label]) =>
          <TabsTrigger key={value} value={value} disabled={app.busy}
            className="min-h-11 px-3 text-[#fff5e5] hover:bg-white/15 hover:text-[#fff5e5] data-[state=active]:border-[#c8ac8b] data-[state=active]:bg-white/10 data-[state=active]:text-[#fff5e5]">{label}</TabsTrigger>)}
      </TabsList></nav>
      <div className={row + ' sm:ml-auto'}><Label htmlFor="mode">活動</Label>
        <FieldSelect className="w-fit" id="mode" value={app.mode} disabled={app.busy} onValueChange={mode => app.switchMode(mode)}>
          <SelectItem value="live">正式活動</SelectItem><SelectItem value="test">彩排活動</SelectItem></FieldSelect>
        {app.mode === 'test' && <Action className="text-foreground hover:text-foreground" disabled={!app.ready} onClick={() => app.resetTest()}>重設彩排活動</Action>}
        <Button asChild variant="link" className="px-1 text-inherit underline"><a href={app.obsLink} target="_blank" rel="noopener noreferrer">開啟公開畫面</a></Button>
      </div>
    </div>
  </div>
}

function App({app}) {
  useSyncExternalStore(app.subscribe, app.snapshot)
  useEffect(() => {
    const events = new AbortController(), options = {signal: events.signal}
    let composing = false
    document.addEventListener('compositionstart', () => { composing = true }, options)
    document.addEventListener('compositionend', () => { composing = false }, options)
    document.addEventListener('keydown', e => commitShortcut(e, composing, app), options)
    document.addEventListener('paste', e => {
      const file = Array.from(e.clipboardData?.files || []).find(f => ['image/png','image/jpeg'].includes(f.type))
      if (app.live && app.ready && app.drawing && file) { e.preventDefault(); attachImage(app, file) }
    }, options)
    window.addEventListener('beforeunload', e => {
      if (app.editor?.dirty || app.busy) { e.preventDefault(); e.returnValue = '' }
    }, options)
    window.addEventListener('pagehide', () => app.stop(), options)
    // The browser may bring back a closed page as it was.
    window.addEventListener('pageshow', e => { if (e.persisted) app.connect() }, options)
    app.connect()
    return () => { events.abort(); app.stop() }
  }, [app])
  return <Tabs value={app.live ? 'live' : 'prepare'} onValueChange={value => app.view(value === 'live')}
    className={app.live ? 'block pb-[calc(6rem+env(safe-area-inset-bottom))]' : 'block'}>
    {createPortal(<Header app={app}/>, document.getElementById('masthead'))}
    {createPortal(app.alert && <div className={row + ' my-3 rounded-md border-2 border-primary bg-[#fae9dd] px-4 py-3 text-[#682e28]'}>
      <p className="min-w-0 grow basis-64 font-semibold wrap-anywhere">{app.alert}</p>
      {app.showReconnect && <Action disabled={app.busy} onClick={() => app.reconnect()}>重新連線</Action>}
    </div>, document.getElementById('control-alert'))}
    <div className="sr-only" role="status">{app.notice}</div>
    <TabsContent forceMount hidden={app.live} value="prepare"><Prepare app={app}/></TabsContent>
    <TabsContent forceMount hidden={!app.live} value="live"><Live app={app}/></TabsContent>
    <More app={app}/>
  </Tabs>
}

const app = new Controller({
  newClient: mode => new WishAPI.Client('control', mode),
  confirm: message => window.confirm(message),
  replaceHash: hash => history.replaceState(null, '', location.pathname + hash),
  cardImages,
  sound: new WishSound(),
}, WishAPI.modeFromHash(location.hash))
const keptKey = 'muwish-kept'
WishAPI.page.beforeReload = () => {
  const kept = app.leave()
  if (kept) sessionStorage.setItem(keptKey, JSON.stringify(kept))
  return !!kept
}
const kept = sessionStorage.getItem(keptKey)
sessionStorage.removeItem(keptKey)
if (kept) app.arrive(JSON.parse(kept))
createRoot(document.getElementById('control-root')).render(<App app={app}/>)
