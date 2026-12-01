import { randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const entryId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

function inside(root, path) {
  const rel = relative(root, path)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}

async function statIfPresent(path) {
  try { return await lstat(path) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

// Resolve an existing ancestor before trusting a path whose last directories may be missing.
async function canonicalParent(path) {
  try { return await realpath(path) }
  catch (error) {
    if (error.code !== 'ENOENT' || await statIfPresent(path) || dirname(path) === path) throw error
    return join(await canonicalParent(dirname(path)), basename(path))
  }
}

async function plainDir(path, create) {
  if (create) {
    try { await mkdir(path, { mode: 0o700 }) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  const info = await statIfPresent(path)
  if (info && !info.isDirectory()) throw new Error('回收站路径不是普通目录：' + path)
  return Boolean(info)
}

export async function defaultTrashRoot(home) {
  const legacyRoot = join(home, 'local-safe-delete-trash')
  return await statIfPresent(join(legacyRoot, 'local-entries'))
    ? legacyRoot
    : join(home, 'dsh-safe-delete-trash')
}

export async function projectStore(workspace, configuredRoot) {
  if (!isAbsolute(workspace)) throw new Error('需要本地工作区的绝对路径')
  const project = await realpath(workspace)
  if (!isAbsolute(configuredRoot)) throw new Error('trashDir 必须是绝对路径')
  const root = resolve(configuredRoot)
  // Existing stores keep their metadata directory and writer lock in place.
  const legacyItems = join(root, 'local-entries')
  const items = await statIfPresent(legacyItems) ? legacyItems : join(root, 'entries')
  return { project, root, items, files: join(root, 'files') }
}

export async function prepare(store, create) {
  if (create) {
    // 只在父目录确实缺失时才创建。回收站可以位于驱动器根
    // （如 E:\.dsh-safe-delete-trash），此时父目录 E:\ 已存在，
    // 而 Windows 上对根目录 mkdir 会 EPERM。
    const parent = dirname(store.root)
    if (parent !== store.root && !await statIfPresent(parent)) await mkdir(parent, { recursive: true })
  }
  if (!await plainDir(store.root, create)) return false
  if (create) await plainDir(store.files, true)
  return plainDir(store.items, create)
}

async function projectPath(store, cwd, input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('文件路径不能为空')
  const absolute = resolve(cwd, input)
  if (dirname(absolute) === absolute) throw new Error('不能操作磁盘根目录')
  const path = join(await canonicalParent(dirname(absolute)), basename(absolute))
  const base = join(await canonicalParent(dirname(store.root)), basename(store.root))
  if (!inside(store.project, path) || !relative(store.project, path) ||
      inside(base, path) || inside(path, base)) {
    throw new Error('路径必须在本工作区内，且不能包含或位于回收站中：' + path)
  }
  return path
}

// Most moves are one rename. Across volumes first isolate the source, then
// publish a completed copy. If copying fails, the isolated original is retained.
async function move(source, destination) {
  try { await rename(source, destination); return }
  catch (error) { if (error.code !== 'EXDEV') throw error }
  const staging = await mkdtemp(join(dirname(source), '.dsh-transfer-'))
  const original = join(staging, 'original')
  const copyDir = await mkdtemp(join(dirname(destination), '.dsh-copy-')).catch(async error => {
    await rmdir(staging)
    throw error
  })
  const copy = join(copyDir, 'copy')
  try {
    await rename(source, original)
    await cp(original, copy, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true, preserveTimestamps: true })
    if (await statIfPresent(destination)) throw new Error('目标已存在：' + destination)
    await rename(copy, destination)
  } catch (error) {
    if (await statIfPresent(original)) {
      if (await statIfPresent(source)) throw new Error('源路径已被占用，原件保留在 ' + original, { cause: error })
      try { await rename(original, source) }
      catch (rollback) { throw new Error('原件保留在 ' + original, { cause: rollback }) }
    }
    throw error
  } finally {
    await rm(copyDir, { recursive: true, force: true }).catch(() => {})
    await rmdir(staging).catch(() => {})
  }
  try { await rm(original, { recursive: true }); await rmdir(staging) }
  catch { return '移动已完成，源端残留的副本位于 ' + staging }
}

function storedName(filename, id) {
  const ext = extname(filename)
  const name = basename(filename, ext) + '.' + id + ext
  // A valid source name may already reach the filesystem component limit.
  if (Buffer.byteLength(name) <= 255) return name
  return Buffer.byteLength(id + ext) <= 255 ? id + ext : id
}

export async function trashOne(store, cwd, input, recursive, sessionId) {
  const originalPath = await projectPath(store, cwd, input)
  const info = await lstat(originalPath)
  if (info.isDirectory() && !recursive) throw new Error('删除目录需要 recursive: true')
  const id = randomUUID()
  const payload = join(store.files, storedName(basename(originalPath), id))
  const meta = join(store.items, id + '.json')
  const record = { id, originalPath, workspace: store.project, deletedAt: new Date().toISOString(), sessionId }
  // Mutations hold the shared writer lock. Check both formats and orphan payloads.
  if (await statIfPresent(meta) || await statIfPresent(join(store.items, id)) || await statIfPresent(payload)) {
    throw new Error('回收目标已存在，原文件保留在原处')
  }
  const pending = meta + '.pending'
  await writeFile(pending, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
  await rename(pending, meta)
  try {
    const warning = await move(originalPath, payload)
    return { ...record, trashPath: payload, ...(warning && { warning }) }
  } catch (error) {
    if (await statIfPresent(originalPath) && !await statIfPresent(payload)) await rm(meta)
    throw error
  }
}

async function scanEntries(store) {
  if (!await prepare(store, false)) return []
  const hasFiles = await plainDir(store.files, false)
  const result = []
  for (const file of await readdir(store.items, { withFileTypes: true })) {
    const legacy = file.isDirectory()
    if (!legacy && !(hasFiles && file.isFile() && file.name.endsWith('.json'))) continue
    const id = legacy ? file.name : file.name.slice(0, -5)
    if (!entryId.test(id)) continue
    const dir = legacy ? join(store.items, id) : undefined
    const meta = legacy ? join(dir, 'record.json') : join(store.items, file.name)
    if (!(await statIfPresent(meta))?.isFile()) continue
    let record
    try { record = JSON.parse(await readFile(meta, 'utf8')) }
    catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) continue
      throw error
    }
    // 保留损坏记录及其归档内容，继续扫描其他条目。
    if (record?.id !== id || typeof record.originalPath !== 'string' ||
        typeof record.deletedAt !== 'string' || record.originalPath.includes('\0') ||
        !isAbsolute(record.originalPath)) continue
    const filename = basename(record.originalPath)
    if (!filename || filename === '.' || filename === '..') continue
    const data = legacy ? join(dir, 'data') : store.files
    if (legacy && !await plainDir(data, false)) continue
    const trashPath = join(data, legacy ? filename : storedName(filename, id))
    if (await statIfPresent(trashPath)) {
      result.push({ record: { ...record, trashPath }, meta, dir })
    }
  }
  return result
}

export async function list(store) {
  const entries = await scanEntries(store)
  return entries.map(entry => entry.record).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
}

async function restoreOne(store, record, conflict) {
  const original = await projectPath(store, store.project, record.originalPath)
  let dest = original
  const ext = extname(original)
  for (let i = 1; await statIfPresent(dest); i++) {
    if (conflict === 'skip') return { id: record.id, skipped: '原路径已被占用' }
    dest = join(dirname(original), basename(original, ext) + ' (' + i + ')' + ext)
  }
  await mkdir(dirname(dest), { recursive: true })
  const warning = await move(record.trashPath, dest)
  return { id: record.id, restoredTo: dest, ...(warning && { warning }) }
}

export async function changeEntries(store, ids, operation, conflict = 'rename') {
  const entries = new Map((await scanEntries(store)).map(entry => [entry.record.id, entry]))
  const results = []
  for (const id of new Set(ids)) {
    try {
      const entry = entries.get(id)
      if (!entry) throw new Error('没有此条目')
      const { record } = entry
      const result = operation === 'restore' ? await restoreOne(store, record, conflict) : { id, purged: true }
      if (result.skipped) { results.push(result); continue }
      if (operation === 'purge') await rm(record.trashPath, { recursive: true })
      // Only delete this entry's known files. A recovery copy may still exist.
      await rm(entry.meta)
      if (entry.dir) {
        await rmdir(join(entry.dir, 'data')).catch(() => {})
        await rmdir(entry.dir).catch(() => {})
      }
      results.push(result)
    } catch (error) { results.push({ id, error: error.message }) }
  }
  return results
}
