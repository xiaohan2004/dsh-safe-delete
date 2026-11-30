import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Desktop keeps its own DSH modules in app.asar. Use those same module instances.
export async function hostModule(name) {
  const anchors = [
    process.resourcesPath && join(process.resourcesPath, 'app.asar/dsh/index.js'),
    join(dirname(process.execPath), 'resources/app.asar/dsh/index.js'),
    process.argv[1],
    import.meta.filename,
  ]
  for (const anchor of anchors.filter(value => value && isAbsolute(value))) {
    let resolved
    try { resolved = createRequire(anchor).resolve(name) }
    catch (error) {
      if (error.code === 'MODULE_NOT_FOUND') continue
      throw error
    }
    return import(pathToFileURL(resolved).href)
  }
  throw new Error('找不到 DSH 运行时模块 ' + name)
}
