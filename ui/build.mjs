import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import tailwind from '@tailwindcss/vite'

const local = path => fileURLToPath(new URL(path, import.meta.url))
const read = path => readFileSync(local(path), 'utf8').replace(/\r\n/g, '\n')
const result = await build({
  configFile: false,
  root: local('.'),
  resolve: { alias: { '@': local('./src') } },
  publicDir: false,
  plugins: [tailwind()],
  build: {
    write: false, cssCodeSplit: false, modulePreload: false, target: 'es2022',
    rolldownOptions: {
      input: local('./src/main.jsx'),
      checks: { moduleLevelDirective: false },
      output: { format: 'iife', codeSplitting: false },
    },
  },
})
const files = result.output
const js = files.find(file => file.type === 'chunk' && file.isEntry)
const css = files.find(file => file.type === 'asset' && file.fileName.endsWith('.css'))
if (files.length !== 2 || !js || !css || js.imports.length || js.dynamicImports.length) {
  throw Error('The control page must contain exactly one app bundle and one stylesheet.')
}
const shared = ['api', 'layout', 'brush', 'audio', 'exporter', 'card', 'scene', 'paper']
const scripts = [...shared.map(name => read('../' + name + '.js')), js.code]
const page = read('./control.html')
  .replace('<!-- styles -->', () => '<style>' + css.source + '</style>')
  .replace('<!-- scripts -->', () => scripts.map((code, index) => {
    const entry = index === scripts.length - 1 ? ' id="control-entry"' : ''
    return '<script' + entry + '>' + code.replace(/<\/script/gi, '<\\/script') + '</script>'
  }).join('\n'))
  .replace('<!-- shadcn-license -->', () => '<!--\n' + read('./src/components/ui/LICENSE') + '-->')
writeFileSync(local('../control.html'), page)
console.log('control.html (' + Buffer.byteLength(page) + ' bytes)')
