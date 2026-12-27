import { read, split } from './audit.mjs'

const labels = { cs408: '408', math1: '数学一', english1: '英语一', politics: '政治' }
const reasons = { mistakes: '有活跃错题', untested: '尚未作答', weak: '薄弱', reinforce: '需巩固' }
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const percent = n => n == null ? '未测' : (n * 100).toFixed(1) + '%'

export function render(replay, inputs) {
  const names = new Map()
  for (const subject of Object.keys(labels)) {
    const paper = read('server/src/main/resources/exam/syllabus/' + subject + '.json')
    for (const module of paper.modules) for (const chapter of module.chapters) {
      for (const p of chapter.points) names.set(p.code, escape(p.name))
    }
  }
  const title = focus => names.get(focus.nodeCode) ?? escape(focus.nodeCode)
  const highlight = f => f.nodeCode === split.point ? ' class="selected"' : ''
  function table(list) {
    return '<table><thead><tr><th>位次</th><th>考点</th><th>依据</th><th>优先分</th></tr></thead><tbody>' +
      list.map((f,i) => '<tr' + highlight(f) + '><td>' + (i+1) + '</td><td>' + title(f) +
        '</td><td>' + reasons[f.reason] + '</td><td>' + f.priority.toFixed(3) + '</td></tr>').join('') +
      '</tbody></table>'
  }
  function card(name, data) {
    const rank = data.scopes.cs408.findIndex(f => f.nodeCode === split.point) + 1
    return `<article><h2>${name}</h2>
      <div class="stats"><span>作答 / 错题<b>${data.attempts} / ${data.mistakes}</b></span>
      <span>原掌握度<b>${percent(data.mastery)}</b></span><span>408 排名<b>${rank} <small>/ ${data.scopes.cs408.length}</small></b></span></div>
      <h3>今日跨科推荐</h3><ol>${data.today.map(f => '<li'+highlight(f)+'>' + labels[f.nodeCode.split('.')[0]] + ' · ' + title(f) + '</li>').join('')}</ol>
      <h3>408 前三项</h3>${table(data.scopes.cs408.slice(0,3))}
      <h3>展开核对全部候选</h3>${Object.entries(labels).map(([key,label]) =>
        '<details><summary>' + label + '　' + data.scopes[key].length + ' 个考点</summary>' +
        table(data.scopes[key]) + '</details>').join('')}</article>`
  }
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>11408 · A5 实验验收</title>
  <style>
  *{box-sizing:border-box}body{margin:0;background:#f6f6f8;color:#202b40;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif}
  main{max-width:1140px;margin:auto;padding:44px 5%}header{display:flex;justify-content:space-between;color:#526180;font-size:13px}
  h1{font-size:clamp(25px,4vw,38px);line-height:1.25;letter-spacing:-.02em;margin:22px 0 8px}p{margin:0;color:#505c73}
  .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin:24px 0 18px}
  article,footer{border:1px solid #dde1e9;border-radius:20px;background:white;padding:24px}
  h2{margin:0;font-size:19px}h3{font-size:14px;margin:22px 0 8px}small{font-size:13px;color:#59657c;font-weight:400}
  .stats{display:flex;justify-content:space-between;gap:8px;color:#526180;font-size:13px;padding:17px 0;border-bottom:1px solid #e6e9ef}
  b{display:block;color:#202b40;font-size:24px;font-variant-numeric:tabular-nums}
  ol{margin:0;padding:0;list-style-position:inside}li{padding:5px 7px;border-radius:5px}
  .selected{color:#9d315c;background:#fff0f5;font-weight:600}
  table{border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums}
  td,th{padding:8px 5px;border-bottom:1px solid #ebedf2;text-align:left}th{color:#5a6580;font-weight:500}
  td:not(:nth-child(2)),th{white-space:nowrap}td:last-child,th:last-child{text-align:right}
  summary{cursor:pointer;padding:8px 0;color:#315795}summary:hover{text-decoration:underline}
  footer p{margin:8px 0 0}footer{font-size:14px}footer strong{color:#146151}
  @media(max-width:830px){.grid{grid-template-columns:1fr}article,footer{padding:16px}main{padding:24px 4%}b{font-size:20px}}
  </style><main><header><span>11408　/　A5　原规则复验</span><span>H2 · 模拟数据</span></header>
  <h1>进程与线程的概念、状态与转换</h1>
  <p>固定于 2026 年 12 月 10 日 09:00（北京时间），距模拟初试 16 天。对照两份历史，查看同一考点在 408 与跨科推荐中的位置。</p>
  <div class="grid">${card('A · 两道独立题答错', replay.alpha)}${card('B · 空白对照', replay.beta)}</div>
  <footer><strong>原规则复算一致　·　两个账号均未命中留出题或其解析</strong>
  <p>日常库 ${inputs.questions} 题。示范点 6 道练习题合并为 4 个独立题族，另有开发验证 2 族、最终留出 2 族。跨科推荐每科至多 1 项。优先分用于排序，未测表示没有作答依据。</p>
  <p>两次答错分别发生在 6 天前、2 天前。结果只用于核验流程，不代表提分或预测准确度。普通接口通过模拟请求核验，未调用外部模型。</p>
  <small>版本 ${escape(split.version)}　·　源提交 ${escape(inputs.sourceCommit.slice(0,7))} 加工作区　·　演示排序种子 ${split.seed}</small></footer></main></html>`
}
