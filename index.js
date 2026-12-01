import { join } from 'node:path'
import { hostModule } from './host.js'
import { defaultTrashRoot, projectStore, prepare, trashOne, list, changeEntries } from './trash.js'

const { default: z } = await hostModule('@deepseek-ai/schemastery')
const { defineTool } = await hostModule('@deepseek-ai/dsh-tools')
const { withFileLock } = await hostModule('@deepseek-ai/dsh-atomic-write')
const { dshHomePath } = await hostModule('@deepseek-ai/dsh-home-paths')
const defaultTrashDir = await defaultTrashRoot(dshHomePath())
const absoluteOrEmpty = process.platform === 'win32'
  ? /^(?:$|(?:[a-zA-Z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)[^\0]*)$/u
  : /^(?:$|\/[^\0]*)$/u

export const name = 'dsh-safe-delete'
export const inject = ['tools', 'systemPrompt', 'sandboxPolicy', 'workingDirectory', 'approval']
export const Config = z.object({
  trashDir: z.string().pattern(absoluteOrEmpty).default(defaultTrashDir)
    .description('回收站位置。请输入绝对路径，留空使用默认目录。').volatile(),
  blockDeleteCommands: z.boolean().default(true).description('拦截常见的直接删除命令和 apply_patch 删除文件操作。'),
})

// Recognize command positions, keeping quoted arguments opaque. Shell scripts
// are programs: this guard covers direct tool commands, not every possible deletion.
function directDelete(command, powershell) {
  const tokens = command.match(/"(?:[^"`\\]|[`\\][\s\S])*"|'(?:[^']|'')*'|#[^\n]*|&&|\|\||[;|&(){}\n]|[^\s;|&(){}"'#]+/g) ?? []
  let atCommand = true
  for (const token of tokens) {
    if (token.startsWith('#')) continue
    if (/^(?:&&|\|\||[;|&(){}\n])$/.test(token)) { atCommand = true; continue }
    if (!atCommand) continue
    const word = token.replace(/^(['"])(.*)\1$/, '$2').split(/[\\/]/).pop().toLowerCase()
    if (/^(?:sudo|command|then|do|else)$/.test(word) || /^[A-Za-z_]\w*=/.test(token)) continue
    if (/^(?:rm|rmdir|unlink)(?:\.exe)?$/.test(word) || (powershell && /^(?:remove-item|ri|del|erase|rd)$/.test(word))) return true
    atCommand = false
  }
  return false
}

export function deletionGuard(exec) {
  const args = exec.arguments ?? {}
  if ((exec.name === 'apply_patch' && /^\*\*\* Delete File:/m.test(args.input ?? '')) ||
      (['pwsh', 'bash'].includes(exec.name) && directDelete(args.command ?? '', exec.name === 'pwsh'))) {
    return '请用 safe_delete 将文件移入回收站。补丁中的其他编辑可以单独提交。'
  }
}

const strings = { type: 'array', items: { type: 'string' } }
const output = {
  schema: { type: 'json' },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
}

export function apply(ctx, config) {
  if (config.blockDeleteCommands !== false) ctx.tools.guard(deletionGuard)
  ctx.systemPrompt.section({
    name: 'tool:' + name, order: 110,
    text: 'Use safe_delete for workspace file or directory deletions, including deletions requested as a patch. Use trash_list and restore to undo them. Never delegate a deletion to a shell or script to get around this tool.',
  })

  function register(name, description, parameters, mutates, run) {
    ctx.tools.register(defineTool({
      name, description, parameters, output, isConcurrencySafe: () => !mutates,
      async execute(args, exec) {
        const session = exec.agent?.session
        if (!session) throw new Error('需要 DSH 会话')
        const policy = ctx.sandboxPolicy.resolve({ session })
        if (mutates && !['workspace-write', 'danger-full-access'].includes(policy.mode)) throw new Error('当前会话禁止修改文件')
        const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
        const store = await projectStore(policy.workspaceRoot, config.trashDir.get() || defaultTrashDir)
        const result = await run(args, { store, cwd, session, exec })
        return { trashRoot: store.root, ...result }
      },
    }))
  }

  async function locked(store, exec, action) {
    return withFileLock(join(store.items, 'operations'), action, { signal: exec.signal })
  }

  register('safe_delete', 'Move workspace files into the project trash. Pass recursive=true for directories.', {
    paths: { ...strings, required: true }, recursive: { type: 'boolean' },
  }, true, async (args, { store, cwd, session, exec }) => {
    if (!args.paths.length) throw new Error('paths 不能为空')
    await prepare(store, true)
    return locked(store, exec, async () => {
      const entries = []
      for (const path of args.paths) {
        exec.signal?.throwIfAborted()
        try { entries.push(await trashOne(store, cwd, path, args.recursive, session.id)) }
        catch (error) { entries.push({ path, error: error.message }) }
      }
      return { entries }
    })
  })
  register('trash_list', 'List recoverable items in this trash. Optionally filter by source session ID.', {
    sessionId: { type: 'string' },
  }, false, async (args, { store, session }) => {
    const entries = await list(store)
    return { currentSessionId: session.id, entries: args.sessionId ? entries.filter(row => row.sessionId === args.sessionId) : entries }
  })
  register('restore', 'Restore trash IDs to their original location. Existing paths are kept; choose rename or skip.', {
    ids: { ...strings, required: true }, onConflict: { type: 'string', enum: ['rename', 'skip'] },
  }, true, async (args, { store, exec }) => {
    if (!args.ids.length) throw new Error('ids 不能为空')
    if (!await prepare(store, false)) throw new Error('回收站为空')
    return locked(store, exec, async () => ({ entries: await changeEntries(store, args.ids, 'restore', args.onConflict) }))
  })
  register('purge', 'Permanently clear selected IDs or all current entries across all sessions using this trash, after DSH approval.', {
    ids: strings, all: { type: 'boolean' },
  }, true, async (args, { store, exec }) => {
    if (Boolean(args.ids?.length) === (args.all === true)) throw new Error('请选择 ids 或 all: true')
    const records = await list(store)
    const byId = new Map(records.map(row => [row.id, row]))
    const selected = args.all ? records : [...new Set(args.ids)].map(id => {
      if (!byId.has(id)) throw new Error('没有此条目：' + id)
      return byId.get(id)
    })
    if (!selected.length) return { entries: [] }
    const decision = await ctx.approval.request({
      agent: exec.agent, toolName: 'purge', callId: exec.callId, signal: exec.signal,
      reason: '从回收站 ' + store.root + ' 永久清理 ' + selected.length + ' 个条目（可能来自不同会话）：\n' +
        selected.slice(0, 12).map(row => row.originalPath).join('\n'),
    })
    if (decision !== 'allowed-once') throw new Error('未获清理批准')
    return locked(store, exec, async () => ({ entries: await changeEntries(store, selected.map(row => row.id), 'purge') }))
  })
}
