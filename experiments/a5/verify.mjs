// Run from the repository root with: node experiments/a5/verify.mjs
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { existsSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { audit, read, root, split, summarize } from './audit.mjs'
import { render } from './view.mjs'

const expected = read('experiments/a5/frozen.json')
if (!existsSync(join(root, '.a5-private/final.a5'))) {
  throw new Error('缺少本地封存材料。请从私有备份恢复 .a5-private/final.a5，不能用练习题替换。')
}
assert.deepEqual(audit(), expected.inputs, 'A5 输入或原规则有变化，请检查差异，保留原基线')
const server = join(root, 'server')
const started = Date.now()
const command = ['-o', '-q', '-Dtest=A5BaselineTest', '-Da5.export=true', 'test']
const windows = process.platform === 'win32'
execFileSync(windows ? 'cmd.exe' : 'mvn', windows ? ['/d', '/c', 'mvn.cmd', ...command] : command,
  { cwd: server, stdio: 'inherit' })

const output = 'server/target/a5/replay.json'
assert(statSync(join(root, output)).mtimeMs >= started - 1000, 'No fresh baseline output')
const replay = read(output)
assert.deepEqual(summarize(replay), expected.outputs, '与原排序或得分不一致，禁止自动覆盖基线')
assert.deepEqual(audit(), expected.inputs, '运行期间输入有变化')
const file = join(server, 'target/a5/acceptance.html')
writeFileSync(file, render(replay, expected.inputs))
console.log(split.version + ' · 双账号、独立题族、候选得分与排序核验通过\n' + file)
