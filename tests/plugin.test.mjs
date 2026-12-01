// 验证仓库根目录的 JavaScript 插件及其回收站行为。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { changeEntries, defaultTrashRoot, list, prepare, projectStore, trashOne } from '../trash.js'

const root = new URL('../', import.meta.url)

test('插件入口、Cordis 清单和中英文元数据一致', async () => {
  const manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
  assert.equal(manifest.name, 'dsh-safe-delete')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./client'], './client.js')
  for (const file of ['index.js', 'client.js', 'host.js', 'trash.js']) {
    assert.ok(manifest.files.includes(file), `打包清单缺少 ${file}`)
    execFileSync(process.execPath, ['--check', fileURLToPath(new URL(file, root))])
  }

  const patch = await readFile(new URL(manifest.dsh.bundle.patch, root), 'utf8')
  const [, pluginName] = patch.match(/^\s+name:\s+['"]?([^'"\s]+)['"]?\s*$/m) ?? []
  assert.equal(pluginName, manifest.name)
  assert.match(patch, /^\s*- id: dsh-safe-delete$/m)
  assert.ok(manifest.files.includes(manifest.dsh.bundle.patch.slice(2)))
  assert.ok(manifest.files.includes('locale/'))

  let registration
  const client = await readFile(new URL(manifest.exports['./client'], root), 'utf8')
  runInNewContext(client, { window: { __ModuleLoader__: { load: (value) => { registration = value } } } })
  assert.equal(registration?.id, manifest.name)
  assert.equal(typeof registration?.factory, 'function')

  for (const language of ['en', 'zh']) {
    const { meta } = JSON.parse(await readFile(new URL(`locale/${language}.json`, root), 'utf8'))
    assert.ok(meta.title?.trim())
    assert.ok(meta.description?.trim())
  }
})

async function createFixture(t) {
  const temp = await realpath(tmpdir())
  const sandbox = await mkdtemp(join(temp, 'dsh-safe-delete-test-'))
  assert.equal(dirname(sandbox), temp)
  t.after(() => rm(sandbox, { recursive: true, force: true }))
  const workspace = join(sandbox, 'workspace')
  await mkdir(workspace)
  const store = await projectStore(workspace, join(sandbox, 'trash'))
  await prepare(store, true)
  return { sandbox, store }
}

test('回收记录来源会话，并在恢复时保留已占用原路径的文件', async (t) => {
  const { store } = await createFixture(t)
  const original = join(store.project, '示例.txt')
  await writeFile(original, 'old contents')

  const record = await trashOne(store, store.project, original, false, 'test-session')
  await assert.rejects(readFile(original), { code: 'ENOENT' })
  assert.equal(await readFile(record.trashPath, 'utf8'), 'old contents')
  assert.equal((await list(store))[0]?.sessionId, 'test-session')

  await writeFile(original, 'new contents')
  const restored = join(store.project, '示例 (1).txt')
  assert.deepEqual(await changeEntries(store, [record.id], 'restore'), [{ id: record.id, restoredTo: restored }])
  assert.equal(await readFile(original, 'utf8'), 'new contents')
  assert.equal(await readFile(restored, 'utf8'), 'old contents')
  assert.deepEqual(await list(store), [])
})

test('拒绝移走工作区以外的文件', async (t) => {
  const { sandbox, store } = await createFixture(t)
  const outside = join(sandbox, 'outside.txt')
  await writeFile(outside, 'keep this')
  await assert.rejects(trashOne(store, store.project, outside, false, 'test-session'), /路径必须在本工作区内/)
  assert.equal(await readFile(outside, 'utf8'), 'keep this')
  assert.deepEqual(await list(store), [])
})

test('新回收站使用新目录名，并能从旧回收站恢复已有条目', async (t) => {
  const { sandbox, store } = await createFixture(t)
  assert.equal(store.items, join(store.root, 'entries'))
  assert.equal(await defaultTrashRoot(sandbox), join(sandbox, 'dsh-safe-delete-trash'))

  const legacyRoot = join(sandbox, 'local-safe-delete-trash')
  const legacyItems = join(legacyRoot, 'local-entries')
  const id = '97c79043-956a-42a4-b858-f1936192ad76'
  const originalPath = join(store.project, 'old.txt')
  await mkdir(legacyItems, { recursive: true })
  await mkdir(join(legacyRoot, 'files'))
  await writeFile(join(legacyRoot, 'files', `old.${id}.txt`), 'old contents')
  await writeFile(join(legacyItems, `${id}.json`), JSON.stringify({
    id, originalPath, workspace: store.project, deletedAt: '2026-11-27T07:50:48.129Z', sessionId: 'old-session',
  }))
  assert.equal(await defaultTrashRoot(sandbox), legacyRoot)
  const legacyStore = await projectStore(store.project, legacyRoot)
  assert.equal(legacyStore.items, legacyItems)
  assert.deepEqual((await list(legacyStore)).map(entry => entry.id), [id])
  assert.deepEqual(await changeEntries(legacyStore, [id], 'restore'), [{ id, restoredTo: originalPath }])
  assert.equal(await readFile(originalPath, 'utf8'), 'old contents')
})

test('扫描时跳过损坏记录，正常条目仍可列出和恢复', async (t) => {
  const { store } = await createFixture(t)
  const original = join(store.project, '正常.txt')
  await writeFile(original, 'recoverable')
  const healthy = await trashOne(store, store.project, original, false, 'test-session')

  const damaged = []
  for (const filename of ['损坏.txt', '缺少时间.txt']) {
    const path = join(store.project, filename)
    await writeFile(path, filename)
    const record = await trashOne(store, store.project, path, false, 'test-session')
    const meta = join(store.items, `${record.id}.json`)
    const contents = damaged.length === 0 ? '{broken' : JSON.stringify({ ...record, deletedAt: undefined })
    await writeFile(meta, contents)
    damaged.push({ meta, contents, payload: record.trashPath, filename })
  }

  assert.deepEqual((await list(store)).map(({ id }) => id), [healthy.id])
  assert.deepEqual(await changeEntries(store, [healthy.id], 'restore'), [{ id: healthy.id, restoredTo: original }])
  assert.equal(await readFile(original, 'utf8'), 'recoverable')
  assert.deepEqual(await list(store), [])
  for (const { meta, contents, payload, filename } of damaged) {
    assert.equal(await readFile(meta, 'utf8'), contents)
    assert.equal(await readFile(payload, 'utf8'), filename)
  }
})
