import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'

const root = resolve(import.meta.dirname, '..'), output = resolve(root, '.qa/responsive')
const browser = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const base = process.env.RESPONSIVE_URL ?? 'http://127.0.0.1:5187'
const label = process.env.RESPONSIVE_LABEL ?? 'current'
const retryFailed = process.argv.includes('--retry-failed')
const requested = process.argv.slice(2).filter(arg=>!arg.startsWith('--'))
const sizes = requested.length ? requested.map((value) => value.split('x').map(Number)) : [[320,568],[360,640],[390,844],[430,932],[768,1024],[844,390],[1280,720]]
const scenarios = (process.env.RESPONSIVE_SCENARIOS ?? 'home,search,camera,manual,result,reading,retry,candidates,binder,binder-dialog,save,info,capture-export').split(',')
await mkdir(output, { recursive: true })
for (const name of ['responsive-frame.html','responsive-app.html']) await writeFile(resolve(root,'.qa',name),await readFile(resolve(root,'scripts',name)))
const profileRoot = resolve(output, 'profiles')
await mkdir(profileRoot, { recursive: true })
const failedCase = row => row.error||row.overflowCount||row.scrollWidth>row.clientWidth||row.manualHelpOverlaps||row.offscreenControls?.length||row.abilityOverflow?.length||row.width<=1024&&(row.smallTargets?.length||row.scrollHeight>row.height+1)||row.dialogs?.some(dialog=>dialog.top<-.75||dialog.bottom>row.height+.75)
const previous = retryFailed ? JSON.parse(await readFile(resolve(output,label+'-results.json'),'utf8')) : []
const exec = promisify(execFile), results = previous.filter(row=>!failedCase(row))
const cases = retryFailed ? previous.filter(failedCase).map(row=>{const [,width,height,scenario]=row.id.match(/-(\d+)x(\d+)-(.+)$/);return{width:Number(width),height:Number(height),scenario}}) : sizes.flatMap(([width,height])=>scenarios.map(scenario=>({width,height,scenario}))).filter(row=>row.width<=1024||row.scenario!=='mobile-flow')
async function runCase({width,height,scenario}) {
  const id = `${label}-${width}x${height}-${scenario}`, profile = resolve(profileRoot, randomUUID())
  if (!profile.startsWith(profileRoot + sep)) throw new Error('Invalid profile path')
  const url = new URL('/.qa/responsive-frame.html', base)
  for (const [key, value] of Object.entries({ width, height, scenario })) url.searchParams.set(key, String(value))
  let stdout = '', stderr = ''
  try {
    const captured = await exec(browser, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, `--window-size=${Math.max(500,width)},${height+140}`, '--timeout=12000', `--virtual-time-budget=${scenario === 'mobile-flow' ? 15000 : 5000}`, '--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND,MAP fonts.gstatic.com ~NOTFOUND,MAP svgs.scryfall.io ~NOTFOUND', '--dump-dom', `--screenshot=${resolve(output,id+'.png')}`, url.href], { windowsHide: true, timeout: 25000, maxBuffer: 8*1024*1024 })
    stdout = captured.stdout; stderr = captured.stderr
  } catch (error) { stdout = error.stdout ?? ''; stderr = error.stderr ?? String(error) }
  const raw = stdout.match(/<pre id="report">([\s\S]*?)<\/pre>/)?.[1]
  const report = raw ? JSON.parse(raw.replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')) : { error: 'Browser did not return layout metrics' }
  results.push({ id, requestedWidth:width, requestedHeight:height, ...report })
  await writeFile(resolve(output,id+'.html'),stdout)
  if (report.error) await writeFile(resolve(output,id+'.log'),stderr)
  console.log(JSON.stringify({id,error:report.error,width:report.width,height:report.height,overflow:report.overflowCount,smallTargets:report.smallTargets?.length,dialogs:report.dialogs}))
  await writeFile(resolve(output,label+'-results.json'),JSON.stringify(results,null,2))
  await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(()=>{})
}
let next = 0
const concurrency = Number(process.env.RESPONSIVE_CONCURRENCY ?? (scenarios.some(scenario => ['account-flow', 'deck-flow'].includes(scenario)) ? 1 : 2))
await Promise.all(Array.from({length:Math.max(1, Math.min(4, concurrency))},async()=>{while(next<cases.length)await runCase(cases[next++])}))
results.sort((a,b)=>a.id.localeCompare(b.id))
await writeFile(resolve(output,label+'-results.json'),JSON.stringify(results,null,2))
const failed = results.filter(failedCase)
await writeFile(resolve(output,label+'-summary.json'),JSON.stringify({cases:results.length,failed:failed.map(row=>row.id)},null,2))
console.log(JSON.stringify({cases:results.length,failed:failed.length,report:resolve(output,label+'-results.json')},null,2))
if (failed.length) process.exitCode=1
