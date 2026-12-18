import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ChevronDownIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export const row = 'flex flex-wrap items-center gap-2'
export function Panel({className = '', ...props}) {
  return <Card className={'min-w-0 gap-3 rounded-md border-t-[3px] border-t-wood p-4 shadow-none lg:p-6 ' + className} {...props}/>
}
export function Action({primary, ...props}) {
  return <Button type="button" variant={primary ? 'default' : 'outline'} {...props}/>
}
export function Field({label, id, children}) {
  return <div className="grid min-w-0 gap-2"><Label htmlFor={id}>{label}</Label>{children}</div>
}
export function Check({id, label, ...props}) {
  return <div className="inline-flex items-center gap-2">
    <Checkbox id={id} {...props}/><Label className="min-h-11" htmlFor={id}>{label}</Label>
  </div>
}

export function FieldSelect({id, ref, className, children, ...props}) {
  return <Select {...props}>
    <SelectTrigger id={id} ref={ref} className={cn('min-h-11 w-full min-w-0 bg-card text-foreground', className)}>
      <SelectValue/>
    </SelectTrigger>
    <SelectContent position="popper" align="start" className="max-w-[calc(100vw-1rem)]">{children}</SelectContent>
  </Select>
}
export function Disclosure({label, children, ...props}) {
  return <Collapsible {...props}>
    <CollapsibleTrigger className="flex min-h-11 w-full items-center justify-between gap-2 py-3 text-left font-semibold hover:text-primary data-[state=open]:[&>svg]:rotate-180">
      <span>{label}</span><ChevronDownIcon aria-hidden="true" className="size-4 shrink-0"/>
    </CollapsibleTrigger>
    {/* Keep form refs, selected files and export settings when the operator closes a section. */}
    <CollapsibleContent forceMount className="data-[state=closed]:hidden">{children}</CollapsibleContent>
  </Collapsible>
}
