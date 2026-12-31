import {activityLabels,denialCount} from '../ui/activity.js'
import {CliError} from './language.mjs'

export function activityOptions(args) {
  const options={}
  for(let i=0;i<args.length;i++) {
    const flag=args[i]
    if (!['--json','--failures','--after','--from','--until'].includes(flag)) return null
    const key=flag.slice(2)
    if (Object.hasOwn(options,key)) return null
    if (key==='json' || key==='failures') { options[key]=true; continue }
    const raw=args[++i]
    if (key==='after') {
      if (!/^(0|[1-9][0-9]{0,15})$/.test(raw) || !Number.isSafeInteger(Number(raw))) return null
      options.after=Number(raw)
    } else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null
      const time=Date.parse(raw+'T00:00:00Z')
      if (!Number.isFinite(time) || time<0 || !new Date(time).toISOString().startsWith(raw)) return null
      options[key]=time
    }
  }
  if ((options.from??0)>=(options.until??253402300800000)) return null
  if (options.failures && options.after!==undefined) return null
  return options
}

export async function activityCommand(vault,args,{lang,t,print=console.log}) {
  const parsed=activityOptions(args)
  if (!parsed) throw new CliError(t('invalid'))
  const {json,failures,...options}=parsed
  const labels=activityLabels(lang)
  let result
  if (failures) {
    try { result=await vault.loginDenials() }
    catch { throw new CliError(labels.failed) }
    const data=result.data.filter(row=>row.at>=(options.from??0) && row.at<(options.until??253402300800000))
    if (json) return print(JSON.stringify({currentBucket:result.currentBucket,intervalMs:900000,cap:64,data}))
    print(labels.denialNote)
    if (!data.length) print(labels.denialsEmpty)
    if (data.some(row=>row.secondFactor)) print(labels.factorWarning)
    for (const row of data) print([new Date(row.at).toISOString(),
      labels.passwordDenied,denialCount(row.credentials),labels.factorDenied,denialCount(row.secondFactor)].join(' · '))
    return
  }
  try { result=await vault.sessionEvents(options) }
  catch { throw new CliError(labels.failed) }
  if (json) return print(JSON.stringify(result))
  print(labels.note)
  if (result.gap) print(labels.gap)
  if (!result.data.length) print(labels.none)
  for(const event of result.data) print([event.seq,new Date(event.at).toISOString(),labels[event.kind],
    event.sessionId,event.current?t('thisSession'):null].filter(Boolean).join(' · '))
}
