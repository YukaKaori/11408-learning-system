// No item text or answers from the offline sets are included in the public lock or report.
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

export const root = fileURLToPath(new URL('../../', import.meta.url))
const source = path => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n')
export const read = path => JSON.parse(source(path))
export const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
export const split = read('experiments/a5/split.json')
const resources = 'server/src/main/resources/exam'
const code = 'server/src/main/java/com/yuka/learning'
const files = dir => readdirSync(join(root, dir), { recursive: true })
  .filter(file => file.endsWith('.json')).map(file => file.replaceAll('\\', '/')).sort()
const normalized = value => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '')

export function audit() {
  const packs = files(resources + '/questions').map(file => read(resources + '/questions/' + file))
  const syllabus = files(resources + '/syllabus').map(file => read(resources + '/syllabus/' + file))
  const bank = packs.flatMap(pack => pack.questions ?? [])
  const practice = bank.filter(q => q.points.includes(split.point))
  const sets = {
    practice,
    development: read('experiments/a5/development.a5'),
    final: read('.a5-private/final.a5')
  }
  const familyOf = new Map()
  const familyIds = new Set()
  for (const [use, expected] of Object.entries({practice: 4, development: 2, final: 2})) {
    const families = split.families.filter(row => row.use === use)
    assert.equal(families.length, expected, 'Wrong family count for ' + use)
    const keys = families.flatMap(row => row.keys)
    assert.deepEqual(keys.sort(), sets[use].map(q => q.key).sort(), 'Unclassified or missing keys')
    for (const row of families) {
      assert(row.reason && row.keys.length && !familyIds.has(row.id), 'Ambiguous family')
      familyIds.add(row.id)
      for (const key of row.keys) {
        assert(!familyOf.has(key), 'Repeated item')
        familyOf.set(key, row)
      }
    }
  }
  assert.equal(familyIds.size, split.families.length)
  for (const row of split.history) {
    assert.equal(familyOf.get(row.key)?.use, 'practice', 'History contains an ineligible question')
    assert(row.hoursAgo >= 0 && row.hoursAgo <= 365 * 24)
  }
  const shipped = normalized(JSON.stringify(packs))
  const fingerprints = new Map()
  for (const item of Object.values(sets).flat()) {
    const family = familyOf.get(item.key)
    assert(item.points.includes(split.point) && item.source && item.analysis && !item.passage && !item.group)
    assert(item.options.length === 4 && new Set(item.options).size === 4 && /^[A-D]$/.test(item.answer))
    const stem = normalized(item.stem)
    assert(!fingerprints.has(stem) || fingerprints.get(stem) === family.id, 'Same stem across families')
    fingerprints.set(stem, family.id)
    if (family.use !== 'practice') {
      assert(item.key.startsWith('eval-'))
      for (const field of ['key', 'stem', 'analysis']) {
        assert(!shipped.includes(normalized(item[field])), 'Offline item appeared in a public pack: ' + item.key)
      }
    }
  }
  const rules = ['mastery/MasteryModel', 'mastery/MasteryService', 'mastery/MasterySnapshot',
    'mastery/NodeCounts', 'mastery/RecommendationService', 'question/mapper/QuestionAttemptMapper',
    'question/entity/AttemptResult', 'exam/ExamPhase', 'exam/syllabus/SyllabusLoader']
  // One representative per family. This seed governs only the offline demonstration order.
  const practiceOrder = split.families.filter(f => f.use === 'practice')
    .map(f => f.keys[0]).sort((a, b) => hash([split.seed, a]).localeCompare(hash([split.seed, b])))
  return {
    baseline: split.version, sourceCommit: split.baseCommit, split: hash(split),
    practiceOrder,
    rules: hash(rules.map(file => source(code + '/' + file + '.java'))),
    blueprint: hash(read(resources + '/blueprint.json')), syllabus: hash(syllabus),
    bank: hash(packs), questions: bank.length,
    versions: Object.fromEntries(packs.map(pack => [pack.pack, pack.version])),
    development: hash(sets.development), final: hash(sets.final)
  }
}

export function summarize(replay) {
  return Object.fromEntries(Object.entries(replay).map(([name, row]) => [name, {
    attempts: row.attempts, mistakes: row.mistakes, mastery: row.mastery,
    order: Object.fromEntries(Object.entries(row.scopes).map(([subject, list]) =>
      [subject, { size: list.length, digest: hash(list), first: list.slice(0, 3).map(f => f.nodeCode) }])),
    today: row.today.map(f => f.nodeCode), todayDigest: hash(row.today)
  }]))
}
